import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface CostAnimalRow {
  id: string;
  earTag: string | null;
  name: string | null;
  species: string;
  status: string;
  statusDate: string | null;
  birthDate: string | null;
  entryOrigin: string | null;
  entryDate: string | null;
  isExternal: boolean;
  purchaseCost: number | null;
}

export interface HealthCostRow {
  id: string;
  date: string;
  type: string;
  product: string | null;
  cost: number | null;
}

export interface FeedCostRow {
  id: string;
  date: string;
  periodFrom: string;
  location: { id: string; name: string };
  days: number;
  points: number;
  share: number;
  /** Costo total del consumo. */
  totalCost: number;
}

export interface SaleRow {
  saleId: string;
  number: number;
  soldOn: string;
  price: number;
}

/** Lecturas para el costo de un animal: compra, sanidad y alimento repartido. */
@Injectable()
export class AnimalCostsRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async findAnimal(id: string): Promise<CostAnimalRow | null> {
    const rows = await this.db.query<CostAnimalRow[]>(
      `SELECT id, ear_tag AS "earTag", name, species, status,
              status_date::text AS "statusDate", birth_date::text AS "birthDate",
              entry_origin AS "entryOrigin", entry_date::text AS "entryDate",
              is_external AS "isExternal", purchase_cost::float8 AS "purchaseCost"
         FROM animals WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  async setPurchaseCost(
    id: string,
    cost: number | null,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE animals SET purchase_cost = $2, updated_by = $3, updated_at = now() WHERE id = $1`,
      [id, cost, actorId],
    );
  }

  /** Registros sanitarios del animal (con o sin costo), del más reciente al más antiguo. */
  health(animalId: string): Promise<HealthCostRow[]> {
    return this.db.query<HealthCostRow[]>(
      `SELECT h.id, h.applied_at::text AS date, h.type, p.name AS product,
              h.cost::float8 AS cost
         FROM health_records h
         LEFT JOIN veterinary_products p ON p.id = h.product_id
        WHERE h.animal_id = $1 AND h.deleted_at IS NULL
        ORDER BY h.applied_at DESC, h.created_at DESC`,
      [animalId],
    );
  }

  /** Su parte de cada consumo por corral, del más reciente al más antiguo. */
  feed(animalId: string): Promise<FeedCostRow[]> {
    return this.db.query<FeedCostRow[]>(
      `SELECT p.id, p.date::text AS date,
              COALESCE((SELECT max(x.date) + 1 FROM inventory_pen_consumptions x
                         WHERE x.location_id = p.location_id AND x.date < p.date), p.date)::text AS "periodFrom",
              json_build_object('id', l.id, 'name', l.name) AS location,
              pa.days, pa.points::float8 AS points, pa.share::float8 AS share,
              COALESCE(c.cost, 0)::float8 AS "totalCost"
         FROM pen_consumption_allocations pa
         JOIN inventory_pen_consumptions p ON p.id = pa.pen_consumption_id
         JOIN locations l ON l.id = p.location_id
         LEFT JOIN LATERAL (
           SELECT SUM(ROUND(m.quantity * b.unit_cost, 2)) AS cost
             FROM inventory_movements m JOIN inventory_batches b ON b.id = m.batch_id
            WHERE m.pen_consumption_id = p.id
         ) c ON true
        WHERE pa.animal_id = $1
        ORDER BY p.date DESC, p.created_at DESC`,
      [animalId],
    );
  }

  async sale(animalId: string): Promise<SaleRow | null> {
    const rows = await this.db.query<SaleRow[]>(
      `SELECT s.id AS "saleId", s.number, s.sold_on::text AS "soldOn", sl.price::float8 AS price
         FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id
        WHERE sl.animal_id = $1 AND sl.is_active AND s.cancelled_at IS NULL
          AND s.deleted_at IS NULL
        ORDER BY s.sold_on DESC LIMIT 1`,
      [animalId],
    );
    return rows[0] ?? null;
  }
}
