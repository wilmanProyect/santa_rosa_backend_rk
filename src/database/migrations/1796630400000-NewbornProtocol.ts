import { MigrationInterface, QueryRunner } from 'typeorm';

const NOTIFICATION_TYPES = `'BIRTH_UPCOMING', 'WEANING_DUE', 'WEIGHING_DUE', 'HEALTH_DUE', 'GENERAL_VACCINATION', 'QUARANTINE_DONE', 'INSTALLMENT_DUE'`;
const NOTIFICATION_TARGETS = `'BREEDING_SERVICE', 'CONTROLS', 'LOCATION', 'ANIMAL_GROUP', 'SALE'`;

/** Protocolo inicial de la cabaña (planilla de manejos y destete). */
const SEED: {
  name: string;
  stage: string;
  ageDays: number;
  items: { product: string; type: string; dose: number | null }[];
}[] = [
  {
    name: '24 horas de nacido',
    stage: 'Manejo',
    ageDays: 1,
    items: [{ product: 'Selenio', type: 'MINERALS', dose: 0.25 }],
  },
  {
    name: '5 días de nacido',
    stage: 'Manejo',
    ageDays: 5,
    items: [{ product: 'Complejo B', type: 'VITAMINS', dose: 0.5 }],
  },
  {
    name: '15 días de nacido',
    stage: 'Manejo',
    ageDays: 15,
    items: [
      { product: 'Porcidin', type: 'MINERALS', dose: 1 },
      { product: 'Pasta probiótica', type: 'TREATMENT', dose: 2 },
    ],
  },
  {
    name: '60 días de nacido',
    stage: 'Manejo',
    ageDays: 60,
    items: [
      { product: 'Porcidin', type: 'MINERALS', dose: 2 },
      { product: 'Minerales y vitaminas Az5', type: 'VITAMINS', dose: 2 },
    ],
  },
  {
    name: 'Destete (90 días)',
    stage: 'Destete',
    ageDays: 90,
    items: [
      { product: 'Pasta probiótica', type: 'TREATMENT', dose: 3 },
      { product: 'Doramectina', type: 'INTERNAL_DEWORMING', dose: 0.5 },
      { product: 'Vitaminas y minerales', type: 'VITAMINS', dose: null },
    ],
  },
];

/**
 * Protocolo de recién nacidos: pasos a cierta edad (24 h, 5, 15, 60 y 90
 * días), cada uno con sus productos y dosis. Es uno solo, general para todas
 * las crías (ovinas y caprinas) nacidas desde `tracking_from`.
 *
 * - Cada producto aplicado es un registro sanitario normal; la aplicación lo
 *   liga al paso. Un producto también se puede omitir, con motivo.
 * - Si el producto está en el inventario, la dosis se descuenta del stock con
 *   un consumo ligado al registro (`inventory_movements.health_record_id`):
 *   al borrar el registro sanitario, el consumo se anula y el paso vuelve a
 *   quedar pendiente (trigger sobre `health_records.deleted_at`).
 * - Pasos y productos con aplicaciones no se borran: se desactivan.
 */
export class NewbornProtocol1796630400000 implements MigrationInterface {
  name = 'NewbornProtocol1796630400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "newborn_protocol_settings" (
        "id" smallint NOT NULL DEFAULT 1,
        "tracking_from" date NOT NULL,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_newborn_protocol_settings" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_newborn_protocol_settings_single" CHECK ("id" = 1)
      )`);
    // Solo las crías nacidas desde hoy: las anteriores no aparecen atrasadas.
    await queryRunner.query(
      `INSERT INTO "newborn_protocol_settings" ("id", "tracking_from")
       VALUES (1, (now() AT TIME ZONE 'America/La_Paz')::date)`,
    );

    await queryRunner.query(`
      CREATE TABLE "newborn_protocol_steps" (
        "id" uuid NOT NULL,
        "name" character varying(80) NOT NULL,
        "stage" character varying(40),
        "age_days" integer NOT NULL,
        "notes" character varying(500),
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_newborn_protocol_steps" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_newborn_protocol_steps_age" CHECK ("age_days" BETWEEN 0 AND 730)
      )`);

    await queryRunner.query(`
      CREATE TABLE "newborn_protocol_items" (
        "id" uuid NOT NULL,
        "step_id" uuid NOT NULL,
        "product_id" uuid,
        "product_name" character varying(120) NOT NULL,
        "type" character varying(30) NOT NULL,
        "dose_quantity" numeric(8,2),
        "dose_unit" character varying(10),
        "route" character varying(20),
        "position" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_newborn_protocol_items" PRIMARY KEY ("id"),
        CONSTRAINT "FK_newborn_protocol_items_step" FOREIGN KEY ("step_id") REFERENCES "newborn_protocol_steps"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_newborn_protocol_items_product" FOREIGN KEY ("product_id") REFERENCES "veterinary_products"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_newborn_protocol_items_dose" CHECK (("dose_quantity" IS NULL) = ("dose_unit" IS NULL) AND ("dose_quantity" IS NULL OR "dose_quantity" > 0)),
        CONSTRAINT "CHK_newborn_protocol_items_dose_unit" CHECK ("dose_unit" IS NULL OR "dose_unit" IN ('ML', 'G', 'MG', 'TABLET', 'DOSE')),
        CONSTRAINT "CHK_newborn_protocol_items_type" CHECK ("type" IN ('VACCINATION', 'INTERNAL_DEWORMING', 'EXTERNAL_DEWORMING', 'VITAMINS', 'MINERALS', 'TREATMENT', 'DIAGNOSIS', 'OTHER_PROCEDURE'))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_newborn_protocol_items_step" ON "newborn_protocol_items" ("step_id", "position")`,
    );

    await queryRunner.query(`
      CREATE TABLE "newborn_protocol_applications" (
        "id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "status" character varying(10) NOT NULL,
        "date" date NOT NULL,
        "health_record_id" uuid,
        "reason" character varying(300),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        CONSTRAINT "PK_newborn_protocol_applications" PRIMARY KEY ("id"),
        CONSTRAINT "FK_newborn_protocol_applications_animal" FOREIGN KEY ("animal_id") REFERENCES "animals"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_newborn_protocol_applications_item" FOREIGN KEY ("item_id") REFERENCES "newborn_protocol_items"("id"),
        CONSTRAINT "FK_newborn_protocol_applications_record" FOREIGN KEY ("health_record_id") REFERENCES "health_records"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_newborn_protocol_applications" UNIQUE ("animal_id", "item_id"),
        CONSTRAINT "UQ_newborn_protocol_applications_record" UNIQUE ("health_record_id"),
        CONSTRAINT "CHK_newborn_protocol_applications_status" CHECK (
          ("status" = 'APPLIED' AND "health_record_id" IS NOT NULL)
          OR ("status" = 'SKIPPED' AND "health_record_id" IS NULL AND "reason" IS NOT NULL))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_newborn_protocol_applications_item" ON "newborn_protocol_applications" ("item_id")`,
    );

    // Consumo del inventario ligado a una aplicación sanitaria.
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD "health_record_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "FK_inventory_movements_health_record" FOREIGN KEY ("health_record_id") REFERENCES "health_records"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_health_record" CHECK ("health_record_id" IS NULL OR "type" = 'CONSUMPTION')`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_health_record" ON "inventory_movements" ("health_record_id") WHERE "health_record_id" IS NOT NULL`,
    );

    // Un registro sanitario se borra con deleted_at: su consumo y su aplicación se van con él.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION health_record_soft_deleted() RETURNS trigger AS $$
      BEGIN
        IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
          DELETE FROM inventory_movements WHERE health_record_id = NEW.id;
          DELETE FROM newborn_protocol_applications WHERE health_record_id = NEW.id;
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_health_records_soft_delete"
        AFTER UPDATE OF "deleted_at" ON "health_records"
        FOR EACH ROW EXECUTE FUNCTION health_record_soft_deleted()`);

    // Aviso diario de las crías con pasos para hoy o atrasados.
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${NOTIFICATION_TYPES}, 'NEWBORN_PROTOCOL_DUE'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${NOTIFICATION_TARGETS}, 'NEWBORN_PROTOCOL'))`,
    );

    // El protocolo de la cabaña. Cada producto se liga al del catálogo con el mismo nombre, si existe.
    for (const step of SEED) {
      const [{ id }] = (await queryRunner.query(
        `INSERT INTO "newborn_protocol_steps" ("id", "name", "stage", "age_days")
         VALUES (gen_random_uuid(), $1, $2, $3) RETURNING "id"`,
        [step.name, step.stage, step.ageDays],
      )) as { id: string }[];
      for (const [position, item] of step.items.entries()) {
        await queryRunner.query(
          `INSERT INTO "newborn_protocol_items"
             ("id", "step_id", "product_id", "product_name", "type", "dose_quantity", "dose_unit", "position")
           VALUES (gen_random_uuid(), $1,
                   (SELECT p."id" FROM "veterinary_products" p
                     WHERE lower(p."name") = lower($2) AND p."is_active" AND p."deleted_at" IS NULL ORDER BY p."created_at" LIMIT 1),
                   $2, $3, $4::numeric, CASE WHEN $4::numeric IS NULL THEN NULL ELSE 'ML' END, $5)`,
          [id, item.product, item.type, item.dose, position],
        );
      }
    }

    for (const [table, animalCols] of [
      ['newborn_protocol_settings', ''],
      ['newborn_protocol_steps', ''],
      ['newborn_protocol_items', ''],
      ['newborn_protocol_applications', 'animal_id'],
    ]) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('${animalCols}', '', '')`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "type" = 'NEWBORN_PROTOCOL_DUE' OR "target_type" = 'NEWBORN_PROTOCOL'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${NOTIFICATION_TARGETS}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${NOTIFICATION_TYPES}))`,
    );
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS "TRG_health_records_soft_delete" ON "health_records"`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS health_record_soft_deleted()`,
    );
    // Los consumos ya hechos quedan como consumos normales: el stock no cambia.
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_health_record"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "FK_inventory_movements_health_record"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP COLUMN "health_record_id"`,
    );
    await queryRunner.query(`DROP TABLE "newborn_protocol_applications"`);
    await queryRunner.query(`DROP TABLE "newborn_protocol_items"`);
    await queryRunner.query(`DROP TABLE "newborn_protocol_steps"`);
    await queryRunner.query(`DROP TABLE "newborn_protocol_settings"`);
  }
}
