import { randomUUID } from 'crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';

const AUDIT_COLUMNS = `
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid`;

/** Permisos nuevos (el seeder les pone la descripción definitiva). */
const NEW_PERMISSIONS: [string, string][] = [
  ['sales:read-all', 'Ver las ventas de todos los vendedores'],
  ['sales:override', 'Modificar y anular ventas y pagos fuera de plazo'],
  ['sales:return', 'Registrar devoluciones de animales vendidos'],
];

/** Tipos y destinos de notificación vigentes antes de esta migración. */
const OLD_NOTIFICATION_TYPES = `'BIRTH_UPCOMING', 'WEANING_DUE', 'WEIGHING_DUE', 'HEALTH_DUE', 'GENERAL_VACCINATION', 'QUARANTINE_DONE'`;
const OLD_NOTIFICATION_TARGETS = `'BREEDING_SERVICE', 'CONTROLS', 'LOCATION', 'ANIMAL_GROUP'`;

/** Lo que recibe el rol Vendedor (el Administrador puede cambiarlo). */
const SELLER_ROLE_PERMISSIONS = [
  'animals:read',
  'animals:read-price',
  'sales:read',
  'customers:manage',
  'sales:create',
  'sales:cancel',
  'sales:collect',
  'sales:return',
];

/**
 * Comercialización, parte 2:
 *  - vendedores con usuario propio (sellers.user_id) y el rol Vendedor;
 *  - comisión por animal (sale_lines.commission_*);
 *  - comprobantes de pago (payment_proofs), descuento en el pago y
 *    devoluciones de dinero (sale_payments.kind = 'REFUND');
 *  - plan de pagos de las ventas a crédito (sale_installments), con interés y
 *    recargo por mora;
 *  - plazo de devolución con multa y devoluciones (sale_returns).
 */
export class SalesCreditReturns1795766400000 implements MigrationInterface {
  name = 'SalesCreditReturns1795766400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Vendedor con usuario
    await queryRunner.query(`ALTER TABLE "sellers" ADD "user_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "sellers" ADD CONSTRAINT "FK_sellers_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sellers_user" ON "sellers" ("user_id") WHERE "deleted_at" IS NULL AND "user_id" IS NOT NULL`,
    );

    // Condiciones de la venta
    await queryRunner.query(`
      ALTER TABLE "sales"
        ADD "is_credit" boolean NOT NULL DEFAULT false,
        ADD "interest_percent" numeric(5,2),
        ADD "interest_amount" numeric(12,2) NOT NULL DEFAULT 0,
        ADD "late_fee_percent" numeric(5,2),
        ADD "return_days" integer,
        ADD "return_penalty_percent" numeric(5,2),
        ADD CONSTRAINT "CHK_sales_credit" CHECK (
          ("is_credit" OR ("interest_percent" IS NULL AND "late_fee_percent" IS NULL AND "interest_amount" = 0))
          AND COALESCE("interest_percent", 0) BETWEEN 0 AND 100
          AND COALESCE("late_fee_percent", 0) BETWEEN 0 AND 100
          AND "interest_amount" >= 0
          AND (NOT "is_credit" OR "exchange_rate" IS NOT NULL)),
        ADD CONSTRAINT "CHK_sales_return_terms" CHECK (
          ("return_days" IS NULL) = ("return_penalty_percent" IS NULL)
          AND COALESCE("return_days", 1) BETWEEN 1 AND 365
          AND COALESCE("return_penalty_percent", 0) BETWEEN 0 AND 100)`);

    // Devoluciones
    await queryRunner.query(`
      CREATE TABLE "sale_returns" (
        "id" uuid NOT NULL,
        "sale_id" uuid NOT NULL,
        "returned_on" date NOT NULL,
        "reason" character varying(1000) NOT NULL,
        "penalty_percent" numeric(5,2) NOT NULL,
        "credit_amount" numeric(12,2) NOT NULL,
        "penalty_amount" numeric(12,2) NOT NULL,
        "damages_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "damages_detail" character varying(500),${AUDIT_COLUMNS},
        CONSTRAINT "PK_sale_returns" PRIMARY KEY ("id"),
        CONSTRAINT "FK_sale_returns_sale" FOREIGN KEY ("sale_id")
          REFERENCES "sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_sale_returns_amounts" CHECK (
          "credit_amount" > 0 AND "penalty_amount" >= 0 AND "damages_amount" >= 0
          AND "penalty_percent" BETWEEN 0 AND 100)
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_sale_returns_sale" ON "sale_returns" ("sale_id")`,
    );

    // Comisión por animal y devolución
    await queryRunner.query(`
      ALTER TABLE "sale_lines"
        ADD "commission_type" character varying(10),
        ADD "commission_value" numeric(12,2),
        ADD "commission_amount" numeric(12,2),
        ADD "return_id" uuid,
        ADD CONSTRAINT "FK_sale_lines_return" FOREIGN KEY ("return_id")
          REFERENCES "sale_returns"("id") ON DELETE RESTRICT,
        ADD CONSTRAINT "CHK_sale_lines_commission" CHECK (
          num_nonnulls("commission_type", "commission_value", "commission_amount") IN (0, 3)
          AND ("commission_type" IS NULL OR "commission_type" IN ('PERCENT', 'FIXED'))
          AND COALESCE("commission_value", 0) >= 0 AND COALESCE("commission_amount", 0) >= 0),
        ADD CONSTRAINT "CHK_sale_lines_return" CHECK ("return_id" IS NULL OR NOT "is_active")`);
    // Ventas anteriores: la comisión de la venta se reparte entre sus animales.
    await queryRunner.query(`
      UPDATE sale_lines l
         SET commission_type = s.commission_type, commission_value = s.commission_value,
             commission_amount = round(s.commission_amount * l.price / t.subtotal, 2)
        FROM sales s
        JOIN (SELECT sale_id, SUM(price) AS subtotal FROM sale_lines GROUP BY sale_id) t ON t.sale_id = s.id
       WHERE l.sale_id = s.id AND s.commission_type IS NOT NULL`);
    // Los centavos del redondeo van al animal de mayor precio: la suma cuadra.
    await queryRunner.query(`
      UPDATE sale_lines l
         SET commission_amount = l.commission_amount + d.diff
        FROM (SELECT s.id AS sale_id, s.commission_amount - SUM(x.commission_amount) AS diff,
                     (SELECT y.id FROM sale_lines y WHERE y.sale_id = s.id
                       ORDER BY y.price DESC, y.id LIMIT 1) AS line_id
                FROM sales s JOIN sale_lines x ON x.sale_id = s.id
               WHERE s.commission_type IS NOT NULL
               GROUP BY s.id, s.commission_amount) d
       WHERE l.id = d.line_id AND d.diff <> 0`);

    // Comisión del animal (o del lote) en oferta: vale para su venta.
    await queryRunner.query(`
      ALTER TABLE "sale_offers"
        ADD "commission_type" character varying(10),
        ADD "commission_value" numeric(12,2),
        ADD CONSTRAINT "CHK_sale_offers_commission" CHECK (
          ("commission_type" IS NULL) = ("commission_value" IS NULL)
          AND ("commission_type" IS NULL OR "commission_type" IN ('PERCENT', 'FIXED'))
          AND COALESCE("commission_value", 0) >= 0
          AND ("commission_type" IS DISTINCT FROM 'PERCENT' OR "commission_value" <= 100))`);

    // Comprobantes
    await queryRunner.query(`
      CREATE TABLE "payment_proofs" (
        "id" uuid NOT NULL,
        "file_key" character varying(300) NOT NULL,
        "file_name" character varying(255) NOT NULL,
        "mime_type" character varying(100) NOT NULL,
        "size_bytes" integer NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        CONSTRAINT "PK_payment_proofs" PRIMARY KEY ("id")
      )`);

    // Pagos: descuento, comprobante y devoluciones de dinero
    await queryRunner.query(`
      ALTER TABLE "sale_payments"
        ADD "kind" character varying(10) NOT NULL DEFAULT 'PAYMENT',
        ADD "discount" numeric(12,2) NOT NULL DEFAULT 0,
        ADD "proof_id" uuid,
        ADD CONSTRAINT "FK_sale_payments_proof" FOREIGN KEY ("proof_id")
          REFERENCES "payment_proofs"("id") ON DELETE RESTRICT,
        ADD CONSTRAINT "UQ_sale_payments_proof" UNIQUE ("proof_id"),
        ADD CONSTRAINT "CHK_sale_payments_kind" CHECK (
          "kind" IN ('PAYMENT', 'REFUND') AND "discount" >= 0
          AND ("kind" = 'PAYMENT' OR "discount" = 0))`);

    // Plan de pagos: la cuota 0 es el pago inicial.
    await queryRunner.query(`
      CREATE TABLE "sale_installments" (
        "id" uuid NOT NULL,
        "sale_id" uuid NOT NULL,
        "number" integer NOT NULL,
        "due_on" date NOT NULL,
        "amount" numeric(12,2) NOT NULL,
        "late_fee" numeric(12,2) NOT NULL DEFAULT 0,
        "late_fee_applied_on" date,${AUDIT_COLUMNS},
        CONSTRAINT "PK_sale_installments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_sale_installments_sale" FOREIGN KEY ("sale_id")
          REFERENCES "sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_sale_installments_number" UNIQUE ("sale_id", "number"),
        CONSTRAINT "CHK_sale_installments_amounts" CHECK (
          "number" >= 0 AND "amount" >= 0 AND "late_fee" >= 0
          AND ("late_fee" = 0 OR "late_fee_applied_on" IS NOT NULL))
      )`);

    for (const [table, animalCols] of [
      ['sale_returns', ''],
      ['sale_installments', ''],
      ['payment_proofs', ''],
    ]) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('${animalCols}', '', '')`,
      );
    }

    // Aviso de cuotas por vencer o vencidas (lleva a la venta).
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${OLD_NOTIFICATION_TYPES}, 'INSTALLMENT_DUE'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${OLD_NOTIFICATION_TARGETS}, 'SALE'))`,
    );

    // Permisos nuevos y rol Vendedor (solo si no existe uno con ese nombre).
    for (const [code, description] of NEW_PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO permissions (id, code, module, description)
         VALUES ($1, $2, 'Comercialización', $3) ON CONFLICT (code) DO NOTHING`,
        [randomUUID(), code, description],
      );
    }
    const existing = (await queryRunner.query(
      `SELECT 1 FROM roles WHERE lower(name) = 'vendedor' AND deleted_at IS NULL`,
    )) as unknown[];
    if (existing.length === 0) {
      const roleId = randomUUID();
      await queryRunner.query(
        `INSERT INTO roles (id, name, description) VALUES ($1, 'Vendedor', $2)`,
        [
          roleId,
          'Vende con su propio usuario: ve sus ventas, cobra y registra devoluciones',
        ],
      );
      await queryRunner.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, id FROM permissions WHERE code = ANY($2::text[])`,
        [roleId, SELLER_ROLE_PERMISSIONS],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ used }] = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM sale_returns)
          OR EXISTS (SELECT 1 FROM sale_installments)
          OR EXISTS (SELECT 1 FROM payment_proofs)
          OR EXISTS (SELECT 1 FROM sale_payments WHERE kind <> 'PAYMENT' OR discount > 0 OR proof_id IS NOT NULL)
          AS used`)) as { used: boolean }[];
    if (used) {
      throw new Error(
        'Hay devoluciones, planes de pago o comprobantes registrados: no se puede deshacer esta migración sin perderlos',
      );
    }
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "type" = 'INSTALLMENT_DUE' OR "target_type" = 'SALE'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_target" CHECK ("target_type" IS NULL OR "target_type" IN (${OLD_NOTIFICATION_TARGETS}))`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CHK_notifications_type"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CHK_notifications_type" CHECK ("type" IN (${OLD_NOTIFICATION_TYPES}))`,
    );
    await queryRunner.query(`
      ALTER TABLE "sale_payments"
        DROP CONSTRAINT "CHK_sale_payments_kind", DROP CONSTRAINT "UQ_sale_payments_proof",
        DROP CONSTRAINT "FK_sale_payments_proof",
        DROP COLUMN "kind", DROP COLUMN "discount", DROP COLUMN "proof_id"`);
    await queryRunner.query(`DROP TABLE "sale_installments"`);
    await queryRunner.query(`DROP TABLE "payment_proofs"`);
    await queryRunner.query(`
      ALTER TABLE "sale_lines"
        DROP CONSTRAINT "CHK_sale_lines_return", DROP CONSTRAINT "CHK_sale_lines_commission",
        DROP CONSTRAINT "FK_sale_lines_return",
        DROP COLUMN "commission_type", DROP COLUMN "commission_value",
        DROP COLUMN "commission_amount", DROP COLUMN "return_id"`);
    await queryRunner.query(`DROP TABLE "sale_returns"`);
    await queryRunner.query(`
      ALTER TABLE "sale_offers" DROP CONSTRAINT "CHK_sale_offers_commission",
        DROP COLUMN "commission_type", DROP COLUMN "commission_value"`);
    await queryRunner.query(`
      ALTER TABLE "sales"
        DROP CONSTRAINT "CHK_sales_return_terms", DROP CONSTRAINT "CHK_sales_credit",
        DROP COLUMN "is_credit", DROP COLUMN "interest_percent", DROP COLUMN "interest_amount",
        DROP COLUMN "late_fee_percent", DROP COLUMN "return_days", DROP COLUMN "return_penalty_percent"`);
    await queryRunner.query(`DROP INDEX "UQ_sellers_user"`);
    await queryRunner.query(
      `ALTER TABLE "sellers" DROP CONSTRAINT "FK_sellers_user", DROP COLUMN "user_id"`,
    );
    // Los permisos y el rol Vendedor quedan: el rol puede estar asignado.
  }
}
