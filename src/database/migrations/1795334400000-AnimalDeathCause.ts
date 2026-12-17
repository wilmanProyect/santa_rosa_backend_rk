import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Causa de muerte estructurada (DeathCause), para analizar la mortalidad. Solo
 * en animales DEAD; los muertos registrados antes quedan sin causa (el detalle
 * sigue en status_reason). Los cambios quedan en el registro de actividad
 * (trigger de animals).
 */
export class AnimalDeathCause1795334400000 implements MigrationInterface {
  name = 'AnimalDeathCause1795334400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "animals" ADD "death_cause" character varying(30)`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" ADD CONSTRAINT "CHK_animals_death_cause" CHECK ("death_cause" IN ('DISEASE', 'PARASITISM', 'BIRTH_COMPLICATION', 'NEONATAL_WEAKNESS', 'PREDATOR', 'ACCIDENT', 'POISONING', 'OLD_AGE', 'UNKNOWN', 'OTHER'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" ADD CONSTRAINT "CHK_animals_death_cause_status" CHECK ("death_cause" IS NULL OR "status" = 'DEAD')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "animals" DROP CONSTRAINT "CHK_animals_death_cause_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" DROP CONSTRAINT "CHK_animals_death_cause"`,
    );
    await queryRunner.query(`ALTER TABLE "animals" DROP COLUMN "death_cause"`);
  }
}
