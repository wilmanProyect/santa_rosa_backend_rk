import { todayInBolivia } from '@shared/domain/date-only';
import { Currency, convert } from './currency';

const { BOB, USD } = Currency;

describe('convert', () => {
  it('multiplica o divide por el tipo de cambio, a centavos', () => {
    expect(convert(1000, USD, BOB, 9.97)).toBe(9970);
    expect(convert(9970, BOB, USD, 9.97)).toBe(1000);
    expect(convert(1.5, USD, BOB, 6.9675)).toBe(10.45);
    expect(convert(1000, BOB, USD, 9.97)).toBe(100.3);
  });

  it('la misma moneda no cambia', () => {
    expect(convert(33.33, USD, USD, 9.97)).toBe(33.33);
  });
});

it('todayInBolivia: a las 21:00 todavía es el mismo día', () => {
  expect(todayInBolivia(new Date('2026-12-22T01:00:00Z'))).toBe('2026-12-21');
  expect(todayInBolivia(new Date('2026-12-22T04:00:00Z'))).toBe('2026-12-22');
});
