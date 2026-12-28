import { MigrationInterface, QueryRunner } from 'typeorm';

const CONDITIONS = `'NEW', 'GOOD', 'FAIR', 'NEEDS_REPAIR', 'IN_REPAIR', 'OUT_OF_SERVICE'`;

/**
 * Herramientas y equipos con más datos:
 *
 * - `inventory_items.purpose`: para qué se utiliza.
 * - `inventory_batches.condition` y `responsible`: estado (nuevo, bueno,
 *   regular, necesita reparación, en reparación, fuera de servicio) y quién
 *   la tiene a cargo, por ingreso. Solo en lo que no se consume:
 *   herramientas, equipos e insumos veterinarios no consumibles. Los ingresos
 *   que ya estaban quedan en "bueno".
 */
export class InventoryAssetCustody1796284800000 implements MigrationInterface {
  name = 'InventoryAssetCustody1796284800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD "purpose" character varying(300)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD "condition" character varying(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD "responsible" character varying(120)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" ADD CONSTRAINT "CHK_inventory_batches_condition" CHECK ("condition" IS NULL OR "condition" IN (${CONDITIONS}))`,
    );
    await queryRunner.query(`
      UPDATE "inventory_batches" b SET "condition" = 'GOOD'
        FROM "inventory_items" i
       WHERE i.id = b.item_id
         AND (i.category IN ('TOOL', 'EQUIPMENT')
              OR (i.category = 'VET_SUPPLY' AND i.supply_type <> 'CONSUMABLE'))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP CONSTRAINT "CHK_inventory_batches_condition"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP COLUMN "responsible"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_batches" DROP COLUMN "condition"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP COLUMN "purpose"`,
    );
  }
}
