import { MigrationInterface, QueryRunner } from 'typeorm';

/** Mes de vida en que empieza cada escalón después del destete, hasta el año. */
const MONTH_STEPS: [number, number][] = [
  [91, 3],
  [122, 4],
  [152, 5],
  [183, 6],
  [213, 7],
  [244, 8],
  [274, 9],
  [304, 10],
  [335, 11],
];

/** Factor de la semana 12 (30 % de la cría ÷ 70 % de la madre). */
const WEANING_FACTOR = 0.429;
const WEANING_DAY = 84;
const ADULT_DAY = 365;

/**
 * Tabla inicial: semanas 1 a 12 (planilla de prorrateo gradual: % de la cría
 * ÷ % de la madre) y después sube de a poco, mes a mes, hasta 1 al año.
 */
const SEED: { fromDay: number; factor: number; note: string }[] = [
  { fromDay: 0, factor: 0, note: 'Semana 1: solo calostro y leche materna' },
  { fromDay: 7, factor: 0.01, note: 'Semana 2: mordisquea por curiosidad' },
  { fromDay: 14, factor: 0.031, note: 'Semana 3: fermentación ruminal leve' },
  { fromDay: 21, factor: 0.064, note: 'Semana 4: rumen en desarrollo' },
  { fromDay: 28, factor: 0.111, note: 'Semana 5' },
  { fromDay: 35, factor: 0.163, note: 'Semana 6: más fibra y grano' },
  { fromDay: 42, factor: 0.22, note: 'Semana 7: rumiante juvenil' },
  { fromDay: 49, factor: 0.266, note: 'Semana 8: la leche es complemento' },
  { fromDay: 56, factor: 0.316, note: 'Semana 9' },
  { fromDay: 63, factor: 0.351, note: 'Semana 10: preparación del destete' },
  { fromDay: 70, factor: 0.389, note: 'Semana 11: consumo sólido' },
  {
    fromDay: 77,
    factor: WEANING_FACTOR,
    note: 'Semana 12: listo para el destete',
  },
  ...MONTH_STEPS.map(([fromDay, month]) => ({
    fromDay,
    factor:
      Math.round(
        (WEANING_FACTOR +
          ((fromDay - WEANING_DAY) * (1 - WEANING_FACTOR)) /
            (ADULT_DAY - WEANING_DAY)) *
          1000,
      ) / 1000,
    note: `${month} meses`,
  })),
  { fromDay: ADULT_DAY, factor: 1, note: '1 año: adulto' },
];

/**
 * Costo de cada animal.
 *
 * - `pen_cost_age_factors`: cuánto come un animal según su edad, con un
 *   adulto = 1 (escalones: cada fila vale desde `from_day` días de vida hasta
 *   la siguiente). Sin fecha de nacimiento, el animal cuenta como adulto.
 * - `pen_consumption_allocations`: el reparto de cada consumo por corral
 *   entre los animales que estuvieron en el corral en su período (desde el
 *   día siguiente al consumo anterior del corral hasta su fecha; el primero
 *   del corral cubre solo su día). Cada animal suma su factor por cada día
 *   que estuvo; `share` es su parte del total. El monto se calcula al leer
 *   (share × costo del consumo), así una corrección del costo de un lote no
 *   deja el reparto viejo.
 * - El reparto se rehace solo (triggers) cuando cambia un consumo, un
 *   movimiento de un animal o su fecha de nacimiento. Al cambiar la tabla de
 *   factores, la aplicación llama a pen_allocation_refresh_all().
 * - `animals.purchase_cost`: lo que costó el animal comprado, en bolivianos.
 *
 * Los consumos ya registrados se reparten al final de la migración.
 */
export class AnimalCosts1796716800000 implements MigrationInterface {
  name = 'AnimalCosts1796716800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "pen_cost_age_factors" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "from_day" integer NOT NULL,
        "factor" numeric(5,3) NOT NULL,
        "note" character varying(150),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_pen_cost_age_factors" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_pen_cost_age_factors_day" UNIQUE ("from_day"),
        CONSTRAINT "CHK_pen_cost_age_factors_values" CHECK ("from_day" >= 0 AND "factor" >= 0 AND "factor" <= 5)
      )`);
    for (const row of SEED) {
      await queryRunner.query(
        `INSERT INTO "pen_cost_age_factors" ("from_day", "factor", "note") VALUES ($1, $2, $3)`,
        [row.fromDay, row.factor, row.note],
      );
    }

    await queryRunner.query(`
      CREATE TABLE "pen_consumption_allocations" (
        "pen_consumption_id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "days" integer NOT NULL,
        "points" numeric(14,4) NOT NULL,
        "share" numeric NOT NULL,
        CONSTRAINT "PK_pen_consumption_allocations" PRIMARY KEY ("pen_consumption_id", "animal_id"),
        CONSTRAINT "FK_pen_consumption_allocations_consumption" FOREIGN KEY ("pen_consumption_id")
          REFERENCES "inventory_pen_consumptions"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pen_consumption_allocations_animal" FOREIGN KEY ("animal_id")
          REFERENCES "animals"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_pen_consumption_allocations_animal" ON "pen_consumption_allocations" ("animal_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_animal_movements_location" ON "animal_movements" ("location_id", "entered_on") WHERE "location_id" IS NOT NULL AND "deleted_at" IS NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "animals" ADD "purchase_cost" numeric(12,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" ADD CONSTRAINT "CHK_animals_purchase_cost" CHECK ("purchase_cost" IS NULL OR ("purchase_cost" >= 0 AND NOT "is_external"))`,
    );

    // Reparto de un consumo entre los animales que estuvieron en su período.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION pen_allocation_refresh(p_id uuid) RETURNS void AS $$
      DECLARE
        v_location uuid;
        v_date date;
        v_from date;
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('pen_allocation:' || p_id::text));
        DELETE FROM pen_consumption_allocations WHERE pen_consumption_id = p_id;
        SELECT location_id, date INTO v_location, v_date
          FROM inventory_pen_consumptions WHERE id = p_id;
        IF v_location IS NULL THEN
          RETURN;
        END IF;
        SELECT max(date) + 1 INTO v_from
          FROM inventory_pen_consumptions
         WHERE location_id = v_location AND date < v_date;
        v_from := COALESCE(v_from, v_date);

        INSERT INTO pen_consumption_allocations (pen_consumption_id, animal_id, days, points, share)
        WITH f AS (
          SELECT from_day, lead(from_day) OVER (ORDER BY from_day) AS to_day, factor
            FROM pen_cost_age_factors
        ), presence AS (
          SELECT DISTINCT m.animal_id, d::date AS day, a.birth_date
            FROM animal_movements m
            JOIN animals a ON a.id = m.animal_id AND a.deleted_at IS NULL
           CROSS JOIN LATERAL generate_series(
                   GREATEST(m.entered_on, v_from),
                   LEAST(COALESCE(m.left_on - 1, v_date), v_date),
                   interval '1 day') d
           WHERE m.location_id = v_location AND m.deleted_at IS NULL
             AND m.entered_on <= v_date AND (m.left_on IS NULL OR m.left_on > v_from)
        ), per_animal AS (
          SELECT p.animal_id, COUNT(*)::int AS days,
                 SUM(CASE
                       WHEN p.birth_date IS NULL THEN 1
                       WHEN p.day < p.birth_date THEN 0
                       ELSE COALESCE(f.factor, 1)
                     END) AS points
            FROM presence p
            LEFT JOIN f ON p.birth_date IS NOT NULL
                       AND (p.day - p.birth_date) >= f.from_day
                       AND (f.to_day IS NULL OR (p.day - p.birth_date) < f.to_day)
           GROUP BY p.animal_id
        )
        SELECT p_id, animal_id, days, points,
               CASE WHEN SUM(points) OVER () > 0 THEN points / SUM(points) OVER () ELSE 0 END
          FROM per_animal;
      END
      $$ LANGUAGE plpgsql`);

    // Rehace los consumos del corral cuyo período toca [p_from, p_to].
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION pen_allocation_refresh_range(p_location uuid, p_from date, p_to date)
      RETURNS void AS $$
      DECLARE
        r record;
        v_until date;
      BEGIN
        IF p_location IS NULL THEN
          RETURN;
        END IF;
        SELECT min(date) INTO v_until
          FROM inventory_pen_consumptions WHERE location_id = p_location AND date > p_to;
        FOR r IN
          SELECT id FROM inventory_pen_consumptions
           WHERE location_id = p_location AND date >= p_from AND date <= COALESCE(v_until, p_to)
        LOOP
          PERFORM pen_allocation_refresh(r.id);
        END LOOP;
      END
      $$ LANGUAGE plpgsql`);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION pen_allocation_refresh_all() RETURNS integer AS $$
      DECLARE
        r record;
        n integer := 0;
      BEGIN
        FOR r IN SELECT id FROM inventory_pen_consumptions LOOP
          PERFORM pen_allocation_refresh(r.id);
          n := n + 1;
        END LOOP;
        RETURN n;
      END
      $$ LANGUAGE plpgsql`);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION pen_consumption_allocation_trigger() RETURNS trigger AS $$
      BEGIN
        IF TG_OP IN ('UPDATE', 'DELETE') THEN
          PERFORM pen_allocation_refresh_range(OLD.location_id, OLD.date, OLD.date);
        END IF;
        IF TG_OP IN ('INSERT', 'UPDATE') THEN
          PERFORM pen_allocation_refresh_range(NEW.location_id, NEW.date, NEW.date);
        END IF;
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_inventory_pen_consumptions_allocation"
        AFTER INSERT OR DELETE OR UPDATE OF "date", "location_id" ON "inventory_pen_consumptions"
        FOR EACH ROW EXECUTE FUNCTION pen_consumption_allocation_trigger()`);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION animal_movement_allocation_trigger() RETURNS trigger AS $$
      DECLARE
        inf date := 'infinity';
      BEGIN
        -- Solo cambió la salida: se rehace el tramo que cambió.
        IF TG_OP = 'UPDATE'
           AND OLD.location_id IS NOT DISTINCT FROM NEW.location_id
           AND OLD.animal_id = NEW.animal_id
           AND OLD.entered_on = NEW.entered_on
           AND (OLD.deleted_at IS NULL) = (NEW.deleted_at IS NULL) THEN
          IF NEW.deleted_at IS NULL AND OLD.left_on IS DISTINCT FROM NEW.left_on THEN
            PERFORM pen_allocation_refresh_range(
              NEW.location_id,
              LEAST(COALESCE(OLD.left_on, inf), COALESCE(NEW.left_on, inf)),
              GREATEST(COALESCE(OLD.left_on, inf), COALESCE(NEW.left_on, inf)));
          END IF;
          RETURN NULL;
        END IF;
        IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.deleted_at IS NULL THEN
          PERFORM pen_allocation_refresh_range(OLD.location_id, OLD.entered_on, COALESCE(OLD.left_on, inf));
        END IF;
        IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.deleted_at IS NULL THEN
          PERFORM pen_allocation_refresh_range(NEW.location_id, NEW.entered_on, COALESCE(NEW.left_on, inf));
        END IF;
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_animal_movements_allocation"
        AFTER INSERT OR DELETE OR UPDATE OF "location_id", "animal_id", "entered_on", "left_on", "deleted_at"
        ON "animal_movements"
        FOR EACH ROW EXECUTE FUNCTION animal_movement_allocation_trigger()`);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION animal_allocation_trigger() RETURNS trigger AS $$
      DECLARE
        r record;
      BEGIN
        FOR r IN
          SELECT location_id, entered_on, left_on FROM animal_movements
           WHERE animal_id = NEW.id AND location_id IS NOT NULL AND deleted_at IS NULL
        LOOP
          PERFORM pen_allocation_refresh_range(r.location_id, r.entered_on, COALESCE(r.left_on, 'infinity'::date));
        END LOOP;
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_animals_allocation"
        AFTER UPDATE OF "birth_date", "deleted_at" ON "animals"
        FOR EACH ROW
        WHEN (OLD.birth_date IS DISTINCT FROM NEW.birth_date
              OR (OLD.deleted_at IS NULL) <> (NEW.deleted_at IS NULL))
        EXECUTE FUNCTION animal_allocation_trigger()`);

    await queryRunner.query(
      `CREATE TRIGGER "TRG_audit_pen_cost_age_factors"
         AFTER INSERT OR UPDATE OR DELETE ON "pen_cost_age_factors"
         FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
    );

    // Los consumos ya registrados se reparten con el historial de ubicaciones.
    await queryRunner.query(`SELECT pen_allocation_refresh_all()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS "TRG_audit_pen_cost_age_factors" ON "pen_cost_age_factors"`,
    );
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS "TRG_animals_allocation" ON "animals"`,
    );
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS "TRG_animal_movements_allocation" ON "animal_movements"`,
    );
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS "TRG_inventory_pen_consumptions_allocation" ON "inventory_pen_consumptions"`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS animal_allocation_trigger()`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS animal_movement_allocation_trigger()`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS pen_consumption_allocation_trigger()`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS pen_allocation_refresh_all()`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS pen_allocation_refresh_range(uuid, date, date)`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS pen_allocation_refresh(uuid)`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" DROP CONSTRAINT "CHK_animals_purchase_cost"`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" DROP COLUMN "purchase_cost"`,
    );
    await queryRunner.query(`DROP INDEX "IDX_animal_movements_location"`);
    await queryRunner.query(`DROP TABLE "pen_consumption_allocations"`);
    await queryRunner.query(`DROP TABLE "pen_cost_age_factors"`);
  }
}
