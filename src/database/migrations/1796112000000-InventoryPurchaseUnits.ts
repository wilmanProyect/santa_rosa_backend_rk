import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Compras del inventario por monto total, en otras medidas y con comprobante.
 *
 * - Cada compra guarda lo que se escribió: cantidad y medida de compra
 *   (quintal, arroba, libra, tonelada, bolsa o fardo con sus kg...) y el monto
 *   total pagado. `quantity` sigue siendo lo que entra al stock, en la unidad
 *   del artículo, y el costo unitario se calcula del total (con 8 decimales).
 * - `total_cost`: el total en Bs (en dólares, con el tipo de cambio del día).
 * - Comprobante opcional (`inventory_purchase_proofs`): se sube primero y se
 *   indica su id al registrar la compra.
 * - Los alimentos pasan a kg: los que estaban en otra unidad y no tienen
 *   compras se convierten (los g a kg; en otra unidad el stock mínimo se borra).
 */
export class InventoryPurchaseUnits1796112000000 implements MigrationInterface {
  name = 'InventoryPurchaseUnits1796112000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inventory_purchase_proofs" (
        "id" uuid NOT NULL,
        "file_key" character varying(300) NOT NULL,
        "file_name" character varying(255) NOT NULL,
        "mime_type" character varying(100) NOT NULL,
        "size_bytes" integer NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        CONSTRAINT "PK_inventory_purchase_proofs" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_inventory_purchase_proofs_size" CHECK ("size_bytes" > 0)
      )`);

    await queryRunner.query(`
      ALTER TABLE "inventory_batches"
        ALTER COLUMN "unit_price" TYPE numeric(18,8),
        ALTER COLUMN "unit_cost" TYPE numeric(18,8),
        ADD "purchase_unit" character varying(10),
        ADD "purchase_quantity" numeric(14,3),
        ADD "kg_per_unit" numeric(10,3),
        ADD "total_price" numeric(14,2),
        ADD "total_cost" numeric(14,2),
        ADD "proof_id" uuid`);
    await queryRunner.query(`
      UPDATE "inventory_batches" b
         SET "purchase_unit" = i.unit,
             "purchase_quantity" = b.quantity,
             "total_price" = ROUND(b.quantity * b.unit_price, 2),
             "total_cost" = ROUND(b.quantity * b.unit_cost, 2)
        FROM "inventory_items" i WHERE i.id = b.item_id`);
    await queryRunner.query(`
      ALTER TABLE "inventory_batches"
        ALTER COLUMN "purchase_unit" SET NOT NULL,
        ALTER COLUMN "purchase_quantity" SET NOT NULL,
        ALTER COLUMN "total_price" SET NOT NULL,
        ALTER COLUMN "total_cost" SET NOT NULL,
        ADD CONSTRAINT "CHK_inventory_batches_purchase_unit" CHECK ("purchase_unit" IN (
          'KG', 'G', 'L', 'ML', 'M', 'UNIT', 'DOSE', 'TABLET', 'BAG', 'BALE',
          'QUINTAL', 'ARROBA', 'POUND', 'TON')),
        ADD CONSTRAINT "CHK_inventory_batches_purchase" CHECK (
          "purchase_quantity" > 0 AND ("kg_per_unit" IS NULL OR "kg_per_unit" > 0)
          AND "total_price" >= 0 AND "total_cost" >= 0),
        ADD CONSTRAINT "FK_inventory_batches_proof" FOREIGN KEY ("proof_id")
          REFERENCES "inventory_purchase_proofs"("id")`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_batches_proof" ON "inventory_batches" ("proof_id") WHERE "proof_id" IS NOT NULL`,
    );

    await queryRunner.query(`
      UPDATE "inventory_items" i
         SET "min_stock" = CASE WHEN i.unit = 'G' THEN ROUND(i.min_stock / 1000, 3) END,
             "unit" = 'KG', "updated_at" = now()
       WHERE i.category = 'FEED' AND i.unit <> 'KG'
         AND NOT EXISTS (SELECT 1 FROM "inventory_batches" b WHERE b.item_id = i.id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_inventory_batches_proof"`);
    await queryRunner.query(`
      ALTER TABLE "inventory_batches"
        DROP CONSTRAINT "FK_inventory_batches_proof",
        DROP CONSTRAINT "CHK_inventory_batches_purchase",
        DROP CONSTRAINT "CHK_inventory_batches_purchase_unit",
        DROP COLUMN "proof_id",
        DROP COLUMN "total_cost",
        DROP COLUMN "total_price",
        DROP COLUMN "kg_per_unit",
        DROP COLUMN "purchase_quantity",
        DROP COLUMN "purchase_unit",
        ALTER COLUMN "unit_cost" TYPE numeric(14,4),
        ALTER COLUMN "unit_price" TYPE numeric(14,4)`);
    await queryRunner.query(`DROP TABLE "inventory_purchase_proofs"`);
  }
}
