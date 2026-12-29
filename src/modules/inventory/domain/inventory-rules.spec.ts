import { DomainError } from '@shared/domain/errors/domain.error';
import {
  addMonths,
  allocateFefo,
  assertBatchDates,
  assertBatchMovement,
  assertCustody,
  assertItemUnit,
  assertMovementAllowed,
  assertPurpose,
  assertReviewDate,
  assertReviewInterval,
  assertQuantity,
  assertSupplyType,
  BatchStock,
  isConsumable,
  isDurable,
  nextReview,
  reviewStatus,
  toStockQuantity,
  unitAmount,
  valueOf,
  assertPenLines,
  assertProductionLines,
  doseToStock,
  productionCost,
  scaleQuantity,
  shrinkage,
  costPerAnimal,
  quantityPerAnimal,
} from './inventory-rules';
import {
  AssetCondition,
  InventoryCategory,
  InventoryUnit,
  MassMeasure,
  MovementType,
  VetSupplyType,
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

  it('insumos veterinarios: solo los consumibles se consumen y vencen', () => {
    const { VET_SUPPLY } = InventoryCategory;
    const today = '2026-12-24';
    expect(isConsumable(VET_SUPPLY, VetSupplyType.CONSUMABLE)).toBe(true);
    expect(isConsumable(VET_SUPPLY, VetSupplyType.INSTRUMENT)).toBe(false);
    expect(isConsumable(InventoryCategory.MEDICINE)).toBe(true);
    expect(() =>
      assertMovementAllowed(VET_SUPPLY, CONSUMPTION, VetSupplyType.CONSUMABLE),
    ).not.toThrow();
    expect(() =>
      assertMovementAllowed(VET_SUPPLY, CONSUMPTION, VetSupplyType.INSTRUMENT),
    ).toThrow('Los instrumentos veterinarios no se consumen');
    expect(() =>
      assertMovementAllowed(VET_SUPPLY, EXPIRED, VetSupplyType.EQUIPMENT),
    ).toThrow('Los equipos veterinarios no vencen');
    expect(() =>
      assertBatchDates(
        VET_SUPPLY,
        '2026-12-01',
        '2028-01-01',
        today,
        VetSupplyType.CONSUMABLE,
      ),
    ).not.toThrow();
    expect(() =>
      assertBatchDates(
        VET_SUPPLY,
        '2026-12-01',
        null,
        today,
        VetSupplyType.CONSUMABLE,
      ),
    ).not.toThrow();
    expect(() =>
      assertBatchDates(
        VET_SUPPLY,
        '2026-12-01',
        '2028-01-01',
        today,
        VetSupplyType.ACCESSORY,
      ),
    ).toThrow('no llevan vencimiento');
  });

  it('el tipo de insumo va solo en insumos veterinarios', () => {
    expect(() => assertSupplyType(InventoryCategory.VET_SUPPLY, null)).toThrow(
      'tipo de insumo',
    );
    expect(() =>
      assertSupplyType(InventoryCategory.TOOL, VetSupplyType.INSTRUMENT),
    ).toThrow('Solo los insumos');
    expect(() =>
      assertSupplyType(InventoryCategory.VET_SUPPLY, VetSupplyType.CONSUMABLE),
    ).not.toThrow();
    expect(() => assertSupplyType(InventoryCategory.FEED, null)).not.toThrow();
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

describe('herramientas y equipos: uso, estado y responsable', () => {
  const { TOOL, EQUIPMENT, FEED, MEDICINE, VET_SUPPLY } = InventoryCategory;
  const { GOOD, NEEDS_REPAIR } = AssetCondition;

  it('son los artículos que no se consumen', () => {
    expect(isDurable(TOOL)).toBe(true);
    expect(isDurable(EQUIPMENT)).toBe(true);
    expect(isDurable(VET_SUPPLY, VetSupplyType.INSTRUMENT)).toBe(true);
    expect(isDurable(VET_SUPPLY, VetSupplyType.CONSUMABLE)).toBe(false);
    expect(isDurable(FEED)).toBe(false);
  });

  it('el uso solo en herramientas y equipos', () => {
    expect(() => assertPurpose(TOOL, null, 'Esquila')).not.toThrow();
    expect(() => assertPurpose(FEED, null, null)).not.toThrow();
    expect(() => assertPurpose(MEDICINE, null, 'Desparasitar')).toThrow(
      'El uso se indica',
    );
  });

  it('el estado es obligatorio en herramientas y equipos', () => {
    expect(() =>
      assertCustody(EQUIPMENT, null, NEEDS_REPAIR, 'Juan'),
    ).not.toThrow();
    expect(() => assertCustody(TOOL, null, GOOD, null)).not.toThrow();
    expect(() => assertCustody(TOOL, null, null, 'Juan')).toThrow(
      'Indique el estado',
    );
    expect(() => assertCustody(FEED, null, null, null)).not.toThrow();
    expect(() => assertCustody(FEED, null, GOOD, null)).toThrow(
      'Los alimentos no llevan estado',
    );
    expect(() =>
      assertCustody(VET_SUPPLY, VetSupplyType.CONSUMABLE, null, 'Ana'),
    ).toThrow('Los insumos veterinarios consumibles no llevan estado');
  });
});

describe('revisión periódica de herramientas y equipos', () => {
  const { TOOL, FEED } = InventoryCategory;

  it('suma meses sin pasarse del fin de mes', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-08-15', 6)).toBe('2027-02-15');
    expect(addMonths('2026-12-28', 12)).toBe('2027-12-28');
  });

  it('la próxima cuenta desde la última revisión o desde el ingreso', () => {
    expect(nextReview('2026-01-10', null, 6)).toBe('2026-07-10');
    expect(nextReview('2026-01-10', '2026-09-01', 6)).toBe('2027-03-01');
  });

  it('vencida, próxima (15 días) o al día', () => {
    expect(reviewStatus('2026-12-27', '2026-12-28')).toBe('OVERDUE');
    expect(reviewStatus('2026-12-28', '2026-12-28')).toBe('DUE_SOON');
    expect(reviewStatus('2027-01-12', '2026-12-28')).toBe('DUE_SOON');
    expect(reviewStatus('2027-01-13', '2026-12-28')).toBe('OK');
  });

  it('intervalo: meses enteros de 1 a 60, solo en lo que no se consume', () => {
    expect(() => assertReviewInterval(TOOL, null, 6)).not.toThrow();
    expect(() => assertReviewInterval(TOOL, null, null)).not.toThrow();
    expect(() => assertReviewInterval(TOOL, null, 0)).toThrow('de 1 a 60');
    expect(() => assertReviewInterval(TOOL, null, 2.5)).toThrow('enteros');
    expect(() => assertReviewInterval(FEED, null, 6)).toThrow(
      'La revisión periódica es de herramientas',
    );
  });

  it('la revisión no es futura ni anterior al ingreso', () => {
    expect(() =>
      assertReviewDate('2026-12-20', '2026-01-01', '2026-12-28'),
    ).not.toThrow();
    expect(() =>
      assertReviewDate('2026-12-29', '2026-01-01', '2026-12-28'),
    ).toThrow('futura');
    expect(() =>
      assertReviewDate('2025-12-31', '2026-01-01', '2026-12-28'),
    ).toThrow('no puede ser anterior');
  });
});

describe('consumo por corral', () => {
  it('cada producto en una sola línea', () => {
    expect(() => assertPenLines(['a', 'b'])).not.toThrow();
    expect(() => assertPenLines(['a', 'b', 'a'])).toThrow('repetido');
  });

  it('cantidad y costo por animal', () => {
    expect(quantityPerAnimal(100, 40)).toBe(2.5);
    expect(quantityPerAnimal(10, 3)).toBe(3.333);
    expect(costPerAnimal(250, 40)).toBe(6.25);
    expect(costPerAnimal(100, 3)).toBe(33.33);
  });
});

describe('elaboración', () => {
  it('insumos: al menos uno, sin repetir, sin el producto elaborado', () => {
    expect(() => assertProductionLines('out', ['a', 'b'])).not.toThrow();
    expect(() => assertProductionLines('out', [])).toThrow(
      'al menos un insumo',
    );
    expect(() => assertProductionLines('out', ['a', 'out'])).toThrow(
      'sí mismo',
    );
    expect(() => assertProductionLines('out', ['a', 'a'])).toThrow('repetido');
  });

  it('escala la fórmula a lo que se quiere elaborar', () => {
    expect(scaleQuantity(60, 100, 250)).toBe(150);
    expect(scaleQuantity(0.5, 100, 30)).toBe(0.15);
    expect(scaleQuantity(1, 3, 1)).toBe(0.333);
  });

  it('costo de lo elaborado y costo por unidad', () => {
    expect(productionCost(530, 100)).toEqual({ totalCost: 530, unitCost: 5.3 });
    expect(productionCost(100, 3).unitCost).toBe(33.33333333);
  });

  it('merma solo si todo está en la misma unidad', () => {
    expect(
      shrinkage(
        98,
        [
          { quantity: 60, unit: InventoryUnit.KG },
          { quantity: 40, unit: InventoryUnit.KG },
        ],
        InventoryUnit.KG,
      ),
    ).toEqual({ inputQuantity: 100, percent: 2 });
    expect(
      shrinkage(
        98,
        [
          { quantity: 60, unit: InventoryUnit.KG },
          { quantity: 200, unit: InventoryUnit.ML },
        ],
        InventoryUnit.KG,
      ),
    ).toBeNull();
  });
});

describe('dosis sanitaria al stock', () => {
  it('convierte a la unidad del artículo', () => {
    expect(doseToStock(0.25, 'ML', InventoryUnit.ML)).toBe(0.25);
    expect(doseToStock(500, 'ML', InventoryUnit.L)).toBe(0.5);
    expect(doseToStock(250, 'MG', InventoryUnit.G)).toBe(0.25);
    expect(doseToStock(1, 'DOSE', InventoryUnit.UNIT)).toBe(1);
  });

  it('rechaza unidades que no se convierten o que quedan en 0', () => {
    expect(() => doseToStock(2, 'ML', InventoryUnit.KG)).toThrow(
      'no se puede descontar',
    );
    expect(() => doseToStock(0.25, 'ML', InventoryUnit.L)).toThrow('muy chica');
    expect(() => doseToStock(0.5, 'TABLET', InventoryUnit.TABLET)).toThrow(
      'entero',
    );
  });
});
