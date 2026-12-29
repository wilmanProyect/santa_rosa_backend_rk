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

/** Stock y costo promedio de un artículo (para la fórmula y su costo estimado). */
const ITEM_STOCK_COST = (alias: string) => `
  (SELECT json_build_object(
     'stock', COALESCE(SUM(s.remaining), 0)::float8,
     'averageCost', CASE WHEN SUM(s.remaining) > 0
       THEN (SUM(s.remaining * s.unit_cost) / SUM(s.remaining))::float8 END)
     FROM (SELECT b.unit_cost, b.quantity + COALESCE((
             SELECT SUM(CASE WHEN m.type = 'ADJUSTMENT_IN' THEN m.quantity ELSE -m.quantity END)
               FROM inventory_movements m WHERE m.batch_id = b.id), 0) AS remaining
             FROM inventory_batches b WHERE b.item_id = ${alias}.id) s
    WHERE s.remaining > 0)`;

export interface RecipeLineRow {
  itemId: string;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  isActive: boolean;
  quantity: number;
  stock: number;
  averageCost: number | null;
}

export interface RecipeRow {
  id: string;
  name: string;
  output: {
    id: string;
    name: string;
    category: InventoryCategory;
    unit: InventoryUnit;
  };
  baseQuantity: number;
  notes: string | null;
  isActive: boolean;
  lines: RecipeLineRow[];
  productions: number;
  lastProduction: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
  updatedAt: Date;
}

export interface RecipeData {
  outputItemId: string;
  name: string;
  baseQuantity: number;
  notes: string | null;
  isActive: boolean;
  lines: { itemId: string; quantity: number }[];
}

export interface ProductionRow {
  id: string;
  date: string;
  recipe: { id: string; name: string } | null;
  output: {
    id: string;
    name: string;
    category: InventoryCategory;
    unit: InventoryUnit;
  };
  batch: {
    id: string;
    batchNumber: string | null;
    expiresOn: string | null;
    remaining: number;
    movements: number;
  };
  plannedQuantity: number | null;
  producedQuantity: number;
  inputCost: number;
  inputs: number;
  inputNames: string[];
  notes: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

export interface ProductionInputRow {
  itemId: string;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  quantity: number;
  cost: number;
  batches: {
    batchId: string;
    batchNumber: string | null;
    expiresOn: string | null;
    quantity: number;
    unitCost: number;
  }[];
}

export interface ProductionFilters {
  outputItemId?: string;
  recipeId?: string;
  inputItemId?: string;
  from?: string;
  to?: string;
}

const RECIPE_SELECT = `
  SELECT r.id, r.name, r.base_quantity::float8 AS "baseQuantity", r.notes, r.is_active AS "isActive",
         json_build_object('id', o.id, 'name', o.name, 'category', o.category, 'unit', o.unit) AS output,
         COALESCE((
           SELECT json_agg(json_build_object(
                    'itemId', i.id, 'name', i.name, 'category', i.category, 'unit', i.unit,
                    'isActive', i.is_active, 'quantity', l.quantity::float8,
                    'stock', (${ITEM_STOCK_COST('i')}->>'stock')::float8,
                    'averageCost', (${ITEM_STOCK_COST('i')}->>'averageCost')::float8
                  ) ORDER BY l.position)
             FROM inventory_recipe_lines l JOIN inventory_items i ON i.id = l.item_id
            WHERE l.recipe_id = r.id), '[]') AS lines,
         (SELECT COUNT(*) FROM inventory_productions p WHERE p.recipe_id = r.id)::int AS productions,
         (SELECT MAX(p.date)::text FROM inventory_productions p WHERE p.recipe_id = r.id) AS "lastProduction",
         r.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy", r.updated_at AS "updatedAt"
    FROM inventory_recipes r
    JOIN inventory_items o ON o.id = r.output_item_id
    LEFT JOIN users u ON u.id = r.created_by`;

const PRODUCTION_SELECT = `
  SELECT p.id, p.date::text AS date,
         CASE WHEN r.id IS NOT NULL THEN json_build_object('id', r.id, 'name', r.name) END AS recipe,
         json_build_object('id', o.id, 'name', o.name, 'category', o.category, 'unit', o.unit) AS output,
         json_build_object(
           'id', b.id, 'batchNumber', b.batch_number, 'expiresOn', b.expires_on::text,
           'remaining', (b.quantity + COALESCE((
              SELECT SUM(CASE WHEN m.type = 'ADJUSTMENT_IN' THEN m.quantity ELSE -m.quantity END)
                FROM inventory_movements m WHERE m.batch_id = b.id), 0))::float8,
           'movements', (SELECT COUNT(*) FROM inventory_movements m WHERE m.batch_id = b.id)
         ) AS batch,
         p.planned_quantity::float8 AS "plannedQuantity",
         p.produced_quantity::float8 AS "producedQuantity",
         p.input_cost::float8 AS "inputCost",
         (SELECT COUNT(DISTINCT m.item_id) FROM inventory_movements m WHERE m.production_id = p.id)::int AS inputs,
         COALESCE((SELECT array_agg(DISTINCT i.name ORDER BY i.name)
                     FROM inventory_movements m JOIN inventory_items i ON i.id = m.item_id
                    WHERE m.production_id = p.id), '{}') AS "inputNames",
         p.notes, p.created_at AS "createdAt", ${ACTOR('u')} AS "createdBy"
    FROM inventory_productions p
    JOIN inventory_items o ON o.id = p.output_item_id
    JOIN inventory_batches b ON b.id = p.output_batch_id
    LEFT JOIN inventory_recipes r ON r.id = p.recipe_id
    LEFT JOIN users u ON u.id = p.created_by`;

/** Fórmulas y elaboraciones. Los insumos y lo elaborado usan los lotes y movimientos del inventario. */
@Injectable()
export class InventoryProductionRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  // ── Fórmulas ────────────────────────────────────────────────────────────

  findRecipes(filters: {
    outputItemId?: string;
    status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
  }): Promise<RecipeRow[]> {
    const parts: string[] = [];
    const params: unknown[] = [];
    if (filters.outputItemId) {
      params.push(filters.outputItemId);
      parts.push(`r.output_item_id = $${params.length}`);
    }
    const status = filters.status ?? 'ACTIVE';
    if (status !== 'ALL') parts.push(`r.is_active = ${status === 'ACTIVE'}`);
    return this.db.query<RecipeRow[]>(
      `${RECIPE_SELECT} ${parts.length ? `WHERE ${parts.join(' AND ')}` : ''} ORDER BY r.name`,
      params,
    );
  }

  async findRecipe(id: string): Promise<RecipeRow | null> {
    const rows = await this.db.query<RecipeRow[]>(
      `${RECIPE_SELECT} WHERE r.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async recipeNameTaken(name: string, exceptId?: string): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `SELECT 1 FROM inventory_recipes WHERE lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2)`,
      [name, exceptId ?? null],
    );
    return rows.length > 0;
  }

  async saveRecipe(
    tx: Runner,
    id: string | null,
    data: RecipeData,
    actorId: string,
  ): Promise<string> {
    const recipeId = id ?? new UUID().getValue();
    if (id) {
      await tx.query(
        `UPDATE inventory_recipes
            SET output_item_id = $2, name = $3, base_quantity = $4, notes = $5, is_active = $6,
                updated_by = $7, updated_at = now()
          WHERE id = $1`,
        [
          id,
          data.outputItemId,
          data.name,
          data.baseQuantity,
          data.notes,
          data.isActive,
          actorId,
        ],
      );
      await tx.query(
        `DELETE FROM inventory_recipe_lines WHERE recipe_id = $1`,
        [id],
      );
    } else {
      await tx.query(
        `INSERT INTO inventory_recipes (id, output_item_id, name, base_quantity, notes, is_active,
                                        created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [
          recipeId,
          data.outputItemId,
          data.name,
          data.baseQuantity,
          data.notes,
          data.isActive,
          actorId,
        ],
      );
    }
    for (const [position, line] of data.lines.entries()) {
      await tx.query(
        `INSERT INTO inventory_recipe_lines (id, recipe_id, item_id, quantity, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [new UUID().getValue(), recipeId, line.itemId, line.quantity, position],
      );
    }
    return recipeId;
  }

  async removeRecipe(id: string): Promise<void> {
    await this.db.query(`DELETE FROM inventory_recipes WHERE id = $1`, [id]);
  }

  // ── Elaboraciones ───────────────────────────────────────────────────────

  async createProduction(
    tx: Runner,
    data: {
      id: string;
      recipeId: string | null;
      outputItemId: string;
      outputBatchId: string;
      date: string;
      plannedQuantity: number | null;
      producedQuantity: number;
      inputCost: number;
      notes: string | null;
    },
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO inventory_productions (id, recipe_id, output_item_id, output_batch_id, date,
                                          planned_quantity, produced_quantity, input_cost, notes,
                                          created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        data.id,
        data.recipeId,
        data.outputItemId,
        data.outputBatchId,
        data.date,
        data.plannedQuantity,
        data.producedQuantity,
        data.inputCost,
        data.notes,
        actorId,
      ],
    );
  }

  /** Lote de lo elaborado: entra al stock con el costo de sus insumos. */
  async createOutputBatch(
    tx: Runner,
    data: {
      itemId: string;
      unit: InventoryUnit;
      date: string;
      quantity: number;
      totalCost: number;
      unitCost: number;
      expiresOn: string | null;
      batchNumber: string | null;
      notes: string | null;
    },
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await tx.query(
      `INSERT INTO inventory_batches (id, item_id, received_on, batch_number, expires_on, quantity,
                                      currency, exchange_rate, unit_price, unit_cost, supplier,
                                      document_number, notes, purchase_quantity, purchase_unit,
                                      kg_per_unit, total_price, total_cost, proof_id,
                                      condition, responsible, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'BOB', NULL, $7, $7, NULL, NULL, $8, $6, $9,
               NULL, $10, $10, NULL, NULL, NULL, $11, $11)`,
      [
        id,
        data.itemId,
        data.date,
        data.batchNumber,
        data.expiresOn,
        data.quantity,
        data.unitCost,
        data.notes,
        data.unit,
        data.totalCost,
        actorId,
      ],
    );
    return id;
  }

  async findProduction(
    id: string,
    q: Runner = this.db,
  ): Promise<ProductionRow | null> {
    const rows = await q.query<ProductionRow[]>(
      `${PRODUCTION_SELECT} WHERE p.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  findInputs(id: string): Promise<ProductionInputRow[]> {
    return this.db.query<ProductionInputRow[]>(
      `SELECT i.id AS "itemId", i.name, i.category, i.unit,
              SUM(m.quantity)::float8 AS quantity,
              SUM(ROUND(m.quantity * b.unit_cost, 2))::float8 AS cost,
              json_agg(json_build_object(
                'batchId', b.id, 'batchNumber', b.batch_number, 'expiresOn', b.expires_on::text,
                'quantity', m.quantity::float8, 'unitCost', b.unit_cost::float8
              ) ORDER BY b.expires_on NULLS LAST, b.received_on) AS batches
         FROM inventory_movements m
         JOIN inventory_batches b ON b.id = m.batch_id
         JOIN inventory_items i ON i.id = m.item_id
        WHERE m.production_id = $1
        GROUP BY i.id, i.name, i.category, i.unit
        ORDER BY SUM(m.quantity) DESC, i.name`,
      [id],
    );
  }

  async listProductions(
    filters: ProductionFilters,
    { page, limit }: PaginationParams,
  ): Promise<
    Paginated<ProductionRow> & {
      totals: {
        productions: number;
        producedQuantity: number;
        inputCost: number;
      };
    }
  > {
    const parts: string[] = [];
    const params: unknown[] = [];
    const add = (sql: (p: string) => string, value: unknown) => {
      params.push(value);
      parts.push(sql(`$${params.length}`));
    };
    if (filters.outputItemId)
      add((p) => `p.output_item_id = ${p}`, filters.outputItemId);
    if (filters.recipeId) add((p) => `p.recipe_id = ${p}`, filters.recipeId);
    if (filters.inputItemId)
      add(
        (p) =>
          `EXISTS (SELECT 1 FROM inventory_movements x WHERE x.production_id = p.id AND x.item_id = ${p})`,
        filters.inputItemId,
      );
    if (filters.from) add((p) => `p.date >= ${p}::date`, filters.from);
    if (filters.to) add((p) => `p.date <= ${p}::date`, filters.to);
    const where = parts.length ? `WHERE ${parts.join(' AND ')}` : '';
    const [{ total, produced, cost }] = await this.db.query<
      { total: number; produced: number; cost: number }[]
    >(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(p.produced_quantity), 0)::float8 AS produced,
              COALESCE(SUM(p.input_cost), 0)::float8 AS cost
         FROM inventory_productions p ${where}`,
      params,
    );
    const items = await this.db.query<ProductionRow[]>(
      `${PRODUCTION_SELECT} ${where}
       ORDER BY p.date DESC, p.created_at DESC
       LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    return {
      items,
      total,
      page,
      limit,
      totals: {
        productions: total,
        producedQuantity: produced,
        inputCost: cost,
      },
    };
  }

  async updateNotes(
    id: string,
    notes: string | null,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE inventory_productions SET notes = $2, updated_by = $3, updated_at = now() WHERE id = $1`,
      [id, notes, actorId],
    );
  }

  /** Anula: borra la elaboración (y en cascada la salida de sus insumos) y su lote. */
  async removeProduction(
    tx: Runner,
    id: string,
    outputBatchId: string,
  ): Promise<void> {
    await tx.query(`DELETE FROM inventory_productions WHERE id = $1`, [id]);
    await tx.query(`DELETE FROM inventory_batches WHERE id = $1`, [
      outputBatchId,
    ]);
  }
}
