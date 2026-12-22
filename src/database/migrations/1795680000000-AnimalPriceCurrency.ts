import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Moneda del precio del animal: Bs (BOB) o dólares (USD). Los precios ya
 * cargados quedan en Bs. El equivalente en Bs de un precio en dólares no se
 * guarda: se calcula con el último tipo de cambio registrado.
 */
export class AnimalPriceCurrency1795680000000 implements MigrationInterface {
  name = 'AnimalPriceCurrency1795680000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "animals" ADD "price_currency" varchar(3) NOT NULL DEFAULT 'BOB'`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" ADD CONSTRAINT "CHK_animals_price_currency" CHECK ("price_currency" IN ('BOB', 'USD'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "animals" WHERE "price_currency" = 'USD'`,
    )) as { count: number }[];
    if (count > 0) {
      throw new Error(
        `Hay ${count} animales con precio en dólares: páselos a Bs antes de deshacer esta migración`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE "animals" DROP CONSTRAINT "CHK_animals_price_currency"`,
    );
    await queryRunner.query(
      `ALTER TABLE "animals" DROP COLUMN "price_currency"`,
    );
  }
}
