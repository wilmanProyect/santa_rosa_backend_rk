import { DomainError } from '@shared/domain/errors/domain.error';
import {
  AssetCondition,
  InventoryCategory,
  InventoryUnit,
  KG_PER,
  MassMeasure,
  MovementType,
  PACKAGES,
  PurchaseUnit,
  REVIEW_INTERVAL_MAX,
  REVIEW_SOON_DAYS,
  USES,
  VetSupplyType,
  WHOLE_UNITS,
} from './inventory.enums';

const { FEED, MEDICINE, VET_SUPPLY, TOOL, EQUIPMENT, OTHER } =
  InventoryCategory;

/** Rubros que se consumen; herramientas y equipos solo se dan de baja. */
export const CONSUMABLE: ReadonlySet<InventoryCategory> = new Set([
  FEED,
  MEDICINE,
]);

/**
 * Si el artículo se consume (y puede vencer): alimentos, medicamentos y los
 * insumos veterinarios consumibles. El resto solo se da de baja.
 */
export const isConsumable = (
  category: InventoryCategory,
  supplyType: VetSupplyType | null = null,
) =>
  CONSUMABLE.has(category) ||
  (category === VET_SUPPLY && supplyType === VetSupplyType.CONSUMABLE);

/**
 * Herramientas, equipos e insumos veterinarios no consumibles: llevan uso,
 * estado, responsable y n.º de serie.
 */
export const isDurable = (
  category: InventoryCategory,
  supplyType: VetSupplyType | null = null,
) => !isConsumable(category, supplyType);

export const CONDITION_LABEL: Record<AssetCondition, string> = {
  NEW: 'nuevo',
  GOOD: 'bueno',
  FAIR: 'regular',
  NEEDS_REPAIR: 'necesita reparación',
  IN_REPAIR: 'en reparación',
  OUT_OF_SERVICE: 'fuera de servicio',
};

export const CATEGORY_LABEL: Record<InventoryCategory, string> = {
  [FEED]: 'alimentos',
  [MEDICINE]: 'medicamentos veterinarios',
  [VET_SUPPLY]: 'insumos veterinarios',
  [TOOL]: 'herramientas',
  [EQUIPMENT]: 'equipos',
  [OTHER]: 'otros bienes',
};

/** Sujeto de los mensajes de artículos que no se consumen. */
function durableNoun(
  category: InventoryCategory,
  supplyType: VetSupplyType | null,
): string {
  if (category === VET_SUPPLY) {
    if (supplyType === VetSupplyType.EQUIPMENT)
      return 'Los equipos veterinarios';
    if (supplyType === VetSupplyType.INSTRUMENT)
      return 'Los instrumentos veterinarios';
    return 'Los accesorios veterinarios';
  }
  if (category === OTHER) return 'Los otros bienes';
  return category === EQUIPMENT ? 'Los equipos' : 'Las herramientas';
}

/** Un insumo veterinario necesita su tipo; los demás rubros no lo llevan. */
export function assertSupplyType(
  category: InventoryCategory,
  supplyType: VetSupplyType | null,
): void {
  if (category === VET_SUPPLY && !supplyType) {
    throw new DomainError(
      'Indique el tipo de insumo veterinario: equipo, instrumental, accesorio o consumible',
    );
  }
  if (category !== VET_SUPPLY && supplyType) {
    throw new DomainError(
      'Solo los insumos veterinarios llevan tipo de insumo',
    );
  }
}

/** El uso (para qué se utiliza) es solo de herramientas y equipos. */
export function assertPurpose(
  category: InventoryCategory,
  supplyType: VetSupplyType | null,
  purpose: string | null,
): void {
  if (purpose && !isDurable(category, supplyType)) {
    throw new DomainError(
      'El uso se indica en herramientas, equipos e insumos veterinarios no consumibles',
    );
  }
}

/**
 * Estado y responsable de un ingreso: obligatorio el estado en herramientas y
 * equipos; los que se consumen no llevan ninguno de los dos.
 */
export function assertCustody(
  category: InventoryCategory,
  supplyType: VetSupplyType | null,
  condition: AssetCondition | null,
  responsible: string | null,
): void {
  if (isDurable(category, supplyType)) {
    if (!condition) {
      throw new DomainError(
        'Indique el estado: nuevo, bueno, regular, necesita reparación, en reparación o fuera de servicio',
      );
    }
    return;
  }
  if (condition || responsible) {
    throw new DomainError(
      `Los ${CATEGORY_LABEL[category]}${category === VET_SUPPLY ? ' consumibles' : ''} no llevan estado ni responsable: se consumen`,
    );
  }
}

/**
 * Cada cuántos meses se revisa una herramienta o equipo (null: sin revisión
 * periódica). Solo en lo que no se consume.
 */
export function assertReviewInterval(
  category: InventoryCategory,
  supplyType: VetSupplyType | null,
  months: number | null,
): void {
  if (months === null) return;
  if (!isDurable(category, supplyType)) {
    throw new DomainError(
      'La revisión periódica es de herramientas, equipos e insumos veterinarios no consumibles',
    );
  }
  if (!Number.isInteger(months) || months < 1 || months > REVIEW_INTERVAL_MAX) {
    throw new DomainError(
      `La revisión se indica en meses enteros, de 1 a ${REVIEW_INTERVAL_MAX}`,
    );
  }
}

/** Suma meses a una fecha; si el día no existe (31 de abril) queda el último del mes. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export type ReviewStatus = 'OK' | 'DUE_SOON' | 'OVERDUE';

/** Próxima revisión: la última (o el ingreso, si nunca se revisó) más el intervalo. */
export function nextReview(
  receivedOn: string,
  lastReviewOn: string | null,
  months: number,
): string {
  return addMonths(lastReviewOn ?? receivedOn, months);
}

/** Vencida si ya pasó; próxima si cae en los próximos días. */
export function reviewStatus(next: string, today: string): ReviewStatus {
  if (next < today) return 'OVERDUE';
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + REVIEW_SOON_DAYS);
  return next <= soon.toISOString().slice(0, 10) ? 'DUE_SOON' : 'OK';
}

/** Una revisión: no futura ni anterior al ingreso. */
export function assertReviewDate(
  reviewedOn: string,
  receivedOn: string,
  today: string,
): void {
  if (reviewedOn > today) {
    throw new DomainError('La fecha de revisión no puede ser futura');
  }
  if (reviewedOn < receivedOn) {
    throw new DomainError(
      `El ingreso es del ${formatDate(receivedOn)}: la revisión no puede ser anterior`,
    );
  }
}

export const UNIT_LABEL: Record<InventoryUnit, string> = {
  KG: 'kg',
  G: 'g',
  L: 'L',
  ML: 'ml',
  M: 'm',
  UNIT: 'u.',
  DOSE: 'dosis',
  TABLET: 'comp.',
  BAG: 'bolsas',
  BALE: 'fardos',
  HA: 'ha',
};

export const PURCHASE_UNIT_LABEL: Record<PurchaseUnit, string> = {
  ...UNIT_LABEL,
  [MassMeasure.QUINTAL]: 'qq',
  [MassMeasure.ARROBA]: '@',
  [MassMeasure.POUND]: 'lb',
  [MassMeasure.TON]: 't',
};

/** Cantidades con 3 decimales: se opera en milésimas para no arrastrar errores. */
export const toMilli = (value: number) => Math.round(value * 1000);
export const fromMilli = (value: number) => value / 1000;
export const roundMoney = (value: number) => Math.round(value * 100) / 100;

export function formatQuantity(value: number, unit: InventoryUnit): string {
  return `${String(fromMilli(toMilli(value))).replace('.', ',')} ${UNIT_LABEL[unit]}`;
}

const formatDate = (date: string) => date.split('-').reverse().join('/');

/** La cantidad debe ser entera si la unidad se cuenta por piezas. */
export function assertQuantity(quantity: number, unit: InventoryUnit): void {
  if (!(quantity > 0)) {
    throw new DomainError('La cantidad debe ser mayor a 0');
  }
  if (WHOLE_UNITS.has(unit) && !Number.isInteger(quantity)) {
    throw new DomainError(
      `La cantidad en ${UNIT_LABEL[unit]} debe ser un número entero`,
    );
  }
}

/** Unidad de dosis del registro sanitario (catálogo veterinario). */
export type DoseUnitCode = 'ML' | 'G' | 'MG' | 'TABLET' | 'DOSE';

/** Cuánto vale una unidad de dosis en cada unidad del inventario. */
const DOSE_FACTORS: Record<
  DoseUnitCode,
  Partial<Record<InventoryUnit, number>>
> = {
  ML: { [InventoryUnit.ML]: 1, [InventoryUnit.L]: 0.001 },
  G: { [InventoryUnit.G]: 1, [InventoryUnit.KG]: 0.001 },
  MG: { [InventoryUnit.G]: 0.001, [InventoryUnit.KG]: 0.000001 },
  TABLET: { [InventoryUnit.TABLET]: 1, [InventoryUnit.UNIT]: 1 },
  DOSE: { [InventoryUnit.DOSE]: 1, [InventoryUnit.UNIT]: 1 },
};

const DOSE_LABEL: Record<DoseUnitCode, string> = {
  ML: 'ml',
  G: 'g',
  MG: 'mg',
  TABLET: 'comprimidos',
  DOSE: 'dosis',
};

/**
 * Una dosis llevada a la unidad del artículo del inventario (3 decimales), para
 * descontarla del stock. Error si no se puede convertir o si queda en 0.
 */
export function doseToStock(
  dose: number,
  doseUnit: DoseUnitCode,
  itemUnit: InventoryUnit,
): number {
  const factor = DOSE_FACTORS[doseUnit][itemUnit];
  if (factor === undefined) {
    throw new DomainError(
      `la dosis en ${DOSE_LABEL[doseUnit]} no se puede descontar de un artículo en ${UNIT_LABEL[itemUnit]}`,
    );
  }
  const quantity = fromMilli(Math.round(dose * factor * 1000));
  if (quantity <= 0) {
    throw new DomainError(
      `la dosis es muy chica para descontarla en ${UNIT_LABEL[itemUnit]}: lleve el artículo en una unidad menor`,
    );
  }
  assertQuantity(quantity, itemUnit);
  return quantity;
}

/** Los alimentos se llevan siempre en kg. */
export function assertItemUnit(
  category: InventoryCategory,
  unit: InventoryUnit,
): void {
  if (category === FEED && unit !== InventoryUnit.KG) {
    throw new DomainError(
      'Los alimentos se llevan en kg: al comprar se pueden indicar quintales, arrobas, toneladas, bolsas o fardos y se convierten a kg',
    );
  }
}

export interface StockQuantity {
  /** Cantidad que entra al stock, en la unidad del artículo. */
  quantity: number;
  /** Kg por bolsa o fardo, si se compró por envase. */
  kgPerUnit: number | null;
}

/**
 * Convierte lo comprado a la unidad del artículo. Un artículo en kg se compra
 * en kg, g, quintales, arrobas, libras, toneladas, o por bolsa o fardo con sus
 * kg; los demás, en su propia unidad.
 */
export function toStockQuantity(
  itemUnit: InventoryUnit,
  purchaseUnit: PurchaseUnit,
  purchaseQuantity: number,
  kgPerUnit: number | null,
): StockQuantity {
  if (!(purchaseQuantity > 0)) {
    throw new DomainError('La cantidad debe ser mayor a 0');
  }
  const byPackage = itemUnit === InventoryUnit.KG && PACKAGES.has(purchaseUnit);
  if (kgPerUnit !== null && !byPackage) {
    throw new DomainError(
      'Los kg por unidad solo se indican al comprar por bolsa o fardo',
    );
  }
  if (purchaseUnit === itemUnit) {
    assertQuantity(purchaseQuantity, itemUnit);
    return { quantity: purchaseQuantity, kgPerUnit: null };
  }
  if (itemUnit !== InventoryUnit.KG) {
    throw new DomainError(`Este artículo se compra en ${UNIT_LABEL[itemUnit]}`);
  }
  let factor = KG_PER[purchaseUnit];
  if (byPackage) {
    if (!(kgPerUnit && kgPerUnit > 0)) {
      throw new DomainError(
        `Indique cuántos kg trae cada ${purchaseUnit === InventoryUnit.BAG ? 'bolsa' : 'fardo'}`,
      );
    }
    assertQuantity(purchaseQuantity, purchaseUnit as InventoryUnit);
    factor = kgPerUnit;
  }
  if (factor === undefined) {
    throw new DomainError(
      'Un artículo en kg se compra en kg, g, quintales, arrobas, libras, toneladas, bolsas o fardos',
    );
  }
  const quantity = fromMilli(toMilli(purchaseQuantity * factor));
  if (!(quantity > 0)) {
    throw new DomainError('La cantidad es demasiado chica');
  }
  return { quantity, kgPerUnit: byPackage ? kgPerUnit : null };
}

/** Costo unitario con 8 decimales: así el total de la compra no pierde centavos. */
export const unitAmount = (total: number, quantity: number) =>
  Math.round((total / quantity) * 1e8) / 1e8;

/** Qué tipos de movimiento admite cada rubro. */
export function assertMovementAllowed(
  category: InventoryCategory,
  type: MovementType,
  supplyType: VetSupplyType | null = null,
): void {
  if (isConsumable(category, supplyType)) return;
  const noun = durableNoun(category, supplyType);
  if (type === MovementType.CONSUMPTION) {
    throw new DomainError(
      `${noun} no se consumen: registre una baja si se rompió, se perdió o se desechó`,
    );
  }
  if (type === MovementType.PRODUCTION) {
    throw new DomainError(`${noun} no se usan como insumo de una elaboración`);
  }
  if (type === MovementType.EXPIRED) {
    throw new DomainError(`${noun} no vencen: registre una baja`);
  }
}

/**
 * Datos de una compra (lote). Los medicamentos exigen vencimiento; las
 * herramientas, los equipos y los insumos veterinarios que no se consumen no
 * lo tienen; los alimentos y los consumibles veterinarios, si se conoce.
 */
export function assertBatchDates(
  category: InventoryCategory,
  receivedOn: string,
  expiresOn: string | null,
  today: string,
  supplyType: VetSupplyType | null = null,
): void {
  if (receivedOn > today) {
    throw new DomainError('La fecha de compra no puede ser futura');
  }
  if (category === MEDICINE && !expiresOn) {
    throw new DomainError('Indique el vencimiento del medicamento');
  }
  if (!isConsumable(category, supplyType) && expiresOn) {
    throw new DomainError(
      `${durableNoun(category, supplyType)} no llevan vencimiento`,
    );
  }
  if (expiresOn && expiresOn <= receivedOn) {
    throw new DomainError(
      'El vencimiento debe ser posterior a la fecha de compra',
    );
  }
}

/** Un lote vence al terminar el día de su vencimiento. */
export const isExpiredOn = (expiresOn: string | null, date: string) =>
  expiresOn !== null && date > expiresOn;

/** Lo que hace falta de cada lote para repartir una salida. */
export interface BatchStock {
  id: string;
  batchNumber: string | null;
  receivedOn: string;
  expiresOn: string | null;
  /** Saldo del lote, en la unidad del artículo. */
  remaining: number;
}

export interface Allocation {
  batchId: string;
  quantity: number;
}

/**
 * Reparte una salida entre los lotes: primero el que vence antes (FEFO), los
 * que no vencen al final y, a igual vencimiento, el más antiguo. Solo cuentan
 * los lotes ya comprados a esa fecha y, para un consumo, los que no están
 * vencidos (lo vencido se da de baja, no se usa).
 */
export function allocateFefo(
  batches: BatchStock[],
  quantity: number,
  date: string,
  type: MovementType,
  unit: InventoryUnit,
): Allocation[] {
  const usable = batches
    .filter(
      (b) =>
        b.remaining > 0 &&
        b.receivedOn <= date &&
        (!USES.has(type) || !isExpiredOn(b.expiresOn, date)),
    )
    .sort(
      (a, b) =>
        (a.expiresOn ?? '9999-12-31').localeCompare(
          b.expiresOn ?? '9999-12-31',
        ) || a.receivedOn.localeCompare(b.receivedOn),
    );

  let pending = toMilli(quantity);
  const available = usable.reduce((sum, b) => sum + toMilli(b.remaining), 0);
  if (available < pending) {
    const expired =
      USES.has(type) &&
      batches.some((b) => b.remaining > 0 && isExpiredOn(b.expiresOn, date));
    throw new DomainError(
      `Stock insuficiente al ${formatDate(date)}: hay ${formatQuantity(fromMilli(available), unit)} disponibles${
        expired ? ' (sin contar lotes vencidos, que se dan de baja)' : ''
      }`,
    );
  }

  const allocations: Allocation[] = [];
  for (const batch of usable) {
    if (pending === 0) break;
    const take = Math.min(pending, toMilli(batch.remaining));
    allocations.push({ batchId: batch.id, quantity: fromMilli(take) });
    pending -= take;
  }
  return allocations;
}

/** Una salida o un ajuste sobre un lote elegido a mano. */
export function assertBatchMovement(
  batch: BatchStock,
  type: MovementType,
  quantity: number,
  date: string,
  unit: InventoryUnit,
): void {
  if (date < batch.receivedOn) {
    throw new DomainError(
      `El lote se compró el ${formatDate(batch.receivedOn)}: el movimiento no puede ser anterior`,
    );
  }
  if (type === MovementType.EXPIRED && !isExpiredOn(batch.expiresOn, date)) {
    throw new DomainError(
      batch.expiresOn
        ? `El lote vence el ${formatDate(batch.expiresOn)}: todavía no está vencido`
        : 'El lote no tiene vencimiento: registre una baja',
    );
  }
  if (USES.has(type) && isExpiredOn(batch.expiresOn, date)) {
    throw new DomainError(
      `El lote venció el ${formatDate(batch.expiresOn!)}: no se puede usar, regístrelo como vencido`,
    );
  }
  if (
    type !== MovementType.ADJUSTMENT_IN &&
    toMilli(quantity) > toMilli(batch.remaining)
  ) {
    throw new DomainError(
      `El lote${batch.batchNumber ? ` ${batch.batchNumber}` : ''} tiene ${formatQuantity(batch.remaining, unit)}: no alcanza`,
    );
  }
}

/** Valor en Bs de un saldo o una salida. */
// ── Elaboración (balanceado) ──────────────────────────────────────────────

/** Productos por fórmula o por elaboración. */
export const PRODUCTION_MAX_LINES = 30;

/**
 * Fórmula o elaboración: lo elaborado se consume (no es herramienta ni equipo)
 * y no es insumo de sí mismo; cada insumo va una sola vez.
 */
export function assertProductionLines(
  outputItemId: string,
  itemIds: string[],
): void {
  if (itemIds.length === 0) {
    throw new DomainError('Agregue al menos un insumo');
  }
  if (itemIds.length > PRODUCTION_MAX_LINES) {
    throw new DomainError(`Hasta ${PRODUCTION_MAX_LINES} insumos`);
  }
  if (itemIds.includes(outputItemId)) {
    throw new DomainError(
      'El producto elaborado no puede ser insumo de sí mismo',
    );
  }
  if (new Set(itemIds).size !== itemIds.length) {
    throw new DomainError(
      'Hay un insumo repetido: junte sus cantidades en una sola línea',
    );
  }
}

/** Cantidad de un insumo para elaborar `target` con una fórmula de base `base` (3 decimales). */
export const scaleQuantity = (quantity: number, base: number, target: number) =>
  fromMilli(Math.round((toMilli(quantity) * toMilli(target)) / toMilli(base)));

/** Costo de lo elaborado: lo que costaron sus insumos, repartido en lo obtenido. */
export function productionCost(inputCost: number, produced: number) {
  return {
    totalCost: roundMoney(inputCost),
    // Con 8 decimales, como el costo unitario de una compra.
    unitCost: Math.round((inputCost / produced) * 1e8) / 1e8,
  };
}

/**
 * Merma: cuánto menos se obtuvo que la suma de insumos (en %), si todos se
 * miden en la misma unidad que lo elaborado; si no, null.
 */
export function shrinkage(
  produced: number,
  inputs: { quantity: number; unit: InventoryUnit }[],
  outputUnit: InventoryUnit,
): { inputQuantity: number; percent: number } | null {
  if (inputs.length === 0 || inputs.some((i) => i.unit !== outputUnit))
    return null;
  const inputQuantity = fromMilli(
    inputs.reduce((s, i) => s + toMilli(i.quantity), 0),
  );
  return {
    inputQuantity,
    percent:
      Math.round(((inputQuantity - produced) / inputQuantity) * 10000) / 100,
  };
}

/** Consumo por corral: cada producto va en una sola línea. */
export function assertPenLines(itemIds: string[]): void {
  if (new Set(itemIds).size !== itemIds.length) {
    throw new DomainError(
      'Hay un producto repetido: junte sus cantidades en una sola línea',
    );
  }
}

/** Cuánto le toca a cada animal (cantidad con 3 decimales). */
export const quantityPerAnimal = (quantity: number, animals: number) =>
  fromMilli(Math.round(toMilli(quantity) / animals));

/** Costo por animal, redondeado a centavos. */
export const costPerAnimal = (cost: number, animals: number) =>
  roundMoney(cost / animals);

export const valueOf = (quantity: number, unitCost: number) =>
  roundMoney(quantity * unitCost);
