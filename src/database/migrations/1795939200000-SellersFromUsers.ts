import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vendedores a partir de los usuarios:
 *  - el vendedor ya no tiene comisión propia: la comisión se fija en la oferta
 *    (por animal o por lote) o al vender; si no hay ninguna, 10 %. Las ventas
 *    hechas conservan la suya (sales.commission_*, sale_lines.commission_*);
 *  - el nombre ya no es único: dos usuarios pueden llamarse igual (el vínculo
 *    con el usuario sigue siendo único);
 *  - los usuarios de los vendedores activos reciben el rol Vendedor.
 */
export class SellersFromUsers1795939200000 implements MigrationInterface {
  name = 'SellersFromUsers1795939200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "sellers"
        DROP CONSTRAINT "CHK_sellers_commission",
        DROP COLUMN "commission_type",
        DROP COLUMN "commission_value"`);
    await queryRunner.query(`DROP INDEX "UQ_sellers_name"`);
    await queryRunner.query(`
      INSERT INTO user_roles (user_id, role_id)
      SELECT s.user_id, r.id
        FROM sellers s
        JOIN roles r ON lower(r.name) = 'vendedor' AND r.deleted_at IS NULL
       WHERE s.user_id IS NOT NULL AND s.is_active AND s.deleted_at IS NULL
      ON CONFLICT DO NOTHING`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Los roles asignados quedan. La comisión vuelve con el 10 % por defecto.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sellers_name" ON "sellers" (lower("name")) WHERE "deleted_at" IS NULL`,
    );
    await queryRunner.query(`
      ALTER TABLE "sellers"
        ADD "commission_type" character varying(10) NOT NULL DEFAULT 'PERCENT',
        ADD "commission_value" numeric(12,2) NOT NULL DEFAULT 10,
        ADD CONSTRAINT "CHK_sellers_commission" CHECK (
          "commission_type" IN ('PERCENT', 'FIXED') AND "commission_value" >= 0
          AND ("commission_type" <> 'PERCENT' OR "commission_value" <= 100))`);
  }
}
