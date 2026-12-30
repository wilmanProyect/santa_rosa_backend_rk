import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_CATEGORIES = `'FEED', 'MEDICINE', 'VET_SUPPLY', 'TOOL', 'EQUIPMENT'`;
const OLD_UNITS = `'KG', 'G', 'L', 'ML', 'M', 'UNIT', 'DOSE', 'TABLET', 'BAG', 'BALE'`;
const MASS_MEASURES = `'QUINTAL', 'ARROBA', 'POUND', 'TON'`;
const OLD_METHODS = `'CASH', 'TRANSFER', 'QR', 'CHECK', 'OTHER'`;

/**
 * Pagos en especie:
 *  - forma de pago `IN_KIND`: el cliente paga con productos (soya, sorgo,
 *    silo, balanceado...), terrenos u otros bienes; cada bien entra al
 *    inventario como un lote ligado al pago (`inventory_batches.sale_payment_id`)
 *    y sale de él si el pago se anula;
 *  - rubro `OTHER` (Otros bienes: terrenos, vehículos, maquinaria) y unidad
 *    `HA` (hectáreas).
 * La fecha prevista de pago de una venta al contado (`sales.due_on`) ya existe:
 * desde ahora se puede indicar, sin ser obligatoria.
 */
export class SalesInKindPayments1796803200000 implements MigrationInterface {
  name = 'SalesInKindPayments1796803200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_category" CHECK ("category" IN (${OLD_CATEGORIES}, 'OTHER'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_unit"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_unit" CHECK ("unit" IN (${OLD_UNITS}, 'HA'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP CONSTRAINT "CHK_inventory_batches_purchase_unit"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD CONSTRAINT "CHK_inventory_batches_purchase_unit" CHECK ("purchase_unit" IN (${OLD_UNITS}, 'HA', ${MASS_MEASURES}))`,
    );

    await queryRunner.query(
      `ALTER TABLE "sale_payments" DROP CONSTRAINT "CHK_sale_payments_method"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sale_payments" ADD CONSTRAINT "CHK_sale_payments_method" CHECK (
         "method" IN (${OLD_METHODS}, 'IN_KIND') AND ("method" <> 'IN_KIND' OR "kind" = 'PAYMENT'))`,
    );

    // Lo entregado queda escrito en el pago (recibo e historial), aunque se anule.
    await queryRunner.query(`ALTER TABLE "sale_payments" ADD "goods" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "sale_payments" ADD CONSTRAINT "CHK_sale_payments_goods" CHECK (("method" = 'IN_KIND') = ("goods" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD "sale_payment_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD CONSTRAINT "FK_inventory_batches_sale_payment"
         FOREIGN KEY ("sale_payment_id") REFERENCES "sale_payments"("id") ON DELETE RESTRICT`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_batches_sale_payment" ON "inventory_batches" ("sale_payment_id") WHERE "sale_payment_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ used }] = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM sale_payments WHERE method = 'IN_KIND')
          OR EXISTS (SELECT 1 FROM inventory_items WHERE category = 'OTHER' OR unit = 'HA')
          OR EXISTS (SELECT 1 FROM inventory_batches WHERE purchase_unit = 'HA')
          AS used`)) as { used: boolean }[];
    if (used) {
      throw new Error(
        'Hay pagos en especie, otros bienes o artículos en hectáreas: no se puede deshacer esta migración sin perderlos',
      );
    }
    await queryRunner.query(`DROP INDEX "IDX_inventory_batches_sale_payment"`);
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP CONSTRAINT "FK_inventory_batches_sale_payment", DROP COLUMN "sale_payment_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sale_payments" DROP CONSTRAINT "CHK_sale_payments_goods", DROP COLUMN "goods"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sale_payments" DROP CONSTRAINT "CHK_sale_payments_method"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sale_payments" ADD CONSTRAINT "CHK_sale_payments_method" CHECK ("method" IN (${OLD_METHODS}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP CONSTRAINT "CHK_inventory_batches_purchase_unit"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD CONSTRAINT "CHK_inventory_batches_purchase_unit" CHECK ("purchase_unit" IN (${OLD_UNITS}, ${MASS_MEASURES}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_unit"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_unit" CHECK ("unit" IN (${OLD_UNITS}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_category" CHECK ("category" IN (${OLD_CATEGORIES}))`,
    );
  }
}
