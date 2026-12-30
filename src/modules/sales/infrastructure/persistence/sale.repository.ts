import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { escapeLike } from '@shared/infrastructure/persistence/escape-like';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type { Animal } from '@modules/animals/domain/models/animal.model';
import { persistAnimal } from '@modules/animals/infrastructure/persistence/repositories/animal.typeorm.repository';
import type {
  PaymentRow,
  ReturnRow,
  SaleLineRow,
  SaleRow,
} from '../../application/sales.views';
import type { Currency } from '@modules/exchange-rates/domain/currency';
import type { SoldLine } from '../../domain/sales-report';
import {
  PaymentMoney,
  balanceOf,
  fromCents,
  settlePayment,
  settleRefund,
  toCents,
} from '../../domain/sale-rules';
import {
  InstallmentInput,
  InstallmentRow,
  adjustInstallments,
  installmentStates,
  lateFeesDue,
} from '../../domain/credit-rules';
import {
  CollectionStatus,
  CommissionType,
  PaymentKind,
  PaymentMethod,
  SaleChannel,
  SaleStatus,
} from '../../domain/sales.enums';
import { expireReservations } from './offer.repository';
import { SqlConditions, animalRefSql } from './sql-conditions';

export interface PaymentData extends PaymentMoney {
  kind: PaymentKind;
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  /** En la moneda de la venta (solo en pagos). */
  discount: number;
  proofId: string | null;
  /** Lo entregado en un pago en especie (copia para el recibo). */
  goods: PaymentGood[] | null;
}

/** Bien entregado en un pago en especie, como quedó en el pago. */
export interface PaymentGood {
  name: string;
  category: string;
  purchaseQuantity: number;
  purchaseUnit: string;
  kgPerUnit: number | null;
  /** En la unidad del artículo (los alimentos, en kg). */
  quantity: number;
  unit: string;
  /** En la moneda del pago. */
  value: number;
}

/** Pago recién guardado, para lo que se registra con él (los bienes de un pago en especie). */
export interface SavedPayment {
  paymentId: string;
  saleNumber: number;
  receiptNumber: number;
}

/** Se ejecuta dentro de la transacción del pago, después de guardarlo. */
export type PaymentHook = (
  manager: EntityManager,
  saved: SavedPayment,
) => Promise<void>;

export interface LineCommission {
  type: CommissionType;
  value: number;
  /** En Bs. */
  amount: number;
}

export interface SaleData {
  channel: SaleChannel;
  eventName: string | null;
  customerId: string;
  soldOn: string;
  currency: Currency;
  exchangeRate: number | null;
  discount: number;
  notes: string | null;
  seller: {
    id: string;
    /** Comisión por defecto de la venta (la del vendedor o la indicada). */
    commissionType: CommissionType;
    commissionValue: number;
    commissionAmount: number;
  } | null;
  /** Animales con su estado ya cambiado a vendido, sin guardar. */
  lines: {
    animal: Animal;
    price: number;
    commission: LineCommission | null;
  }[];
  /** Con lo que descuenta del saldo, en la moneda de la venta. */
  payment: (PaymentData & { applied: number }) | null;
  credit: {
    interestPercent: number | null;
    interestAmount: number;
    lateFeePercent: number | null;
    /** Con la cuota 0 (pago inicial). */
    installments: InstallmentInput[];
  } | null;
  returnTerms: { days: number; penaltyPercent: number } | null;
  /** Fecha prevista de pago del saldo (sin crédito). */
  dueOn: string | null;
}

export interface ReturnData {
  returnedOn: string;
  reason: string;
  penaltyPercent: number;
  creditAmount: number;
  penaltyAmount: number;
  damagesAmount: number;
  damagesDetail: string | null;
  lineIds: string[];
  /** Animales con su estado ya devuelto a vivo, sin guardar. */
  animals: Animal[];
}

export interface ProofData {
  id: string;
  fileKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface SaleFilters {
  search?: string;
  status?: SaleStatus;
  channel?: SaleChannel;
  collectionStatus?: CollectionStatus;
  overdue?: boolean;
  customerId?: string;
  sellerId?: string;
  from?: string;
  to?: string;
  /** Con comisión, pagada (true) o por pagar (false). */
  commissionPaid?: boolean;
  /** Solo ventas con vendedor. */
  withSeller?: boolean;
  /** Solo las del vendedor de este usuario o las que cargó él. */
  ownerUserId?: string;
}

/** Hoy en la cabaña. */
const TODAY = `(now() AT TIME ZONE 'America/La_Paz')::date`;

const SALE_FROM = `
  FROM sales s
  JOIN customers c ON c.id = s.customer_id
  LEFT JOIN sellers v ON v.id = s.seller_id
  LEFT JOIN users vu ON vu.id = v.user_id AND vu.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE return_id IS NULL)::int AS animals, SUM(price) AS subtotal
                        FROM sale_lines WHERE sale_id = s.id) t
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(credit_amount), 0) AS returned,
                             COALESCE(SUM(penalty_amount + damages_amount), 0) AS charges
                        FROM sale_returns WHERE sale_id = s.id) r
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(late_fee), 0) AS late_fees,
                             COALESCE(SUM(amount + late_fee) FILTER (WHERE due_on < ${TODAY}), 0) AS due_before_today
                        FROM sale_installments WHERE sale_id = s.id) i
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(CASE WHEN kind = 'REFUND' THEN -1 ELSE 1 END
                                              * COALESCE(applied_amount, amount)), 0) AS paid,
                             COALESCE(SUM(discount), 0) AS discounts
                        FROM sale_payments WHERE sale_id = s.id AND voided_at IS NULL) p`;

const TOTAL =
  '(t.subtotal - s.discount - r.returned + r.charges + s.interest_amount + i.late_fees)';
/** Lo cobrado más los descuentos de los pagos. */
const SETTLED = '(p.paid + p.discounts)';
const OVERDUE = `(s.cancelled_at IS NULL AND (
    (s.is_credit AND i.due_before_today > ${SETTLED})
    OR (NOT s.is_credit AND s.due_on < ${TODAY} AND ${SETTLED} < ${TOTAL})))`;

const SALE_COLUMNS = `
  s.id, s.number, s.channel, s.event_name AS "eventName",
  json_build_object('id', c.id, 'name', c.name) AS customer,
  CASE WHEN v.id IS NOT NULL THEN json_build_object('id', v.id,
    'name', COALESCE(NULLIF(concat_ws(' ', vu.first_name, vu.paternal_last_name, vu.maternal_last_name), ''), v.name)) END AS seller,
  v.user_id AS "sellerUserId",
  s.sold_on::text AS "soldOn", s.due_on::text AS "dueOn", s.notes,
  t.animals, s.currency, s.exchange_rate::float8 AS "exchangeRate", t.subtotal::float8 AS subtotal,
  s.discount::float8 AS discount, r.returned::float8 AS returned, r.charges::float8 AS charges,
  s.interest_amount::float8 AS "interestAmount", i.late_fees::float8 AS "lateFees",
  ${TOTAL}::float8 AS total, p.paid::float8 AS paid, p.discounts::float8 AS discounts,
  s.is_credit AS "isCredit", s.interest_percent::float8 AS "interestPercent",
  s.late_fee_percent::float8 AS "lateFeePercent", s.return_days AS "returnDays",
  s.return_penalty_percent::float8 AS "returnPenaltyPercent", ${OVERDUE} AS overdue,
  s.commission_type AS "commissionType", s.commission_value::float8 AS "commissionValue",
  s.commission_amount::float8 AS "commissionAmount",
  s.commission_paid_on::text AS "commissionPaidOn",
  s.cancelled_at AS "cancelledAt", s.cancel_reason AS "cancelReason",
  s.created_at AS "createdAt", s.created_by AS "createdBy"`;

const COLLECTION_SQL: Record<CollectionStatus, string> = {
  [CollectionStatus.PENDING]: `${SETTLED} = 0 AND ${TOTAL} > 0`,
  [CollectionStatus.PARTIAL]: `${SETTLED} > 0 AND ${SETTLED} < ${TOTAL}`,
  [CollectionStatus.PAID]: `${SETTLED} >= ${TOTAL}`,
};

@Injectable()
export class SaleRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  // ---------- Consultas ----------

  async findPaginated(
    filters: SaleFilters,
    { page, limit }: PaginationParams,
  ): Promise<Paginated<SaleRow>> {
    const where = this.conditions(filters);
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total ${SALE_FROM} ${where.toString()}`,
      where.params,
    );
    const items = await this.db.query<SaleRow[]>(
      `SELECT ${SALE_COLUMNS} ${SALE_FROM} ${where.toString()}
        ORDER BY s.sold_on DESC, s.number DESC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  findAll(filters: SaleFilters): Promise<SaleRow[]> {
    const where = this.conditions(filters);
    return this.db.query<SaleRow[]>(
      `SELECT ${SALE_COLUMNS} ${SALE_FROM} ${where.toString()}
        ORDER BY s.sold_on DESC, s.number DESC`,
      where.params,
    );
  }

  async findById(id: string): Promise<SaleRow | null> {
    const rows = await this.db.query<SaleRow[]>(
      `SELECT ${SALE_COLUMNS} ${SALE_FROM} WHERE s.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  findLines(saleId: string): Promise<SaleLineRow[]> {
    return this.db.query<SaleLineRow[]>(
      `SELECT l.id, ${animalRefSql('a')} AS animal, l.price::float8 AS price,
              l.is_active AS "isActive", l.return_id AS "returnId",
              l.commission_type AS "commissionType", l.commission_value::float8 AS "commissionValue",
              l.commission_amount::float8 AS "commissionAmount"
         FROM sale_lines l JOIN animals a ON a.id = l.animal_id
        WHERE l.sale_id = $1 ORDER BY a.ear_tag NULLS LAST, l.id`,
      [saleId],
    );
  }

  findPayments(saleId: string): Promise<PaymentRow[]> {
    return this.db.query<PaymentRow[]>(
      `SELECT sp.id, sp.receipt_number AS "receiptNumber", sp.kind, sp.paid_on::text AS "paidOn",
              sp.amount::float8 AS amount, sp.currency, sp.exchange_rate::float8 AS "exchangeRate",
              COALESCE(sp.applied_amount, sp.amount)::float8 AS "appliedAmount",
              sp.discount::float8 AS discount, sp.method, sp.reference, sp.notes,
              CASE WHEN pp.id IS NOT NULL THEN json_build_object(
                'fileName', pp.file_name, 'mimeType', pp.mime_type, 'sizeBytes', pp.size_bytes) END AS proof,
              sp.voided_at AS "voidedAt", sp.void_reason AS "voidReason",
              sp.created_at AS "createdAt", sp.created_by AS "createdBy",
              sp.goods
         FROM sale_payments sp LEFT JOIN payment_proofs pp ON pp.id = sp.proof_id
        WHERE sp.sale_id = $1 ORDER BY sp.receipt_number`,
      [saleId],
    );
  }

  findInstallments(saleId: string): Promise<InstallmentRow[]> {
    return this.db.query<InstallmentRow[]>(
      `SELECT id, number, due_on::text AS "dueOn", amount::float8 AS amount, late_fee::float8 AS "lateFee"
         FROM sale_installments WHERE sale_id = $1 ORDER BY number`,
      [saleId],
    );
  }

  /** Recargos por mora aplicados, con la fecha en que se aplicaron. */
  findLateFees(
    saleId: string,
  ): Promise<
    { number: number; dueOn: string; lateFee: number; appliedOn: string }[]
  > {
    return this.db.query(
      `SELECT number, due_on::text AS "dueOn", late_fee::float8 AS "lateFee",
              late_fee_applied_on::text AS "appliedOn"
         FROM sale_installments
        WHERE sale_id = $1 AND late_fee > 0 AND late_fee_applied_on IS NOT NULL
        ORDER BY number`,
      [saleId],
    );
  }

  findReturns(saleId: string): Promise<ReturnRow[]> {
    return this.db.query<ReturnRow[]>(
      `SELECT r.id, r.returned_on::text AS "returnedOn", r.reason,
              r.penalty_percent::float8 AS "penaltyPercent", r.credit_amount::float8 AS "creditAmount",
              r.penalty_amount::float8 AS "penaltyAmount", r.damages_amount::float8 AS "damagesAmount",
              r.damages_detail AS "damagesDetail",
              (SELECT json_agg(${animalRefSql('a')} ORDER BY a.ear_tag)
                 FROM sale_lines l JOIN animals a ON a.id = l.animal_id WHERE l.return_id = r.id) AS animals,
              r.created_at AS "createdAt", r.created_by AS "createdBy"
         FROM sale_returns r WHERE r.sale_id = $1 ORDER BY r.created_at`,
      [saleId],
    );
  }

  /** Archivo de un comprobante, con la venta y el pago a los que pertenece. */
  async findProof(id: string): Promise<
    | (ProofData & {
        createdBy: string | null;
        paymentId: string | null;
        saleId: string | null;
      })
    | null
  > {
    const rows = await this.db.query<
      (ProofData & {
        createdBy: string | null;
        paymentId: string | null;
        saleId: string | null;
      })[]
    >(
      `SELECT pp.id, pp.file_key AS "fileKey", pp.file_name AS "fileName", pp.mime_type AS "mimeType",
              pp.size_bytes AS "sizeBytes", pp.created_by AS "createdBy",
              sp.id AS "paymentId", sp.sale_id AS "saleId"
         FROM payment_proofs pp LEFT JOIN sale_payments sp ON sp.proof_id = pp.id
        WHERE pp.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async findProofOfPayment(
    saleId: string,
    paymentId: string,
  ): Promise<ProofData | null> {
    const rows = await this.db.query<ProofData[]>(
      `SELECT pp.id, pp.file_key AS "fileKey", pp.file_name AS "fileName", pp.mime_type AS "mimeType",
              pp.size_bytes AS "sizeBytes"
         FROM sale_payments sp JOIN payment_proofs pp ON pp.id = sp.proof_id
        WHERE sp.id = $1 AND sp.sale_id = $2`,
      [paymentId, saleId],
    );
    return rows[0] ?? null;
  }

  async createProof(data: ProofData, actorId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO payment_proofs (id, file_key, file_name, mime_type, size_bytes, created_by)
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

  /** Borra los comprobantes subidos hace más de un día que no se usaron. */
  async deleteUnusedProofs(): Promise<string[]> {
    const rows = await this.db.query<{ file_key: string }[]>(
      // En un CTE: un DELETE ... RETURNING directo devuelve [filas, cantidad].
      `WITH gone AS (
         DELETE FROM payment_proofs pp
          WHERE pp.created_at < now() - interval '1 day'
            AND NOT EXISTS (SELECT 1 FROM sale_payments sp WHERE sp.proof_id = pp.id)
          RETURNING file_key)
       SELECT file_key FROM gone`,
    );
    return rows.map((r) => r.file_key);
  }

  /** Venta vigente en la que figura el animal. */
  async findActiveByAnimal(animalId: string): Promise<SaleRow | null> {
    const rows = await this.db.query<SaleRow[]>(
      `SELECT ${SALE_COLUMNS} ${SALE_FROM}
        WHERE s.id = (SELECT sale_id FROM sale_lines WHERE animal_id = $1 AND is_active)`,
      [animalId],
    );
    return rows[0] ?? null;
  }

  /** Animales de las ventas vigentes del período. */
  findSoldLines(from?: string, to?: string): Promise<SoldLine[]> {
    const where = new SqlConditions();
    where
      .add('l.is_active')
      .when(from, (v) => `s.sold_on >= ${where.param(v)}::date`)
      .when(to, (v) => `s.sold_on <= ${where.param(v)}::date`);
    return this.db.query<SoldLine[]>(
      `SELECT s.id AS "saleId", s.sold_on::text AS "soldOn", s.channel, s.event_name AS "eventName",
              json_build_object('id', c.id, 'name', c.name) AS customer,
              a.species, a.genetic_category AS "geneticCategory", l.price::float8 AS price
         FROM sale_lines l
         JOIN sales s ON s.id = l.sale_id
         JOIN customers c ON c.id = s.customer_id
         JOIN animals a ON a.id = l.animal_id
         ${where.toString()}
        ORDER BY s.sold_on, s.number, l.id`,
      where.params,
    );
  }

  private conditions(filters: SaleFilters): SqlConditions {
    const where = new SqlConditions();
    const term = filters.search?.trim();
    where
      .when(
        filters.status,
        (v) =>
          `s.cancelled_at IS ${v === SaleStatus.CANCELLED ? 'NOT NULL' : 'NULL'}`,
      )
      .equals('s.channel', filters.channel)
      .equals('s.customer_id', filters.customerId)
      .equals('s.seller_id', filters.sellerId)
      .when(filters.from, (v) => `s.sold_on >= ${where.param(v)}::date`)
      .when(filters.to, (v) => `s.sold_on <= ${where.param(v)}::date`)
      .when(
        filters.collectionStatus,
        (v) => `s.cancelled_at IS NULL AND ${COLLECTION_SQL[v]}`,
      )
      .when(filters.overdue, (v) => (v ? OVERDUE : `${OVERDUE} IS NOT TRUE`))
      .when(filters.ownerUserId, (v) => {
        const id = where.param(v);
        return `(v.user_id = ${id} OR s.created_by = ${id})`;
      })
      .when(filters.withSeller || undefined, () => 's.seller_id IS NOT NULL')
      .when(
        filters.commissionPaid,
        (v) => `s.commission_paid_on IS ${v ? 'NOT NULL' : 'NULL'}`,
      )
      .when(term || undefined, (t) => {
        const like = where.param(`%${escapeLike(t)}%`);
        const number = /^\d{1,9}$/.test(t)
          ? `s.number = ${where.param(Number(t))} OR `
          : '';
        return `(${number}c.name ILIKE ${like} OR s.event_name ILIKE ${like} OR EXISTS (
          SELECT 1 FROM sale_lines l JOIN animals a ON a.id = l.animal_id
           WHERE l.sale_id = s.id AND (a.ear_tag ILIKE ${like} OR a.name ILIKE ${like})))`;
      });
    return where;
  }

  // ---------- Escritura ----------

  /**
   * Registra la venta en una sola transacción: documento, líneas, pago
   * inicial, cierre de ofertas y reservas, y salida de los animales.
   */
  async create(
    data: SaleData,
    today: string,
    actorId: string,
    onPayment?: PaymentHook,
  ): Promise<string> {
    const saleId = new UUID().getValue();
    const animalIds = data.lines.map((l) => l.animal.getId());
    await this.db.transaction(async (manager) => {
      await this.lockAliveAnimals(manager, animalIds);
      await expireReservations(manager, animalIds, today, actorId);
      await this.assertNotReservedForOthers(
        manager,
        animalIds,
        data.customerId,
      );

      const number = await nextNumber(manager, 'sales', 'number');
      const installments = data.credit?.installments ?? [];
      await manager.query(
        `INSERT INTO sales (id, number, channel, event_name, customer_id, seller_id, sold_on, due_on,
                            discount, notes, commission_type, commission_value, commission_amount,
                            created_by, updated_by, currency, exchange_rate,
                            is_credit, interest_percent, interest_amount, late_fee_percent,
                            return_days, return_penalty_percent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, $15, $16,
                 $17, $18, $19, $20, $21, $22)`,
        [
          saleId,
          number,
          data.channel,
          data.eventName,
          data.customerId,
          data.seller?.id ?? null,
          data.soldOn,
          installments.at(-1)?.dueOn ?? data.dueOn,
          data.discount,
          data.notes,
          data.seller?.commissionType ?? null,
          data.seller?.commissionValue ?? null,
          data.seller?.commissionAmount ?? null,
          actorId,
          data.currency,
          data.exchangeRate,
          data.credit !== null,
          data.credit?.interestPercent ?? null,
          data.credit?.interestAmount ?? 0,
          data.credit?.lateFeePercent ?? null,
          data.returnTerms?.days ?? null,
          data.returnTerms?.penaltyPercent ?? null,
        ],
      );
      for (const line of data.lines) {
        await manager.query(
          `INSERT INTO sale_lines (id, sale_id, animal_id, price, created_by, updated_by,
                                   commission_type, commission_value, commission_amount)
           VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8)`,
          [
            new UUID().getValue(),
            saleId,
            line.animal.getId(),
            line.price,
            actorId,
            line.commission?.type ?? null,
            line.commission?.value ?? null,
            line.commission?.amount ?? null,
          ],
        );
      }
      for (const [number, inst] of installments.entries()) {
        await manager.query(
          `INSERT INTO sale_installments (id, sale_id, number, due_on, amount, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6)`,
          [
            new UUID().getValue(),
            saleId,
            number,
            inst.dueOn,
            inst.amount,
            actorId,
          ],
        );
      }
      if (data.payment) {
        const saved = await insertPayment(
          manager,
          saleId,
          data.payment,
          actorId,
        );
        await onPayment?.(manager, {
          paymentId: saved.id,
          saleNumber: number,
          receiptNumber: saved.number,
        });
      }
      await manager.query(
        `UPDATE sale_offers
            SET closed_on = $2, close_reason = 'SOLD', updated_by = $3, updated_at = now()
          WHERE animal_id = ANY($1::uuid[]) AND closed_on IS NULL AND deleted_at IS NULL`,
        [animalIds, today, actorId],
      );
      await manager.query(
        `UPDATE animal_reservations
            SET status = 'FULFILLED', sale_id = $2, updated_by = $3, updated_at = now()
          WHERE animal_id = ANY($1::uuid[]) AND status = 'ACTIVE' AND deleted_at IS NULL`,
        [animalIds, saleId, actorId],
      );
      await saveAnimals(
        manager,
        data.lines.map((l) => l.animal),
        actorId,
      );
    });
    return saleId;
  }

  async update(
    id: string,
    data: {
      notes: string | null;
      returnTerms: { days: number; penaltyPercent: number } | null;
      /** Solo sin crédito (en crédito la fija la última cuota). */
      dueOn?: string | null;
    },
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE sales SET notes = $2, return_days = $3, return_penalty_percent = $4,
                        due_on = CASE WHEN $6::boolean AND NOT is_credit THEN $7::date ELSE due_on END,
                        updated_by = $5, updated_at = now() WHERE id = $1`,
      [
        id,
        data.notes,
        data.returnTerms?.days ?? null,
        data.returnTerms?.penaltyPercent ?? null,
        actorId,
        data.dueOn !== undefined,
        data.dueOn ?? null,
      ],
    );
  }

  /** Anula la venta. `animals` ya vienen con el estado devuelto, sin guardar. */
  async cancel(
    id: string,
    reason: string,
    animals: Animal[],
    actorId: string,
  ): Promise<void> {
    await this.db.transaction(async (manager) => {
      const sale = await this.lockSale(manager, id);
      if (sale.commissionPaidOn) {
        throw new ConflictException(
          'La comisión de esta venta ya se pagó: quite primero el pago de la comisión',
        );
      }
      if (sale.hasPayments) {
        throw new ConflictException(
          'La venta tiene pagos registrados: anule primero los pagos',
        );
      }
      if (sale.hasReturns) {
        throw new ConflictException(
          'La venta tiene devoluciones registradas: no se puede anular',
        );
      }
      await manager.query(
        `UPDATE sales SET cancelled_at = now(), cancelled_by = $3, cancel_reason = $2,
                          updated_by = $3, updated_at = now()
          WHERE id = $1`,
        [id, reason, actorId],
      );
      await manager.query(
        `UPDATE sale_lines SET is_active = false, updated_by = $2, updated_at = now()
          WHERE sale_id = $1`,
        [id, actorId],
      );
      await saveAnimals(manager, animals, actorId);
    });
  }

  /**
   * Registra un pago o una devolución de dinero. Antes aplica los recargos por
   * mora que correspondan a hoy, para cobrar lo que de verdad se debe.
   */
  async addPayment(
    saleId: string,
    payment: PaymentData,
    today: string,
    actorId: string,
    onPayment?: PaymentHook,
  ): Promise<string> {
    return this.db.transaction(async (manager) => {
      await this.lockSale(manager, saleId);
      await applyLateFees(manager, today, saleId, actorId);
      const sale = await this.lockSale(manager, saleId);
      const balance = balanceOf(sale.total, sale.settled);
      const applied =
        payment.kind === PaymentKind.REFUND
          ? settleRefund(payment, sale.currency, -balance)
          : settlePayment(payment, sale.currency, balance, payment.discount);
      const saved = await insertPayment(
        manager,
        saleId,
        { ...payment, applied },
        actorId,
      );
      await onPayment?.(manager, {
        paymentId: saved.id,
        saleNumber: sale.number,
        receiptNumber: saved.number,
      });
      return saved.id;
    });
  }

  /**
   * Registra la devolución de animales: salen de la venta y vuelven a la
   * cabaña, su comisión se anula y, en crédito, bajan las cuotas impagas.
   */
  async createReturn(
    saleId: string,
    data: ReturnData,
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await this.db.transaction(async (manager) => {
      const sale = await this.lockSale(manager, saleId);
      if (sale.commissionPaidOn) {
        throw new ConflictException(
          'La comisión de esta venta ya se pagó: quite primero el pago de la comisión',
        );
      }
      const active = await manager.query<{ id: string }[]>(
        `SELECT id FROM sale_lines WHERE sale_id = $1 AND is_active AND id = ANY($2::uuid[])`,
        [saleId, data.lineIds],
      );
      if (active.length !== data.lineIds.length) {
        throw new ConflictException(
          'Algún animal ya fue devuelto o no pertenece a esta venta',
        );
      }
      // Estado de las cuotas antes de la devolución.
      const states = sale.isCredit
        ? installmentStates(
            await this.installmentsOf(manager, saleId),
            sale.settled,
            data.returnedOn,
          )
        : [];

      await manager.query(
        `INSERT INTO sale_returns (id, sale_id, returned_on, reason, penalty_percent, credit_amount,
                                   penalty_amount, damages_amount, damages_detail, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [
          id,
          saleId,
          data.returnedOn,
          data.reason,
          data.penaltyPercent,
          data.creditAmount,
          data.penaltyAmount,
          data.damagesAmount,
          data.damagesDetail,
          actorId,
        ],
      );
      await manager.query(
        `UPDATE sale_lines
            SET is_active = false, return_id = $3,
                commission_amount = CASE WHEN commission_amount IS NULL THEN NULL ELSE 0 END,
                updated_by = $4, updated_at = now()
          WHERE sale_id = $1 AND id = ANY($2::uuid[])`,
        [saleId, data.lineIds, id, actorId],
      );
      if (sale.hasSeller) {
        await manager.query(
          `UPDATE sales
              SET commission_amount = (SELECT COALESCE(SUM(commission_amount), 0) FROM sale_lines
                                        WHERE sale_id = $1 AND is_active),
                  updated_by = $2, updated_at = now()
            WHERE id = $1`,
          [saleId, actorId],
        );
      }
      const change = fromCents(
        toCents(data.penaltyAmount) +
          toCents(data.damagesAmount) -
          toCents(data.creditAmount),
      );
      for (const update of adjustInstallments(states, change)) {
        await manager.query(
          `UPDATE sale_installments SET amount = $2, updated_by = $3, updated_at = now() WHERE id = $1`,
          [update.id, update.amount, actorId],
        );
      }
      await saveAnimals(manager, data.animals, actorId);
    });
    return id;
  }

  private installmentsOf(
    manager: EntityManager,
    saleId: string,
  ): Promise<InstallmentRow[]> {
    return manager.query<InstallmentRow[]>(
      `SELECT id, number, due_on::text AS "dueOn", amount::float8 AS amount, late_fee::float8 AS "lateFee"
         FROM sale_installments WHERE sale_id = $1 ORDER BY number`,
      [saleId],
    );
  }

  /** `onVoid` corre en la misma transacción (saca del inventario los bienes de un pago en especie). */
  async voidPayment(
    saleId: string,
    paymentId: string,
    reason: string,
    actorId: string,
    onVoid?: (manager: EntityManager) => Promise<void>,
  ): Promise<void> {
    await this.db.transaction(async (manager) => {
      await this.lockSale(manager, saleId);
      const [payment] = await manager.query<{ voided: boolean }[]>(
        `SELECT voided_at IS NOT NULL AS voided FROM sale_payments WHERE id = $1 AND sale_id = $2`,
        [paymentId, saleId],
      );
      if (!payment) throw new NotFoundException('Pago no encontrado');
      if (payment.voided)
        throw new ConflictException('El pago ya está anulado');
      await onVoid?.(manager);
      await manager.query(
        `UPDATE sale_payments SET voided_at = now(), voided_by = $3, void_reason = $2,
                                  updated_by = $3, updated_at = now()
          WHERE id = $1`,
        [paymentId, reason, actorId],
      );
    });
  }

  /** `paidOn` nulo quita el pago de la comisión (registrado por error). */
  async setCommissionPaid(
    saleId: string,
    paidOn: string | null,
    actorId: string,
  ): Promise<void> {
    await this.db.transaction(async (manager) => {
      const sale = await this.lockSale(manager, saleId);
      if (!sale.hasSeller) {
        throw new ConflictException('La venta no tiene vendedor ni comisión');
      }
      if (paidOn && sale.commissionPaidOn) {
        throw new ConflictException(
          `La comisión ya se pagó el ${sale.commissionPaidOn}`,
        );
      }
      if (!paidOn && !sale.commissionPaidOn) {
        throw new ConflictException('La comisión todavía no está pagada');
      }
      await manager.query(
        `UPDATE sales SET commission_paid_on = $2, updated_by = $3, updated_at = now() WHERE id = $1`,
        [saleId, paidOn, actorId],
      );
    });
  }

  // ---------- Bloqueos ----------

  /** Bloquea la venta (los pagos simultáneos esperan) y devuelve sus montos. */
  private async lockSale(manager: EntityManager, id: string) {
    const [sale] = await manager.query<
      {
        number: number;
        currency: Currency;
        cancelled: boolean;
        hasSeller: boolean;
        isCredit: boolean;
        commissionPaidOn: string | null;
      }[]
    >(
      `SELECT number, currency, cancelled_at IS NOT NULL AS cancelled, seller_id IS NOT NULL AS "hasSeller",
              is_credit AS "isCredit", commission_paid_on::text AS "commissionPaidOn"
         FROM sales WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!sale) throw new NotFoundException('Venta no encontrada');
    if (sale.cancelled) {
      throw new ConflictException(`La venta N.º ${sale.number} está anulada`);
    }
    // Aparte: el SELECT ... FOR UPDATE no ve los pagos confirmados mientras esperaba.
    const [amounts] = await manager.query<
      {
        total: number;
        settled: number;
        hasPayments: boolean;
        hasReturns: boolean;
      }[]
    >(
      `SELECT ${TOTAL}::float8 AS total, ${SETTLED}::float8 AS settled,
              EXISTS (SELECT 1 FROM sale_payments WHERE sale_id = s.id AND voided_at IS NULL) AS "hasPayments",
              EXISTS (SELECT 1 FROM sale_returns WHERE sale_id = s.id) AS "hasReturns"
         ${SALE_FROM} WHERE s.id = $1`,
      [id],
    );
    return { ...sale, ...amounts };
  }

  /** Bloquea los animales y comprueba que sigan en la cabaña. */
  private async lockAliveAnimals(
    manager: EntityManager,
    ids: string[],
  ): Promise<void> {
    const rows = await manager.query<{ label: string; alive: boolean }[]>(
      `SELECT COALESCE(ear_tag, name, id::text) AS label,
              status = 'ALIVE' AND deleted_at IS NULL AS alive
         FROM animals WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const gone = rows.filter((r) => !r.alive).map((r) => r.label);
    if (gone.length > 0 || rows.length < ids.length) {
      throw new ConflictException(
        `No se registró la venta: ya no están en la cabaña ${gone.join(', ')}`,
      );
    }
  }

  private async assertNotReservedForOthers(
    manager: EntityManager,
    animalIds: string[],
    customerId: string,
  ): Promise<void> {
    const rows = await manager.query<
      { label: string; customer: string; expires_on: string }[]
    >(
      `SELECT COALESCE(a.ear_tag, a.name, a.id::text) AS label, c.name AS customer,
              to_char(r.expires_on, 'DD/MM/YYYY') AS expires_on
         FROM animal_reservations r
         JOIN animals a ON a.id = r.animal_id
         JOIN customers c ON c.id = r.customer_id
        WHERE r.animal_id = ANY($1::uuid[]) AND r.status = 'ACTIVE' AND r.deleted_at IS NULL
          AND r.customer_id <> $2
        ORDER BY 1`,
      [animalIds, customerId],
    );
    if (rows.length > 0) {
      throw new ConflictException(
        `No se registró la venta: ${rows
          .map(
            (r) =>
              `${r.label} está reservado para ${r.customer} hasta el ${r.expires_on}`,
          )
          .join(' · ')}`,
      );
    }
  }
}

/** Guarda los animales con todo lo que depende de su estado. */
async function saveAnimals(
  manager: EntityManager,
  animals: Animal[],
  actorId: string,
): Promise<void> {
  for (const animal of animals) {
    await persistAnimal(manager, animal, undefined, {
      syncDamDeath: { actorId },
      syncPlacement: { actorId },
      syncSales: { actorId },
    });
  }
}

/**
 * Siguiente número correlativo, sin saltos: el bloqueo dura hasta el final de
 * la transacción, y si esta se deshace el número no se pierde.
 */
async function nextNumber(
  manager: EntityManager,
  table: 'sales' | 'sale_payments',
  column: 'number' | 'receipt_number',
): Promise<number> {
  await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
    `${table}.${column}`,
  ]);
  const [{ next }] = await manager.query<{ next: number }[]>(
    `SELECT COALESCE(MAX(${column}), 0) + 1 AS next FROM ${table}`,
  );
  return next;
}

async function insertPayment(
  manager: EntityManager,
  saleId: string,
  payment: PaymentData & { applied: number },
  actorId: string,
): Promise<{ id: string; number: number }> {
  const id = new UUID().getValue();
  const number = await nextNumber(manager, 'sale_payments', 'receipt_number');
  if (payment.proofId) {
    const [proof] = await manager.query<{ used: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM sale_payments WHERE proof_id = pp.id) AS used
         FROM payment_proofs pp WHERE pp.id = $1 FOR UPDATE`,
      [payment.proofId],
    );
    if (!proof) throw new NotFoundException('Comprobante no encontrado');
    if (proof.used) {
      throw new ConflictException('El comprobante ya está en otro pago');
    }
  }
  await manager.query(
    `INSERT INTO sale_payments (id, receipt_number, sale_id, paid_on, amount, method, reference, notes,
                                created_by, updated_by, currency, exchange_rate, applied_amount,
                                kind, discount, proof_id, goods)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      id,
      number,
      saleId,
      payment.paidOn,
      payment.amount,
      payment.method,
      payment.reference,
      payment.notes,
      actorId,
      payment.currency,
      payment.exchangeRate,
      payment.exchangeRate === null ? null : payment.applied,
      payment.kind,
      payment.discount,
      payment.proofId,
      payment.goods === null ? null : JSON.stringify(payment.goods),
    ],
  );
  return { id, number };
}

/**
 * Aplica el recargo por mora a las cuotas vencidas e impagas de una venta (una
 * vez por cuota). La venta ya debe estar bloqueada en `manager`. Devuelve
 * cuántas cuotas recibieron recargo.
 */
export async function applyLateFees(
  manager: EntityManager,
  today: string,
  saleId: string,
  actorId: string | null = null,
): Promise<number> {
  const [sale] = await manager.query<{ percent: number; settled: number }[]>(
    `SELECT s.late_fee_percent::float8 AS percent, ${SETTLED}::float8 AS settled
       ${SALE_FROM}
      WHERE s.id = $1 AND s.is_credit AND s.cancelled_at IS NULL AND s.late_fee_percent > 0`,
    [saleId],
  );
  if (!sale) return 0;
  const rows = await manager.query<
    (InstallmentRow & { lateFeeApplied: boolean })[]
  >(
    `SELECT id, number, due_on::text AS "dueOn", amount::float8 AS amount, late_fee::float8 AS "lateFee",
            late_fee_applied_on IS NOT NULL AS "lateFeeApplied"
       FROM sale_installments WHERE sale_id = $1 ORDER BY number`,
    [saleId],
  );
  const fees = lateFeesDue(rows, sale.settled, sale.percent, today);
  for (const fee of fees) {
    await manager.query(
      `UPDATE sale_installments
          SET late_fee = $2, late_fee_applied_on = $3, updated_by = $4, updated_at = now()
        WHERE id = $1 AND late_fee_applied_on IS NULL`,
      [fee.id, fee.lateFee, today, actorId],
    );
  }
  return fees.length;
}

/**
 * Recargo por mora de todas las ventas a crédito con cuotas vencidas sin
 * recargo (lo corre la revisión diaria). Cada venta, en su transacción y
 * bloqueada, para no cruzarse con un cobro.
 */
export async function applyAllLateFees(
  db: DataSource,
  today: string,
): Promise<number> {
  const candidates = await db.query<{ id: string }[]>(
    `SELECT s.id FROM sales s
      WHERE s.is_credit AND s.cancelled_at IS NULL AND s.late_fee_percent > 0
        AND EXISTS (SELECT 1 FROM sale_installments x
                     WHERE x.sale_id = s.id AND x.number > 0 AND x.due_on < $1::date
                       AND x.late_fee_applied_on IS NULL)`,
    [today],
  );
  let applied = 0;
  for (const { id } of candidates) {
    applied += await db.transaction(async (manager) => {
      await manager.query(`SELECT 1 FROM sales WHERE id = $1 FOR UPDATE`, [id]);
      return applyLateFees(manager, today, id);
    });
  }
  return applied;
}

export interface DueInstallmentRow {
  installmentId: string;
  saleId: string;
  saleNumber: number;
  customerName: string;
  currency: Currency;
  number: number;
  dueOn: string;
  pending: number;
  total: number;
}

/**
 * Cuotas (no el pago inicial) con saldo pendiente que vencen hasta `until`,
 * de las ventas a crédito vigentes. Lo pagado cubre las cuotas en orden.
 */
export async function dueInstallments(
  db: DataSource,
  today: string,
  until: string,
): Promise<DueInstallmentRow[]> {
  const sales = await db.query<
    {
      id: string;
      number: number;
      customerName: string;
      currency: Currency;
      settled: number;
      installments: InstallmentRow[];
    }[]
  >(
    `SELECT s.id, s.number, c.name AS "customerName", s.currency, ${SETTLED}::float8 AS settled,
            (SELECT json_agg(json_build_object('id', x.id, 'number', x.number, 'dueOn', x.due_on::text,
                                               'amount', x.amount::float8, 'lateFee', x.late_fee::float8)
                             ORDER BY x.number)
               FROM sale_installments x WHERE x.sale_id = s.id) AS installments
       ${SALE_FROM}
      WHERE s.is_credit AND s.cancelled_at IS NULL AND ${SETTLED} < ${TOTAL}
        AND EXISTS (SELECT 1 FROM sale_installments x
                     WHERE x.sale_id = s.id AND x.number > 0 AND x.due_on <= $1::date)`,
    [until],
  );
  return sales.flatMap((sale) =>
    installmentStates(sale.installments, sale.settled, today)
      .filter((s) => s.number > 0 && s.dueOn <= until && s.pending > 0)
      .map((s) => ({
        installmentId: s.id,
        saleId: sale.id,
        saleNumber: sale.number,
        customerName: sale.customerName,
        currency: sale.currency,
        number: s.number,
        dueOn: s.dueOn,
        pending: s.pending,
        total: s.amount + s.lateFee,
      })),
  );
}
