import {
  ADJUSTED_AGES,
  AdjustmentMethod,
  adjustedWeight,
  dailyGainG,
  growthPeak,
  growthProfile,
} from './growth';
import { AgeStage } from './animal-age';

describe('adjustedWeight', () => {
  const weaning = ADJUSTED_AGES.weaning; // 90 días, ventana de 30

  it('usa el pesaje exacto a la edad estándar', () => {
    expect(adjustedWeight([{ ageDays: 90, weightKg: 20 }], 3, weaning)).toEqual(
      { ageDays: 90, weightKg: 20, method: AdjustmentMethod.EXACT },
    );
  });

  it('interpola entre el pesaje anterior y el posterior más cercanos', () => {
    const points = [
      { ageDays: 0, weightKg: 3 },
      { ageDays: 70, weightKg: 16 },
      { ageDays: 80, weightKg: 18 },
      { ageDays: 110, weightKg: 24 },
    ];
    expect(adjustedWeight(points, 3, weaning)).toEqual({
      ageDays: 90,
      weightKg: 20,
      method: AdjustmentMethod.INTERPOLATED,
    });
  });

  it('con un solo pesaje en la ventana, proyecta desde el peso al nacer', () => {
    // (21 - 3) / 100 días = 0,18 kg/día → 3 + 0,18 × 90 = 19,2
    expect(
      adjustedWeight([{ ageDays: 100, weightKg: 21 }], 3, weaning),
    ).toEqual({
      ageDays: 90,
      weightKg: 19.2,
      method: AdjustmentMethod.PROJECTED,
    });
  });

  it('sin peso al nacer o sin pesajes en la ventana, no calcula', () => {
    expect(
      adjustedWeight([{ ageDays: 100, weightKg: 21 }], null, weaning),
    ).toBeNull();
    expect(
      adjustedWeight([{ ageDays: 130, weightKg: 26 }], 3, weaning),
    ).toBeNull();
  });
});

describe('dailyGainG', () => {
  it('devuelve gramos por día, o nulo si falta un dato', () => {
    expect(dailyGainG(3, 21, 90)).toBe(200);
    expect(dailyGainG(null, 21, 90)).toBeNull();
    expect(dailyGainG(3, 21, 0)).toBeNull();
  });
});

describe('growthProfile', () => {
  it('calcula los pesos ajustados y las ganancias antes y después del destete', () => {
    const profile = growthProfile(
      [
        { ageDays: 90, weightKg: 21 },
        { ageDays: 180, weightKg: 33 },
      ],
      3,
    );
    expect(profile.weaning?.weightKg).toBe(21);
    expect(profile.sixMonths?.weightKg).toBe(33);
    expect(profile.yearling).toBeNull();
    expect(profile.preWeaningDailyGainG).toBe(200);
    expect(profile.postWeaningDailyGainG).toBe(133);
  });
});

describe('growthPeak', () => {
  it('devuelve el tramo con mayor ganancia diaria y la edad a mitad del tramo', () => {
    const peak = growthPeak(
      [
        { ageDays: 0, weightKg: 4 },
        { ageDays: 30, weightKg: 10 }, // 200 g/día
        { ageDays: 60, weightKg: 18 }, // 267 g/día
        { ageDays: 120, weightKg: 28 }, // 167 g/día
      ],
      4,
      '2026-01-01',
    );
    expect(peak).toEqual({
      dailyGainG: 267,
      fromAgeDays: 30,
      toAgeDays: 60,
      ageDays: 45,
      ageMonths: 1,
      stage: AgeStage.SUCKLING,
    });
  });

  it('usa el peso al nacer como primer punto si no hay pesaje en el día 0', () => {
    const peak = growthPeak([{ ageDays: 100, weightKg: 24 }], 4);
    expect(peak).toMatchObject({
      dailyGainG: 200,
      fromAgeDays: 0,
      toAgeDays: 100,
      ageDays: 50,
      ageMonths: null,
      stage: null,
    });
  });

  it('une los pesajes muy cercanos con el siguiente', () => {
    // 100 → 105 (5 días) daría 1 kg/día por error de balanza: se toma 100 → 130.
    const peak = growthPeak(
      [
        { ageDays: 100, weightKg: 25 },
        { ageDays: 105, weightKg: 30 },
        { ageDays: 130, weightKg: 31 },
      ],
      null,
    );
    expect(peak).toMatchObject({
      dailyGainG: 200,
      fromAgeDays: 100,
      toAgeDays: 130,
    });
  });

  it('es nulo con un solo pesaje o si el animal no ganó peso', () => {
    expect(growthPeak([{ ageDays: 90, weightKg: 20 }], null)).toBeNull();
    expect(
      growthPeak(
        [
          { ageDays: 90, weightKg: 20 },
          { ageDays: 120, weightKg: 19 },
        ],
        null,
      ),
    ).toBeNull();
  });
});
