import {
  AgeStage,
  ExpectedDentition,
  ShowCategory,
  AGE_STAGES_IN_ORDER,
  classifyAge,
  completedMonths,
  stageMonthRange,
} from './animal-age';

describe('completedMonths', () => {
  it('cuenta el mes cumplido el mismo día del mes', () => {
    expect(completedMonths('2026-01-15', '2026-02-14')).toBe(0);
    expect(completedMonths('2026-01-15', '2026-02-15')).toBe(1);
    expect(completedMonths('2025-03-10', '2026-03-10')).toBe(12);
  });

  it('si el día no existe en el mes, se cumple el último día', () => {
    expect(completedMonths('2026-01-31', '2026-02-27')).toBe(0);
    expect(completedMonths('2026-01-31', '2026-02-28')).toBe(1);
    expect(completedMonths('2026-01-31', '2026-04-30')).toBe(3);
  });
});

describe('classifyAge', () => {
  const birth = '2025-01-10';

  it('sin fecha de nacimiento, o antes de nacer, no clasifica', () => {
    expect(classifyAge(null, '2026-01-01')).toBeNull();
    expect(classifyAge(birth, '2025-01-09')).toBeNull();
  });

  it('separa recién nacido (hasta 7 días) y lactante por días', () => {
    expect(classifyAge(birth, '2025-01-17')).toMatchObject({
      ageDays: 7,
      stage: AgeStage.NEWBORN,
      showCategory: null,
      expectedDentition: ExpectedDentition.ERUPTING,
    });
    expect(classifyAge(birth, '2025-01-18')?.stage).toBe(AgeStage.SUCKLING);
  });

  it('el destete es a los 3 meses cumplidos', () => {
    expect(classifyAge(birth, '2025-04-09')?.stage).toBe(AgeStage.SUCKLING);
    expect(classifyAge(birth, '2025-04-10')).toMatchObject({
      ageMonths: 3,
      stage: AgeStage.WEANED,
      showCategory: ShowCategory.PRE_SHOW,
    });
  });

  it.each([
    ['2025-07-10', 6, AgeStage.REARING, ShowCategory.FUTURE_JUNIOR, 6, 8],
    ['2025-11-09', 9, AgeStage.REARING, ShowCategory.FUTURE_JUNIOR, 9, 10],
    ['2025-12-10', 11, AgeStage.REARING, ShowCategory.FUTURE_SENIOR, 11, 12],
    ['2026-02-10', 13, AgeStage.YOUNG_ADULT, ShowCategory.JUNIOR, 13, 16],
    ['2026-09-10', 20, AgeStage.YOUNG_ADULT, ShowCategory.JUNIOR, 17, 20],
    ['2026-10-10', 21, AgeStage.EARLY_ADULT, ShowCategory.YOUNG, 21, 24],
    ['2027-06-10', 29, AgeStage.ADULT, ShowCategory.ADULT, 29, 32],
    ['2028-01-09', 35, AgeStage.ADULT, ShowCategory.ADULT, 33, 36],
  ])(
    'al %s (%i meses): %s, pista %s (%i a %i meses)',
    (at, months, stage, show, fromMonths, toMonths) => {
      expect(classifyAge(birth, at)).toMatchObject({
        ageMonths: months,
        stage,
        showCategory: show,
        showSubcategory: { fromMonths, toMonths },
      });
    },
  );

  it('desde los 37 meses es sénior, sin límite de edad', () => {
    expect(classifyAge(birth, '2028-01-10')).toMatchObject({
      ageMonths: 36,
      stage: AgeStage.ADULT,
    });
    expect(classifyAge(birth, '2028-02-10')).toMatchObject({
      ageMonths: 37,
      stage: AgeStage.SENIOR,
      showCategory: ShowCategory.SENIOR,
      showSubcategory: { fromMonths: 37, toMonths: null },
      expectedDentition: ExpectedDentition.FULL_MOUTH_WORN,
    });
  });
});

describe('stageMonthRange', () => {
  it('da los meses de cada etapa (recría une futuro menor y mayor)', () => {
    expect(stageMonthRange(AgeStage.NEWBORN)).toEqual({
      fromMonths: 0,
      toMonths: 0,
    });
    expect(stageMonthRange(AgeStage.SUCKLING)).toEqual({
      fromMonths: 0,
      toMonths: 2,
    });
    expect(stageMonthRange(AgeStage.WEANED)).toEqual({
      fromMonths: 3,
      toMonths: 5,
    });
    expect(stageMonthRange(AgeStage.REARING)).toEqual({
      fromMonths: 6,
      toMonths: 12,
    });
    expect(stageMonthRange(AgeStage.SENIOR)).toEqual({
      fromMonths: 37,
      toMonths: null,
    });
  });

  it('coincide con classifyAge en cada mes (el filtro del listado usa estos rangos)', () => {
    const birth = '2024-01-10';
    for (let months = 1; months <= 60; months++) {
      const at = `${2024 + Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-10`;
      const age = classifyAge(birth, at)!;
      expect(age.ageMonths).toBe(months);
      const range = stageMonthRange(age.stage);
      expect(months).toBeGreaterThanOrEqual(range.fromMonths);
      if (range.toMonths !== null)
        expect(months).toBeLessThanOrEqual(range.toMonths);
      // Ninguna otra etapa abarca ese mes.
      const others = AGE_STAGES_IN_ORDER.filter(
        (s) => s !== age.stage && s !== AgeStage.NEWBORN,
      ).filter((s) => {
        const r = stageMonthRange(s);
        return (
          months >= r.fromMonths &&
          (r.toMonths === null || months <= r.toMonths)
        );
      });
      expect(others).toEqual([]);
    }
  });
});
