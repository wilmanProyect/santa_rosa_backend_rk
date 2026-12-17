import {
  AnimalStatus,
  EntryOrigin,
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import {
  AGE_STAGES_IN_ORDER,
  AgeStage,
  ShowCategory,
  WEANING_AGE_MONTHS,
  classifyAge,
  completedMonths,
} from '@modules/animals/domain/animal-age';
import { growthProfile } from '@modules/animals/domain/growth';
import { daysBetween } from '@modules/animals/domain/models/animal-event-date';
import {
  BirthType,
  GrowthAnimal,
  GrowthReport,
  GrowthRow,
  GrowthStats,
  HerdAnimal,
  HerdComposition,
  InventoryFlow,
  InventoryMonth,
  MortalityReport,
  SexCount,
  Stat,
} from './indicators.types';

// ---------- Utilidades ----------

/** Porcentaje con un decimal; nulo si el denominador es 0. */
export function percent(part: number, total: number): number | null {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : null;
}

/** Promedio, mínimo y máximo (ignora los nulos). */
export function stat(values: (number | null)[]): Stat {
  const xs = values.filter((v): v is number => v !== null);
  if (xs.length === 0) return { n: 0, mean: null, min: null, max: null };
  const mean = xs.reduce((sum, x) => sum + x, 0) / xs.length;
  return {
    n: xs.length,
    mean: Math.round(mean * 100) / 100,
    min: Math.min(...xs),
    max: Math.max(...xs),
  };
}

/** Meses YYYY-MM desde `from` hasta `to`, ambos incluidos. */
export function monthRange(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  while (year < toYear || (year === toYear && month <= toMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** Último día (YYYY-MM-DD) del mes YYYY-MM. */
export function lastDayOfMonth(month: string): string {
  const [year, m] = month.split('-').map(Number);
  const day = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

/**
 * Fecha en que el animal entró al inventario: el nacimiento si nació en la
 * cabaña; si no, la fecha de ingreso (o el nacimiento, si falta). Nula si no
 * se conoce: se considera presente desde antes de cualquier período.
 */
export function entryDateOf(animal: HerdAnimal): string | null {
  if (animal.entryOrigin === EntryOrigin.BORN_ON_FARM) return animal.birthDate;
  return animal.entryDate ?? animal.birthDate;
}

/** true si salió del inventario pero no se sabe cuándo (datos históricos). */
const exitWithoutDate = (a: HerdAnimal) =>
  a.status !== AnimalStatus.ALIVE && !a.statusDate;

/** Fecha de salida, o nula si sigue en la cabaña. */
const exitDateOf = (a: HerdAnimal) =>
  a.status === AnimalStatus.ALIVE ? null : a.statusDate;

/** ¿Estuvo en la cabaña en algún momento entre `from` y `to`? */
export function presentDuring(
  a: HerdAnimal,
  from: string,
  to: string,
): boolean {
  if (exitWithoutDate(a)) return false;
  const entry = entryDateOf(a);
  const exit = exitDateOf(a);
  return (entry === null || entry <= to) && (exit === null || exit >= from);
}

function countBySex<K>(
  animals: { sex: Sex }[],
  keyOf: (index: number) => K,
  order: K[],
): SexCount<K>[] {
  const groups = new Map<K, SexCount<K>>(
    order.map((key) => [key, { key, males: 0, females: 0, total: 0 }]),
  );
  animals.forEach((animal, index) => {
    const key = keyOf(index);
    let group = groups.get(key);
    if (!group) {
      group = { key, males: 0, females: 0, total: 0 };
      groups.set(key, group);
    }
    if (animal.sex === Sex.MALE) group.males += 1;
    else group.females += 1;
    group.total += 1;
  });
  return [...groups.values()];
}

// ---------- Composición del rebaño ----------

const SHOW_CATEGORIES_IN_ORDER = Object.values(ShowCategory);

/** Animales vivos hoy, por especie, etapa, categoría de pista y genética. */
export function herdComposition(
  animals: HerdAnimal[],
  today: string,
): HerdComposition {
  const alive = animals.filter((a) => a.status === AnimalStatus.ALIVE);
  const ages = alive.map((a) => classifyAge(a.birthDate, today));

  const withShow = alive
    .map((animal, i) => ({ animal, show: ages[i]?.showCategory ?? null }))
    .filter(
      (x): x is { animal: HerdAnimal; show: ShowCategory } => x.show !== null,
    );

  return {
    date: today,
    total: alive.length,
    bySpecies: countBySex(
      alive,
      (i) => alive[i].species,
      Object.values(Species),
    ),
    byStage: countBySex(alive, (i) => ages[i]?.stage ?? null, [
      ...AGE_STAGES_IN_ORDER,
      null,
    ]).filter((g) => g.key !== null || g.total > 0),
    byShowCategory: countBySex(
      withShow.map((x) => x.animal),
      (i) => withShow[i].show,
      SHOW_CATEGORIES_IN_ORDER,
    ),
    byGeneticCategory: countBySex(alive, (i) => alive[i].geneticCategory, [
      ...Object.values(GeneticCategory),
      null,
    ]).filter((g) => g.total > 0),
  };
}

// ---------- Evolución del inventario ----------

/** Existencias, entradas y salidas de cada mes entre `fromMonth` y `toMonth` (YYYY-MM). */
export function inventoryFlow(
  animals: HerdAnimal[],
  fromMonth: string,
  toMonth: string,
): InventoryFlow {
  const dated = animals.filter((a) => !exitWithoutDate(a));
  const months: InventoryMonth[] = monthRange(fromMonth, toMonth).map(
    (month) => {
      const start = `${month}-01`;
      const end = lastDayOfMonth(month);

      const opening = dated.filter((a) => {
        const entry = entryDateOf(a);
        const exit = exitDateOf(a);
        return (
          (entry === null || entry < start) && (exit === null || exit >= start)
        );
      }).length;

      const byOrigin = Object.fromEntries(
        Object.values(EntryOrigin).map((o) => [o, 0]),
      ) as Record<EntryOrigin, number>;
      let entries = 0;
      const byStatus: Partial<Record<AnimalStatus, number>> = {};
      let exits = 0;
      for (const a of dated) {
        const entry = entryDateOf(a);
        if (entry !== null && entry >= start && entry <= end) {
          byOrigin[a.entryOrigin] += 1;
          entries += 1;
        }
        const exit = exitDateOf(a);
        if (exit !== null && exit >= start && exit <= end) {
          byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
          exits += 1;
        }
      }
      return {
        month,
        opening,
        entries: { total: entries, byOrigin },
        exits: { total: exits, byStatus },
        closing: opening + entries - exits,
      };
    },
  );
  return {
    months,
    excludedWithoutExitDate: animals.length - dated.length,
  };
}

// ---------- Mortalidad ----------

export function mortalityReport(params: {
  animals: HerdAnimal[];
  from: string;
  to: string;
  today: string;
  atBirth: { births: number; offspring: number; stillborn: number };
}): MortalityReport {
  const { animals, from, to, today, atBirth } = params;
  const inPeriod = (date: string | null) =>
    date !== null && date >= from && date <= to;

  const deaths = animals.filter(
    (a) => a.status === AnimalStatus.DEAD && inPeriod(a.statusDate),
  );

  const byCause = new Map<string | null, number>();
  const byStage = new Map<AgeStage | null, number>();
  const byMonth = new Map<string, number>();
  for (const a of deaths) {
    byCause.set(a.deathCause, (byCause.get(a.deathCause) ?? 0) + 1);
    const stage = classifyAge(a.birthDate, a.statusDate!)?.stage ?? null;
    byStage.set(stage, (byStage.get(stage) ?? 0) + 1);
    const month = a.statusDate!.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }

  const exposed = animals.filter((a) => presentDuring(a, from, to)).length;

  // Cohorte: crías nacidas en la cabaña dentro del período.
  const born = animals.filter(
    (a) => a.entryOrigin === EntryOrigin.BORN_ON_FARM && inPeriod(a.birthDate),
  );
  const diedBeforeWeaning = born.filter(
    (a) =>
      a.status === AnimalStatus.DEAD &&
      a.statusDate !== null &&
      completedMonths(a.birthDate!, a.statusDate) < WEANING_AGE_MONTHS,
  ).length;
  const stillSuckling = born.filter(
    (a) =>
      a.status === AnimalStatus.ALIVE &&
      completedMonths(a.birthDate!, today) < WEANING_AGE_MONTHS,
  ).length;

  return {
    from,
    to,
    deaths: {
      total: deaths.length,
      byCause: [...byCause.entries()]
        .map(([cause, total]) => ({
          cause: cause as MortalityReport['deaths']['byCause'][number]['cause'],
          total,
        }))
        .sort((a, b) => b.total - a.total),
      byStage: [...AGE_STAGES_IN_ORDER, null]
        .filter((stage) => byStage.has(stage))
        .map((stage) => ({ stage, total: byStage.get(stage)! })),
      bySex: countBySex(deaths, () => 'ALL' as const, ['ALL' as const])[0],
      byMonth: monthRange(from.slice(0, 7), to.slice(0, 7)).map((month) => ({
        month,
        total: byMonth.get(month) ?? 0,
      })),
    },
    exposed,
    mortalityRate: percent(deaths.length, exposed),
    lost: animals.filter(
      (a) => a.status === AnimalStatus.LOST && inPeriod(a.statusDate),
    ).length,
    preWeaning: {
      born: born.length,
      diedBeforeWeaning,
      rate: percent(diedBeforeWeaning, born.length),
      stillSuckling,
    },
    atBirth: {
      ...atBirth,
      rate: percent(atBirth.stillborn, atBirth.offspring),
    },
  };
}

// ---------- Crecimiento ----------

export function birthTypeOf(litterSize: number | null): BirthType {
  if (litterSize === null || litterSize < 1) return BirthType.UNKNOWN;
  if (litterSize === 1) return BirthType.SINGLE;
  if (litterSize === 2) return BirthType.TWIN;
  return BirthType.TRIPLE_OR_MORE;
}

function growthStats(rows: GrowthRow[]): GrowthStats {
  return {
    animals: rows.length,
    birthWeightKg: stat(rows.map((r) => r.birthWeightKg)),
    weaningWeightKg: stat(rows.map((r) => r.weaning?.weightKg ?? null)),
    sixMonthsWeightKg: stat(rows.map((r) => r.sixMonths?.weightKg ?? null)),
    yearlingWeightKg: stat(rows.map((r) => r.yearling?.weightKg ?? null)),
    preWeaningDailyGainG: stat(rows.map((r) => r.preWeaningDailyGainG)),
    postWeaningDailyGainG: stat(rows.map((r) => r.postWeaningDailyGainG)),
    peakDailyGainG: stat(rows.map((r) => r.peak?.dailyGainG ?? null)),
    peakAgeDays: stat(rows.map((r) => r.peak?.ageDays ?? null)),
  };
}

function groupBy<K>(rows: GrowthRow[], keyOf: (r: GrowthRow) => K) {
  const groups = new Map<K, GrowthRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

export function growthReport(params: {
  species: Species;
  bornFrom: string;
  bornTo: string;
  animals: GrowthAnimal[];
}): GrowthReport {
  const rows: GrowthRow[] = params.animals.map((a) => {
    const profile = growthProfile(
      a.weighings.map((w) => ({
        ageDays: daysBetween(a.birthDate, w.weighedAt),
        weightKg: w.weightKg,
      })),
      a.birthWeightKg,
      a.birthDate,
    );
    return {
      id: a.id,
      earTag: a.earTag,
      name: a.name,
      sex: a.sex,
      status: a.status,
      birthDate: a.birthDate,
      birthType: birthTypeOf(a.litterSize),
      sire: a.sire,
      birthWeightKg: a.birthWeightKg,
      weaning: profile.weaning,
      sixMonths: profile.sixMonths,
      yearling: profile.yearling,
      preWeaningDailyGainG: profile.preWeaningDailyGainG,
      postWeaningDailyGainG: profile.postWeaningDailyGainG,
      peak: profile.peak,
    };
  });

  const bySex = groupBy(rows, (r) => r.sex);
  const byBirthType = groupBy(rows, (r) => r.birthType);
  const bySire = groupBy(rows, (r) => r.sire?.id ?? null);
  const withPeak = rows.filter((r) => r.peak?.stage);
  const byPeakStage = groupBy(withPeak, (r) => r.peak!.stage!);

  return {
    species: params.species,
    bornFrom: params.bornFrom,
    bornTo: params.bornTo,
    summary: growthStats(rows),
    bySex: [Sex.MALE, Sex.FEMALE]
      .filter((sex) => bySex.has(sex))
      .map((sex) => ({ sex, ...growthStats(bySex.get(sex)!) })),
    byBirthType: Object.values(BirthType)
      .filter((type) => byBirthType.has(type))
      .map((birthType) => ({
        birthType,
        ...growthStats(byBirthType.get(birthType)!),
      })),
    bySire: [...bySire.values()]
      .map((group) => ({ sire: group[0].sire, ...growthStats(group) }))
      .sort(
        (a, b) =>
          (b.weaningWeightKg.mean ?? -1) - (a.weaningWeightKg.mean ?? -1),
      ),
    peakByStage: AGE_STAGES_IN_ORDER.filter((stage) =>
      byPeakStage.has(stage),
    ).map((stage) => {
      const group = byPeakStage.get(stage)!;
      return {
        stage,
        animals: group.length,
        share: percent(group.length, withPeak.length),
        meanDailyGainG: Math.round(
          stat(group.map((r) => r.peak!.dailyGainG)).mean!,
        ),
      };
    }),
    animals: rows,
  };
}
