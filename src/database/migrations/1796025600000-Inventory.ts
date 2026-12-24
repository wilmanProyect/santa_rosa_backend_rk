import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Inventario de alimentos, medicamentos, herramientas y equipos, con su costo.
 *
 * - `inventory_items`: el artículo (rubro, unidad, stock mínimo). Un
 *   medicamento puede enlazarse con el catálogo de productos veterinarios.
 * - `inventory_batches`: cada compra es un lote, con su cantidad, vencimiento
 *   y costo unitario en Bs (si se compró en dólares, también el precio y el
 *   tipo de cambio de ese día).
 * - `inventory_movements`: consumos, ajustes y bajas, siempre sobre un lote,
 *   así el costo de cada salida es el de su compra. Una salida repartida entre
 *   varios lotes comparte `operation_id`.
 *
 * El stock y su valor nunca se guardan: se calculan de los lotes y movimientos.
 */
export class Inventory1796025600000 implements MigrationInterface {
  name = 'Inventory1796025600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inventory_items" (
        "id" uuid NOT NULL,
        "category" character varying(20) NOT NULL,
        "name" character varying(150) NOT NULL,
        "unit" character varying(10) NOT NULL,
        "description" character varying(300),
        "veterinary_product_id" uuid,
        "min_stock" numeric(14,3),
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "deleted_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_inventory_items" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_items_product" FOREIGN KEY ("veterinary_product_id")
          REFERENCES "veterinary_products"("id"),
        CONSTRAINT "CHK_inventory_items_category" CHECK ("category" IN ('FEED', 'MEDICINE', 'TOOL', 'EQUIPMENT')),
        CONSTRAINT "CHK_inventory_items_unit" CHECK ("unit" IN ('KG', 'G', 'L', 'ML', 'M', 'UNIT', 'DOSE', 'TABLET', 'BAG', 'BALE')),
        CONSTRAINT "CHK_inventory_items_min_stock" CHECK ("min_stock" IS NULL OR "min_stock" >= 0),
        CONSTRAINT "CHK_inventory_items_product" CHECK ("veterinary_product_id" IS NULL OR "category" = 'MEDICINE')
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_items_name" ON "inventory_items" ("category", lower("name")) WHERE "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_items_product" ON "inventory_items" ("veterinary_product_id") WHERE "deleted_at" IS NULL AND "veterinary_product_id" IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_batches" (
        "id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "received_on" date NOT NULL,
        "batch_number" character varying(60),
        "expires_on" date,
        "quantity" numeric(14,3) NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'BOB',
        "exchange_rate" numeric(10,4),
        "unit_price" numeric(14,4) NOT NULL,
        "unit_cost" numeric(14,4) NOT NULL,
        "supplier" character varying(150),
        "document_number" character varying(60),
        "notes" character varying(500),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_inventory_batches" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_batches_item" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "CHK_inventory_batches_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "CHK_inventory_batches_cost" CHECK ("unit_price" >= 0 AND "unit_cost" >= 0),
        CONSTRAINT "CHK_inventory_batches_expiry" CHECK ("expires_on" IS NULL OR "expires_on" > "received_on"),
        CONSTRAINT "CHK_inventory_batches_currency" CHECK (
          "currency" IN ('BOB', 'USD')
          AND ("exchange_rate" IS NULL OR "exchange_rate" > 0)
          AND (("currency" = 'BOB') = ("exchange_rate" IS NULL)))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_batches_item" ON "inventory_batches" ("item_id", "received_on")`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_movements" (
        "id" uuid NOT NULL,
        "operation_id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "batch_id" uuid NOT NULL,
        "type" character varying(20) NOT NULL,
        "quantity" numeric(14,3) NOT NULL,
        "date" date NOT NULL,
        "reason" character varying(300),
        "notes" character varying(500),
        "location_id" uuid,
        "group_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_inventory_movements" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_movements_item" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "FK_inventory_movements_batch" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id"),
        CONSTRAINT "FK_inventory_movements_location" FOREIGN KEY ("location_id") REFERENCES "locations"("id"),
        CONSTRAINT "FK_inventory_movements_group" FOREIGN KEY ("group_id") REFERENCES "animal_groups"("id"),
        CONSTRAINT "CHK_inventory_movements_type" CHECK ("type" IN ('CONSUMPTION', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'LOSS', 'EXPIRED')),
        CONSTRAINT "CHK_inventory_movements_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "CHK_inventory_movements_reason" CHECK ("type" = 'CONSUMPTION' OR "reason" IS NOT NULL),
        CONSTRAINT "CHK_inventory_movements_destination" CHECK (
          "type" = 'CONSUMPTION' OR ("location_id" IS NULL AND "group_id" IS NULL))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_item" ON "inventory_movements" ("item_id", "date")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_batch" ON "inventory_movements" ("batch_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_operation" ON "inventory_movements" ("operation_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_date" ON "inventory_movements" ("date")`,
    );

    for (const table of [
      'inventory_items',
      'inventory_batches',
      'inventory_movements',
    ]) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "inventory_movements"`);
    await queryRunner.query(`DROP TABLE "inventory_batches"`);
    await queryRunner.query(`DROP TABLE "inventory_items"`);
  }
}
