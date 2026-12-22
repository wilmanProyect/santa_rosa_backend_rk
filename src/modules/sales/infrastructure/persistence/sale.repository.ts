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
  SaleLineRow,
  SaleRow,
} from '../../application/sales.views';
import type { Currency } from '@modules/exchange-rates/domain/currency';
import type { SoldLine } from '../../domain/sales-report';
import {
  PaymentMoney,
  balanceOf,
  settlePayment,
} from '../../domain/sale-rules';
import {
  CollectionStatus,
  CommissionType,
  PaymentMethod,
  SaleChannel,
  SaleStatus,
} from '../../domain/sales.enums';
import { expireReservations } from './offer.repository';
import { SqlConditions, animalRefSql } from './sql-conditions';

export interface PaymentData extends PaymentMoney {
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
}

export interface SaleData {
  channel: SaleChannel;
  eventName: string | null;
  customerId: string;
  soldOn: string;
  dueOn: string | null;
  currency: Currency;
  exchangeRate: number | null;
  discount: number;
  notes: string | null;
  seller: {
    id: string;
    commissionType: CommissionType;
    commissionValue: number;
    commissionAmount: number;
  } | null;
  /** Animales con su estado ya cambiado a vendido, sin guardar. */
  lines: { animal: Animal; price: number }[];
  /** Con lo que descuenta del saldo, en la moneda de la venta. */
  payment: (PaymentData & { applied: number }) | null;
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
}

const SALE_FROM = `
  FROM sales s
  JOIN customers c ON c.id = s.customer_id
  LEFT JOIN sellers v ON v.id = s.seller_id
  CROSS JOIN LATERAL (SELECT COUNT(*)::int AS animals, SUM(price) AS subtotal
                        FROM sale_lines WHERE sale_id = s.id) t
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(COALESCE(applied_amount, amount)), 0) AS paid
                        FROM sale_payments WHERE sale_id = s.id AND voided_at IS NULL) p`;

const SALE_COLUMNS = `
  s.id, s.number, s.channel, s.event_name AS "eventName",
  json_build_object('id', c.id, 'name', c.name) AS customer,
  CASE WHEN v.id IS NOT NULL THEN json_build_object('id', v.id, 'name', v.name) END AS seller,
  s.sold_on::text AS "soldOn", s.due_on::text AS "dueOn", s.notes,
  t.animals, s.currency, s.exchange_rate::float8 AS "exchangeRate", t.subtotal::float8 AS subtotal, s.discount::float8 AS discount,
  (t.subtotal - s.discount)::float8 AS total, p.paid::float8 AS paid,
  s.commission_type AS "commissionType", s.commission_value::float8 AS "commissionValue",
  s.commission_amount::float8 AS "commissionAmount",
  s.commission_paid_on::text AS "commissionPaidOn",
  s.cancelled_at AS "cancelledAt", s.cancel_reason AS "cancelReason",
  s.created_at AS "createdAt", s.created_by AS "createdBy"`;

const TOTAL = '(t.subtotal - s.discount)';

const COLLECTION_SQL: Record<CollectionStatus, string> = {
  [CollectionStatus.PENDING]: 'p.paid = 0',
  [CollectionStatus.PARTIAL]: `p.paid > 0 AND p.paid < ${TOTAL}`,
  [CollectionStatus.PAID]: `p.paid >= ${TOTAL}`,
};

@Injectable()
export class SaleRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  // ---------- Consultas ----------

  async findPaginated(
    filters: SaleFilters,
    { page, limit }: PaginationParams,
    today: string,
  ): Promise<Paginated<SaleRow>> {
    const where = this.conditions(filters, today);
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

  findAll(filters: SaleFilters, today: string): Promise<SaleRow[]> {
    const where = this.conditions(filters, today);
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
      `SELECT l.id, ${animalRefSql('a')} AS animal, l.price::float8 AS price
         FROM sale_lines l JOIN animals a ON a.id = l.animal_id
        WHERE l.sale_id = $1 ORDER BY a.ear_tag NULLS LAST, l.id`,
      [saleId],
    );
  }

  findPayments(saleId: string): Promise<PaymentRow[]> {
    return this.db.query<PaymentRow[]>(
      `SELECT id, receipt_number AS "receiptNumber", paid_on::text AS "paidOn",
              amount::float8 AS amount, currency, exchange_rate::float8 AS "exchangeRate",
              COALESCE(applied_amount, amount)::float8 AS "appliedAmount", method, reference, notes, voided_at AS "voidedAt",
              void_reason AS "voidReason", created_at AS "createdAt"
         FROM sale_payments WHERE sale_id = $1 ORDER BY receipt_number`,
      [saleId],
    );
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

  private conditions(filters: SaleFilters, today: string): SqlConditions {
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
      .when(filters.overdue, (v) => {
        const overdue = `(s.cancelled_at IS NULL AND s.due_on < ${where.param(today)}::date AND p.paid < ${TOTAL})`;
        return v ? overdue : `${overdue} IS NOT TRUE`;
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
      await manager.query(
        `INSERT INTO sales (id, number, channel, event_name, customer_id, seller_id, sold_on, due_on,
                            discount, notes, commission_type, commission_value, commission_amount,
                            created_by, updated_by, currency, exchange_rate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, $15, $16)`,
        [
          saleId,
          number,
          data.channel,
          data.eventName,
          data.customerId,
          data.seller?.id ?? null,
          data.soldOn,
          data.dueOn,
          data.discount,
          data.notes,
          data.seller?.commissionType ?? null,
          data.seller?.commissionValue ?? null,
          data.seller?.commissionAmount ?? null,
          actorId,
          data.currency,
          data.exchangeRate,
        ],
      );
      for (const line of data.lines) {
        await manager.query(
          `INSERT INTO sale_lines (id, sale_id, animal_id, price, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $5)`,
          [
            new UUID().getValue(),
            saleId,
            line.animal.getId(),
            line.price,
            actorId,
          ],
        );
      }
      if (data.payment) {
        await insertPayment(manager, saleId, data.payment, actorId);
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
    data: { dueOn: string | null; notes: string | null },
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE sales SET due_on = $2, notes = $3, updated_by = $4, updated_at = now() WHERE id = $1`,
      [id, data.dueOn, data.notes, actorId],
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
      if (sale.paid > 0) {
        throw new ConflictException(
          'La venta tiene pagos registrados: anule primero los pagos',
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

  async addPayment(
    saleId: string,
    payment: PaymentData,
    actorId: string,
  ): Promise<string> {
    return this.db.transaction(async (manager) => {
      const sale = await this.lockSale(manager, saleId);
      const applied = settlePayment(
        payment,
        sale.currency,
        balanceOf(sale.total, sale.paid),
      );
      return insertPayment(manager, saleId, { ...payment, applied }, actorId);
    });
  }

  async voidPayment(
    saleId: string,
    paymentId: string,
    reason: string,
    actorId: string,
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
        commissionPaidOn: string | null;
      }[]
    >(
      `SELECT number, currency, cancelled_at IS NOT NULL AS cancelled, seller_id IS NOT NULL AS "hasSeller",
              commission_paid_on::text AS "commissionPaidOn"
         FROM sales WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!sale) throw new NotFoundException('Venta no encontrada');
    if (sale.cancelled) {
      throw new ConflictException(`La venta N.º ${sale.number} está anulada`);
    }
    // Aparte: el SELECT ... FOR UPDATE no ve los pagos confirmados mientras esperaba.
    const [amounts] = await manager.query<{ total: number; paid: number }[]>(
      `SELECT ${TOTAL}::float8 AS total, p.paid::float8 AS paid ${SALE_FROM} WHERE s.id = $1`,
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
): Promise<string> {
  const id = new UUID().getValue();
  const number = await nextNumber(manager, 'sale_payments', 'receipt_number');
  await manager.query(
    `INSERT INTO sale_payments (id, receipt_number, sale_id, paid_on, amount, method, reference, notes,
                                created_by, updated_by, currency, exchange_rate, applied_amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12)`,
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
    ],
  );
  return id;
}
