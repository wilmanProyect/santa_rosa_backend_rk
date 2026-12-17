import {
  AnimalStatus,
  DeathCause,
  EntryOrigin,
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import type {
  AgeStage,
  ShowCategory,
} from '@modules/animals/domain/animal-age';
import type {
  AdjustedWeight,
  GrowthPeak,
} from '@modules/animals/domain/growth';

/** Animal de la cabaña (no externo, no eliminado), con lo necesario para los indicadores. */
export interface HerdAnimal {
  id: string;
  species: Species;
  sex: Sex;
  /** YYYY-MM-DD */
  birthDate: string | null;
  geneticCategory: GeneticCategory | null;
  entryOrigin: EntryOrigin;
  entryDate: string | null;
  status: AnimalStatus;
  statusDate: string | null;
  deathCause: DeathCause | null;
}

/** Conteo por sexo de un grupo. */
export interface SexCount<K> {
  key: K;
  males: number;
  females: number;
  total: number;
}

// ---------- Composición del rebaño ----------

export interface HerdComposition {
  /** Fecha del cálculo (hoy, en la zona horaria de la cabaña). */
  date: string;
  total: number;
  bySpecies: SexCount<Species>[];
  /** key nula: sin fecha de nacimiento. */
  byStage: SexCount<AgeStage | null>[];
  /** Solo animales en edad de pista (desde el destete). */
  byShowCategory: SexCount<ShowCategory>[];
  /** key nula: sin categoría genética. */
  byGeneticCategory: SexCount<GeneticCategory | null>[];
}

// ---------- Evolución del inventario ----------

export interface InventoryMonth {
  /** YYYY-MM */
  month: string;
  /** Existencias el primer día del mes. */
  opening: number;
  entries: { total: number; byOrigin: Record<EntryOrigin, number> };
  exits: { total: number; byStatus: Partial<Record<AnimalStatus, number>> };
  /** Existencias al terminar el mes. */
  closing: number;
}

export interface InventoryFlow {
  months: InventoryMonth[];
  /**
   * Salidas cargadas sin fecha (datos históricos): no se sabe en qué mes
   * salieron, así que no se cuentan en ningún mes.
   */
  excludedWithoutExitDate: number;
}

// ---------- Mortalidad ----------

export interface MortalityReport {
  from: string;
  to: string;
  deaths: {
    total: number;
    /** cause nula: muertes registradas sin causa. */
    byCause: { cause: DeathCause | null; total: number }[];
    /** stage nula: sin fecha de nacimiento. */
    byStage: { stage: AgeStage | null; total: number }[];
    bySex: SexCount<'ALL'>;
    byMonth: { month: string; total: number }[];
  };
  /** Animales que estuvieron en la cabaña en algún momento del período. */
  exposed: number;
  /** Muertes / expuestos, en %. Nulo sin expuestos. */
  mortalityRate: number | null;
  /** Animales perdidos en el período (no se sabe si murieron). */
  lost: number;
  /** Cohorte de crías nacidas en la cabaña dentro del período. */
  preWeaning: {
    born: number;
    diedBeforeWeaning: number;
    /** % de las nacidas. Nulo sin nacimientos. */
    rate: number | null;
    /** Todavía no llegan al destete: la tasa puede subir. */
    stillSuckling: number;
  };
  /** Partos del período (módulo de reproducción). */
  atBirth: {
    births: number;
    offspring: number;
    stillborn: number;
    /** % de las crías. Nulo sin crías. */
    rate: number | null;
  };
}

// ---------- Crecimiento ----------

export enum BirthType {
  SINGLE = 'SINGLE',
  TWIN = 'TWIN',
  TRIPLE_OR_MORE = 'TRIPLE_OR_MORE',
  /** Sin parto registrado (compras, inventario inicial, datos antiguos). */
  UNKNOWN = 'UNKNOWN',
}

export interface AnimalLabel {
  id: string;
  earTag: string | null;
  name: string | null;
}

/** Animal con sus pesajes, para calcular el crecimiento. */
export interface GrowthAnimal extends AnimalLabel {
  sex: Sex;
  status: AnimalStatus;
  birthDate: string;
  /** Crías del parto en que nació (vivas y muertas). Nulo sin parto. */
  litterSize: number | null;
  sire: AnimalLabel | null;
  birthWeightKg: number | null;
  /** Pesajes con balanza (no estimados). */
  weighings: { weighedAt: string; weightKg: number }[];
}

export interface Stat {
  n: number;
  mean: number | null;
  min: number | null;
  max: number | null;
}

export interface GrowthStats {
  animals: number;
  birthWeightKg: Stat;
  weaningWeightKg: Stat;
  sixMonthsWeightKg: Stat;
  yearlingWeightKg: Stat;
  preWeaningDailyGainG: Stat;
  postWeaningDailyGainG: Stat;
  /** Ganancia diaria en el pico de crecimiento de cada animal (g/día). */
  peakDailyGainG: Stat;
  /** Edad (días) en que cada animal tuvo su pico. */
  peakAgeDays: Stat;
}

export interface GrowthRow extends AnimalLabel {
  sex: Sex;
  status: AnimalStatus;
  birthDate: string;
  birthType: BirthType;
  sire: AnimalLabel | null;
  birthWeightKg: number | null;
  weaning: AdjustedWeight | null;
  sixMonths: AdjustedWeight | null;
  yearling: AdjustedWeight | null;
  preWeaningDailyGainG: number | null;
  postWeaningDailyGainG: number | null;
  peak: GrowthPeak | null;
}

export interface GrowthReport {
  species: Species;
  bornFrom: string;
  bornTo: string;
  summary: GrowthStats;
  bySex: (GrowthStats & { sex: Sex })[];
  byBirthType: (GrowthStats & { birthType: BirthType })[];
  /** Ordenado por peso ajustado al destete promedio, de mayor a menor. */
  bySire: (GrowthStats & { sire: AnimalLabel | null })[];
  /**
   * En qué etapa tuvieron los animales su pico de crecimiento, en el orden de
   * las etapas. Solo animales con pico.
   */
  peakByStage: {
    stage: AgeStage;
    animals: number;
    /** Porcentaje sobre los animales con pico. */
    share: number | null;
    meanDailyGainG: number | null;
  }[];
  animals: GrowthRow[];
}

// ---------- Costos sanitarios ----------

export interface HealthCostReport {
  from: string;
  to: string;
  /** Suma de los costos registrados (Bs). */
  totalCost: number;
  /** Parte de eventos generales (instalaciones), sin animal. */
  generalEventsCost: number;
  records: number;
  /** Registros sin costo cargado: el total puede estar subestimado. */
  recordsWithoutCost: number;
  /** Costo de los animales / animales expuestos en el período. Nulo sin expuestos. */
  costPerAnimal: number | null;
  byType: { type: string; records: number; cost: number }[];
  byMonth: { month: string; cost: number }[];
  /** Los 10 productos de mayor costo. */
  topProducts: {
    productId: string;
    name: string;
    records: number;
    cost: number;
  }[];
}
