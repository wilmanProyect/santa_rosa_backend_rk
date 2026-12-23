import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Origen de cada tipo de cambio: registrado a mano (`MANUAL`) o traído solo
 * del tipo de cambio oficial del BCB (`BCB`). Los que ya existen son a mano.
 */
export class ExchangeRateSource1795852800000 implements MigrationInterface {
  name = 'ExchangeRateSource1795852800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "exchange_rates"
        ADD COLUMN "source" character varying(10) NOT NULL DEFAULT 'MANUAL',
        ADD CONSTRAINT "CHK_exchange_rates_source" CHECK ("source" IN ('MANUAL', 'BCB'))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "exchange_rates" DROP CONSTRAINT "CHK_exchange_rates_source", DROP COLUMN "source"`,
    );
  }
}
