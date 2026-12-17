import { EntityManager } from 'typeorm';
import { toDateOnly } from '@shared/domain/date-only';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';
import {
  ClosedMovement,
  OpenMovement,
  placementOnStatus,
} from '../../domain/movement-rules';
import { CurrentPlacement } from '../../domain/repositories/herd.repository.interface';
import { AnimalMovementOrmEntity } from './entities/animal-movement.orm-entity';
import { UUID } from '@shared/domain/value-objects/uuid.vo';

/**
 * Funciones que usan otros módulos (animales, reproducción) dentro de sus
 * propias transacciones, como `syncDamDeath`.
 */

type Queryable = Pick<EntityManager, 'query'>;

interface OpenRow {
  id: string;
  location_id: string | null;
  group_id: string | null;
  entered_on: string;
}

async function findOpen(
  manager: Queryable,
  animalId: string,
): Promise<OpenMovement | null> {
  const [row] = await manager.query<OpenRow[]>(
    `SELECT id, location_id, group_id, entered_on::text AS entered_on
       FROM animal_movements
      WHERE animal_id = $1 AND left_on IS NULL AND deleted_at IS NULL`,
    [animalId],
  );
  return row
    ? {
        id: row.id,
        locationId: row.location_id,
        groupId: row.group_id,
        enteredOn: row.entered_on,
      }
    : null;
}

/**
 * Mantiene el movimiento del animal coherente con su estado (ver
 * `placementOnStatus`). Se llama en la misma transacción que guarda el cambio
 * de estado.
 */
export async function syncPlacementWithStatus(
  manager: EntityManager,
  animalId: string,
  actorId: string,
  today: string = toDateOnly(new Date()),
): Promise<void> {
  const [animal] = await manager.query<
    { status: AnimalStatus; status_date: string | null }[]
  >(
    `SELECT status, status_date::text AS status_date FROM animals WHERE id = $1`,
    [animalId],
  );
  if (!animal) return;
  const open = await findOpen(manager, animalId);
  let lastClosedByExit: ClosedMovement | null = null;
  if (!open) {
    const [last] = await manager.query<
      {
        id: string;
        entered_on: string;
        left_on: string;
        closed_by_exit: boolean;
      }[]
    >(
      `SELECT id, entered_on::text AS entered_on, left_on::text AS left_on, closed_by_exit
         FROM animal_movements
        WHERE animal_id = $1 AND deleted_at IS NULL
        ORDER BY entered_on DESC, created_at DESC
        LIMIT 1`,
      [animalId],
    );
    if (last?.closed_by_exit) {
      lastClosedByExit = {
        id: last.id,
        enteredOn: last.entered_on,
        leftOn: last.left_on,
      };
    }
  }

  const action = placementOnStatus({
    status: animal.status,
    statusDate: animal.status_date,
    today,
    open,
    lastClosedByExit,
  });
  if (action.kind === 'CLOSE') {
    await manager.update(
      AnimalMovementOrmEntity,
      { id: action.movementId },
      { leftOn: action.leftOn, closedByExit: true, updatedBy: actorId },
    );
  } else if (action.kind === 'REOPEN') {
    await manager.update(
      AnimalMovementOrmEntity,
      { id: action.movementId },
      { leftOn: null, closedByExit: false, updatedBy: actorId },
    );
  }
}

/**
 * Las crías nacen en la ubicación (corral) en que está la madre. No heredan
 * su lote: el lote de la madre (servicio, parición) no es el de la cría.
 */
export async function placeOffspringWithDam(
  manager: EntityManager,
  damId: string,
  offspring: { id: string; birthDate: string }[],
  actorId: string,
): Promise<void> {
  if (offspring.length === 0) return;
  const open = await findOpen(manager, damId);
  if (!open?.locationId) return;
  for (const calf of offspring) {
    await manager.insert(AnimalMovementOrmEntity, {
      id: new UUID().getValue(),
      animalId: calf.id,
      locationId: open.locationId,
      groupId: null,
      enteredOn: calf.birthDate,
      leftOn: null,
      closedByExit: false,
      reason: 'Nacimiento: en la ubicación de la madre',
      createdBy: actorId,
      updatedBy: actorId,
    });
  }
}

/** Ubicación y lote actuales de cada animal (los que no tienen no aparecen). */
export async function findCurrentPlacements(
  manager: Queryable,
  animalIds: string[],
): Promise<Map<string, CurrentPlacement>> {
  const result = new Map<string, CurrentPlacement>();
  if (animalIds.length === 0) return result;
  const rows = await manager.query<
    {
      animal_id: string;
      location_id: string | null;
      location_name: string | null;
      group_id: string | null;
      group_name: string | null;
      since: string;
    }[]
  >(
    `SELECT m.animal_id, l.id AS location_id, l.name AS location_name,
            g.id AS group_id, g.name AS group_name, m.entered_on::text AS since
       FROM animal_movements m
       LEFT JOIN locations l ON l.id = m.location_id
       LEFT JOIN animal_groups g ON g.id = m.group_id
      WHERE m.animal_id = ANY($1::uuid[])
        AND m.left_on IS NULL AND m.deleted_at IS NULL`,
    [animalIds],
  );
  for (const row of rows) {
    result.set(row.animal_id, {
      location: row.location_id
        ? { id: row.location_id, name: row.location_name! }
        : null,
      group: row.group_id ? { id: row.group_id, name: row.group_name! } : null,
      since: row.since,
    });
  }
  return result;
}
