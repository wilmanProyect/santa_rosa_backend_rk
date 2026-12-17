import { MigrationInterface, QueryRunner } from 'typeorm';

const PURPOSES = `'GENERAL', 'BREEDING', 'MATERNITY', 'REARING', 'FATTENING', 'SALE', 'QUARANTINE', 'INFIRMARY'`;
const OLD_TYPES = `'BIRTH_UPCOMING', 'WEANING_DUE', 'WEIGHING_DUE', 'HEALTH_DUE', 'GENERAL_VACCINATION'`;
const OLD_TARGETS = `'BREEDING_SERVICE', 'CONTROLS'`;

/** [tabla, columnas con id de animal] auditadas con audit_capture(). */
const AUDITED: [string, string][] = [
  ['locations', ''],
  ['animal_groups', ''],
  ['animal_movements', 'animal_id'],
];

/**
 * Ubicaciones, lotes de manejo y movimientos (fase 2):
 *  - locations: corrales, potreros, galpones, con capacidad y uso.
 *  - animal_groups: lotes de manejo con apertura y cierre.
 *  - animal_movements: historial de ubicación y lote de cada animal. El
 *    movimiento abierto (left_on NULL) es la situación actual; uno por animal.
 *  - notifications: tipo QUARANTINE_DONE y destinos LOCATION y ANIMAL_GROUP.
 *
 * No toca los datos existentes: los animales quedan sin ubicación hasta que
 * se registre su primer movimiento.
 */
export class HerdManagement1795420800000 implements MigrationInterface {
  name = 'HerdManagement1795420800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "locations" (
        "id" uuid NOT NULL,
        "name" character varying(100) NOT NULL,
        "type" character varying(20) NOT NULL,
        "purpose" character varying(20) NOT NULL,
        "capacity" integer,
        "description" character varying(255),
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_locations" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_locations_type" CHECK ("type" IN ('CORRAL', 'PADDOCK', 'SHED', 'OTHER')),
        CONSTRAINT "CHK_locations_purpose" CHECK ("purpose" IN (${PURPOSES})),
        CONSTRAINT "CHK_locations_capacity" CHECK ("capacity" IS NULL OR "capacity" > 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_locations_name_active" ON "locations" (lower("name")) WHERE "deleted_at" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "animal_groups" (
        "id" uuid NOT NULL,
        "name" character varying(100) NOT NULL,
        "purpose" character varying(20) NOT NULL,
        "description" character varying(255),
        "opened_on" date NOT NULL,
        "closed_on" date,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_animal_groups" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_animal_groups_purpose" CHECK ("purpose" IN (${PURPOSES})),
        CONSTRAINT "CHK_animal_groups_dates" CHECK ("closed_on" IS NULL OR "closed_on" >= "opened_on")
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_animal_groups_name_open" ON "animal_groups" (lower("name")) WHERE "deleted_at" IS NULL AND "closed_on" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "animal_movements" (
        "id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "location_id" uuid,
        "group_id" uuid,
        "entered_on" date NOT NULL,
        "left_on" date,
        "closed_by_exit" boolean NOT NULL DEFAULT false,
        "reason" character varying(255),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_animal_movements" PRIMARY KEY ("id"),
        CONSTRAINT "FK_animal_movements_animal" FOREIGN KEY ("animal_id")
          REFERENCES "animals"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_animal_movements_location" FOREIGN KEY ("location_id")
          REFERENCES "locations"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_animal_movements_group" FOREIGN KEY ("group_id")
          REFERENCES "animal_groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_animal_movements_place" CHECK ("location_id" IS NOT NULL OR "group_id" IS NOT NULL),
        CONSTRAINT "CHK_animal_movements_dates" CHECK ("left_on" IS NULL OR "left_on" >= "entered_on"),
        CONSTRAINT "CHK_animal_movements_exit" CHECK (NOT "closed_by_exit" OR "left_on" IS NOT NULL)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_animal_movements_open" ON "animal_movements" ("animal_id") WHERE "left_on" IS NULL AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_animal_movements_animal" ON "animal_movements" ("animal_id", "entered_on" DESC) WHERE "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_animal_movements_location_open" ON "animal_movements" ("location_id") WHERE "left_on" IS NULL AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_animal_movements_group_open" ON "animal_movements" ("group_id") WHERE "left_on" IS NULL AND "deleted_at" IS NULL`,
    );

    for (const [table, animalCols] of AUDITED) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('${animalCols}', '', '')`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${OLD_TYPES}, 'QUARANTINE_DONE'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${OLD_TARGETS}, 'LOCATION', 'ANIMAL_GROUP'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "type" = 'QUARANTINE_DONE' OR "target_type" IN ('LOCATION', 'ANIMAL_GROUP')`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${OLD_TARGETS}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${OLD_TYPES}))`,
    );
    for (const [table] of AUDITED) {
      await queryRunner.query(
        `DROP TRIGGER IF EXISTS "TRG_audit_${table}" ON "${table}"`,
      );
    }
    await queryRunner.query(`DROP TABLE "animal_movements"`);
    await queryRunner.query(`DROP TABLE "animal_groups"`);
    await queryRunner.query(`DROP TABLE "locations"`);
  }
}
