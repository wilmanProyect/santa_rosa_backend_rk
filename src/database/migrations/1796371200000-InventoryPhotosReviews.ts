import { MigrationInterface, QueryRunner } from 'typeorm';

const CONDITIONS = `'NEW', 'GOOD', 'FAIR', 'NEEDS_REPAIR', 'IN_REPAIR', 'OUT_OF_SERVICE'`;
const DURABLE = `(category IN ('TOOL', 'EQUIPMENT') OR (category = 'VET_SUPPLY' AND supply_type <> 'CONSUMABLE'))`;

/**
 * Fotos y revisiones del inventario:
 *
 * - `inventory_item_photos`: fotos de cada artículo (opcionales; en
 *   herramientas y equipos se exige una antes de registrar un ingreso), una
 *   principal. Una foto puede ser la de una revisión (`review_id`).
 * - `inventory_items.review_interval_months`: cada cuántos meses se revisa
 *   una herramienta o equipo (null: sin revisión periódica). Las que ya
 *   están quedan en 6 meses.
 * - `inventory_reviews`: cada revisión de un ingreso, con el estado que se
 *   encontró, el responsable y observaciones. Actualiza el estado del ingreso.
 */
export class InventoryPhotosReviews1796371200000 implements MigrationInterface {
  name = 'InventoryPhotosReviews1796371200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD "review_interval_months" smallint`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_review_interval" CHECK ("review_interval_months" IS NULL OR "review_interval_months" BETWEEN 1 AND 60)`,
    );
    await queryRunner.query(
      `UPDATE "inventory_items" SET "review_interval_months" = 6 WHERE ${DURABLE}`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_reviews" (
        "id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "batch_id" uuid NOT NULL,
        "reviewed_on" date NOT NULL,
        "condition" character varying(20) NOT NULL,
        "responsible" character varying(120),
        "notes" character varying(500),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        CONSTRAINT "PK_inventory_reviews" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_reviews_item" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "FK_inventory_reviews_batch" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_inventory_reviews_condition" CHECK ("condition" IN (${CONDITIONS}))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_reviews_batch" ON "inventory_reviews" ("batch_id", "reviewed_on")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_reviews_item" ON "inventory_reviews" ("item_id", "reviewed_on")`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_item_photos" (
        "id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "review_id" uuid,
        "object_key" character varying(300) NOT NULL,
        "thumbnail_key" character varying(300) NOT NULL,
        "original_name" character varying(255) NOT NULL,
        "mime_type" character varying(50) NOT NULL,
        "size_bytes" integer NOT NULL,
        "width" integer NOT NULL,
        "height" integer NOT NULL,
        "checksum_sha256" character(64) NOT NULL,
        "description" character varying(300),
        "is_primary" boolean NOT NULL DEFAULT false,
        "uploaded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "uploaded_by" uuid,
        CONSTRAINT "PK_inventory_item_photos" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_item_photos_item" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "FK_inventory_item_photos_review" FOREIGN KEY ("review_id") REFERENCES "inventory_reviews"("id") ON DELETE SET NULL
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_item_photos_checksum" ON "inventory_item_photos" ("item_id", "checksum_sha256")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_item_photos_primary" ON "inventory_item_photos" ("item_id") WHERE "is_primary"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_item_photos_review" ON "inventory_item_photos" ("review_id") WHERE "review_id" IS NOT NULL`,
    );

    for (const table of ['inventory_reviews', 'inventory_item_photos']) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "inventory_item_photos"`);
    await queryRunner.query(`DROP TABLE "inventory_reviews"`);
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_review_interval"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP COLUMN "review_interval_months"`,
    );
  }
}
