import { DomainError } from '@shared/domain/errors/domain.error';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';
import {
  MovableAnimal,
  capacityWarning,
  placementOnStatus,
  planPlacement,
  quarantineEndsOn,
} from './movement-rules';

const TODAY = '2026-12-17';

const animal = (overrides: Partial<MovableAnimal> = {}): MovableAnimal => ({
  id: 'a1',
  label: 'CSR-1',
  status: AnimalStatus.ALIVE,
  isExternal: false,
  birthDate: '2026-01-01',
  open: null,
  ...overrides,
});

const open = {
  id: 'm1',
  locationId: 'corral-1',
  groupId: 'lote-1',
  enteredOn: '2026-06-01',
};

describe('planPlacement', () => {
  it('ubica un animal sin ubicación', () => {
    expect(
      planPlacement(animal(), { locationId: 'corral-1' }, TODAY, TODAY),
    ).toEqual({
      kind: 'MOVE',
      closeMovementId: null,
      open: { locationId: 'corral-1', groupId: null },
    });
  });

  it('al cambiar de corral conserva el lote (campo omitido = sin cambio)', () => {
    expect(
      planPlacement(
        animal({ open }),
        { locationId: 'corral-2' },
        '2026-07-01',
        TODAY,
      ),
    ).toEqual({
      kind: 'MOVE',
      closeMovementId: 'm1',
      open: { locationId: 'corral-2', groupId: 'lote-1' },
    });
  });

  it('null saca del lote; sin corral ni lote, solo cierra', () => {
    expect(
      planPlacement(
        animal({ open: { ...open, locationId: null } }),
        { groupId: null },
        '2026-07-01',
        TODAY,
      ),
    ).toEqual({ kind: 'MOVE', closeMovementId: 'm1', open: null });
  });

  it('si ya está ahí, no hace nada', () => {
    expect(
      planPlacement(
        animal({ open }),
        { locationId: 'corral-1', groupId: 'lote-1' },
        TODAY,
        TODAY,
      ),
    ).toEqual({ kind: 'UNCHANGED' });
  });

  it('el mismo día del ingreso, corrige el movimiento abierto', () => {
    expect(
      planPlacement(
        animal({ open }),
        { locationId: 'corral-2' },
        '2026-06-01',
        TODAY,
      ),
    ).toEqual({
      kind: 'REPLACE',
      movementId: 'm1',
      locationId: 'corral-2',
      groupId: 'lote-1',
    });
  });

  it('rechaza animales externos, fuera de la cabaña, fechas futuras o anteriores', () => {
    const target = { locationId: 'corral-2' };
    expect(() =>
      planPlacement(animal({ isExternal: true }), target, TODAY, TODAY),
    ).toThrow(DomainError);
    expect(() =>
      planPlacement(
        animal({ status: AnimalStatus.SOLD }),
        target,
        TODAY,
        TODAY,
      ),
    ).toThrow('ya salió de la cabaña');
    expect(() => planPlacement(animal(), target, '2026-12-18', TODAY)).toThrow(
      'futura',
    );
    expect(() => planPlacement(animal(), target, '2025-12-31', TODAY)).toThrow(
      'nacimiento',
    );
    expect(() =>
      planPlacement(animal({ open }), target, '2026-05-31', TODAY),
    ).toThrow('ingreso a la ubicación actual (2026-06-01)');
  });
});

describe('placementOnStatus', () => {
  const closed = { id: 'm1', enteredOn: '2026-06-01', leftOn: '2026-08-01' };

  it('la salida cierra el movimiento abierto en la fecha de salida', () => {
    expect(
      placementOnStatus({
        status: AnimalStatus.DEAD,
        statusDate: '2026-08-01',
        today: TODAY,
        open,
        lastClosedByExit: null,
      }),
    ).toEqual({ kind: 'CLOSE', movementId: 'm1', leftOn: '2026-08-01' });
  });

  it('sin fecha de salida, cierra hoy', () => {
    expect(
      placementOnStatus({
        status: AnimalStatus.SOLD,
        statusDate: null,
        today: TODAY,
        open,
        lastClosedByExit: null,
      }),
    ).toEqual({ kind: 'CLOSE', movementId: 'm1', leftOn: TODAY });
  });

  it('si se corrige la fecha de salida, corrige el cierre', () => {
    expect(
      placementOnStatus({
        status: AnimalStatus.DEAD,
        statusDate: '2026-09-01',
        today: TODAY,
        open: null,
        lastClosedByExit: closed,
      }),
    ).toEqual({ kind: 'CLOSE', movementId: 'm1', leftOn: '2026-09-01' });
    expect(
      placementOnStatus({
        status: AnimalStatus.DEAD,
        statusDate: '2026-08-01',
        today: TODAY,
        open: null,
        lastClosedByExit: closed,
      }),
    ).toEqual({ kind: 'NONE' });
  });

  it('si se anula la salida, reabre el movimiento', () => {
    expect(
      placementOnStatus({
        status: AnimalStatus.ALIVE,
        statusDate: null,
        today: TODAY,
        open: null,
        lastClosedByExit: closed,
      }),
    ).toEqual({ kind: 'REOPEN', movementId: 'm1' });
  });

  it('sin movimientos no hace nada; salida anterior al ingreso, error', () => {
    expect(
      placementOnStatus({
        status: AnimalStatus.DEAD,
        statusDate: '2026-08-01',
        today: TODAY,
        open: null,
        lastClosedByExit: null,
      }),
    ).toEqual({ kind: 'NONE' });
    expect(() =>
      placementOnStatus({
        status: AnimalStatus.DEAD,
        statusDate: '2026-05-01',
        today: TODAY,
        open,
        lastClosedByExit: null,
      }),
    ).toThrow('anterior al ingreso');
  });
});

describe('cuarentena y capacidad', () => {
  it('la cuarentena dura 21 días', () => {
    expect(quarantineEndsOn('2026-12-01')).toBe('2026-12-22');
  });

  it('avisa solo si se supera la capacidad', () => {
    const corral = { name: 'Corral 1', capacity: 10 };
    expect(capacityWarning(corral, 10)).toBeNull();
    expect(capacityWarning(corral, 12)).toBe(
      'Corral 1 queda con 12 animales y su capacidad es de 10',
    );
    expect(capacityWarning({ ...corral, capacity: null }, 99)).toBeNull();
  });
});
