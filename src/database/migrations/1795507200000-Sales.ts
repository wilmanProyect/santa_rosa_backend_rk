import { MigrationInterface, QueryRunner } from 'typeorm';

const AUDIT_COLUMNS = `
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "created_by" uuid,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_by" uuid,
        "deleted_at" TIMESTAMP WITH TIME ZONE`;

/** [tabla, columnas con id de animal] auditadas con audit_capture(). */
const AUDITED: [string, string][] = [
  ['customers', ''],
  ['sellers', ''],
  ['sale_offers', 'animal_id'],
  ['animal_reservations', 'animal_id'],
  ['sales', ''],
  ['sale_lines', 'animal_id'],
  ['sale_payments', ''],
];

/**
 * Comercialización de reproductores (fase 3): clientes, vendedores, oferta,
 * reservas, ventas con sus animales y pagos.
 *
 * El total, lo pagado y el estado de cobro no se guardan: se calculan con las
 * líneas y los pagos. La comisión sí queda fija en la venta, porque la del
 * vendedor puede cambiar después.
 *
 * No toca los datos existentes: los animales ya marcados como vendidos quedan
 * como están, sin una venta enlazada.
 */
export class Sales1795507200000 implements MigrationInterface {
  name = 'Sales1795507200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "customers" (
        "id" uuid NOT NULL,
        "type" character varying(10) NOT NULL,
        "name" character varying(150) NOT NULL,
        "document_type" character varying(10),
        "document_number" character varying(30),
        "contact_name" character varying(150),
        "phone" character varying(30),
        "email" character varying(150),
        "locality" character varying(150),
        "notes" character varying(500),${AUDIT_COLUMNS},
        CONSTRAINT "PK_customers" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_customers_type" CHECK ("type" IN ('PERSON', 'FARM')),
        CONSTRAINT "CHK_customers_document" CHECK (
          ("document_type" IS NULL) = ("document_number" IS NULL)
          AND ("document_type" IS NULL OR "document_type" IN ('CI', 'NIT', 'OTHER')))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_customers_document" ON "customers" ("document_type", upper("document_number")) WHERE "deleted_at" IS NULL AND "document_number" IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "sellers" (
        "id" uuid NOT NULL,
        "name" character varying(150) NOT NULL,
        "phone" character varying(30),
        "commission_type" character varying(10) NOT NULL,
        "commission_value" numeric(12,2) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT_COLUMNS},
        CONSTRAINT "PK_sellers" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_sellers_commission" CHECK (
          "commission_type" IN ('PERCENT', 'FIXED') AND "commission_value" >= 0
          AND ("commission_type" <> 'PERCENT' OR "commission_value" <= 100))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sellers_name" ON "sellers" (lower("name")) WHERE "deleted_at" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "sale_offers" (
        "id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "list_price" numeric(12,2) NOT NULL,
        "notes" character varying(500),
        "offered_on" date NOT NULL,
        "closed_on" date,
        "close_reason" character varying(10),${AUDIT_COLUMNS},
        CONSTRAINT "PK_sale_offers" PRIMARY KEY ("id"),
        CONSTRAINT "FK_sale_offers_animal" FOREIGN KEY ("animal_id")
          REFERENCES "animals"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_sale_offers_price" CHECK ("list_price" > 0),
        CONSTRAINT "CHK_sale_offers_close" CHECK (
          ("closed_on" IS NULL) = ("close_reason" IS NULL)
          AND ("close_reason" IS NULL OR "close_reason" IN ('WITHDRAWN', 'SOLD', 'EXITED')))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sale_offers_open" ON "sale_offers" ("animal_id") WHERE "closed_on" IS NULL AND "deleted_at" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "sales" (
        "id" uuid NOT NULL,
        "number" integer NOT NULL,
        "channel" character varying(10) NOT NULL,
        "event_name" character varying(150),
        "customer_id" uuid NOT NULL,
        "seller_id" uuid,
        "sold_on" date NOT NULL,
        "due_on" date,
        "discount" numeric(12,2) NOT NULL DEFAULT 0,
        "notes" character varying(1000),
        "commission_type" character varying(10),
        "commission_value" numeric(12,2),
        "commission_amount" numeric(12,2),
        "commission_paid_on" date,
        "cancelled_at" TIMESTAMP WITH TIME ZONE,
        "cancelled_by" uuid,
        "cancel_reason" character varying(500),${AUDIT_COLUMNS},
        CONSTRAINT "PK_sales" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_sales_number" UNIQUE ("number"),
        CONSTRAINT "FK_sales_customer" FOREIGN KEY ("customer_id")
          REFERENCES "customers"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_sales_seller" FOREIGN KEY ("seller_id")
          REFERENCES "sellers"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_sales_channel" CHECK (
          "channel" IN ('DIRECT', 'FAIR', 'AUCTION')
          AND ("channel" = 'DIRECT') = ("event_name" IS NULL)),
        CONSTRAINT "CHK_sales_due" CHECK ("due_on" IS NULL OR "due_on" >= "sold_on"),
        CONSTRAINT "CHK_sales_discount" CHECK ("discount" >= 0),
        CONSTRAINT "CHK_sales_commission" CHECK (
          num_nonnulls("seller_id", "commission_type", "commission_value", "commission_amount") IN (0, 4)
          AND ("commission_type" IS NULL OR "commission_type" IN ('PERCENT', 'FIXED'))
          AND ("commission_paid_on" IS NULL OR "seller_id" IS NOT NULL)),
        CONSTRAINT "CHK_sales_cancel" CHECK (("cancelled_at" IS NULL) = ("cancel_reason" IS NULL))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_sales_sold_on" ON "sales" ("sold_on" DESC, "number" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_sales_customer" ON "sales" ("customer_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_sales_seller" ON "sales" ("seller_id") WHERE "seller_id" IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "sale_lines" (
        "id" uuid NOT NULL,
        "sale_id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "price" numeric(12,2) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,${AUDIT_COLUMNS},
        CONSTRAINT "PK_sale_lines" PRIMARY KEY ("id"),
        CONSTRAINT "FK_sale_lines_sale" FOREIGN KEY ("sale_id")
          REFERENCES "sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_sale_lines_animal" FOREIGN KEY ("animal_id")
          REFERENCES "animals"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_sale_lines_price" CHECK ("price" > 0)
      )`);
    // Un animal no se vende dos veces; al anular la venta queda libre.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sale_lines_animal_active" ON "sale_lines" ("animal_id") WHERE "is_active"`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_sale_lines_sale" ON "sale_lines" ("sale_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "sale_payments" (
        "id" uuid NOT NULL,
        "receipt_number" integer NOT NULL,
        "sale_id" uuid NOT NULL,
        "paid_on" date NOT NULL,
        "amount" numeric(12,2) NOT NULL,
        "method" character varying(10) NOT NULL,
        "reference" character varying(100),
        "notes" character varying(500),
        "voided_at" TIMESTAMP WITH TIME ZONE,
        "voided_by" uuid,
        "void_reason" character varying(500),${AUDIT_COLUMNS},
        CONSTRAINT "PK_sale_payments" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_sale_payments_receipt" UNIQUE ("receipt_number"),
        CONSTRAINT "FK_sale_payments_sale" FOREIGN KEY ("sale_id")
          REFERENCES "sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_sale_payments_amount" CHECK ("amount" > 0),
        CONSTRAINT "CHK_sale_payments_method" CHECK ("method" IN ('CASH', 'TRANSFER', 'QR', 'CHECK', 'OTHER')),
        CONSTRAINT "CHK_sale_payments_void" CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL))
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_sale_payments_sale" ON "sale_payments" ("sale_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "animal_reservations" (
        "id" uuid NOT NULL,
        "animal_id" uuid NOT NULL,
        "customer_id" uuid NOT NULL,
        "reserved_on" date NOT NULL,
        "expires_on" date NOT NULL,
        "status" character varying(10) NOT NULL DEFAULT 'ACTIVE',
        "sale_id" uuid,
        "notes" character varying(500),
        "cancel_reason" character varying(500),${AUDIT_COLUMNS},
        CONSTRAINT "PK_animal_reservations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_animal_reservations_animal" FOREIGN KEY ("animal_id")
          REFERENCES "animals"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_animal_reservations_customer" FOREIGN KEY ("customer_id")
          REFERENCES "customers"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_animal_reservations_sale" FOREIGN KEY ("sale_id")
          REFERENCES "sales"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_animal_reservations_status" CHECK ("status" IN ('ACTIVE', 'FULFILLED', 'CANCELLED', 'EXPIRED')),
        CONSTRAINT "CHK_animal_reservations_dates" CHECK ("expires_on" >= "reserved_on"),
        CONSTRAINT "CHK_animal_reservations_sale" CHECK (("status" = 'FULFILLED') = ("sale_id" IS NOT NULL))
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_animal_reservations_active" ON "animal_reservations" ("animal_id") WHERE "status" = 'ACTIVE' AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_animal_reservations_customer" ON "animal_reservations" ("customer_id")`,
    );

    for (const [table, animalCols] of AUDITED) {
      await queryRunner.query(
        `CREATE TRIGGER "TRG_audit_${table}"
           AFTER INSERT OR UPDATE OR DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION audit_capture('${animalCols}', '', '')`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Los triggers de auditoría se borran con sus tablas.
    for (const table of [
      'animal_reservations',
      'sale_payments',
      'sale_lines',
      'sales',
      'sale_offers',
      'sellers',
      'customers',
    ]) {
      await queryRunner.query(`DROP TABLE "${table}"`);
    }
  }
}
