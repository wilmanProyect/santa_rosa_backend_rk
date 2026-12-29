import {
  assertSkipReason,
  assertStep,
  dueDate,
  stepStatus,
} from './newborn-protocol.rules';

const item = (name: string, extra = {}) => ({
  productId: null,
  productName: name,
  type: 'VITAMINS',
  doseQuantity: 0.5,
  doseUnit: 'ML',
  ...extra,
});

describe('protocolo de recién nacidos', () => {
  it('el paso toca al nacimiento más su edad', () => {
    expect(dueDate('2026-12-29', 1)).toBe('2026-12-30');
    expect(dueDate('2026-12-29', 90)).toBe('2027-03-29');
  });

  it('estado del paso según la fecha', () => {
    expect(stepStatus('2026-12-28', '2026-12-29', false)).toBe('OVERDUE');
    expect(stepStatus('2026-12-29', '2026-12-29', false)).toBe('TODAY');
    expect(stepStatus('2027-01-05', '2026-12-29', false)).toBe('UPCOMING');
    expect(stepStatus('2027-01-06', '2026-12-29', false)).toBe('LATER');
    expect(stepStatus('2026-12-01', '2026-12-29', true)).toBe('DONE');
  });

  it('valida el paso', () => {
    expect(() =>
      assertStep({ name: '5 días', ageDays: 5, items: [item('Complejo B')] }),
    ).not.toThrow();
    expect(() =>
      assertStep({ name: ' ', ageDays: 5, items: [item('A')] }),
    ).toThrow('nombre');
    expect(() =>
      assertStep({ name: 'x', ageDays: 1.5, items: [item('A')] }),
    ).toThrow('entero');
    expect(() => assertStep({ name: 'x', ageDays: 5, items: [] })).toThrow(
      'al menos un producto',
    );
    expect(() =>
      assertStep({
        name: 'x',
        ageDays: 5,
        items: [item('Porcidin'), item('porcidin')],
      }),
    ).toThrow('repetido');
    expect(() =>
      assertStep({
        name: 'x',
        ageDays: 5,
        items: [item('A', { doseUnit: null })],
      }),
    ).toThrow('junto con su unidad');
    expect(() =>
      assertStep({
        name: 'x',
        ageDays: 5,
        items: [item('A', { type: 'SHEARING' })],
      }),
    ).toThrow('tipo');
  });

  it('omitir pide motivo', () => {
    expect(assertSkipReason('  enfermo ')).toBe('enfermo');
    expect(() => assertSkipReason('no')).toThrow('Explique');
    expect(() => assertSkipReason(null)).toThrow('Explique');
  });
});
