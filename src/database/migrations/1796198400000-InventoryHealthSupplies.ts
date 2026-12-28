import { MigrationInterface, QueryRunner } from 'typeorm';

const PRODUCT_CATEGORIES = `'VACCINE', 'INTERNAL_ANTIPARASITIC', 'EXTERNAL_ANTIPARASITIC', 'ANTIBIOTIC', 'ANTI_INFLAMMATORY', 'VITAMIN_MINERAL', 'DISINFECTANT'`;

/**
 * Inventario de sanidad separado en dos rubros:
 *
 * - Medicamentos veterinarios (`MEDICINE`): sus datos (tipo, categoría,
 *   principio activo, dosis, retiro) están en su producto del catálogo
 *   veterinario. El catálogo suma el tipo de medicamento (`dosage_form`:
 *   inyectable, oral, pour-on...) y las categorías hormonal y cicatrizante.
 * - Insumos veterinarios (`VET_SUPPLY`), con su tipo (`supply_type`): equipo,
 *   instrumental, accesorio o consumible (bisturí, jeringas, guantes). Solo
 *   los consumibles se consumen y pueden vencer.
 */
export class InventoryHealthSupplies1796198400000 implements MigrationInterface {
  name = 'InventoryHealthSupplies1796198400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" ADD "dosage_form" character varying(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" ADD CONSTRAINT "CHK_veterinary_products_dosage_form" CHECK ("dosage_form" IN ('INJECTABLE', 'ORAL_LIQUID', 'TABLET', 'POWDER', 'POUR_ON', 'SPRAY', 'OINTMENT', 'BATH', 'INTRAMAMMARY', 'DEVICE', 'OTHER'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" DROP CONSTRAINT "CHK_veterinary_products_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" ADD CONSTRAINT "CHK_veterinary_products_category" CHECK ("category" IN (${PRODUCT_CATEGORIES}, 'HORMONAL', 'WOUND_CARE', 'OTHER'))`,
    );

    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD "supply_type" character varying(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_category" CHECK ("category" IN ('FEED', 'MEDICINE', 'VET_SUPPLY', 'TOOL', 'EQUIPMENT'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_supply_type" CHECK (
        ("category" = 'VET_SUPPLY') = ("supply_type" IS NOT NULL)
        AND ("supply_type" IS NULL OR "supply_type" IN ('EQUIPMENT', 'INSTRUMENT', 'ACCESSORY', 'CONSUMABLE')))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_supply_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP CONSTRAINT "CHK_inventory_items_category"`,
    );
    // Antes, los insumos veterinarios iban con los medicamentos.
    await queryRunner.query(
      `UPDATE "inventory_items" SET "category" = 'MEDICINE' WHERE "category" = 'VET_SUPPLY'`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" ADD CONSTRAINT "CHK_inventory_items_category" CHECK ("category" IN ('FEED', 'MEDICINE', 'TOOL', 'EQUIPMENT'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_items" DROP COLUMN "supply_type"`,
    );

    await queryRunner.query(
      `ALTER TABLE "veterinary_products" DROP CONSTRAINT "CHK_veterinary_products_category"`,
    );
    await queryRunner.query(
      `UPDATE "veterinary_products" SET "category" = 'OTHER' WHERE "category" IN ('HORMONAL', 'WOUND_CARE')`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" ADD CONSTRAINT "CHK_veterinary_products_category" CHECK ("category" IN (${PRODUCT_CATEGORIES}, 'OTHER'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" DROP CONSTRAINT "CHK_veterinary_products_dosage_form"`,
    );
    await queryRunner.query(
      `ALTER TABLE "veterinary_products" DROP COLUMN "dosage_form"`,
    );
  }
}
