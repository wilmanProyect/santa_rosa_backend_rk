import { DomainError } from '@shared/domain/errors/domain.error';
import {
  allocateFefo,
  assertBatchDates,
  assertBatchMovement,
  assertItemUnit,
  assertMovementAllowed,
  assertQuantity,
  BatchStock,
  toStockQuantity,
  unitAmount,
  valueOf,
} from './inventory-rules';
import {
  InventoryCategory,
  InventoryUnit,
  MassMeasure,
  MovementType,
} from './inventory.enums';

const { CONSUMPTION, LOSS, EXPIRED, ADJUSTMENT_IN } = MovementType;
const batch = (b: Partial<BatchStock> & { id: string }): BatchStock => ({
  batchNumber: null,
  receivedOn: '2026-01-01',
  expiresOn: null,
  remaining: 10,
  ...b,
});

describe('allocateFefo', () => {
  const batches = [
    batch({ id: 'sin-vto', remaining: 50 }),
    batch({ id: 'vence-tarde', expiresOn: '2027-06-01', remaining: 5 }),
    batch({ id: 'vence-pronto', expiresOn: '2027-01-15', remaining: 3 }),
  ];

  it('usa primero el lote que vence antes y deja al final los que no vencen', () => {
    expect(
      allocateFefo(batches, 10, '2026-12-20', CONSUMPTION, InventoryUnit.KG),
    ).toEqual([
      { batchId: 'vence-pronto', quantity: 3 },
      { batchId: 'vence-tarde', quantity: 5 },
      { batchId: 'sin-vto', quantity: 2 },
    ]);
  });

  it('un consumo no toma lotes vencidos; una baja sí', () => {
    const date = '2027-02-01';
    expect(
      allocateFefo(batches, 2, date, CONSUMPTION, InventoryUnit.KG)[0].batchId,
    ).toBe('vence-tarde');
    expect(
      allocateFefo(batches, 2, date, LOSS, InventoryUnit.KG)[0].batchId,
    ).toBe('vence-pronto');
  });

  it('no toma lotes comprados después de la fecha', () => {
    const late = [batch({ id: 'nuevo', receivedOn: '2026-12-10' })];
    expect(() =>
      allocateFefo(late, 1, '2026-12-01', CONSUMPTION, InventoryUnit.KG),
    ).toThrow('hay 0 kg disponibles');
  });

  it('rechaza una salida mayor al stock y avisa de lo vencido', () => {
    expect(() =>
      allocateFefo(batches, 100, '2027-02-01', CONSUMPTION, InventoryUnit.KG),
    ).toThrow(/hay 55 kg disponibles \(sin contar lotes vencidos/);
  });

  it('opera en milésimas', () => {
    const b = [
      batch({ id: 'a', remaining: 0.3 }),
      batch({ id: 'b', remaining: 0.3 }),
    ];
    expect(
      allocateFefo(b, 0.6, '2026-12-01', CONSUMPTION, InventoryUnit.KG),
    ).toEqual([
      { batchId: 'a', quantity: 0.3 },
      { batchId: 'b', quantity: 0.3 },
    ]);
  });
});

describe('reglas de lotes y movimientos', () => {
  it('medicamentos exigen vencimiento; herramientas no lo admiten', () => {
    const today = '2026-12-24';
    expect(() =>
      assertBatchDates(InventoryCategory.MEDICINE, '2026-12-01', null, today),
    ).toThrow(DomainError);
    expect(() =>
      assertBatchDates(
        InventoryCategory.TOOL,
        '2026-12-01',
        '2027-01-01',
        today,
      ),
    ).toThrow('no llevan vencimiento');
    expect(() =>
      assertBatchDates(
        InventoryCategory.FEED,
        '2026-12-01',
        '2026-12-01',
        today,
      ),
    ).toThrow('posterior');
    expect(() =>
      assertBatchDates(InventoryCategory.FEED, '2026-12-25', null, today),
    ).toThrow('futura');
    expect(() =>
      assertBatchDates(InventoryCategory.FEED, '2026-12-01', null, today),
    ).not.toThrow();
  });

  it('herramientas y equipos no se consumen ni vencen', () => {
    expect(() =>
      assertMovementAllowed(InventoryCategory.EQUIPMENT, CONSUMPTION),
    ).toThrow('no se consumen');
    expect(() =>
      assertMovementAllowed(InventoryCategory.TOOL, EXPIRED),
    ).toThrow();
    expect(() =>
      assertMovementAllowed(InventoryCategory.TOOL, LOSS),
    ).not.toThrow();
    expect(() =>
      assertMovementAllowed(InventoryCategory.FEED, CONSUMPTION),
    ).not.toThrow();
  });

  it('unidades por pieza solo admiten enteros', () => {
    expect(() => assertQuantity(1.5, InventoryUnit.BAG)).toThrow('entero');
    expect(() => assertQuantity(1.5, InventoryUnit.KG)).not.toThrow();
    expect(() => assertQuantity(0, InventoryUnit.KG)).toThrow('mayor a 0');
  });

  it('lote elegido: vencido, sin saldo o anterior a la compra', () => {
    const b = batch({
      id: 'x',
      expiresOn: '2027-01-15',
      remaining: 4,
      batchNumber: 'L-7',
    });
    const kg = InventoryUnit.KG;
    expect(() =>
      assertBatchMovement(b, CONSUMPTION, 1, '2027-01-16', kg),
    ).toThrow('venció');
    expect(() => assertBatchMovement(b, EXPIRED, 1, '2027-01-15', kg)).toThrow(
      'todavía',
    );
    expect(() =>
      assertBatchMovement(b, EXPIRED, 4, '2027-01-16', kg),
    ).not.toThrow();
    expect(() => assertBatchMovement(b, LOSS, 5, '2026-12-01', kg)).toThrow(
      'L-7 tiene 4 kg',
    );
    expect(() =>
      assertBatchMovement(b, ADJUSTMENT_IN, 5, '2026-12-01', kg),
    ).not.toThrow();
    expect(() => assertBatchMovement(b, LOSS, 1, '2025-12-01', kg)).toThrow(
      'anterior',
    );
  });

  it('valor redondeado a centavos', () => {
    expect(valueOf(3, 12.3456)).toBe(37.04);
  });
});

describe('toStockQuantity: compras en otras medidas', () => {
  const { KG, BAG, BALE, DOSE, L } = InventoryUnit;
  const { QUINTAL, ARROBA, POUND, TON } = MassMeasure;

  it('convierte las medidas bolivianas a kg', () => {
    expect(toStockQuantity(KG, QUINTAL, 2, null).quantity).toBe(92);
    expect(toStockQuantity(KG, ARROBA, 4, null).quantity).toBe(46);
    expect(toStockQuantity(KG, POUND, 100, null).quantity).toBe(46);
    expect(toStockQuantity(KG, TON, 1.5, null).quantity).toBe(1500);
    expect(toStockQuantity(KG, InventoryUnit.G, 2500, null).quantity).toBe(2.5);
    expect(toStockQuantity(KG, KG, 2000, null)).toEqual({
      quantity: 2000,
      kgPerUnit: null,
    });
  });

  it('bolsas y fardos: enteros y con sus kg', () => {
    expect(toStockQuantity(KG, BAG, 10, 40)).toEqual({
      quantity: 400,
      kgPerUnit: 40,
    });
    expect(toStockQuantity(KG, BALE, 30, 22.5).quantity).toBe(675);
    expect(() => toStockQuantity(KG, BALE, 30, null)).toThrow(
      'cuántos kg trae cada fardo',
    );
    expect(() => toStockQuantity(KG, BAG, 2.5, 40)).toThrow('entero');
  });

  it('otros artículos solo en su unidad', () => {
    expect(toStockQuantity(DOSE, DOSE, 50, null).quantity).toBe(50);
    expect(() => toStockQuantity(DOSE, QUINTAL, 1, null)).toThrow(
      'se compra en dosis',
    );
    expect(() => toStockQuantity(L, KG, 1, null)).toThrow('se compra en L');
    expect(() => toStockQuantity(KG, QUINTAL, 1, 40)).toThrow(
      'solo se indican al comprar por bolsa o fardo',
    );
    expect(() => toStockQuantity(KG, POUND, 0.0001, null)).toThrow(
      'demasiado chica',
    );
  });

  it('los alimentos se llevan en kg', () => {
    expect(() =>
      assertItemUnit(InventoryCategory.FEED, InventoryUnit.BALE),
    ).toThrow('Los alimentos se llevan en kg');
    expect(() =>
      assertItemUnit(InventoryCategory.FEED, InventoryUnit.KG),
    ).not.toThrow();
    expect(() =>
      assertItemUnit(InventoryCategory.MEDICINE, InventoryUnit.ML),
    ).not.toThrow();
  });

  it('el costo unitario sale del total sin perder centavos', () => {
    const unit = unitAmount(1000, 92);
    expect(Math.round(unit * 92 * 100) / 100).toBe(1000);
    expect(unitAmount(10, 3) * 3).toBeCloseTo(10, 6);
  });
});
