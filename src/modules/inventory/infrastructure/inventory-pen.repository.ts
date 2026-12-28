import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type {
  InventoryCategory,
  InventoryUnit,
} from '../domain/inventory.enums';
import type { Runner } from './inventory.repository';

const ACTOR = (
  alias: string,
) => `CASE WHEN ${alias}.id IS NOT NULL THEN json_build_object('id', ${alias}.id,
  'name', concat_ws(' ', ${alias}.first_name, ${alias}.paternal_last_name)) END`;

/** Lo que vale cada consumo: su cantidad por el costo de su lote. */
const MOVEMENT_COST = 'ROUND(m.quantity * b.unit_cost, 2)';

export interface PenLocation {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
}

export interface PenConsumptionRow {
  id: string;
  date: string;
  location: { id: string; name: string; type: string };
  animalCount: number;
  countedAnimals: number;
  notes: string | null;
  /** Productos distintos del registro. */
  products: number;
  productNames: string[];
  totalCost: number;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
  updatedAt: Date;
}

export interface PenConsumptionLineRow {
  itemId: string;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  quantity: number;
  cost: number;
  /** De qué compras salió (FEFO). */
  batches: {
    batchId: string;
    batchNumber: string | null;
    expiresOn: string | null;
    quantity: number;
    unitCost: number;
  }[];
}

export interface PenConsumptionFilters {
  locationId?: string;
  itemId?: string;
  from?: string;
  to?: string;
}

export interface PenConsumptionTotals {
  records: number;
  animalCount: number;
  totalCost: number;
  /** Suma del costo por animal de cada registro: lo que costó cada animal en el período. */
  costPerAnimal: number;
}

/** Arma el WHERE de la lista con parámetros numerados desde $1. */
function whereOf(filters: PenConsumptionFilters): {
  sql: string;
  params: unknown[];
} {
  const parts: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (p: string) => string, value: unknown) => {
    params.push(value);
    parts.push(sql(`$${params.length}`));
  };
  if (filters.locationId)
    add((p) => `p.location_id = ${p}`, filters.locationId);
  if (filters.from) add((p) => `p.date >= ${p}::date`, filters.from);
  if (filters.to) add((p) => `p.date <= ${p}::date`, filters.to);
  if (filters.itemId)
    add(
      (p) =>
        `EXISTS (SELECT 1 FROM inventory_movements x WHERE x.pen_consumption_id = p.id AND x.item_id = ${p})`,
      filters.itemId,
    );
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

const PEN_SELECT = `
  SELECT p.id, p.date::text AS date,
         json_build_object('id', l.id, 'name', l.name, 'type', l.type) AS location,
         p.animal_count AS "animalCount", p.counted_animals AS "countedAnimals", p.notes,
         COALESCE(c.products, 0) AS products, COALESCE(c.names, '{}') AS "productNames",
         COALESCE(c.cost, 0)::float8 AS "totalCost",
         p.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy", p.updated_at AS "updatedAt"
    FROM inventory_pen_consumptions p
    JOIN locations l ON l.id = p.location_id
    LEFT JOIN users u ON u.id = p.created_by
    LEFT JOIN LATERAL (
      SELECT COUNT(DISTINCT m.item_id)::int AS products,
             array_agg(DISTINCT i.name ORDER BY i.name) AS names,
             SUM(${MOVEMENT_COST}) AS cost
        FROM inventory_movements m
        JOIN inventory_batches b ON b.id = m.batch_id
        JOIN inventory_items i ON i.id = m.item_id
       WHERE m.pen_consumption_id = p.id
    ) c ON true`;

/**
 * Consumos por corral: el registro (corral, fecha, animales) y sus productos,
 * que son consumos del inventario con `pen_consumption_id`.
 */
@Injectable()
export class InventoryPenRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async findLocation(id: string): Promise<PenLocation | null> {
    const rows = await this.db.query<PenLocation[]>(
      `SELECT id, name, type, is_active AS "isActive"
         FROM locations WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Animales que estaban en el corral ese día (entraron antes o ese día y no habían salido). */
  async countAnimals(
    locationId: string,
    date: string,
    q: Runner = this.db,
  ): Promise<number> {
    const [{ animals }] = await q.query<{ animals: number }[]>(
      `SELECT COUNT(DISTINCT m.animal_id)::int AS animals
         FROM animal_movements m
         JOIN animals a ON a.id = m.animal_id
        WHERE m.location_id = $1 AND m.deleted_at IS NULL AND a.deleted_at IS NULL
          AND m.entered_on <= $2::date AND (m.left_on IS NULL OR m.left_on > $2::date)`,
      [locationId, date],
    );
    return animals;
  }

  async create(
    tx: Runner,
    data: {
      locationId: string;
      date: string;
      animalCount: number;
      countedAnimals: number;
      notes: string | null;
    },
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await tx.query(
      `INSERT INTO inventory_pen_consumptions (id, location_id, date, animal_count, counted_animals,
                                               notes, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [
        id,
        data.locationId,
        data.date,
        data.animalCount,
        data.countedAnimals,
        data.notes,
        actorId,
      ],
    );
    return id;
  }

  async update(
    id: string,
    data: { animalCount: number; notes: string | null },
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE inventory_pen_consumptions
          SET animal_count = $2, notes = $3, updated_by = $4, updated_at = now()
        WHERE id = $1`,
      [id, data.animalCount, data.notes, actorId],
    );
  }

  /** Borra el registro y, en cascada, sus consumos: el stock vuelve a sus lotes. */
  async remove(id: string): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `DELETE FROM inventory_pen_consumptions WHERE id = $1 RETURNING id`,
      [id],
    );
    // TypeORM devuelve [filas, cantidad] en los DELETE con RETURNING.
    const deleted = Array.isArray(rows[0]) ? rows[0] : rows;
    return deleted.length > 0;
  }

  async findById(id: string): Promise<PenConsumptionRow | null> {
    const rows = await this.db.query<PenConsumptionRow[]>(
      `${PEN_SELECT} WHERE p.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  findLines(id: string): Promise<PenConsumptionLineRow[]> {
    return this.db.query<PenConsumptionLineRow[]>(
      `SELECT i.id AS "itemId", i.name, i.category, i.unit,
              SUM(m.quantity)::float8 AS quantity, SUM(${MOVEMENT_COST})::float8 AS cost,
              json_agg(json_build_object(
                'batchId', b.id, 'batchNumber', b.batch_number, 'expiresOn', b.expires_on::text,
                'quantity', m.quantity::float8, 'unitCost', b.unit_cost::float8
              ) ORDER BY b.expires_on NULLS LAST, b.received_on) AS batches
         FROM inventory_movements m
         JOIN inventory_batches b ON b.id = m.batch_id
         JOIN inventory_items i ON i.id = m.item_id
        WHERE m.pen_consumption_id = $1
        GROUP BY i.id, i.name, i.category, i.unit
        ORDER BY i.name`,
      [id],
    );
  }

  async list(
    filters: PenConsumptionFilters,
    { page, limit }: PaginationParams,
  ): Promise<Paginated<PenConsumptionRow>> {
    const where = whereOf(filters);
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM inventory_pen_consumptions p ${where.sql}`,
      where.params,
    );
    const items = await this.db.query<PenConsumptionRow[]>(
      `${PEN_SELECT} ${where.sql}
       ORDER BY p.date DESC, p.created_at DESC
       LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  async totals(filters: PenConsumptionFilters): Promise<PenConsumptionTotals> {
    const where = whereOf(filters);
    const [row] = await this.db.query<PenConsumptionTotals[]>(
      `SELECT COUNT(*)::int AS records,
              COALESCE(SUM(p.animal_count), 0)::int AS "animalCount",
              COALESCE(SUM(c.cost), 0)::float8 AS "totalCost",
              COALESCE(SUM(c.cost / p.animal_count), 0)::float8 AS "costPerAnimal"
         FROM inventory_pen_consumptions p
         LEFT JOIN LATERAL (
           SELECT SUM(${MOVEMENT_COST}) AS cost
             FROM inventory_movements m JOIN inventory_batches b ON b.id = m.batch_id
            WHERE m.pen_consumption_id = p.id
         ) c ON true
        ${where.sql}`,
      where.params,
    );
    return row;
  }
}
