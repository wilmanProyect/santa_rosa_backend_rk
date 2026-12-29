import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import {
  AnimalStatus,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import { MovableAnimal } from '../../domain/movement-rules';
import {
  IMovementRepository,
  MovementBatch,
  MovementView,
  Occupancy,
  PlaceKey,
  PlacedAnimal,
} from '../../domain/repositories/herd.repository.interface';
import { AnimalMovementOrmEntity } from './entities/animal-movement.orm-entity';

/** Condición sobre el movimiento abierto `m` para una ubicación o un lote. */
function placeCondition(place: PlaceKey): [string, string] {
  return 'locationId' in place
    ? ['m.location_id = $1', place.locationId]
    : ['m.group_id = $1', place.groupId];
}

const PRESENT = `m.left_on IS NULL AND m.deleted_at IS NULL
  AND a.deleted_at IS NULL AND a.status = '${AnimalStatus.ALIVE}'`;

@Injectable()
export class MovementTypeormRepository implements IMovementRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async findMovableAnimals(ids: string[]): Promise<MovableAnimal[]> {
    if (ids.length === 0) return [];
    const rows = await this.dataSource.query<
      {
        id: string;
        ear_tag: string | null;
        name: string | null;
        status: AnimalStatus;
        is_external: boolean;
        birth_date: string | null;
        movement_id: string | null;
        location_id: string | null;
        group_id: string | null;
        entered_on: string | null;
      }[]
    >(
      `SELECT a.id, a.ear_tag, a.name, a.status, a.is_external,
              a.birth_date::text AS birth_date,
              m.id AS movement_id, m.location_id, m.group_id,
              m.entered_on::text AS entered_on
         FROM animals a
         LEFT JOIN animal_movements m
           ON m.animal_id = a.id AND m.left_on IS NULL AND m.deleted_at IS NULL
        WHERE a.id = ANY($1::uuid[]) AND a.deleted_at IS NULL`,
      [ids],
    );
    return rows.map((r) => ({
      id: r.id,
      label: r.ear_tag ?? r.name ?? `Animal ${r.id.slice(0, 8)}`,
      status: r.status,
      isExternal: r.is_external,
      birthDate: r.birth_date,
      open: r.movement_id
        ? {
            id: r.movement_id,
            locationId: r.location_id,
            groupId: r.group_id,
            enteredOn: r.entered_on!,
          }
        : null,
    }));
  }

  async animalIdsIn(place: PlaceKey): Promise<string[]> {
    const [condition, id] = placeCondition(place);
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT a.id FROM animal_movements m
         JOIN animals a ON a.id = m.animal_id
        WHERE ${condition} AND ${PRESENT}`,
      [id],
    );
    return rows.map((r) => r.id);
  }

  async animalsIn(place: PlaceKey): Promise<PlacedAnimal[]> {
    const [condition, id] = placeCondition(place);
    const rows = await this.dataSource.query<
      {
        id: string;
        ear_tag: string | null;
        name: string | null;
        species: Species;
        sex: Sex;
        birth_date: string | null;
        location_id: string | null;
        location_name: string | null;
        group_id: string | null;
        group_name: string | null;
        since: string;
      }[]
    >(
      `SELECT a.id, a.ear_tag, a.name, a.species, a.sex,
              a.birth_date::text AS birth_date,
              l.id AS location_id, l.name AS location_name,
              g.id AS group_id, g.name AS group_name,
              m.entered_on::text AS since
         FROM animal_movements m
         JOIN animals a ON a.id = m.animal_id
         LEFT JOIN locations l ON l.id = m.location_id
         LEFT JOIN animal_groups g ON g.id = m.group_id
        WHERE ${condition} AND ${PRESENT}
        ORDER BY a.ear_tag ASC NULLS LAST, a.name ASC NULLS LAST, a.id`,
      [id],
    );
    return rows.map((r) => ({
      id: r.id,
      earTag: r.ear_tag,
      name: r.name,
      species: r.species,
      sex: r.sex,
      birthDate: r.birth_date,
      location: r.location_id
        ? { id: r.location_id, name: r.location_name! }
        : null,
      group: r.group_id ? { id: r.group_id, name: r.group_name! } : null,
      since: r.since,
    }));
  }

  async occupancy(by: 'location' | 'group'): Promise<Map<string, Occupancy>> {
    const column = by === 'location' ? 'm.location_id' : 'm.group_id';
    const rows = await this.dataSource.query<
      { id: string; animals: number; males: number; females: number }[]
    >(
      `SELECT ${column} AS id, COUNT(*)::int AS animals,
              COUNT(*) FILTER (WHERE a.sex = '${Sex.MALE}')::int AS males,
              COUNT(*) FILTER (WHERE a.sex = '${Sex.FEMALE}')::int AS females
         FROM animal_movements m
         JOIN animals a ON a.id = m.animal_id
        WHERE ${column} IS NOT NULL AND ${PRESENT}
        GROUP BY ${column}`,
    );
    return new Map(
      rows.map((r) => [
        r.id,
        { animals: r.animals, males: r.males, females: r.females },
      ]),
    );
  }

  async apply(batch: MovementBatch, tx?: EntityManager): Promise<void> {
    const { date, reason, actorId } = batch;
    const run = (fn: (manager: EntityManager) => Promise<void>) =>
      tx ? fn(tx) : this.dataSource.transaction(fn);
    await run(async (manager) => {
      for (const { animalId, plan } of batch.plans) {
        if (plan.kind === 'UNCHANGED') continue;
        if (plan.kind === 'REPLACE') {
          await manager.update(
            AnimalMovementOrmEntity,
            { id: plan.movementId },
            {
              locationId: plan.locationId,
              groupId: plan.groupId,
              ...(reason !== null ? { reason } : {}),
              updatedBy: actorId,
            },
          );
          continue;
        }
        if (plan.closeMovementId) {
          await manager.update(
            AnimalMovementOrmEntity,
            { id: plan.closeMovementId },
            { leftOn: date, updatedBy: actorId },
          );
        }
        if (plan.open) {
          await manager.insert(AnimalMovementOrmEntity, {
            id: new UUID().getValue(),
            animalId,
            locationId: plan.open.locationId,
            groupId: plan.open.groupId,
            enteredOn: date,
            leftOn: null,
            closedByExit: false,
            reason,
            createdBy: actorId,
            updatedBy: actorId,
          });
        }
      }
    });
  }

  async history(animalId: string): Promise<MovementView[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        location_id: string | null;
        location_name: string | null;
        group_id: string | null;
        group_name: string | null;
        entered_on: string;
        left_on: string | null;
        closed_by_exit: boolean;
        reason: string | null;
        created_at: Date;
        created_by: string | null;
      }[]
    >(
      `SELECT m.id, l.id AS location_id, l.name AS location_name,
              g.id AS group_id, g.name AS group_name,
              m.entered_on::text AS entered_on, m.left_on::text AS left_on,
              m.closed_by_exit, m.reason, m.created_at, m.created_by
         FROM animal_movements m
         LEFT JOIN locations l ON l.id = m.location_id
         LEFT JOIN animal_groups g ON g.id = m.group_id
        WHERE m.animal_id = $1 AND m.deleted_at IS NULL
        ORDER BY m.entered_on DESC, m.created_at DESC`,
      [animalId],
    );
    return rows.map((r) => ({
      id: r.id,
      location: r.location_id
        ? { id: r.location_id, name: r.location_name! }
        : null,
      group: r.group_id ? { id: r.group_id, name: r.group_name! } : null,
      enteredOn: r.entered_on,
      leftOn: r.left_on,
      closedByExit: r.closed_by_exit,
      reason: r.reason,
      createdAt: r.created_at,
      createdBy: r.created_by,
    }));
  }

  async undoOpen(animalId: string, actorId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const [open] = await manager.query<{ id: string; entered_on: string }[]>(
        `SELECT id, entered_on::text AS entered_on FROM animal_movements
          WHERE animal_id = $1 AND left_on IS NULL AND deleted_at IS NULL
          FOR UPDATE`,
        [animalId],
      );
      if (!open) return false;
      await manager.update(
        AnimalMovementOrmEntity,
        { id: open.id },
        { updatedBy: actorId },
      );
      await manager.softDelete(AnimalMovementOrmEntity, { id: open.id });
      const [previous] = await manager.query<{ id: string }[]>(
        `SELECT id FROM animal_movements
          WHERE animal_id = $1 AND deleted_at IS NULL AND NOT closed_by_exit
            AND left_on = $2::date
          ORDER BY entered_on DESC, created_at DESC
          LIMIT 1`,
        [animalId, open.entered_on],
      );
      if (previous) {
        await manager.update(
          AnimalMovementOrmEntity,
          { id: previous.id },
          { leftOn: null, updatedBy: actorId },
        );
      }
      return true;
    });
  }
}
