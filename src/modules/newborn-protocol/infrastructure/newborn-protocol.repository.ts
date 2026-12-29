import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import type { Species } from '@modules/animals/domain/enums/animal.enums';
import type { ApplicationStatus } from '../domain/newborn-protocol.rules';

export interface Runner {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
}

export interface ProtocolItemRow {
  id: string;
  stepId: string;
  product: { id: string; name: string; isActive: boolean } | null;
  productName: string;
  type: string;
  doseQuantity: number | null;
  doseUnit: string | null;
  route: string | null;
  position: number;
  isActive: boolean;
  /** Medicamento del inventario ligado al producto (de ahí se descuenta). */
  stockItem: { id: string; name: string; unit: string } | null;
  applications: number;
}

export interface ProtocolStepRow {
  id: string;
  name: string;
  stage: string | null;
  ageDays: number;
  notes: string | null;
  isActive: boolean;
  items: ProtocolItemRow[];
  applications: number;
  updatedAt: Date;
}

export interface ItemData {
  productId: string | null;
  productName: string;
  type: string;
  doseQuantity: number | null;
  doseUnit: string | null;
  route: string | null;
}

export interface AnimalRef {
  id: string;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: string;
  birthDate: string;
  location: { id: string; name: string } | null;
}

export interface PendingRow {
  animal: AnimalRef;
  stepId: string;
  dueDate: string;
  items: {
    itemId: string;
    status: ApplicationStatus | 'PENDING';
    applicationId: string | null;
  }[];
}

export interface ApplicationRow {
  id: string;
  animalId: string;
  itemId: string;
  status: ApplicationStatus;
  date: string;
  healthRecordId: string | null;
  reason: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

const ACTOR = (
  alias: string,
) => `CASE WHEN ${alias}.id IS NOT NULL THEN json_build_object('id', ${alias}.id,
  'name', concat_ws(' ', ${alias}.first_name, ${alias}.paternal_last_name)) END`;

const ITEM_JSON = `json_build_object(
  'id', it.id, 'stepId', it.step_id,
  'product', CASE WHEN vp.id IS NOT NULL THEN json_build_object('id', vp.id, 'name', vp.name, 'isActive', vp.is_active) END,
  'productName', it.product_name, 'type', it.type,
  'doseQuantity', it.dose_quantity::float8, 'doseUnit', it.dose_unit, 'route', it.route,
  'position', it.position, 'isActive', it.is_active,
  'stockItem', CASE WHEN ii.id IS NOT NULL THEN json_build_object('id', ii.id, 'name', ii.name, 'unit', ii.unit) END,
  'applications', (SELECT COUNT(*) FROM newborn_protocol_applications ap WHERE ap.item_id = it.id))`;

/** Crías que siguen el protocolo: vivas, de la cabaña, nacidas desde `tracking_from`. */
const TRACKED_ANIMALS = `
  SELECT a.id, a.ear_tag, a.name, a.species, a.sex, a.birth_date,
         l.id AS location_id, l.name AS location_name
    FROM animals a
    LEFT JOIN animal_movements mv ON mv.animal_id = a.id AND mv.left_on IS NULL AND mv.deleted_at IS NULL
    LEFT JOIN locations l ON l.id = mv.location_id
   WHERE a.deleted_at IS NULL AND a.status = 'ALIVE' AND NOT a.is_external
     AND a.birth_date IS NOT NULL
     AND a.birth_date >= (SELECT tracking_from FROM newborn_protocol_settings WHERE id = 1)`;

@Injectable()
export class NewbornProtocolRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  transaction<T>(fn: (tx: Runner) => Promise<T>): Promise<T> {
    return this.db.transaction((manager) => fn(manager));
  }

  /** El EntityManager de TypeORM de la transacción (para guardar entidades). */
  transactionWithManager<T>(
    fn: (manager: import('typeorm').EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(fn);
  }

  // ── Configuración ───────────────────────────────────────────────────────

  async getSettings(): Promise<{ trackingFrom: string; updatedAt: Date }> {
    const [row] = await this.db.query<
      { trackingFrom: string; updatedAt: Date }[]
    >(
      `SELECT tracking_from::text AS "trackingFrom", updated_at AS "updatedAt"
         FROM newborn_protocol_settings WHERE id = 1`,
    );
    return row;
  }

  async setTrackingFrom(date: string, actorId: string): Promise<void> {
    await this.db.query(
      `UPDATE newborn_protocol_settings SET tracking_from = $1, updated_by = $2, updated_at = now() WHERE id = 1`,
      [date, actorId],
    );
  }

  // ── Pasos y productos ───────────────────────────────────────────────────

  findSteps(q: Runner = this.db, id?: string): Promise<ProtocolStepRow[]> {
    return q.query<ProtocolStepRow[]>(
      `SELECT s.id, s.name, s.stage, s.age_days AS "ageDays", s.notes, s.is_active AS "isActive",
              s.updated_at AS "updatedAt",
              COALESCE((SELECT json_agg(${ITEM_JSON} ORDER BY it.is_active DESC, it.position)
                          FROM newborn_protocol_items it
                          LEFT JOIN veterinary_products vp ON vp.id = it.product_id
                          LEFT JOIN inventory_items ii ON ii.veterinary_product_id = it.product_id AND ii.deleted_at IS NULL
                         WHERE it.step_id = s.id), '[]') AS items,
              (SELECT COUNT(*) FROM newborn_protocol_applications ap
                 JOIN newborn_protocol_items it ON it.id = ap.item_id
                WHERE it.step_id = s.id)::int AS applications
         FROM newborn_protocol_steps s
        ${id ? 'WHERE s.id = $1' : ''}
        ORDER BY s.is_active DESC, s.age_days, s.created_at`,
      id ? [id] : [],
    );
  }

  async findStep(
    id: string,
    q: Runner = this.db,
  ): Promise<ProtocolStepRow | null> {
    return (await this.findSteps(q, id))[0] ?? null;
  }

  async insertStep(
    tx: Runner,
    data: {
      name: string;
      stage: string | null;
      ageDays: number;
      notes: string | null;
    },
    actorId: string,
  ): Promise<string> {
    const id = new UUID().getValue();
    await tx.query(
      `INSERT INTO newborn_protocol_steps (id, name, stage, age_days, notes, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [id, data.name, data.stage, data.ageDays, data.notes, actorId],
    );
    return id;
  }

  async updateStep(
    tx: Runner,
    id: string,
    data: {
      name: string;
      stage: string | null;
      ageDays: number;
      notes: string | null;
      isActive: boolean;
    },
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE newborn_protocol_steps
          SET name = $2, stage = $3, age_days = $4, notes = $5, is_active = $6, updated_by = $7, updated_at = now()
        WHERE id = $1`,
      [
        id,
        data.name,
        data.stage,
        data.ageDays,
        data.notes,
        data.isActive,
        actorId,
      ],
    );
  }

  async deleteStep(id: string): Promise<void> {
    await this.db.query(`DELETE FROM newborn_protocol_steps WHERE id = $1`, [
      id,
    ]);
  }

  async insertItem(
    tx: Runner,
    stepId: string,
    position: number,
    data: ItemData,
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO newborn_protocol_items (id, step_id, product_id, product_name, type, dose_quantity,
                                           dose_unit, route, position, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        new UUID().getValue(),
        stepId,
        data.productId,
        data.productName,
        data.type,
        data.doseQuantity,
        data.doseUnit,
        data.route,
        position,
        actorId,
      ],
    );
  }

  async updateItem(
    tx: Runner,
    id: string,
    position: number,
    data: ItemData,
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE newborn_protocol_items
          SET product_id = $2, product_name = $3, type = $4, dose_quantity = $5, dose_unit = $6,
              route = $7, position = $8, is_active = true, updated_by = $9, updated_at = now()
        WHERE id = $1`,
      [
        id,
        data.productId,
        data.productName,
        data.type,
        data.doseQuantity,
        data.doseUnit,
        data.route,
        position,
        actorId,
      ],
    );
  }

  /** Un producto que ya se aplicó no se borra (queda su historia): se desactiva. */
  async removeItem(tx: Runner, id: string, actorId: string): Promise<void> {
    const [{ used }] = await tx.query<{ used: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM newborn_protocol_applications WHERE item_id = $1) AS used`,
      [id],
    );
    if (used) {
      await tx.query(
        `UPDATE newborn_protocol_items SET is_active = false, updated_by = $2, updated_at = now() WHERE id = $1`,
        [id, actorId],
      );
    } else {
      await tx.query(`DELETE FROM newborn_protocol_items WHERE id = $1`, [id]);
    }
  }

  // ── Pendientes ──────────────────────────────────────────────────────────

  /** Pasos sin resolver (algún producto activo sin aplicar ni omitir) que tocan hasta `until`. */
  pending(
    until: string,
    filters: { stepId?: string; species?: Species; locationId?: string },
  ): Promise<PendingRow[]> {
    const params: unknown[] = [until];
    const where: string[] = [];
    const add = (sql: (p: string) => string, value: unknown) => {
      params.push(value);
      where.push(sql(`$${params.length}`));
    };
    if (filters.stepId) add((p) => `s.id = ${p}`, filters.stepId);
    if (filters.species) add((p) => `a.species = ${p}`, filters.species);
    if (filters.locationId)
      add((p) => `a.location_id = ${p}`, filters.locationId);
    return this.db.query<PendingRow[]>(
      `SELECT json_build_object('id', a.id, 'earTag', a.ear_tag, 'name', a.name, 'species', a.species,
                'sex', a.sex, 'birthDate', a.birth_date::text,
                'location', CASE WHEN a.location_id IS NOT NULL THEN json_build_object('id', a.location_id, 'name', a.location_name) END
              ) AS animal,
              s.id AS "stepId", (a.birth_date + s.age_days)::text AS "dueDate",
              json_agg(json_build_object('itemId', it.id, 'status', COALESCE(ap.status, 'PENDING'),
                                         'applicationId', ap.id) ORDER BY it.position) AS items
         FROM (${TRACKED_ANIMALS}) a
        CROSS JOIN newborn_protocol_steps s
         JOIN newborn_protocol_items it ON it.step_id = s.id AND it.is_active
         LEFT JOIN newborn_protocol_applications ap ON ap.animal_id = a.id AND ap.item_id = it.id
        WHERE s.is_active AND a.birth_date + s.age_days <= $1::date
          ${where.length ? `AND ${where.join(' AND ')}` : ''}
        GROUP BY a.id, a.ear_tag, a.name, a.species, a.sex, a.birth_date, a.location_id, a.location_name, s.id, s.age_days
       HAVING COUNT(*) FILTER (WHERE ap.id IS NULL) > 0
        ORDER BY a.birth_date + s.age_days, s.age_days, a.ear_tag NULLS LAST, a.id`,
      params,
    );
  }

  // ── Una cría ────────────────────────────────────────────────────────────

  async findAnimal(
    id: string,
  ): Promise<(AnimalRef & { isExternal: boolean; status: string }) | null> {
    const rows = await this.db.query<
      (AnimalRef & { isExternal: boolean; status: string })[]
    >(
      `SELECT a.id, a.ear_tag AS "earTag", a.name, a.species, a.sex, a.birth_date::text AS "birthDate",
              a.is_external AS "isExternal", a.status,
              CASE WHEN l.id IS NOT NULL THEN json_build_object('id', l.id, 'name', l.name) END AS location
         FROM animals a
         LEFT JOIN animal_movements mv ON mv.animal_id = a.id AND mv.left_on IS NULL AND mv.deleted_at IS NULL
         LEFT JOIN locations l ON l.id = mv.location_id
        WHERE a.id = $1 AND a.deleted_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  findApplications(animalId: string): Promise<ApplicationRow[]> {
    return this.db.query<ApplicationRow[]>(
      `SELECT ap.id, ap.animal_id AS "animalId", ap.item_id AS "itemId", ap.status, ap.date::text AS date,
              ap.health_record_id AS "healthRecordId", ap.reason, ap.created_at AS "createdAt",
              ${ACTOR('u')} AS "createdBy"
         FROM newborn_protocol_applications ap
         LEFT JOIN users u ON u.id = ap.created_by
        WHERE ap.animal_id = $1`,
      [animalId],
    );
  }

  /** Pares cría:producto ya resueltos (aplicados u omitidos). */
  async resolvedPairs(
    tx: Runner,
    animalIds: string[],
    itemIds: string[],
  ): Promise<Set<string>> {
    const rows = await tx.query<{ animalId: string; itemId: string }[]>(
      `SELECT animal_id AS "animalId", item_id AS "itemId" FROM newborn_protocol_applications
        WHERE animal_id = ANY($1::uuid[]) AND item_id = ANY($2::uuid[])
        FOR UPDATE`,
      [animalIds, itemIds],
    );
    return new Set(rows.map((r) => `${r.animalId}:${r.itemId}`));
  }

  async insertApplication(
    tx: Runner,
    data: {
      animalId: string;
      itemId: string;
      status: ApplicationStatus;
      date: string;
      healthRecordId: string | null;
      reason: string | null;
    },
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO newborn_protocol_applications (id, animal_id, item_id, status, date, health_record_id, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        new UUID().getValue(),
        data.animalId,
        data.itemId,
        data.status,
        data.date,
        data.healthRecordId,
        data.reason,
        actorId,
      ],
    );
  }

  async setRecordCost(
    tx: Runner,
    recordId: string,
    cost: number,
  ): Promise<void> {
    await tx.query(`UPDATE health_records SET cost = $2 WHERE id = $1`, [
      recordId,
      cost,
    ]);
  }

  async findApplication(id: string): Promise<ApplicationRow | null> {
    const rows = await this.db.query<ApplicationRow[]>(
      `SELECT ap.id, ap.animal_id AS "animalId", ap.item_id AS "itemId", ap.status, ap.date::text AS date,
              ap.health_record_id AS "healthRecordId", ap.reason, ap.created_at AS "createdAt", NULL AS "createdBy"
         FROM newborn_protocol_applications ap WHERE ap.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async deleteApplication(id: string): Promise<void> {
    await this.db.query(
      `DELETE FROM newborn_protocol_applications WHERE id = $1`,
      [id],
    );
  }
}
