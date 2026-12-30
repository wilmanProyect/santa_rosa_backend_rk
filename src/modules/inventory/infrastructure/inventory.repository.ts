import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import { Currency } from '@modules/exchange-rates/domain/currency';
import type { VeterinaryProduct } from '@modules/veterinary/domain/models/veterinary-product.model';
import type {
  AdministrationRoute,
  DosageForm,
  DoseUnit,
  ProductCategory,
} from '@modules/veterinary/domain/enums/veterinary.enums';
import {
  AssetCondition,
  EXPIRING_DAYS,
  InventoryCategory,
  REVIEW_SOON_DAYS,
  InventoryUnit,
  MovementType,
  type PurchaseUnit,
  VetSupplyType,
} from '../domain/inventory.enums';
import type { BatchStock } from '../domain/inventory-rules';

/** Lo que necesitamos de una conexión o de una transacción. */
export interface Runner {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
}

const ACTOR = (
  alias: string,
) => `CASE WHEN ${alias}.id IS NOT NULL THEN json_build_object('id', ${alias}.id,
  'name', concat_ws(' ', ${alias}.first_name, ${alias}.paternal_last_name)) END`;

/** Saldo de cada lote: lo comprado más los ajustes a favor menos las salidas. */
const BATCH_STOCK = `
  SELECT b.*, b.quantity + COALESCE((
           SELECT SUM(CASE WHEN m.type = 'ADJUSTMENT_IN' THEN m.quantity ELSE -m.quantity END)
             FROM inventory_movements m WHERE m.batch_id = b.id), 0) AS remaining
    FROM inventory_batches b`;

/** Stock, valor y vencimientos de cada artículo. $1 = hoy. */
const ITEM_STOCK = `
  WITH bs AS (${BATCH_STOCK}),
  agg AS (
    SELECT item_id,
           SUM(remaining) AS stock,
           SUM(ROUND(remaining * unit_cost, 2)) AS value,
           MIN(expires_on) FILTER (WHERE remaining > 0 AND expires_on >= $1::date) AS next_expiry,
           COUNT(*) FILTER (WHERE remaining > 0 AND expires_on BETWEEN $1::date AND $1::date + ${EXPIRING_DAYS}) AS expiring,
           COUNT(*) FILTER (WHERE remaining > 0 AND expires_on < $1::date) AS expired,
           COALESCE(SUM(remaining) FILTER (WHERE expires_on < $1::date), 0) AS expired_qty,
           MAX(received_on) FILTER (WHERE NOT EXISTS (
             SELECT 1 FROM inventory_productions pr WHERE pr.output_batch_id = bs.id)) AS last_purchase,
           COUNT(*) AS batches
      FROM bs GROUP BY item_id),
  cond AS (
    SELECT item_id, jsonb_object_agg(condition, qty) AS conditions
      FROM (SELECT item_id, condition, SUM(remaining)::float8 AS qty
              FROM bs WHERE remaining > 0 AND condition IS NOT NULL
             GROUP BY item_id, condition) c
     GROUP BY item_id),
  resp AS (
    SELECT item_id, array_agg(DISTINCT responsible ORDER BY responsible) AS responsibles
      FROM bs WHERE remaining > 0 AND responsible IS NOT NULL
     GROUP BY item_id),
  due AS (
    SELECT bs.item_id, COALESCE(lr.last_review, bs.received_on) + make_interval(months => it.review_interval_months) AS next_review
      FROM bs JOIN inventory_items it ON it.id = bs.item_id
      LEFT JOIN (SELECT batch_id, MAX(reviewed_on) AS last_review FROM inventory_reviews GROUP BY batch_id) lr
        ON lr.batch_id = bs.id
     WHERE bs.remaining > 0 AND bs.condition IS NOT NULL AND it.review_interval_months IS NOT NULL),
  rev AS (
    SELECT item_id, MIN(next_review)::date AS next_review,
           COUNT(*) FILTER (WHERE next_review::date < $1::date) AS overdue
      FROM due GROUP BY item_id)
  SELECT i.id, i.category, i.supply_type AS "supplyType", i.name, i.unit, i.description,
         i.purpose, i.review_interval_months AS "reviewIntervalMonths",
         i.min_stock::float8 AS "minStock", i.is_active AS "isActive",
         CASE WHEN p.id IS NOT NULL THEN json_build_object(
           'id', p.id, 'name', p.name, 'category', p.category,
           'dosageForm', p.dosage_form, 'activeIngredient', p.active_ingredient,
           'concentration', p.concentration, 'manufacturer', p.manufacturer,
           'presentation', p.presentation, 'doseUnit', p.dose_unit,
           'defaultRoute', p.default_route, 'dosageInstructions', p.dosage_instructions,
           'forSheep', p.for_sheep, 'forGoats', p.for_goats,
           'meatWithdrawalDays', p.meat_withdrawal_days,
           'milkWithdrawalDays', p.milk_withdrawal_days,
           'requiresPrescription', p.requires_prescription,
           'requiresRefrigeration', p.requires_refrigeration,
           'isActive', p.is_active) END AS "veterinaryProduct",
         COALESCE(a.stock, 0)::float8 AS stock,
         COALESCE(a.value, 0)::float8 AS "stockValue",
         a.next_expiry::text AS "nextExpiry",
         COALESCE(a.expiring, 0)::int AS "expiringBatches",
         COALESCE(a.expired, 0)::int AS "expiredBatches",
         COALESCE(a.expired_qty, 0)::float8 AS "expiredQuantity",
         a.last_purchase::text AS "lastPurchase",
         COALESCE(a.batches, 0)::int AS batches,
         (i.min_stock IS NOT NULL AND COALESCE(a.stock, 0) <= i.min_stock) AS "lowStock",
         c.conditions, COALESCE(r.responsibles, '{}') AS responsibles,
         rv.next_review::text AS "nextReview", COALESCE(rv.overdue, 0)::int AS "overdueReviews",
         (SELECT json_build_object('id', ph.id, 'thumbnailKey', ph.thumbnail_key)
            FROM inventory_item_photos ph WHERE ph.item_id = i.id AND ph.is_primary) AS "primaryPhoto",
         (SELECT COUNT(*) FROM inventory_item_photos ph WHERE ph.item_id = i.id)::int AS photos,
         i.created_at AS "createdAt", i.updated_at AS "updatedAt"
    FROM inventory_items i
    LEFT JOIN agg a ON a.item_id = i.id
    LEFT JOIN cond c ON c.item_id = i.id
    LEFT JOIN resp r ON r.item_id = i.id
    LEFT JOIN rev rv ON rv.item_id = i.id
    LEFT JOIN veterinary_products p ON p.id = i.veterinary_product_id`;

/** Datos del medicamento: su producto del catálogo veterinario. */
export interface MedicineView {
  id: string;
  name: string;
  category: ProductCategory;
  dosageForm: DosageForm | null;
  activeIngredient: string | null;
  concentration: string | null;
  manufacturer: string | null;
  presentation: string | null;
  doseUnit: DoseUnit | null;
  defaultRoute: AdministrationRoute | null;
  dosageInstructions: string | null;
  forSheep: boolean;
  forGoats: boolean;
  meatWithdrawalDays: number;
  milkWithdrawalDays: number | null;
  requiresPrescription: boolean;
  requiresRefrigeration: boolean;
  isActive: boolean;
}

export interface ItemRow {
  id: string;
  category: InventoryCategory;
  supplyType: VetSupplyType | null;
  name: string;
  unit: InventoryUnit;
  description: string | null;
  /** Para qué se utiliza (herramientas y equipos). */
  purpose: string | null;
  minStock: number | null;
  isActive: boolean;
  veterinaryProduct: MedicineView | null;
  stock: number;
  stockValue: number;
  nextExpiry: string | null;
  expiringBatches: number;
  expiredBatches: number;
  expiredQuantity: number;
  lastPurchase: string | null;
  batches: number;
  lowStock: boolean;
  /** Herramientas y equipos: unidades con saldo en cada estado. */
  conditions: Partial<Record<AssetCondition, number>> | null;
  /** Responsables de las unidades con saldo. */
  responsibles: string[];
  /** Cada cuántos meses se revisa (herramientas y equipos); null: sin revisión periódica. */
  reviewIntervalMonths: number | null;
  /** Revisión más próxima de sus ingresos con saldo (o la más atrasada). */
  nextReview: string | null;
  /** Ingresos con la revisión vencida. */
  overdueReviews: number;
  /** Foto principal; la API firma la miniatura. */
  primaryPhoto: { id: string; thumbnailKey: string } | null;
  photos: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProofView {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ProofRow extends ProofView {
  id: string;
  fileKey: string;
  createdBy: string | null;
  /** Compra que lo usa, si ya se usó. */
  batchId: string | null;
}

export interface BatchRow extends BatchStock {
  itemId: string;
  /** Lo que entró al stock, en la unidad del artículo. */
  quantity: number;
  /** Lo que se escribió al comprar: cantidad y medida. */
  purchaseQuantity: number;
  purchaseUnit: PurchaseUnit;
  kgPerUnit: number | null;
  currency: Currency;
  exchangeRate: number | null;
  /** Monto total pagado, en la moneda de la compra. */
  totalPrice: number;
  /** Total en Bs. */
  totalCost: number;
  unitPrice: number;
  unitCost: number;
  proofId: string | null;
  proof: ProofView | null;
  supplier: string | null;
  documentNumber: string | null;
  notes: string | null;
  condition: AssetCondition | null;
  responsible: string | null;
  /** Última revisión del ingreso. */
  lastReviewOn: string | null;
  /** Lote que entró por una elaboración: se anula desde ella, no se corrige como compra. */
  productionId: string | null;
  /** Lote recibido como pago en especie de una venta: se anula anulando el pago. */
  salePayment: SalePaymentRef | null;
  movements: number;
  /** Revisiones registradas del ingreso. */
  reviews: number;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

/** Venta y recibo del pago en especie con que entró un lote. */
export interface SalePaymentRef {
  paymentId: string;
  saleId: string;
  saleNumber: number;
  receiptNumber: number;
  customer: string;
}

const SALE_PAYMENT_REF = (column: string) => `(
  SELECT json_build_object('paymentId', sp.id, 'saleId', s.id, 'saleNumber', s.number,
                           'receiptNumber', sp.receipt_number, 'customer', c.name)
    FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id JOIN customers c ON c.id = s.customer_id
   WHERE sp.id = ${column})`;

const BATCH_SELECT = `
  SELECT b.id, b.item_id AS "itemId", b.received_on::text AS "receivedOn",
         b.batch_number AS "batchNumber", b.expires_on::text AS "expiresOn",
         b.quantity::float8 AS quantity, b.remaining::float8 AS remaining,
         b.purchase_quantity::float8 AS "purchaseQuantity", b.purchase_unit AS "purchaseUnit",
         b.kg_per_unit::float8 AS "kgPerUnit",
         b.currency, b.exchange_rate::float8 AS "exchangeRate",
         b.total_price::float8 AS "totalPrice", b.total_cost::float8 AS "totalCost",
         b.unit_price::float8 AS "unitPrice", b.unit_cost::float8 AS "unitCost",
         b.proof_id AS "proofId",
         CASE WHEN pp.id IS NOT NULL THEN json_build_object('fileName', pp.file_name,
           'mimeType', pp.mime_type, 'sizeBytes', pp.size_bytes) END AS proof,
         b.supplier, b.document_number AS "documentNumber", b.notes,
         b.condition, b.responsible,
         (SELECT MAX(rv.reviewed_on)::text FROM inventory_reviews rv WHERE rv.batch_id = b.id) AS "lastReviewOn",
         (SELECT pr.id FROM inventory_productions pr WHERE pr.output_batch_id = b.id) AS "productionId",
         ${SALE_PAYMENT_REF('b.sale_payment_id')} AS "salePayment",
         (SELECT COUNT(*) FROM inventory_movements m WHERE m.batch_id = b.id)::int AS movements,
         (SELECT COUNT(*) FROM inventory_reviews rv WHERE rv.batch_id = b.id)::int AS reviews,
         b.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy"
    FROM (${BATCH_STOCK}) b
    LEFT JOIN inventory_purchase_proofs pp ON pp.id = b.proof_id
    LEFT JOIN users u ON u.id = b.created_by`;

export interface ReviewData {
  itemId: string;
  batchId: string;
  reviewedOn: string;
  condition: AssetCondition;
  responsible: string | null;
  notes: string | null;
}

export interface ReviewRow extends ReviewData {
  id: string;
  batchNumber: string | null;
  /** Foto tomada en la revisión, si la hay. */
  photoId: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

const REVIEW_SELECT = `
  SELECT r.id, r.item_id AS "itemId", r.batch_id AS "batchId", r.reviewed_on::text AS "reviewedOn",
         r.condition, r.responsible, r.notes, b.batch_number AS "batchNumber",
         (SELECT ph.id FROM inventory_item_photos ph WHERE ph.review_id = r.id) AS "photoId",
         r.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy"
    FROM inventory_reviews r
    JOIN inventory_batches b ON b.id = r.batch_id
    LEFT JOIN users u ON u.id = r.created_by`;

export interface ItemFilters {
  category?: InventoryCategory;
  supplyType?: VetSupplyType;
  condition?: AssetCondition;
  productCategory?: ProductCategory;
  search?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
  alert?: 'LOW_STOCK' | 'EXPIRING' | 'EXPIRED' | 'REVIEW_DUE';
}

export interface ItemData {
  category: InventoryCategory;
  supplyType: VetSupplyType | null;
  name: string;
  unit: InventoryUnit;
  description: string | null;
  purpose: string | null;
  reviewIntervalMonths: number | null;
  veterinaryProductId: string | null;
  minStock: number | null;
  isActive: boolean;
}

export interface BatchData {
  receivedOn: string;
  batchNumber: string | null;
  expiresOn: string | null;
  quantity: number;
  purchaseQuantity: number;
  purchaseUnit: PurchaseUnit;
  kgPerUnit: number | null;
  currency: Currency;
  exchangeRate: number | null;
  totalPrice: number;
  totalCost: number;
  unitPrice: number;
  unitCost: number;
  supplier: string | null;
  documentNumber: string | null;
  notes: string | null;
  proofId: string | null;
  condition: AssetCondition | null;
  responsible: string | null;
}

export interface MovementData {
  operationId: string;
  itemId: string;
  batchId: string;
  type: MovementType;
  quantity: number;
  date: string;
  reason: string | null;
  notes: string | null;
  locationId: string | null;
  groupId: string | null;
  /** Consumo por corral al que pertenece, si lo hay. */
  penConsumptionId?: string | null;
  /** Elaboración a la que salió el insumo (`PRODUCTION`). */
  productionId?: string | null;
  /** Registro sanitario cuya dosis se descontó (consumo). */
  healthRecordId?: string | null;
}

export interface MovementRow {
  id: string;
  operationId: string | null;
  type: MovementType | 'PURCHASE' | 'PRODUCED';
  date: string;
  item: {
    id: string;
    name: string;
    category: InventoryCategory;
    unit: InventoryUnit;
  };
  batch: { id: string; batchNumber: string | null; expiresOn: string | null };
  quantity: number;
  unitCost: number;
  reason: string | null;
  notes: string | null;
  location: { id: string; name: string } | null;
  group: { id: string; name: string } | null;
  /** Consumo por corral al que pertenece (se anula desde allí). */
  penConsumptionId: string | null;
  /** Elaboración: la del insumo que salió (`PRODUCTION`) o la que dio el lote (`PRODUCED`). */
  productionId: string | null;
  /** Aplicación sanitaria cuya dosis se descontó: se anula borrando el registro sanitario. */
  healthRecordId: string | null;
  supplier: string | null;
  documentNumber: string | null;
  currency: Currency | null;
  unitPrice: number | null;
  exchangeRate: number | null;
  purchaseQuantity: number | null;
  purchaseUnit: PurchaseUnit | null;
  kgPerUnit: number | null;
  totalPrice: number | null;
  totalCost: number | null;
  hasProof: boolean;
  /** Compra que fue un pago en especie de una venta. */
  salePayment: SalePaymentRef | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

export interface MovementFilters {
  itemId?: string;
  category?: InventoryCategory;
  type?: string;
  from?: string;
  to?: string;
}

/** Fila del reporte de costos: una por artículo, mes, tipo y destino. */
export interface CostRow {
  itemId: string;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  month: string;
  type: MovementType | 'PURCHASE' | 'PRODUCED';
  locationId: string | null;
  locationName: string | null;
  groupId: string | null;
  groupName: string | null;
  quantity: number;
  cost: number;
}

export interface ExpiringBatchRow {
  batchId: string;
  itemId: string;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  batchNumber: string | null;
  expiresOn: string;
  remaining: number;
  value: number;
}

/** Arma un WHERE con parámetros numerados a partir de `first`. */
class Where {
  readonly parts: string[] = [];
  readonly params: unknown[] = [];
  constructor(private readonly first: number) {}
  add(sql: (p: string) => string, value: unknown): void {
    this.params.push(value);
    this.parts.push(sql(`$${this.first + this.params.length - 1}`));
  }
  raw(sql: string): void {
    this.parts.push(sql);
  }
  toString(): string {
    return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : '';
  }
}

@Injectable()
export class InventoryRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  transaction<T>(fn: (tx: Runner) => Promise<T>): Promise<T> {
    return this.db.transaction((manager) => fn(manager));
  }

  // ── Artículos ───────────────────────────────────────────────────────────

  async findItems(
    today: string,
    filters: ItemFilters,
    { page, limit }: PaginationParams,
  ): Promise<Paginated<ItemRow>> {
    const where = new Where(2);
    where.raw('x."deletedAt" IS NULL');
    if (filters.category)
      where.add((p) => `x.category = ${p}`, filters.category);
    if (filters.supplyType)
      where.add((p) => `x."supplyType" = ${p}`, filters.supplyType);
    if (filters.condition)
      where.add((p) => `x.conditions ? ${p}`, filters.condition);
    if (filters.productCategory)
      where.add(
        (p) => `x."veterinaryProduct"->>'category' = ${p}`,
        filters.productCategory,
      );
    if (filters.search?.trim()) {
      where.add(
        (p) =>
          `(x.name ILIKE ${p} OR x.description ILIKE ${p} OR x.purpose ILIKE ${p}
            OR array_to_string(x.responsibles, ' ') ILIKE ${p}
            OR x."veterinaryProduct"->>'activeIngredient' ILIKE ${p}
            OR EXISTS (SELECT 1 FROM inventory_batches sb
                        WHERE sb.item_id = x.id AND sb.batch_number ILIKE ${p}))`,
        `%${filters.search.trim().replace(/[\\%_]/g, '\\$&')}%`,
      );
    }
    const status = filters.status ?? 'ACTIVE';
    if (status !== 'ALL') where.raw(`x."isActive" = ${status === 'ACTIVE'}`);
    if (filters.alert === 'LOW_STOCK') where.raw('x."lowStock"');
    if (filters.alert === 'EXPIRING') where.raw('x."expiringBatches" > 0');
    if (filters.alert === 'EXPIRED') where.raw('x."expiredBatches" > 0');
    if (filters.alert === 'REVIEW_DUE')
      where.raw(`x."nextReview"::date <= $1::date + ${REVIEW_SOON_DAYS}`);

    const base = `SELECT * FROM (${ITEM_STOCK.replace(
      'i.created_at AS "createdAt"',
      'i.deleted_at AS "deletedAt", i.created_at AS "createdAt"',
    )}) x ${where.toString()}`;
    const params = [today, ...where.params];
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM (${base}) c`,
      params,
    );
    const items = await this.db.query<(ItemRow & { deletedAt?: Date })[]>(
      `${base} ORDER BY x.category, lower(x.name) LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    items.forEach((row) => delete row.deletedAt);
    return { items, total, page, limit };
  }

  async findItem(today: string, id: string): Promise<ItemRow | null> {
    const rows = await this.db.query<ItemRow[]>(
      `${ITEM_STOCK} WHERE i.id = $2 AND i.deleted_at IS NULL`,
      [today, id],
    );
    return rows[0] ?? null;
  }

  /** Todos los artículos activos o con saldo (para el resumen). */
  async findAllItems(today: string): Promise<ItemRow[]> {
    return this.db.query<ItemRow[]>(
      `SELECT * FROM (${ITEM_STOCK} WHERE i.deleted_at IS NULL) x
        WHERE x."isActive" OR x.stock > 0
        ORDER BY x.category, lower(x.name)`,
      [today],
    );
  }

  async createItem(
    data: ItemData,
    actorId: string,
    runner: Runner = this.db,
  ): Promise<string> {
    const id = new UUID().getValue();
    await runner.query(
      `INSERT INTO inventory_items (id, category, name, unit, description, veterinary_product_id,
                                    min_stock, is_active, created_by, updated_by, supply_type, purpose,
                                    review_interval_months)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12)`,
      [
        id,
        data.category,
        data.name,
        data.unit,
        data.description,
        data.veterinaryProductId,
        data.minStock,
        data.isActive,
        actorId,
        data.supplyType,
        data.purpose,
        data.reviewIntervalMonths,
      ],
    );
    return id;
  }

  async updateItem(
    id: string,
    data: ItemData,
    actorId: string,
    runner: Runner = this.db,
  ): Promise<void> {
    await runner.query(
      `UPDATE inventory_items
          SET category = $2, name = $3, unit = $4, description = $5, veterinary_product_id = $6,
              min_stock = $7, is_active = $8, updated_by = $9, updated_at = now(), supply_type = $10,
              purpose = $11, review_interval_months = $12
        WHERE id = $1`,
      [
        id,
        data.category,
        data.name,
        data.unit,
        data.description,
        data.veterinaryProductId,
        data.minStock,
        data.isActive,
        actorId,
        data.supplyType,
        data.purpose,
        data.reviewIntervalMonths,
      ],
    );
  }

  async removeItem(id: string, actorId: string): Promise<void> {
    await this.db.query(
      `UPDATE inventory_items SET deleted_at = now(), updated_at = now(), updated_by = $2 WHERE id = $1`,
      [id, actorId],
    );
  }

  /** Artículo (no eliminado) enlazado a un producto veterinario. */
  async itemByProduct(productId: string): Promise<string | null> {
    const rows = await this.db.query<{ id: string }[]>(
      `SELECT id FROM inventory_items WHERE veterinary_product_id = $1 AND deleted_at IS NULL`,
      [productId],
    );
    return rows[0]?.id ?? null;
  }

  /** Guarda (crea o actualiza) el producto veterinario de un medicamento. */
  async saveProduct(
    runner: Runner,
    product: VeterinaryProduct,
    actorId: string,
  ): Promise<void> {
    await runner.query(
      `INSERT INTO veterinary_products (id, name, category, dosage_form, active_ingredient,
              concentration, manufacturer, presentation, dose_unit, default_route,
              dosage_instructions, for_sheep, for_goats, meat_withdrawal_days,
              milk_withdrawal_days, requires_prescription, requires_refrigeration,
              is_active, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)
       ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name, category = EXCLUDED.category,
              dosage_form = EXCLUDED.dosage_form, active_ingredient = EXCLUDED.active_ingredient,
              concentration = EXCLUDED.concentration, manufacturer = EXCLUDED.manufacturer,
              presentation = EXCLUDED.presentation, dose_unit = EXCLUDED.dose_unit,
              default_route = EXCLUDED.default_route,
              dosage_instructions = EXCLUDED.dosage_instructions,
              for_sheep = EXCLUDED.for_sheep, for_goats = EXCLUDED.for_goats,
              meat_withdrawal_days = EXCLUDED.meat_withdrawal_days,
              milk_withdrawal_days = EXCLUDED.milk_withdrawal_days,
              requires_prescription = EXCLUDED.requires_prescription,
              requires_refrigeration = EXCLUDED.requires_refrigeration,
              updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [
        product.getId(),
        product.getName(),
        product.getCategory(),
        product.getDosageForm(),
        product.getActiveIngredient(),
        product.getConcentration(),
        product.getManufacturer(),
        product.getPresentation(),
        product.getDoseUnit(),
        product.getDefaultRoute(),
        product.getDosageInstructions(),
        product.getForSheep(),
        product.getForGoats(),
        product.getMeatWithdrawalDays(),
        product.getMilkWithdrawalDays(),
        product.getRequiresPrescription(),
        product.getRequiresRefrigeration(),
        product.getIsActive(),
        actorId,
      ],
    );
  }

  async placeExists(
    table: 'locations' | 'animal_groups',
    id: string,
  ): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    return rows.length > 0;
  }

  // ── Lotes (compras) ─────────────────────────────────────────────────────

  findBatches(itemId: string, q: Runner = this.db): Promise<BatchRow[]> {
    return q.query<BatchRow[]>(
      `${BATCH_SELECT} WHERE b.item_id = $1 ORDER BY b.received_on DESC, b.created_at DESC`,
      [itemId],
    );
  }

  async findBatch(id: string, q: Runner = this.db): Promise<BatchRow | null> {
    const rows = await q.query<BatchRow[]>(`${BATCH_SELECT} WHERE b.id = $1`, [
      id,
    ]);
    return rows[0] ?? null;
  }

  /** El medicamento del inventario ligado a un producto del catálogo veterinario. */
  async findItemByProduct(
    productId: string,
    q: Runner = this.db,
  ): Promise<{ id: string; name: string; isActive: boolean } | null> {
    const rows = await q.query<
      { id: string; name: string; isActive: boolean }[]
    >(
      `SELECT id, name, is_active AS "isActive" FROM inventory_items
        WHERE veterinary_product_id = $1 AND deleted_at IS NULL`,
      [productId],
    );
    return rows[0] ?? null;
  }

  async findItemUnit(
    itemId: string,
    q: Runner = this.db,
  ): Promise<InventoryUnit> {
    const [row] = await q.query<{ unit: InventoryUnit }[]>(
      `SELECT unit FROM inventory_items WHERE id = $1`,
      [itemId],
    );
    return row.unit;
  }

  /**
   * Bloquea los lotes del artículo hasta el fin de la transacción: dos salidas
   * a la vez no pueden gastar el mismo saldo.
   */
  async lockItem(tx: Runner, itemId: string): Promise<void> {
    await tx.query(`SELECT id FROM inventory_items WHERE id = $1 FOR UPDATE`, [
      itemId,
    ]);
    await tx.query(
      `SELECT id FROM inventory_batches WHERE item_id = $1 FOR UPDATE`,
      [itemId],
    );
  }

  /** Registra una compra; con `salePaymentId`, un bien recibido como pago de una venta. */
  async createBatch(
    itemId: string,
    data: BatchData,
    actorId: string,
    runner: Runner = this.db,
    salePaymentId: string | null = null,
  ): Promise<string> {
    const id = new UUID().getValue();
    await runner.query(
      `INSERT INTO inventory_batches (id, item_id, received_on, batch_number, expires_on, quantity,
                                      currency, exchange_rate, unit_price, unit_cost, supplier,
                                      document_number, notes, purchase_quantity, purchase_unit,
                                      kg_per_unit, total_price, total_cost, proof_id,
                                      condition, responsible, created_by, updated_by, sale_payment_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
               $18, $19, $20, $21, $22, $22, $23)`,
      [id, itemId, ...this.batchValues(data), actorId, salePaymentId],
    );
    return id;
  }

  /** Lotes que entraron con un pago en especie. */
  async batchesOfPayment(
    tx: Runner,
    paymentId: string,
  ): Promise<{ id: string; itemId: string }[]> {
    return tx.query(
      `SELECT id, item_id AS "itemId" FROM inventory_batches WHERE sale_payment_id = $1 ORDER BY created_at`,
      [paymentId],
    );
  }

  /** Id del artículo con ese nombre en el rubro, si existe. */
  async itemIdByName(
    category: InventoryCategory,
    name: string,
    q: Runner = this.db,
  ): Promise<string | null> {
    const rows = await q.query<{ id: string }[]>(
      `SELECT id FROM inventory_items WHERE category = $1 AND lower(name) = lower($2) AND deleted_at IS NULL`,
      [category, name],
    );
    return rows[0]?.id ?? null;
  }

  async updateBatch(
    tx: Runner,
    id: string,
    data: BatchData,
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE inventory_batches
          SET received_on = $2, batch_number = $3, expires_on = $4, quantity = $5, currency = $6,
              exchange_rate = $7, unit_price = $8, unit_cost = $9, supplier = $10,
              document_number = $11, notes = $12, purchase_quantity = $13, purchase_unit = $14,
              kg_per_unit = $15, total_price = $16, total_cost = $17, proof_id = $18,
              condition = $19, responsible = $20, updated_by = $21, updated_at = now()
        WHERE id = $1`,
      [id, ...this.batchValues(data), actorId],
    );
  }

  private batchValues(d: BatchData): unknown[] {
    return [
      d.receivedOn,
      d.batchNumber,
      d.expiresOn,
      d.quantity,
      d.currency,
      d.exchangeRate,
      d.unitPrice,
      d.unitCost,
      d.supplier,
      d.documentNumber,
      d.notes,
      d.purchaseQuantity,
      d.purchaseUnit,
      d.kgPerUnit,
      d.totalPrice,
      d.totalCost,
      d.proofId,
      d.condition,
      d.responsible,
    ];
  }

  /** Estado y responsable de un ingreso de herramientas o equipos. */
  async updateCustody(
    id: string,
    condition: AssetCondition,
    responsible: string | null,
    actorId: string,
    runner: Runner = this.db,
  ): Promise<void> {
    await runner.query(
      `UPDATE inventory_batches
          SET condition = $2, responsible = $3, updated_by = $4, updated_at = now()
        WHERE id = $1`,
      [id, condition, responsible, actorId],
    );
  }

  // ── Revisiones de herramientas y equipos ──────────────────────────────

  async createReview(
    tx: Runner,
    data: ReviewData,
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await tx.query(
      `INSERT INTO inventory_reviews (id, item_id, batch_id, reviewed_on, condition, responsible, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        data.itemId,
        data.batchId,
        data.reviewedOn,
        data.condition,
        data.responsible,
        data.notes,
        actorId,
      ],
    );
    return id;
  }

  /** Revisiones del artículo, de la más reciente a la más antigua. */
  findReviews(itemId: string): Promise<ReviewRow[]> {
    return this.db.query<ReviewRow[]>(
      `${REVIEW_SELECT} WHERE r.item_id = $1 ORDER BY r.reviewed_on DESC, r.created_at DESC`,
      [itemId],
    );
  }

  async findReview(id: string): Promise<ReviewRow | null> {
    const rows = await this.db.query<ReviewRow[]>(
      `${REVIEW_SELECT} WHERE r.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async removeReview(id: string): Promise<void> {
    await this.db.query(`DELETE FROM inventory_reviews WHERE id = $1`, [id]);
  }

  /** Responsables ya usados, para sugerirlos al escribir. */
  async responsibles(): Promise<string[]> {
    const rows = await this.db.query<{ name: string }[]>(
      `SELECT DISTINCT b.responsible AS name
         FROM inventory_batches b JOIN inventory_items i ON i.id = b.item_id
        WHERE b.responsible IS NOT NULL AND i.deleted_at IS NULL
        ORDER BY 1 LIMIT 200`,
    );
    return rows.map((r) => r.name);
  }

  // ── Comprobantes de compra ──────────────────────────────────────────────

  async createProof(
    data: Omit<ProofRow, 'createdBy' | 'batchId'>,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO inventory_purchase_proofs (id, file_key, file_name, mime_type, size_bytes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        data.id,
        data.fileKey,
        data.fileName,
        data.mimeType,
        data.sizeBytes,
        actorId,
      ],
    );
  }

  async findProof(id: string, q: Runner = this.db): Promise<ProofRow | null> {
    const rows = await q.query<ProofRow[]>(
      `SELECT pp.id, pp.file_key AS "fileKey", pp.file_name AS "fileName",
              pp.mime_type AS "mimeType", pp.size_bytes AS "sizeBytes",
              pp.created_by AS "createdBy", b.id AS "batchId"
         FROM inventory_purchase_proofs pp
         LEFT JOIN inventory_batches b ON b.proof_id = pp.id
        WHERE pp.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Borra un comprobante ya desligado de su compra; devuelve su archivo. */
  async deleteProof(tx: Runner, id: string): Promise<string | null> {
    const rows = await tx.query<{ file_key: string }[]>(
      `WITH gone AS (DELETE FROM inventory_purchase_proofs WHERE id = $1 RETURNING file_key)
       SELECT file_key FROM gone`,
      [id],
    );
    return rows[0]?.file_key ?? null;
  }

  /** Borra los comprobantes subidos hace más de un día que no se usaron. */
  async deleteUnusedProofs(): Promise<string[]> {
    const rows = await this.db.query<{ file_key: string }[]>(
      `WITH gone AS (
         DELETE FROM inventory_purchase_proofs pp
          WHERE pp.created_at < now() - interval '1 day'
            AND NOT EXISTS (SELECT 1 FROM inventory_batches b WHERE b.proof_id = pp.id)
          RETURNING file_key)
       SELECT file_key FROM gone`,
    );
    return rows.map((r) => r.file_key);
  }

  async removeBatch(tx: Runner, id: string): Promise<void> {
    await tx.query(`DELETE FROM inventory_batches WHERE id = $1`, [id]);
  }

  /** Fechas extremas de los movimientos de un lote, para validar sus cambios. */
  async batchMovementDates(
    tx: Runner,
    batchId: string,
  ): Promise<{
    firstDate: string | null;
    lastConsumption: string | null;
    firstExpired: string | null;
  }> {
    const [row] = await tx.query<
      {
        firstDate: string | null;
        lastConsumption: string | null;
        firstExpired: string | null;
      }[]
    >(
      `SELECT MIN(date)::text AS "firstDate",
              MAX(date) FILTER (WHERE type = 'CONSUMPTION')::text AS "lastConsumption",
              MIN(date) FILTER (WHERE type = 'EXPIRED')::text AS "firstExpired"
         FROM inventory_movements WHERE batch_id = $1`,
      [batchId],
    );
    return row;
  }

  // ── Movimientos ─────────────────────────────────────────────────────────

  async insertMovements(
    tx: Runner,
    rows: MovementData[],
    actorId: string,
  ): Promise<void> {
    for (const m of rows) {
      await tx.query(
        `INSERT INTO inventory_movements (id, operation_id, item_id, batch_id, type, quantity, date,
                                          reason, notes, location_id, group_id, pen_consumption_id,
                                          production_id, health_record_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)`,
        [
          new UUID().getValue(),
          m.operationId,
          m.itemId,
          m.batchId,
          m.type,
          m.quantity,
          m.date,
          m.reason,
          m.notes,
          m.locationId,
          m.groupId,
          m.penConsumptionId ?? null,
          m.productionId ?? null,
          m.healthRecordId ?? null,
          actorId,
        ],
      );
    }
  }

  /** Las filas de la operación a la que pertenece el movimiento. */
  async findOperation(
    tx: Runner,
    movementId: string,
  ): Promise<
    {
      id: string;
      itemId: string;
      batchId: string;
      type: MovementType;
      quantity: number;
      penConsumptionId: string | null;
      productionId: string | null;
      healthRecordId: string | null;
    }[]
  > {
    return tx.query(
      `SELECT m.id, m.item_id AS "itemId", m.batch_id AS "batchId", m.type, m.quantity::float8 AS quantity,
              m.pen_consumption_id AS "penConsumptionId", m.production_id AS "productionId",
              m.health_record_id AS "healthRecordId"
         FROM inventory_movements m
        WHERE m.operation_id = (SELECT operation_id FROM inventory_movements WHERE id = $1)`,
      [movementId],
    );
  }

  async removeOperation(tx: Runner, movementId: string): Promise<void> {
    await tx.query(
      `DELETE FROM inventory_movements
        WHERE operation_id = (SELECT operation_id FROM inventory_movements WHERE id = $1)`,
      [movementId],
    );
  }

  async findMovements(
    filters: MovementFilters,
    { page, limit }: PaginationParams,
  ): Promise<Paginated<MovementRow>> {
    const where = new Where(1);
    where.raw('i.deleted_at IS NULL');
    if (filters.itemId) where.add((p) => `x.item_id = ${p}`, filters.itemId);
    if (filters.category)
      where.add((p) => `i.category = ${p}`, filters.category);
    if (filters.type) where.add((p) => `x.type = ${p}`, filters.type);
    if (filters.from) where.add((p) => `x.date >= ${p}::date`, filters.from);
    if (filters.to) where.add((p) => `x.date <= ${p}::date`, filters.to);

    const from = `
      FROM (
        SELECT b.id, NULL::uuid AS operation_id,
               CASE WHEN pr.id IS NOT NULL THEN 'PRODUCED' ELSE 'PURCHASE' END AS type,
               b.received_on AS date,
               b.item_id, b.id AS batch_id, b.quantity, NULL::varchar AS reason, b.notes,
               NULL::uuid AS location_id, NULL::uuid AS group_id, NULL::uuid AS pen_consumption_id,
               pr.id AS production_id, NULL::uuid AS health_record_id, b.supplier, b.document_number,
               b.currency, b.unit_price, b.exchange_rate, b.purchase_quantity, b.purchase_unit,
               b.kg_per_unit, b.total_price, b.total_cost, b.proof_id IS NOT NULL AS has_proof,
               b.sale_payment_id, b.created_at, b.created_by
          FROM inventory_batches b
          LEFT JOIN inventory_productions pr ON pr.output_batch_id = b.id
        UNION ALL
        SELECT m.id, m.operation_id, m.type, m.date, m.item_id, m.batch_id, m.quantity, m.reason,
               m.notes, m.location_id, m.group_id, m.pen_consumption_id, m.production_id,
               m.health_record_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
               NULL, NULL, NULL, false, NULL::uuid, m.created_at, m.created_by
          FROM inventory_movements m
      ) x
      JOIN inventory_items i ON i.id = x.item_id
      JOIN inventory_batches b ON b.id = x.batch_id
      LEFT JOIN locations l ON l.id = x.location_id
      LEFT JOIN animal_groups g ON g.id = x.group_id
      LEFT JOIN users u ON u.id = x.created_by
      ${where.toString()}`;

    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total ${from}`,
      where.params,
    );
    const items = await this.db.query<MovementRow[]>(
      `SELECT x.id, x.operation_id AS "operationId", x.type, x.date::text AS date,
              json_build_object('id', i.id, 'name', i.name, 'category', i.category, 'unit', i.unit) AS item,
              json_build_object('id', b.id, 'batchNumber', b.batch_number, 'expiresOn', b.expires_on::text) AS batch,
              x.quantity::float8 AS quantity, b.unit_cost::float8 AS "unitCost",
              x.reason, x.notes,
              CASE WHEN l.id IS NOT NULL THEN json_build_object('id', l.id, 'name', l.name) END AS location,
              CASE WHEN g.id IS NOT NULL THEN json_build_object('id', g.id, 'name', g.name) END AS "group",
              x.pen_consumption_id AS "penConsumptionId", x.production_id AS "productionId",
              x.health_record_id AS "healthRecordId", x.supplier, x.document_number AS "documentNumber", x.currency,
              x.unit_price::float8 AS "unitPrice", x.exchange_rate::float8 AS "exchangeRate",
              x.purchase_quantity::float8 AS "purchaseQuantity", x.purchase_unit AS "purchaseUnit",
              x.kg_per_unit::float8 AS "kgPerUnit", x.total_price::float8 AS "totalPrice",
              x.total_cost::float8 AS "totalCost", x.has_proof AS "hasProof",
              ${SALE_PAYMENT_REF('x.sale_payment_id')} AS "salePayment",
              x.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy"
       ${from}
       ORDER BY x.date DESC, x.created_at DESC
       LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  // ── Reportes ────────────────────────────────────────────────────────────

  /** Compras y salidas del período, agrupadas por artículo, mes, tipo y destino. */
  findCostRows(
    from: string,
    to: string,
    category?: InventoryCategory,
  ): Promise<CostRow[]> {
    return this.db.query<CostRow[]>(
      `SELECT i.id AS "itemId", i.name, i.category, i.unit, x.month, x.type,
              x.location_id AS "locationId", l.name AS "locationName",
              x.group_id AS "groupId", g.name AS "groupName",
              SUM(x.quantity)::float8 AS quantity, SUM(x.cost)::float8 AS cost
         FROM (
           SELECT b.item_id, to_char(b.received_on, 'YYYY-MM') AS month,
                  CASE WHEN EXISTS (SELECT 1 FROM inventory_productions pr WHERE pr.output_batch_id = b.id)
                       THEN 'PRODUCED' ELSE 'PURCHASE' END AS type,
                  NULL::uuid AS location_id, NULL::uuid AS group_id,
                  b.quantity, b.total_cost AS cost
             FROM inventory_batches b
            WHERE b.received_on BETWEEN $1::date AND $2::date
           UNION ALL
           SELECT m.item_id, to_char(m.date, 'YYYY-MM'), m.type, m.location_id, m.group_id,
                  m.quantity, ROUND(m.quantity * b.unit_cost, 2)
             FROM inventory_movements m JOIN inventory_batches b ON b.id = m.batch_id
            WHERE m.date BETWEEN $1::date AND $2::date
         ) x
         JOIN inventory_items i ON i.id = x.item_id
         LEFT JOIN locations l ON l.id = x.location_id
         LEFT JOIN animal_groups g ON g.id = x.group_id
        WHERE i.deleted_at IS NULL AND ($3::varchar IS NULL OR i.category = $3)
        GROUP BY i.id, i.name, i.category, i.unit, x.month, x.type, x.location_id, l.name, x.group_id, g.name`,
      [from, to, category ?? null],
    );
  }

  /** Lotes con saldo vencidos o que vencen en los próximos días. */
  findExpiringBatches(today: string): Promise<ExpiringBatchRow[]> {
    return this.db.query<ExpiringBatchRow[]>(
      `SELECT b.id AS "batchId", i.id AS "itemId", i.name, i.category, i.unit,
              b.batch_number AS "batchNumber", b.expires_on::text AS "expiresOn",
              b.remaining::float8 AS remaining,
              ROUND(b.remaining * b.unit_cost, 2)::float8 AS value
         FROM (${BATCH_STOCK}) b
         JOIN inventory_items i ON i.id = b.item_id AND i.deleted_at IS NULL
        WHERE b.remaining > 0 AND b.expires_on <= $1::date + ${EXPIRING_DAYS}
        ORDER BY b.expires_on, i.name`,
      [today],
    );
  }
}
