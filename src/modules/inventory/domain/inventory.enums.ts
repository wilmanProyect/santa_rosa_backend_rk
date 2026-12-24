/** Rubro de un artículo del inventario. */
export enum InventoryCategory {
  /** Alimentos: balanceado, heno, sales minerales, suplementos. */
  FEED = 'FEED',
  /** Medicamentos e insumos veterinarios (vacunas, antiparasitarios...). */
  MEDICINE = 'MEDICINE',
  /** Herramientas: de mano, de esquila, de manejo. */
  TOOL = 'TOOL',
  /** Equipos: balanzas, bebederos, motobombas, maquinaria. */
  EQUIPMENT = 'EQUIPMENT',
}

/** Unidad en que se cuenta el artículo. */
export enum InventoryUnit {
  KG = 'KG',
  G = 'G',
  L = 'L',
  ML = 'ML',
  /** Metros (alambre, manguera). */
  M = 'M',
  /** Unidades sueltas (una herramienta, un equipo). */
  UNIT = 'UNIT',
  /** Dosis (vacunas). */
  DOSE = 'DOSE',
  /** Comprimidos o bolos. */
  TABLET = 'TABLET',
  /** Bolsas (alimento balanceado). */
  BAG = 'BAG',
  /** Fardos (heno). */
  BALE = 'BALE',
}

/**
 * Medidas de compra que se convierten a kg (medidas bolivianas). Un artículo en
 * kg (todos los alimentos) se puede comprar en estas, en kg o g, o por bolsa o
 * fardo indicando cuántos kg trae cada uno; el stock queda siempre en kg.
 */
export enum MassMeasure {
  /** Quintal: 100 libras = 46 kg. */
  QUINTAL = 'QUINTAL',
  /** Arroba: 25 libras = 11,5 kg. */
  ARROBA = 'ARROBA',
  /** Libra: 0,46 kg. */
  POUND = 'POUND',
  /** Tonelada: 1000 kg. */
  TON = 'TON',
}

/** Unidad en que se registró una compra. */
export type PurchaseUnit = InventoryUnit | MassMeasure;

export const PURCHASE_UNITS: readonly PurchaseUnit[] = [
  ...Object.values(InventoryUnit),
  ...Object.values(MassMeasure),
];

/** Kg de cada medida, para artículos que se llevan en kg. */
export const KG_PER: Readonly<Partial<Record<PurchaseUnit, number>>> = {
  [InventoryUnit.KG]: 1,
  [InventoryUnit.G]: 0.001,
  [MassMeasure.QUINTAL]: 46,
  [MassMeasure.ARROBA]: 11.5,
  [MassMeasure.POUND]: 0.46,
  [MassMeasure.TON]: 1000,
};

/** Envases: se compran por pieza y se indica cuántos kg trae cada una. */
export const PACKAGES: ReadonlySet<PurchaseUnit> = new Set([
  InventoryUnit.BAG,
  InventoryUnit.BALE,
]);

/** Unidades que solo se cuentan enteras. */
export const WHOLE_UNITS: ReadonlySet<InventoryUnit> = new Set([
  InventoryUnit.UNIT,
  InventoryUnit.DOSE,
  InventoryUnit.TABLET,
  InventoryUnit.BAG,
  InventoryUnit.BALE,
]);

/**
 * Salidas y ajustes. Las entradas por compra son los lotes
 * (`inventory_batches`): cada compra es un lote con su costo.
 */
export enum MovementType {
  /** Uso o consumo (alimentar, aplicar). Solo alimentos y medicamentos. */
  CONSUMPTION = 'CONSUMPTION',
  /** Ajuste a favor: el conteo encontró más de lo registrado. */
  ADJUSTMENT_IN = 'ADJUSTMENT_IN',
  /** Ajuste en contra: el conteo encontró menos de lo registrado. */
  ADJUSTMENT_OUT = 'ADJUSTMENT_OUT',
  /** Baja: pérdida, rotura, robo, desgaste. */
  LOSS = 'LOSS',
  /** Baja por vencimiento. Solo lotes con vencimiento y ya vencidos. */
  EXPIRED = 'EXPIRED',
}

/** Tipo que muestra el historial: las compras más los movimientos. */
export const PURCHASE = 'PURCHASE';

/** Movimientos que suman al lote; el resto restan. */
export const INCOMING: ReadonlySet<MovementType> = new Set([
  MovementType.ADJUSTMENT_IN,
]);

/** Días antes del vencimiento en que un lote se avisa como "por vencer". */
export const EXPIRING_DAYS = 30;
