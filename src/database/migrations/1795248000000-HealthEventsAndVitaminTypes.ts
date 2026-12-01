import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_TYPES = `'VACCINATION', 'INTERNAL_DEWORMING', 'EXTERNAL_DEWORMING', 'VITAMINS_MINERALS', 'TREATMENT', 'DIAGNOSIS', 'SHEARING', 'HOOF_TRIMMING', 'OTHER_PROCEDURE', 'CORRAL_CLEANING'`;
const NEW_TYPES = `'VACCINATION', 'INTERNAL_DEWORMING', 'EXTERNAL_DEWORMING', 'VITAMINS', 'MINERALS', 'VITAMINS_MINERALS', 'TREATMENT', 'DIAGNOSIS', 'SHEARING', 'HOOF_TRIMMING', 'OTHER_PROCEDURE', 'CORRAL_CLEANING'`;

/**
 * Registro sanitario por eventos y tipos individuales. NO modifica los datos
 * existentes:
 *
 * 1. event_id: las aplicaciones registradas juntas (p. ej. desparasitación +
 *    vitaminas, a uno o varios animales) comparten un id
 *    (POST /health-records/events). Los registros existentes quedan sin evento.
 * 2. Tipos nuevos VITAMINS y MINERALS para los registros nuevos. El tipo
 *    combinado VITAMINS_MINERALS sigue siendo válido en la base para los
 *    registros antiguos, que no se tocan; la API ya no lo acepta en altas.
 */
export class HealthEventsAndVitaminTypes1795248000000 implements MigrationInterface {
  name = 'HealthEventsAndVitaminTypes1795248000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "health_records" ADD "event_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "IDX_health_records_event" ON "health_records" ("event_id") WHERE "event_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "health_records" DROP CONSTRAINT "CHK_health_records_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "health_records" ADD CONSTRAINT "CHK_health_records_type" CHECK ("type" IN (${NEW_TYPES}))`,
    );
  }

  /**
   * Al revertir, los registros nuevos de VITAMINS y MINERALS pasan a
   * VITAMINS_MINERALS (el único tipo que existía antes).
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "health_records" DROP CONSTRAINT "CHK_health_records_type"`,
    );
    await queryRunner.query(
      `UPDATE "health_records" SET "type" = 'VITAMINS_MINERALS' WHERE "type" IN ('VITAMINS', 'MINERALS')`,
    );
    await queryRunner.query(
      `ALTER TABLE "health_records" ADD CONSTRAINT "CHK_health_records_type" CHECK ("type" IN (${OLD_TYPES}))`,
    );
    await queryRunner.query(`DROP INDEX "IDX_health_records_event"`);
    await queryRunner.query(
      `ALTER TABLE "health_records" DROP COLUMN "event_id"`,
    );
  }
}
