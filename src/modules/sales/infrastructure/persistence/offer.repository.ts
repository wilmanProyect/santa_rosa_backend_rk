import { Injectable } from '@nestjs/common';
import type { Currency } from '@modules/exchange-rates/domain/currency';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type {
  AnimalStatus,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import type { OfferRow, ReservationView } from '../../application/sales.views';
import type {
  CommissionType,
  ReservationStatus,
} from '../../domain/sales.enums';
import { SqlConditions, animalRefSql } from './sql-conditions';

export interface OfferFilters {
  search?: string;
  species?: Species;
  sex?: Sex;
  reserved?: boolean;
  animalId?: string;
}

/** Lo que hace falta saber de un animal para ofrecerlo, reservarlo o venderlo. */
export interface SellableAnimal {
  id: string;
  label: string;
  status: AnimalStatus;
  isExternal: boolean;
  price: number | null;
  priceCurrency: Currency;
  offerId: string | null;
  offerPrice: number | null;
  offerCurrency: Currency | null;
  offerCommission: { type: CommissionType; value: number } | null;
}

const parentSql = (alias: string) =>
  `CASE WHEN ${alias}.id IS NOT NULL THEN
     json_build_object('id', ${alias}.id, 'earTag', ${alias}.ear_tag, 'name', ${alias}.name) END`;

/** `$today` se reemplaza por el marcador de la fecha de hoy. */
const OFFER_FROM = `
  FROM sale_offers o
  JOIN animals a ON a.id = o.animal_id
  JOIN breeds b ON b.id = a.breed_id
  LEFT JOIN animals dam ON dam.id = a.dam_id
  LEFT JOIN animals sire ON sire.id = a.sire_id
  LEFT JOIN animal_reservations r ON r.animal_id = a.id AND r.status = 'ACTIVE'
        AND r.deleted_at IS NULL AND r.expires_on >= $today::date
  LEFT JOIN customers rc ON rc.id = r.customer_id`;

const OFFER_COLUMNS = `
  o.id, o.currency, o.list_price::float8 AS "listPrice", o.notes, o.offered_on::text AS "offeredOn",
  CASE WHEN o.commission_type IS NOT NULL THEN json_build_object(
    'type', o.commission_type, 'value', o.commission_value::float8) END AS commission,
  o.closed_on::text AS "closedOn", o.close_reason AS "closeReason",
  json_build_object('id', a.id, 'earTag', a.ear_tag, 'name', a.name, 'species', a.species,
    'sex', a.sex, 'birthDate', a.birth_date::text, 'breed', b.name,
    'geneticCategory', a.genetic_category, 'geneticCategoryConfirmed', a.genetic_category_confirmed,
    'absidRegistry', a.absid_registry) AS animal,
  ${parentSql('dam')} AS dam, ${parentSql('sire')} AS sire,
  CASE WHEN r.id IS NOT NULL THEN json_build_object('id', r.id,
    'customer', json_build_object('id', rc.id, 'name', rc.name),
    'expiresOn', r.expires_on::text) END AS reservation,
  (SELECT COALESCE(json_agg(json_build_object('weighedAt', w.weighed_at::text,
            'weightKg', w.weight_kg::float8, 'type', w.type, 'isEstimated', w.is_estimated)
            ORDER BY w.weighed_at, w.created_at), '[]'::json)
     FROM animal_weighings w WHERE w.animal_id = a.id AND w.deleted_at IS NULL) AS weighings`;

/** Animales en oferta y reservas. */
@Injectable()
export class OfferRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Ofertas abiertas (el catálogo), por especie, sexo y arete. */
  async findOpen(
    filters: OfferFilters,
    { page, limit }: PaginationParams,
    today: string,
  ): Promise<Paginated<OfferRow>> {
    const where = new SqlConditions();
    const from = OFFER_FROM.replace('$today', where.param(today));
    where
      .add('o.closed_on IS NULL AND o.deleted_at IS NULL')
      .equals('a.species', filters.species)
      .equals('a.sex', filters.sex)
      .equals('a.id', filters.animalId)
      .when(filters.reserved, (v) => `r.id IS ${v ? 'NOT NULL' : 'NULL'}`)
      .search(filters.search, ['a.ear_tag', 'a.name', 'a.absid_registry']);
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total ${from} ${where.toString()}`,
      where.params,
    );
    const items = await this.db.query<OfferRow[]>(
      `SELECT ${OFFER_COLUMNS} ${from} ${where.toString()}
        ORDER BY a.species DESC, a.sex DESC, a.ear_tag NULLS LAST, a.id
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  async findById(id: string, today: string): Promise<OfferRow | null> {
    const rows = await this.db.query<OfferRow[]>(
      `SELECT ${OFFER_COLUMNS} ${OFFER_FROM.replace('$today', '$2')}
        WHERE o.id = $1 AND o.deleted_at IS NULL`,
      [id, today],
    );
    return rows[0] ?? null;
  }

  async findSellable(ids: string[]): Promise<Map<string, SellableAnimal>> {
    const rows = await this.db.query<SellableAnimal[]>(
      `SELECT a.id, COALESCE(a.ear_tag, a.name, 'Animal ' || left(a.id::text, 8)) AS label,
              a.status, a.is_external AS "isExternal", a.price::float8 AS price, a.price_currency AS "priceCurrency",
              o.id AS "offerId", o.list_price::float8 AS "offerPrice", o.currency AS "offerCurrency",
              CASE WHEN o.commission_type IS NOT NULL THEN json_build_object(
                'type', o.commission_type, 'value', o.commission_value::float8) END AS "offerCommission"
         FROM animals a
         LEFT JOIN sale_offers o ON o.animal_id = a.id AND o.closed_on IS NULL AND o.deleted_at IS NULL
        WHERE a.id = ANY($1::uuid[]) AND a.deleted_at IS NULL`,
      [ids],
    );
    return new Map(rows.map((r) => [r.id, r]));
  }

  async createMany(
    offers: {
      animalId: string;
      currency: Currency;
      listPrice: number;
      notes: string | null;
      commission: { type: CommissionType; value: number } | null;
    }[],
    offeredOn: string,
    actorId: string,
  ): Promise<string[]> {
    return this.db.transaction(async (manager) => {
      const ids: string[] = [];
      for (const offer of offers) {
        const id = new UUID().getValue();
        await manager.query(
          `INSERT INTO sale_offers (id, animal_id, list_price, notes, offered_on, created_by, updated_by, currency,
                                    commission_type, commission_value)
           VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9)`,
          [
            id,
            offer.animalId,
            offer.listPrice,
            offer.notes,
            offeredOn,
            actorId,
            offer.currency,
            offer.commission?.type ?? null,
            offer.commission?.value ?? null,
          ],
        );
        ids.push(id);
      }
      return ids;
    });
  }

  async update(
    id: string,
    data: {
      currency: Currency;
      listPrice: number;
      notes: string | null;
      commission: { type: CommissionType; value: number } | null;
    },
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE sale_offers SET list_price = $2, notes = $3, updated_by = $4, updated_at = now(), currency = $5,
                              commission_type = $6, commission_value = $7
        WHERE id = $1`,
      [
        id,
        data.listPrice,
        data.notes,
        actorId,
        data.currency,
        data.commission?.type ?? null,
        data.commission?.value ?? null,
      ],
    );
  }

  async withdraw(id: string, today: string, actorId: string): Promise<void> {
    await this.db.query(
      `UPDATE sale_offers
          SET closed_on = $2, close_reason = 'WITHDRAWN', updated_by = $3, updated_at = now()
        WHERE id = $1 AND closed_on IS NULL`,
      [id, today, actorId],
    );
  }

  // ---------- Reservas ----------

  private readonly reservationSelect = (today: string) => `
    SELECT r.id, ${animalRefSql('a')} AS animal,
           json_build_object('id', c.id, 'name', c.name) AS customer,
           r.reserved_on::text AS "reservedOn", r.expires_on::text AS "expiresOn",
           CASE WHEN r.status = 'ACTIVE' AND r.expires_on < ${today}::date
                THEN 'EXPIRED' ELSE r.status END AS status,
           r.sale_id AS "saleId", r.notes, r.cancel_reason AS "cancelReason"
      FROM animal_reservations r
      JOIN animals a ON a.id = r.animal_id
      JOIN customers c ON c.id = r.customer_id`;

  async findReservations(
    filters: {
      status?: ReservationStatus;
      customerId?: string;
      animalId?: string;
    },
    { page, limit }: PaginationParams,
    today: string,
  ): Promise<Paginated<ReservationView>> {
    const where = new SqlConditions();
    const base = `SELECT * FROM (${this.reservationSelect(where.param(today))}
      WHERE r.deleted_at IS NULL) x`;
    where
      .equals('x.status', filters.status)
      .equals(`(x.customer->>'id')`, filters.customerId)
      .equals(`(x.animal->>'id')`, filters.animalId);
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM (${base} ${where.toString()}) t`,
      where.params,
    );
    const items = await this.db.query<ReservationView[]>(
      `${base} ${where.toString()}
        ORDER BY (x.status = 'ACTIVE') DESC, x."expiresOn" DESC, x.id
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  async findReservation(
    id: string,
    today: string,
  ): Promise<ReservationView | null> {
    const rows = await this.db.query<ReservationView[]>(
      `${this.reservationSelect('$2')} WHERE r.id = $1 AND r.deleted_at IS NULL`,
      [id, today],
    );
    return rows[0] ?? null;
  }

  /** Crea la reserva. Las vencidas del animal pasan antes a EXPIRED. */
  async createReservation(
    data: {
      animalId: string;
      customerId: string;
      reservedOn: string;
      expiresOn: string;
      notes: string | null;
    },
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await this.db.transaction(async (manager) => {
      await expireReservations(
        manager,
        [data.animalId],
        data.reservedOn,
        actorId,
      );
      await manager.query(
        `INSERT INTO animal_reservations
           (id, animal_id, customer_id, reserved_on, expires_on, notes, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [
          id,
          data.animalId,
          data.customerId,
          data.reservedOn,
          data.expiresOn,
          data.notes,
          actorId,
        ],
      );
    });
    return id;
  }

  async updateReservation(
    id: string,
    data: { expiresOn: string; notes: string | null },
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE animal_reservations SET expires_on = $2, notes = $3, updated_by = $4, updated_at = now()
        WHERE id = $1 AND status = 'ACTIVE'`,
      [id, data.expiresOn, data.notes, actorId],
    );
  }

  async cancelReservation(
    id: string,
    reason: string,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE animal_reservations
          SET status = 'CANCELLED', cancel_reason = $2, updated_by = $3, updated_at = now()
        WHERE id = $1 AND status = 'ACTIVE'`,
      [id, reason, actorId],
    );
  }
}

/** Marca como EXPIRED las reservas activas que pasaron su fecha. */
export async function expireReservations(
  manager: EntityManager,
  animalIds: string[],
  today: string,
  actorId: string,
): Promise<void> {
  await manager.query(
    `UPDATE animal_reservations SET status = 'EXPIRED', updated_by = $3, updated_at = now()
      WHERE animal_id = ANY($1::uuid[]) AND status = 'ACTIVE' AND expires_on < $2::date`,
    [animalIds, today, actorId],
  );
}
