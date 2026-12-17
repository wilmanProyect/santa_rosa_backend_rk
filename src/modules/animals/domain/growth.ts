/**
 * Indicadores de crecimiento a partir del historial de pesajes.
 *
 * El peso ajustado lleva el peso a una edad estándar (90 días = destete de la
 * cabaña, 180 días y 365 días), para comparar animales que se pesaron a edades
 * distintas. Solo se usan pesajes con balanza (no los estimados) tomados
 * cerca de la edad estándar.
 *
 * El pico de crecimiento es el tramo entre pesajes con la mayor ganancia
 * diaria: dice cuánto y a qué edad creció más rápido el animal.
 */

import { addDays } from './models/animal-event-date';
import { AgeStage, classifyAge } from './animal-age';

export interface GrowthPoint {
  ageDays: number;
  weightKg: number;
}

export interface AdjustedAge {
  /** Edad estándar en días. */
  days: number;
  /** Se usan pesajes tomados hasta esta cantidad de días antes o después. */
  windowDays: number;
}

/** Edades estándar: destete (3 meses), 6 meses y 1 año. */
export const ADJUSTED_AGES = {
  weaning: { days: 90, windowDays: 30 },
  sixMonths: { days: 180, windowDays: 45 },
  yearling: { days: 365, windowDays: 60 },
} as const satisfies Record<string, AdjustedAge>;

export enum AdjustmentMethod {
  /** Pesado exactamente a esa edad. */
  EXACT = 'EXACT',
  /** Interpolado entre un pesaje anterior y uno posterior a la edad. */
  INTERPOLATED = 'INTERPOLATED',
  /** Un solo pesaje cerca de la edad, proyectado desde el peso al nacer. */
  PROJECTED = 'PROJECTED',
}

export interface AdjustedWeight {
  ageDays: number;
  weightKg: number;
  method: AdjustmentMethod;
}

/**
 * Tramos más cortos que esto se unen con el pesaje siguiente: entre pesajes
 * muy cercanos, el error de la balanza pesa más que la ganancia real.
 */
export const MIN_PEAK_INTERVAL_DAYS = 14;

export interface GrowthPeak {
  /** Mayor ganancia diaria entre dos pesajes, en gramos. */
  dailyGainG: number;
  /** Edad (días) del pesaje al inicio del tramo. */
  fromAgeDays: number;
  /** Edad (días) del pesaje al final del tramo. */
  toAgeDays: number;
  /** Edad a la mitad del tramo: la edad en que se da el pico. */
  ageDays: number;
  /** Meses cumplidos a esa edad. Nulo sin fecha de nacimiento. */
  ageMonths: number | null;
  /** Etapa de la cabaña a esa edad. Nula sin fecha de nacimiento. */
  stage: AgeStage | null;
}

export interface GrowthProfile {
  birthWeightKg: number | null;
  /** Peso ajustado al destete (90 días). */
  weaning: AdjustedWeight | null;
  /** Peso ajustado a los 180 días. */
  sixMonths: AdjustedWeight | null;
  /** Peso ajustado a los 365 días. */
  yearling: AdjustedWeight | null;
  /** Ganancia diaria del nacimiento al destete, en gramos. */
  preWeaningDailyGainG: number | null;
  /** Ganancia diaria del destete a los 180 días, en gramos. */
  postWeaningDailyGainG: number | null;
  /** Pico de crecimiento. Nulo con menos de dos pesajes o si no ganó peso. */
  peak: GrowthPeak | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Peso a la edad estándar:
 *  1. si hay pesajes antes y después dentro de la ventana, se interpola;
 *  2. si solo hay uno dentro de la ventana y se conoce el peso al nacer, se
 *     proyecta con la ganancia media desde el nacimiento;
 *  3. si no, no se puede calcular (null).
 */
export function adjustedWeight(
  points: GrowthPoint[],
  birthWeightKg: number | null,
  target: AdjustedAge,
): AdjustedWeight | null {
  const { days, windowDays } = target;
  const inWindow = points.filter(
    (p) => p.ageDays >= days - windowDays && p.ageDays <= days + windowDays,
  );
  const exact = inWindow.find((p) => p.ageDays === days);
  if (exact) {
    return {
      ageDays: days,
      weightKg: round2(exact.weightKg),
      method: AdjustmentMethod.EXACT,
    };
  }

  const before = inWindow
    .filter((p) => p.ageDays < days)
    .sort((a, b) => b.ageDays - a.ageDays)[0];
  const after = inWindow
    .filter((p) => p.ageDays > days)
    .sort((a, b) => a.ageDays - b.ageDays)[0];

  if (before && after) {
    const ratio = (days - before.ageDays) / (after.ageDays - before.ageDays);
    return {
      ageDays: days,
      weightKg: round2(
        before.weightKg + (after.weightKg - before.weightKg) * ratio,
      ),
      method: AdjustmentMethod.INTERPOLATED,
    };
  }

  const nearest = [before, after]
    .filter((p): p is GrowthPoint => p !== undefined)
    .sort((a, b) => Math.abs(a.ageDays - days) - Math.abs(b.ageDays - days))[0];
  if (nearest && birthWeightKg !== null && nearest.ageDays > 0) {
    const gainPerDay = (nearest.weightKg - birthWeightKg) / nearest.ageDays;
    return {
      ageDays: days,
      weightKg: round2(birthWeightKg + gainPerDay * days),
      method: AdjustmentMethod.PROJECTED,
    };
  }
  return null;
}

/** Ganancia diaria en gramos entre dos pesos separados por `days` días. */
export function dailyGainG(
  fromKg: number | null,
  toKg: number | null,
  days: number,
): number | null {
  if (fromKg === null || toKg === null || days <= 0) return null;
  return Math.round(((toKg - fromKg) * 1000) / days);
}

/**
 * Pico de crecimiento: recorre los pesajes por edad y calcula la ganancia
 * diaria de cada tramo; un tramo de menos de `MIN_PEAK_INTERVAL_DAYS` días se
 * extiende hasta el pesaje siguiente. Si se conoce el peso al nacer y no hay
 * pesaje en el día 0, se usa como primer punto. Ante un empate gana el tramo
 * más temprano. Nulo si ningún tramo ganó peso.
 */
export function growthPeak(
  points: GrowthPoint[],
  birthWeightKg: number | null,
  birthDate: string | null = null,
): GrowthPeak | null {
  const sorted = points
    .filter((p) => p.ageDays >= 0)
    .sort((a, b) => a.ageDays - b.ageDays);
  if (birthWeightKg !== null && sorted[0]?.ageDays !== 0) {
    sorted.unshift({ ageDays: 0, weightKg: birthWeightKg });
  }

  let best: { from: GrowthPoint; to: GrowthPoint; gain: number } | null = null;
  let anchor = sorted[0];
  for (const point of sorted.slice(1)) {
    const days = point.ageDays - anchor.ageDays;
    if (days < MIN_PEAK_INTERVAL_DAYS) continue;
    const gain = ((point.weightKg - anchor.weightKg) * 1000) / days;
    if (gain > 0 && (best === null || gain > best.gain)) {
      best = { from: anchor, to: point, gain };
    }
    anchor = point;
  }
  if (!best) return null;

  const ageDays = Math.round((best.from.ageDays + best.to.ageDays) / 2);
  const age = birthDate
    ? classifyAge(birthDate, addDays(birthDate, ageDays))
    : null;
  return {
    dailyGainG: Math.round(best.gain),
    fromAgeDays: best.from.ageDays,
    toAgeDays: best.to.ageDays,
    ageDays,
    ageMonths: age?.ageMonths ?? null,
    stage: age?.stage ?? null,
  };
}

/**
 * Perfil de crecimiento de un animal. `points` son sus pesajes con balanza,
 * con la edad en días; `birthWeightKg`, el peso al nacer (si se registró);
 * `birthDate`, para ubicar el pico en meses y etapa.
 */
export function growthProfile(
  points: GrowthPoint[],
  birthWeightKg: number | null,
  birthDate: string | null = null,
): GrowthProfile {
  const weaning = adjustedWeight(points, birthWeightKg, ADJUSTED_AGES.weaning);
  const sixMonths = adjustedWeight(
    points,
    birthWeightKg,
    ADJUSTED_AGES.sixMonths,
  );
  const yearling = adjustedWeight(
    points,
    birthWeightKg,
    ADJUSTED_AGES.yearling,
  );
  return {
    birthWeightKg,
    weaning,
    sixMonths,
    yearling,
    preWeaningDailyGainG: dailyGainG(
      birthWeightKg,
      weaning?.weightKg ?? null,
      ADJUSTED_AGES.weaning.days,
    ),
    postWeaningDailyGainG: dailyGainG(
      weaning?.weightKg ?? null,
      sixMonths?.weightKg ?? null,
      ADJUSTED_AGES.sixMonths.days - ADJUSTED_AGES.weaning.days,
    ),
    peak: growthPeak(points, birthWeightKg, birthDate),
  };
}
