/**
 * Clasificación por edad que usa la cabaña: etapa de manejo en el campo,
 * categoría de pista (exposiciones y ferias) y dentición esperada.
 *
 * Los meses son meses calendario cumplidos (un animal nacido el 15/01 cumple
 * 1 mes el 15/02). Los cortes siguen la tabla de la cabaña: "6 a 10 meses"
 * incluye a los que tienen 10 meses cumplidos y todavía no 11.
 */

/** Edad de destete de la cabaña (3 meses). */
export const WEANING_AGE_MONTHS = 3;

/** Etapa de manejo en el campo. */
export enum AgeStage {
  /** 0 a 7 días: calostro, ombligo, areteado. */
  NEWBORN = 'NEWBORN',
  /** 8 días hasta el destete (3 meses): cordero / cabrito lactante. */
  SUCKLING = 'SUCKLING',
  /** 3 a 5 meses: cordero / cabrito destetado. */
  WEANED = 'WEANED',
  /** 6 a 12 meses: recría (borrego / chivato). */
  REARING = 'REARING',
  /** 13 a 20 meses: joven adulto (borregón, primal, chivo joven). */
  YOUNG_ADULT = 'YOUNG_ADULT',
  /** 21 a 28 meses: adulto joven. */
  EARLY_ADULT = 'EARLY_ADULT',
  /** 29 a 36 meses: adulto pleno. */
  ADULT = 'ADULT',
  /** Más de 36 meses: adulto sénior. */
  SENIOR = 'SENIOR',
}

/** Categoría de pista (exposiciones y ferias). */
export enum ShowCategory {
  /** 3 a 5 meses: pre-pista / registro inicial. */
  PRE_SHOW = 'PRE_SHOW',
  /** 6 a 10 meses: futuro menor. */
  FUTURE_JUNIOR = 'FUTURE_JUNIOR',
  /** 11 a 12 meses: futuro mayor. */
  FUTURE_SENIOR = 'FUTURE_SENIOR',
  /** 13 a 20 meses: borrego (o joven menor). */
  JUNIOR = 'JUNIOR',
  /** 21 a 28 meses: ovino / caprino joven. Hembras: preñadas o paridas. */
  YOUNG = 'YOUNG',
  /** 29 a 36 meses: adulto. Cría registrada al pie o partos comprobados. */
  ADULT = 'ADULT',
  /** Más de 36 meses: adulto mayor / sénior (según la feria). */
  SENIOR = 'SENIOR',
}

/** Dentición esperada para la edad (cronometría dentaria). */
export enum ExpectedDentition {
  /** Sin dientes o brotando. */
  ERUPTING = 'ERUPTING',
  /** Dientes de leche. */
  MILK_TEETH = 'MILK_TEETH',
  /** 2 dientes (muda de pinzas). */
  TWO_TEETH = 'TWO_TEETH',
  /** 4 dientes (muda de primeros medianos). */
  FOUR_TEETH = 'FOUR_TEETH',
  /** 6 dientes a boca llena. */
  SIX_TO_FULL_MOUTH = 'SIX_TO_FULL_MOUTH',
  /** Boca llena o rasamiento. */
  FULL_MOUTH_WORN = 'FULL_MOUTH_WORN',
}

/** Rango de meses cumplidos, ambos incluidos. `toMonths` nulo: sin límite. */
export interface MonthRange {
  fromMonths: number;
  toMonths: number | null;
}

interface StageRule {
  stage: AgeStage;
  /** Primer mes cumplido de la etapa (las dos primeras se separan por días). */
  fromMonths: number;
  showCategory: ShowCategory | null;
  /** Subcategorías de pista dentro de la etapa. */
  showSubcategories: MonthRange[];
  dentition: ExpectedDentition;
}

/** Ordenadas por edad. NEWBORN y SUCKLING se distinguen por días. */
const STAGE_RULES: StageRule[] = [
  {
    stage: AgeStage.SUCKLING,
    fromMonths: 0,
    showCategory: null,
    showSubcategories: [],
    dentition: ExpectedDentition.MILK_TEETH,
  },
  {
    stage: AgeStage.WEANED,
    fromMonths: WEANING_AGE_MONTHS,
    showCategory: ShowCategory.PRE_SHOW,
    showSubcategories: [{ fromMonths: 3, toMonths: 5 }],
    dentition: ExpectedDentition.MILK_TEETH,
  },
  {
    stage: AgeStage.REARING,
    fromMonths: 6,
    showCategory: ShowCategory.FUTURE_JUNIOR,
    showSubcategories: [
      { fromMonths: 6, toMonths: 8 },
      { fromMonths: 9, toMonths: 10 },
    ],
    dentition: ExpectedDentition.MILK_TEETH,
  },
  {
    // Misma etapa de campo (recría), distinta categoría de pista.
    stage: AgeStage.REARING,
    fromMonths: 11,
    showCategory: ShowCategory.FUTURE_SENIOR,
    showSubcategories: [{ fromMonths: 11, toMonths: 12 }],
    dentition: ExpectedDentition.MILK_TEETH,
  },
  {
    stage: AgeStage.YOUNG_ADULT,
    fromMonths: 13,
    showCategory: ShowCategory.JUNIOR,
    showSubcategories: [
      { fromMonths: 13, toMonths: 16 },
      { fromMonths: 17, toMonths: 20 },
    ],
    dentition: ExpectedDentition.TWO_TEETH,
  },
  {
    stage: AgeStage.EARLY_ADULT,
    fromMonths: 21,
    showCategory: ShowCategory.YOUNG,
    showSubcategories: [
      { fromMonths: 21, toMonths: 24 },
      { fromMonths: 25, toMonths: 28 },
    ],
    dentition: ExpectedDentition.FOUR_TEETH,
  },
  {
    stage: AgeStage.ADULT,
    fromMonths: 29,
    showCategory: ShowCategory.ADULT,
    showSubcategories: [
      { fromMonths: 29, toMonths: 32 },
      { fromMonths: 33, toMonths: 36 },
    ],
    dentition: ExpectedDentition.SIX_TO_FULL_MOUTH,
  },
  {
    stage: AgeStage.SENIOR,
    fromMonths: 37,
    showCategory: ShowCategory.SENIOR,
    showSubcategories: [{ fromMonths: 37, toMonths: null }],
    dentition: ExpectedDentition.FULL_MOUTH_WORN,
  },
];

/** Hasta este día de vida (incluido) el animal es recién nacido. */
export const NEWBORN_MAX_DAYS = 7;

export interface AgeClassification {
  /** Fecha a la que se calculó la edad (YYYY-MM-DD). */
  at: string;
  ageDays: number;
  /** Meses calendario cumplidos. */
  ageMonths: number;
  stage: AgeStage;
  /** Nula antes del destete: no compite en pista. */
  showCategory: ShowCategory | null;
  showSubcategory: MonthRange | null;
  expectedDentition: ExpectedDentition;
}

/** Meses calendario cumplidos entre dos fechas YYYY-MM-DD. */
export function completedMonths(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  // El mes se cumple el mismo día; si ese día no existe (31 → 30 de abril),
  // el último día del mes.
  const lastDayOfTargetMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  if (td < Math.min(fd, lastDayOfTargetMonth)) months -= 1;
  return months;
}

/** Días entre dos fechas YYYY-MM-DD. */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

/**
 * Etapa, categoría de pista y dentición esperada a una fecha. Nulo si no se
 * conoce la fecha de nacimiento o si la fecha es anterior al nacimiento.
 */
export function classifyAge(
  birthDate: string | null,
  at: string,
): AgeClassification | null {
  if (!birthDate || at < birthDate) return null;
  const ageDays = daysBetween(birthDate, at);
  const ageMonths = completedMonths(birthDate, at);

  let rule = STAGE_RULES[0];
  for (const candidate of STAGE_RULES) {
    if (ageMonths >= candidate.fromMonths) rule = candidate;
  }
  const isNewborn = ageDays <= NEWBORN_MAX_DAYS;
  const showSubcategory =
    rule.showSubcategories.find(
      (range) =>
        ageMonths >= range.fromMonths &&
        (range.toMonths === null || ageMonths <= range.toMonths),
    ) ?? null;

  return {
    at,
    ageDays,
    ageMonths,
    stage: isNewborn ? AgeStage.NEWBORN : rule.stage,
    showCategory: rule.showCategory,
    showSubcategory,
    expectedDentition: isNewborn ? ExpectedDentition.ERUPTING : rule.dentition,
  };
}

/**
 * Meses cumplidos que abarca cada etapa, ambos incluidos (`toMonths` nulo: sin límite). Recién
 * nacido y lactante comparten el mes 0 y se separan por días (`NEWBORN_MAX_DAYS`).
 */
export function stageMonthRange(stage: AgeStage): MonthRange {
  if (stage === AgeStage.NEWBORN) return { fromMonths: 0, toMonths: 0 };
  const first = STAGE_RULES.findIndex((r) => r.stage === stage);
  let last = first;
  while (STAGE_RULES[last + 1]?.stage === stage) last++;
  const next = STAGE_RULES[last + 1];
  return {
    fromMonths: STAGE_RULES[first].fromMonths,
    toMonths: next ? next.fromMonths - 1 : null,
  };
}

/** Etapas en orden de edad (para tablas y gráficos). */
export const AGE_STAGES_IN_ORDER: AgeStage[] = [
  AgeStage.NEWBORN,
  AgeStage.SUCKLING,
  AgeStage.WEANED,
  AgeStage.REARING,
  AgeStage.YOUNG_ADULT,
  AgeStage.EARLY_ADULT,
  AgeStage.ADULT,
  AgeStage.SENIOR,
];
