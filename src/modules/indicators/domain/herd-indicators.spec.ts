import {
  AnimalStatus,
  DeathCause,
  EntryOrigin,
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import { AgeStage, ShowCategory } from '@modules/animals/domain/animal-age';
import {
  birthTypeOf,
  growthReport,
  herdComposition,
  inventoryFlow,
  monthRange,
  mortalityReport,
  percent,
  stat,
} from './herd-indicators';
import { BirthType, GrowthAnimal, HerdAnimal } from './indicators.types';

let seq = 0;
const animal = (overrides: Partial<HerdAnimal> = {}): HerdAnimal => ({
  id: `a${++seq}`,
  species: Species.SHEEP,
  sex: Sex.FEMALE,
  birthDate: '2024-01-01',
  geneticCategory: null,
  entryOrigin: EntryOrigin.BORN_ON_FARM,
  entryDate: null,
  status: AnimalStatus.ALIVE,
  statusDate: null,
  deathCause: null,
  ...overrides,
});

describe('utilidades', () => {
  it('percent redondea a un decimal y es nulo sin denominador', () => {
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(1, 0)).toBeNull();
  });

  it('stat ignora los nulos', () => {
    expect(stat([2, null, 4])).toEqual({ n: 2, mean: 3, min: 2, max: 4 });
    expect(stat([null])).toEqual({ n: 0, mean: null, min: null, max: null });
  });

  it('monthRange cruza el cambio de año', () => {
    expect(monthRange('2025-11', '2026-02')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
  });

  it('birthTypeOf clasifica por crías del parto', () => {
    expect(birthTypeOf(null)).toBe(BirthType.UNKNOWN);
    expect(birthTypeOf(1)).toBe(BirthType.SINGLE);
    expect(birthTypeOf(2)).toBe(BirthType.TWIN);
    expect(birthTypeOf(3)).toBe(BirthType.TRIPLE_OR_MORE);
  });
});

describe('herdComposition', () => {
  it('cuenta solo los vivos, por especie, etapa, pista y categoría genética', () => {
    const result = herdComposition(
      [
        animal({ sex: Sex.MALE, birthDate: '2026-11-20' }), // lactante
        animal({
          birthDate: '2026-06-01', // 6 meses → recría, futuro menor
          geneticCategory: GeneticCategory.PO,
        }),
        animal({ species: Species.GOAT, birthDate: null }),
        animal({ status: AnimalStatus.SOLD, statusDate: '2026-05-01' }),
      ],
      '2026-12-17',
    );

    expect(result.total).toBe(3);
    expect(result.bySpecies).toEqual([
      { key: Species.SHEEP, males: 1, females: 1, total: 2 },
      { key: Species.GOAT, males: 0, females: 1, total: 1 },
    ]);
    const stage = (key: AgeStage | null) =>
      result.byStage.find((g) => g.key === key)?.total;
    expect(stage(AgeStage.SUCKLING)).toBe(1);
    expect(stage(AgeStage.REARING)).toBe(1);
    expect(stage(null)).toBe(1);
    expect(
      result.byShowCategory.find((g) => g.key === ShowCategory.FUTURE_JUNIOR)
        ?.total,
    ).toBe(1);
    expect(result.byGeneticCategory).toEqual([
      { key: GeneticCategory.PO, males: 0, females: 1, total: 1 },
      { key: null, males: 1, females: 1, total: 2 },
    ]);
  });
});

describe('inventoryFlow', () => {
  const animals = [
    // Inventario inicial sin fecha de ingreso: presente desde siempre.
    animal({
      entryOrigin: EntryOrigin.INITIAL_STOCK,
      birthDate: null,
    }),
    // Nace en febrero.
    animal({ birthDate: '2026-02-10' }),
    // Comprado en enero, muere en marzo.
    animal({
      entryOrigin: EntryOrigin.PURCHASE,
      entryDate: '2026-01-15',
      status: AnimalStatus.DEAD,
      statusDate: '2026-03-05',
    }),
    // Vendido sin fecha (histórico): no se cuenta en ningún mes.
    animal({ status: AnimalStatus.SOLD, statusDate: null }),
  ];

  it('calcula existencias, entradas y salidas de cada mes', () => {
    const flow = inventoryFlow(animals, '2026-01', '2026-03');

    expect(flow.excludedWithoutExitDate).toBe(1);
    expect(
      flow.months.map((m) => [
        m.month,
        m.opening,
        m.entries.total,
        m.exits.total,
        m.closing,
      ]),
    ).toEqual([
      ['2026-01', 1, 1, 0, 2],
      ['2026-02', 2, 1, 0, 3],
      ['2026-03', 3, 0, 1, 2],
    ]);
    expect(flow.months[0].entries.byOrigin[EntryOrigin.PURCHASE]).toBe(1);
    expect(flow.months[1].entries.byOrigin[EntryOrigin.BORN_ON_FARM]).toBe(1);
    expect(flow.months[2].exits.byStatus).toEqual({ [AnimalStatus.DEAD]: 1 });
  });

  it('el cierre de un mes es la apertura del siguiente', () => {
    const { months } = inventoryFlow(animals, '2025-12', '2026-06');
    for (let i = 1; i < months.length; i++) {
      expect(months[i].opening).toBe(months[i - 1].closing);
    }
  });
});

describe('mortalityReport', () => {
  const animals = [
    // Muere a los 20 días, por debilidad: muerte pre-destete.
    animal({
      birthDate: '2026-03-01',
      status: AnimalStatus.DEAD,
      statusDate: '2026-03-21',
      deathCause: DeathCause.NEONATAL_WEAKNESS,
    }),
    // Nacida en el período y viva, ya destetada.
    animal({ birthDate: '2026-04-01' }),
    // Nacida hace poco: todavía lactante.
    animal({ birthDate: '2026-11-01' }),
    // Adulta muerta sin causa registrada.
    animal({
      sex: Sex.MALE,
      birthDate: '2022-01-01',
      status: AnimalStatus.DEAD,
      statusDate: '2026-06-10',
    }),
    // Muerta antes del período: no cuenta ni como expuesta.
    animal({ status: AnimalStatus.DEAD, statusDate: '2025-06-01' }),
    // Perdida en el período.
    animal({ status: AnimalStatus.LOST, statusDate: '2026-08-01' }),
  ];

  const report = mortalityReport({
    animals,
    from: '2026-01-01',
    to: '2026-12-31',
    today: '2026-12-17',
    atBirth: { births: 4, offspring: 6, stillborn: 1 },
  });

  it('cuenta las muertes del período por causa, etapa, sexo y mes', () => {
    expect(report.deaths.total).toBe(2);
    expect(report.deaths.byCause).toEqual(
      expect.arrayContaining([
        { cause: DeathCause.NEONATAL_WEAKNESS, total: 1 },
        { cause: null, total: 1 },
      ]),
    );
    expect(report.deaths.byStage).toEqual([
      { stage: AgeStage.SUCKLING, total: 1 },
      { stage: AgeStage.SENIOR, total: 1 },
    ]);
    expect(report.deaths.bySex).toMatchObject({ males: 1, females: 1 });
    expect(report.deaths.byMonth).toHaveLength(12);
    expect(report.deaths.byMonth[2]).toEqual({ month: '2026-03', total: 1 });
  });

  it('calcula la tasa sobre los animales expuestos en el período', () => {
    expect(report.exposed).toBe(5);
    expect(report.mortalityRate).toBe(40);
    expect(report.lost).toBe(1);
  });

  it('calcula la mortalidad pre-destete de la cohorte y al nacer', () => {
    expect(report.preWeaning).toEqual({
      born: 3,
      diedBeforeWeaning: 1,
      rate: 33.3,
      stillSuckling: 1,
    });
    expect(report.atBirth).toEqual({
      births: 4,
      offspring: 6,
      stillborn: 1,
      rate: 16.7,
    });
  });
});

describe('growthReport', () => {
  const sire = { id: 's1', earTag: 'M-1', name: 'Zeus' };
  const lamb = (overrides: Partial<GrowthAnimal>): GrowthAnimal => ({
    id: `g${++seq}`,
    earTag: null,
    name: null,
    sex: Sex.MALE,
    status: AnimalStatus.ALIVE,
    birthDate: '2026-01-01',
    litterSize: 1,
    sire,
    birthWeightKg: 4,
    weighings: [],
    ...overrides,
  });

  it('resume por sexo, tipo de parto y padre', () => {
    const report = growthReport({
      species: Species.SHEEP,
      bornFrom: '2025-12-01',
      bornTo: '2026-12-31',
      animals: [
        lamb({
          weighings: [{ weighedAt: '2026-04-01', weightKg: 22 }], // 90 días
        }),
        lamb({
          sex: Sex.FEMALE,
          litterSize: 2,
          birthWeightKg: 3,
          weighings: [{ weighedAt: '2026-04-01', weightKg: 18 }],
        }),
        lamb({ sire: null, litterSize: null, birthWeightKg: null }),
      ],
    });

    expect(report.summary.animals).toBe(3);
    expect(report.summary.weaningWeightKg).toEqual({
      n: 2,
      mean: 20,
      min: 18,
      max: 22,
    });
    expect(report.summary.preWeaningDailyGainG.mean).toBe(183.5);
    expect(report.bySex.map((g) => [g.sex, g.animals])).toEqual([
      [Sex.MALE, 2],
      [Sex.FEMALE, 1],
    ]);
    expect(report.byBirthType.map((g) => g.birthType)).toEqual([
      BirthType.SINGLE,
      BirthType.TWIN,
      BirthType.UNKNOWN,
    ]);
    expect(report.bySire[0].sire).toEqual(sire);
    expect(report.bySire[0].weaningWeightKg.mean).toBe(20);
    expect(report.bySire[1].sire).toBeNull();

    // Pico: 4 → 22 kg en 90 días = 200 g/día; 3 → 18 kg = 167 g/día; a los
    // 45 días (mitad del tramo), aún lactantes.
    expect(report.animals[0].peak).toMatchObject({
      dailyGainG: 200,
      ageDays: 45,
      stage: AgeStage.SUCKLING,
    });
    expect(report.animals[2].peak).toBeNull();
    expect(report.summary.peakDailyGainG).toEqual({
      n: 2,
      mean: 183.5,
      min: 167,
      max: 200,
    });
    expect(report.summary.peakAgeDays.mean).toBe(45);
    expect(report.peakByStage).toEqual([
      {
        stage: AgeStage.SUCKLING,
        animals: 2,
        share: 100,
        meanDailyGainG: 184,
      },
    ]);
  });
});
