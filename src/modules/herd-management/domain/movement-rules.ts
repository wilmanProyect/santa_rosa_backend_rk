/**
 * Reglas de los movimientos del rebaño.
 *
 * Cada animal tiene un historial de movimientos: en cada uno figura su
 * ubicación (corral), su lote de manejo, o ambos, desde una fecha de ingreso
 * hasta una de salida. El movimiento abierto (sin salida) es su situación
 * actual; como máximo hay uno por animal. La ubicación actual no se edita:
 * se registra un movimiento.
 */

import { DomainError } from '@shared/domain/errors/domain.error';
import { addDays } from '@modules/animals/domain/models/animal-event-date';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';

/** Días de cuarentena para los animales que ingresan (compras). */
export const QUARANTINE_DAYS = 21;

export interface OpenMovement {
  id: string;
  locationId: string | null;
  groupId: string | null;
  enteredOn: string;
}

export interface MovableAnimal {
  id: string;
  /** Arete o nombre, para los mensajes. */
  label: string;
  status: AnimalStatus;
  isExternal: boolean;
  birthDate: string | null;
  open: OpenMovement | null;
}

/**
 * Destino del movimiento. Para cada campo: un id lo cambia, `null` lo quita
 * (sacar del corral o del lote) y `undefined` lo deja como está.
 */
export interface PlacementTarget {
  locationId?: string | null;
  groupId?: string | null;
}

export type PlacementPlan =
  /** Ya está ahí: no se registra nada. */
  | { kind: 'UNCHANGED' }
  /**
   * Ingresó a su ubicación actual el mismo día: se corrige ese movimiento en
   * lugar de dejar uno de cero días.
   */
  | {
      kind: 'REPLACE';
      movementId: string;
      locationId: string | null;
      groupId: string | null;
    }
  /** Cierra el movimiento abierto (si hay) y abre uno nuevo (si queda en algún lado). */
  | {
      kind: 'MOVE';
      closeMovementId: string | null;
      open: { locationId: string | null; groupId: string | null } | null;
    };

/** Qué hacer con el movimiento de un animal al moverlo a `target` en `date`. */
export function planPlacement(
  animal: MovableAnimal,
  target: PlacementTarget,
  date: string,
  today: string,
): PlacementPlan {
  const who = animal.label;
  if (animal.isExternal) {
    throw new DomainError(
      `${who}: los animales externos no están en la cabaña y no se ubican`,
    );
  }
  if (animal.status !== AnimalStatus.ALIVE) {
    throw new DomainError(
      `${who}: ya salió de la cabaña; solo se mueven animales presentes`,
    );
  }
  if (date > today) {
    throw new DomainError('La fecha del movimiento no puede ser futura');
  }
  if (animal.birthDate && date < animal.birthDate) {
    throw new DomainError(
      `${who}: la fecha del movimiento es anterior a su nacimiento (${animal.birthDate})`,
    );
  }

  const current = animal.open;
  if (current && date < current.enteredOn) {
    throw new DomainError(
      `${who}: la fecha del movimiento es anterior a su ingreso a la ubicación actual (${current.enteredOn})`,
    );
  }
  const locationId =
    target.locationId === undefined
      ? (current?.locationId ?? null)
      : target.locationId;
  const groupId =
    target.groupId === undefined ? (current?.groupId ?? null) : target.groupId;

  if (
    locationId === (current?.locationId ?? null) &&
    groupId === (current?.groupId ?? null)
  ) {
    return { kind: 'UNCHANGED' };
  }
  const placed = locationId !== null || groupId !== null;
  if (current && placed && date === current.enteredOn) {
    return { kind: 'REPLACE', movementId: current.id, locationId, groupId };
  }
  return {
    kind: 'MOVE',
    closeMovementId: current?.id ?? null,
    open: placed ? { locationId, groupId } : null,
  };
}

export interface ClosedMovement {
  id: string;
  enteredOn: string;
  leftOn: string;
}

export type ExitSync =
  | { kind: 'NONE' }
  /** Cierra (o corrige la fecha de cierre de) el movimiento por la salida. */
  | { kind: 'CLOSE'; movementId: string; leftOn: string }
  /** El animal volvió a estar en la cabaña (corrección): se reabre. */
  | { kind: 'REOPEN'; movementId: string };

/**
 * Mantiene el movimiento coherente con el estado del animal:
 *  - sale de la cabaña (muere, se vende...): su movimiento abierto se cierra
 *    en la fecha de salida; si se corrige esa fecha, se corrige el cierre;
 *  - vuelve a estar presente (se anula la salida): se reabre el movimiento que
 *    cerró la salida.
 *
 * `lastClosedByExit` es el último movimiento del animal si lo cerró una salida.
 */
export function placementOnStatus(params: {
  status: AnimalStatus;
  statusDate: string | null;
  today: string;
  open: OpenMovement | null;
  lastClosedByExit: ClosedMovement | null;
}): ExitSync {
  const { open, lastClosedByExit } = params;
  if (params.status === AnimalStatus.ALIVE) {
    return !open && lastClosedByExit
      ? { kind: 'REOPEN', movementId: lastClosedByExit.id }
      : { kind: 'NONE' };
  }

  const leftOn = params.statusDate ?? params.today;
  const movement = open ?? lastClosedByExit;
  if (!movement) return { kind: 'NONE' };
  if (!open && lastClosedByExit?.leftOn === leftOn) return { kind: 'NONE' };
  if (leftOn < movement.enteredOn) {
    throw new DomainError(
      `La fecha de salida (${leftOn}) es anterior al ingreso del animal a su ubicación actual (${movement.enteredOn}). Deshaga ese movimiento o corrija la fecha.`,
    );
  }
  return { kind: 'CLOSE', movementId: movement.id, leftOn };
}

/** Fecha en que se cumple la cuarentena de un animal que ingresó `enteredOn`. */
export function quarantineEndsOn(enteredOn: string): string {
  return addDays(enteredOn, QUARANTINE_DAYS);
}

/** Aviso (no bloquea) si la ubicación queda por encima de su capacidad. */
export function capacityWarning(
  location: { name: string; capacity: number | null },
  animalsAfter: number,
): string | null {
  if (location.capacity === null || animalsAfter <= location.capacity) {
    return null;
  }
  return `${location.name} queda con ${animalsAfter} animales y su capacidad es de ${location.capacity}`;
}
