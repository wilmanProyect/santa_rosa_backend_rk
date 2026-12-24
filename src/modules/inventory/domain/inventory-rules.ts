import { DomainError } from '@shared/domain/errors/domain.error';
import {
  InventoryCategory,
  InventoryUnit,
  KG_PER,
  MassMeasure,
  MovementType,
  PACKAGES,
  PurchaseUnit,
  WHOLE_UNITS,
} from './inventory.enums';

const { FEED, MEDICINE, TOOL, EQUIPMENT } = InventoryCategory;

/** Rubros que se consumen; herramientas y equipos solo se dan de baja. */
export const CONSUMABLE: ReadonlySet<InventoryCategory> = new Set([
  FEED,
  MEDICINE,
]);

export const CATEGORY_LABEL: Record<InventoryCategory, string> = {
  [FEED]: 'alimentos',
  [MEDICINE]: 'medicamentos',
  [TOOL]: 'herramientas',
  [EQUIPMENT]: 'equipos',
};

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
): void {
  if (CONSUMABLE.has(category)) return;
  if (type === MovementType.CONSUMPTION) {
    throw new DomainError(
      `Las ${CATEGORY_LABEL[category]} no se consumen: registre una baja si se rompió, se perdió o se desechó`,
    );
  }
  if (type === MovementType.EXPIRED) {
    throw new DomainError(
      `Las ${CATEGORY_LABEL[category]} no vencen: registre una baja`,
    );
  }
}

/**
 * Datos de una compra (lote). Los medicamentos exigen vencimiento; las
 * herramientas y los equipos no lo tienen; los alimentos, si se conoce.
 */
export function assertBatchDates(
  category: InventoryCategory,
  receivedOn: string,
  expiresOn: string | null,
  today: string,
): void {
  if (receivedOn > today) {
    throw new DomainError('La fecha de compra no puede ser futura');
  }
  if (category === MEDICINE && !expiresOn) {
    throw new DomainError('Indique el vencimiento del medicamento');
  }
  if (!CONSUMABLE.has(category) && expiresOn) {
    throw new DomainError(
      `Las ${CATEGORY_LABEL[category]} no llevan vencimiento`,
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
        (type !== MovementType.CONSUMPTION || !isExpiredOn(b.expiresOn, date)),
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
      type === MovementType.CONSUMPTION &&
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
  if (type === MovementType.CONSUMPTION && isExpiredOn(batch.expiresOn, date)) {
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
export const valueOf = (quantity: number, unitCost: number) =>
  roundMoney(quantity * unitCost);
