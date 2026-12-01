import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vacunación general: una fecha aproximada para vacunar a todos los animales,
 * que se repite cada N meses (12 por defecto). Se configura en
 * notification_settings y avisa a 30, 7, 1 y 0 días (GENERAL_VACCINATION).
 * El control sanitario por animal sigue igual.
 */
export class GeneralVaccination1795161600000 implements MigrationInterface {
  name = 'GeneralVaccination1795161600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notification_settings" ADD "general_vaccination_date" date`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_settings" ADD "general_vaccination_interval_months" smallint NOT NULL DEFAULT 12`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_settings" ADD CONSTRAINT "CHK_notification_settings_general_vaccination" CHECK ("general_vaccination_interval_months" BETWEEN 1 AND 36)`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN ('BIRTH_UPCOMING', 'WEANING_DUE', 'WEIGHING_DUE', 'HEALTH_DUE', 'GENERAL_VACCINATION'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "type" = 'GENERAL_VACCINATION'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN ('BIRTH_UPCOMING', 'WEANING_DUE', 'WEIGHING_DUE', 'HEALTH_DUE'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_settings" DROP CONSTRAINT "CHK_notification_settings_general_vaccination"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_settings" DROP COLUMN "general_vaccination_interval_months"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_settings" DROP COLUMN "general_vaccination_date"`,
    );
  }
}
