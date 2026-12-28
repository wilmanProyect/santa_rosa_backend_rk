import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Consumo por corral: un registro con el corral, la fecha, los animales que
 * había y varios productos. Cada producto es un consumo normal del inventario
 * (sale por FEFO y vale lo que costó su lote) ligado al registro por
 * `pen_consumption_id`; así el costo por animal sale de los mismos datos que
 * el reporte de costos.
 *
 * `counted_animals` es lo que contó el sistema en esa fecha (según los
 * movimientos de animales); `animal_count`, lo que se usa para el costo por
 * animal (el conteo o la corrección del usuario).
 */
export class InventoryPenConsumptions1796457600000 implements MigrationInterface {
  name = 'InventoryPenConsumptions1796457600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "inventory_pen_consumptions" (
        "id" uuid NOT NULL,
        "location_id" uuid NOT NULL,
        "date" date NOT NULL,
        "animal_count" integer NOT NULL,
        "counted_animals" integer NOT NULL,
        "notes" character varying(500),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        CONSTRAINT "PK_inventory_pen_consumptions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_inventory_pen_consumptions_location" FOREIGN KEY ("location_id") REFERENCES "locations"("id"),
        CONSTRAINT "CHK_inventory_pen_consumptions_animals" CHECK ("animal_count" > 0 AND "counted_animals" >= 0)
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_pen_consumptions_location" ON "inventory_pen_consumptions" ("location_id", "date")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_pen_consumptions_date" ON "inventory_pen_consumptions" ("date")`,
    );

    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD "pen_consumption_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "FK_inventory_movements_pen_consumption"
         FOREIGN KEY ("pen_consumption_id") REFERENCES "inventory_pen_consumptions"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD CONSTRAINT "CHK_inventory_movements_pen_consumption"
         CHECK ("pen_consumption_id" IS NULL OR ("type" = 'CONSUMPTION' AND "location_id" IS NOT NULL))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_movements_pen_consumption" ON "inventory_movements" ("pen_consumption_id") WHERE "pen_consumption_id" IS NOT NULL`,
    );

    await queryRunner.query(
      `CREATE TRIGGER "TRG_audit_inventory_pen_consumptions"
         AFTER INSERT OR UPDATE OR DELETE ON "inventory_pen_consumptions"
         FOR EACH ROW EXECUTE FUNCTION audit_capture('', '', '')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Los consumos quedan (son salidas reales de stock, con su corral); solo se
    // pierde el agrupamiento en registros.
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "CHK_inventory_movements_pen_consumption"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP CONSTRAINT "FK_inventory_movements_pen_consumption"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP COLUMN "pen_consumption_id"`,
    );
    await queryRunner.query(`DROP TABLE "inventory_pen_consumptions"`);
  }
}
