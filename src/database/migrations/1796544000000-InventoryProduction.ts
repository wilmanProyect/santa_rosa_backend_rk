import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_TYPES = `'CONSUMPTION', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'LOSS', 'EXPIRED'`;

/**
 * Elaboración (balanceado y otros productos que se hacen mezclando insumos):
 *
 * - `inventory_recipes` y `inventory_recipe_lines`: fórmulas guardadas. Cada
 *   una dice qué producto da y cuánto de cada insumo lleva para una cantidad
 *   base (p. ej. 100 kg); al elaborar se escala.
 * - `inventory_productions`: cada elaboración. Los insumos salen del stock
 *   como movimientos `PRODUCTION` (primero lo que vence antes, al costo de su
 *   compra) y lo obtenido entra como un lote (`output_batch_id`) que vale lo
 *   que costaron los insumos. Lo obtenido se pesa: puede haber merma.
 */
export class InventoryProduction1796544000000 implements MigrationInterface {
  name = 'InventoryProduction1796544000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inventory_recipes" (
        "id" uuid NOT NULL,
        "output_item_id" uuid NOT NULL,
        "name" character varying(120) NOT NULL,
        "base_quantity" numeric(14,3) NOT NULL,
        "notes" character varying(500),
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_inventory_recipes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_recipes_output" FOREIGN KEY ("output_item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "CHK_inventory_recipes_base" CHECK ("base_quantity" > 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_recipes_name" ON "inventory_recipes" (lower("name"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_recipes_output" ON "inventory_recipes" ("output_item_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_recipe_lines" (
        "id" uuid NOT NULL,
        "recipe_id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "quantity" numeric(14,3) NOT NULL,
        "position" smallint NOT NULL,
        CONSTRAINT "PK_inventory_recipe_lines" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_recipe_lines_recipe" FOREIGN KEY ("recipe_id") REFERENCES "inventory_recipes"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_inventory_recipe_lines_item" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "CHK_inventory_recipe_lines_quantity" CHECK ("quantity" > 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_recipe_lines_item" ON "inventory_recipe_lines" ("recipe_id", "item_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "inventory_productions" (
        "id" uuid NOT NULL,
        "recipe_id" uuid,
        "output_item_id" uuid NOT NULL,
        "output_batch_id" uuid NOT NULL,
        "date" date NOT NULL,
        "planned_quantity" numeric(14,3),
        "produced_quantity" numeric(14,3) NOT NULL,
        "input_cost" numeric(14,2) NOT NULL,
        "notes" character varying(500),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_inventory_productions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_productions_recipe" FOREIGN KEY ("recipe_id") REFERENCES "inventory_recipes"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_inventory_productions_output" FOREIGN KEY ("output_item_id") REFERENCES "inventory_items"("id"),
        CONSTRAINT "FK_inventory_productions_batch" FOREIGN KEY ("output_batch_id") REFERENCES "inventory_batches"("id"),
        CONSTRAINT "CHK_inventory_productions_quantities" CHECK (
          "produced_quantity" > 0 AND ("planned_quantity" IS NULL OR "planned_quantity" > 0) AND "input_cost" >= 0)
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_inventory_productions_batch" ON "inventory_productions" ("output_batch_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_productions_date" ON "inventory_productions" ("date")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_productions_output" ON "inventory_productions" ("output_item_id", "date")`,
    );

    // Salida de insumos a una elaboración.
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_type" CHECK ("type" IN (${OLD_TYPES}, 'PRODUCTION'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_reason" CHECK ("type" IN ('CONSUMPTION', 'PRODUCTION') OR "reason" IS NOT NULL)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD "production_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "FK_inventory_movements_production"
         FOREIGN KEY ("production_id") REFERENCES "inventory_productions"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_production"
         CHECK (("type" = 'PRODUCTION') = ("production_id" IS NOT NULL))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_production" ON "inventory_movements" ("production_id") WHERE "production_id" IS NOT NULL`,
    );

    for (const table of [
      'inventory_recipes',
      'inventory_recipe_lines',
      'inventory_productions',
    ]) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // El stock queda igual: la salida de insumos pasa a ajuste en contra con su
    // motivo y lo elaborado queda como un lote más.
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_production"`,
    );
    await queryRunner.query(
      `UPDATE "inventory_movements" SET "type" = 'ADJUSTMENT_OUT', "reason" = 'Salida a elaboración'
        WHERE "type" = 'PRODUCTION'`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "FK_inventory_movements_production"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP COLUMN "production_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_reason" CHECK ("type" = 'CONSUMPTION' OR "reason" IS NOT NULL)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_type" CHECK ("type" IN (${OLD_TYPES}))`,
    );
    await queryRunner.query(
      `UPDATE "inventory_batches" b SET "supplier" = 'Elaboración propia'
         FROM "inventory_productions" p WHERE p.output_batch_id = b.id AND b.supplier IS NULL`,
    );
    await queryRunner.query(`DROP TABLE "inventory_productions"`);
    await queryRunner.query(`DROP TABLE "inventory_recipe_lines"`);
    await queryRunner.query(`DROP TABLE "inventory_recipes"`);
  }
}
