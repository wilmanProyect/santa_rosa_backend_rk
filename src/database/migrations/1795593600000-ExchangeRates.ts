import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tipo de cambio diario del dólar y precios en dólares en la comercialización.
 *
 * - Una oferta y una venta tienen una moneda. La venta guarda el tipo de cambio
 *   de su fecha: corregirlo después no cambia lo ya vendido.
 * - Un pago en una moneda distinta a la de la venta guarda su tipo de cambio y
 *   el monto que descuenta del saldo (`applied_amount`).
 *
 * Todo lo que ya existe está en bolivianos y queda igual.
 */
export class ExchangeRates1795593600000 implements MigrationInterface {
  name = 'ExchangeRates1795593600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "exchange_rates" (
        "id" uuid NOT NULL,
        "date" date NOT NULL,
        "rate" numeric(10,4) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_exchange_rates" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_exchange_rates_date" UNIQUE ("date"),
        CONSTRAINT "CHK_exchange_rates_rate" CHECK ("rate" > 0)
      )`);
    await queryRunner.query(
      `CREATE TRIGGER "TRG_audit_exchange_rates"
         AFTER INSERT OR UPDATE OR DELETE ON "exchange_rates"
         FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
    );

    await queryRunner.query(`
      ALTER TABLE "sale_offers"
        ADD COLUMN "currency" character varying(3) NOT NULL DEFAULT 'BOB',
        ADD CONSTRAINT "CHK_sale_offers_currency" CHECK ("currency" IN ('BOB', 'USD'))`);
    await queryRunner.query(`
      ALTER TABLE "sales"
        ADD COLUMN "currency" character varying(3) NOT NULL DEFAULT 'BOB',
        ADD COLUMN "exchange_rate" numeric(10,4),
        ADD CONSTRAINT "CHK_sales_currency" CHECK (
          "currency" IN ('BOB', 'USD')
          AND ("exchange_rate" IS NULL OR "exchange_rate" > 0)
          AND ("currency" = 'BOB' OR "exchange_rate" IS NOT NULL))`);
    await queryRunner.query(`
      ALTER TABLE "sale_payments"
        ADD COLUMN "currency" character varying(3) NOT NULL DEFAULT 'BOB',
        ADD COLUMN "exchange_rate" numeric(10,4),
        ADD COLUMN "applied_amount" numeric(12,2),
        ADD CONSTRAINT "CHK_sale_payments_currency" CHECK (
          "currency" IN ('BOB', 'USD')
          AND ("exchange_rate" IS NULL) = ("applied_amount" IS NULL)
          AND ("exchange_rate" IS NULL OR ("exchange_rate" > 0 AND "applied_amount" > 0)))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Sin la columna de moneda, 1.000 dólares pasarían a leerse como Bs 1.000.
    const [{ usd }] = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM "sale_offers" WHERE "currency" <> 'BOB')
          OR EXISTS (SELECT 1 FROM "sales" WHERE "currency" <> 'BOB')
          OR EXISTS (SELECT 1 FROM "sale_payments" WHERE "currency" <> 'BOB') AS usd`)) as {
      usd: boolean;
    }[];
    if (usd) {
      throw new Error(
        'Hay ofertas, ventas o pagos en dólares: no se puede revertir sin perder su moneda',
      );
    }
    await queryRunner.query(
      `ALTER TABLE "sale_payments" DROP CONSTRAINT "CHK_sale_payments_currency", DROP COLUMN "applied_amount", DROP COLUMN "exchange_rate", DROP COLUMN "currency"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales" DROP CONSTRAINT "CHK_sales_currency", DROP COLUMN "exchange_rate", DROP COLUMN "currency"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sale_offers" DROP CONSTRAINT "CHK_sale_offers_currency", DROP COLUMN "currency"`,
    );
    await queryRunner.query(`DROP TABLE "exchange_rates"`);
  }
}
