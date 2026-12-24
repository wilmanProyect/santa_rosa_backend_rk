import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  adjustInstallments,
  allocate,
  buildPlan,
  creditRate,
  editBlockReason,
  installmentStates,
  lateFeesDue,
  netLinePrices,
  percentOf,
} from './credit-rules';
import { settlePayment } from './sale-rules';
import { InstallmentFrequency, InstallmentStatus } from './sales.enums';

const BOB = Currency.BOB;

describe('credit-rules', () => {
  it('reparte sin perder centavos', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([33.34, 33.33, 33.33]);
    expect(allocate(0.05, [1, 1])).toEqual([0.03, 0.02]);
    expect(netLinePrices([3000, 2000], 500.5)).toEqual([2699.7, 1799.8]);
    expect(percentOf(1234.56, 10)).toBe(123.46);
  });

  it('tipo de cambio del crédito: nunca más que el del contrato', () => {
    expect(creditRate(6.96, 7.1)).toBe(6.96);
    expect(creditRate(6.96, 6.9)).toBe(6.9);
  });

  describe('plan de pagos', () => {
    it('genera cuotas mensuales iguales con interés', () => {
      const plan = buildPlan(
        {
          count: 3,
          frequency: InstallmentFrequency.MONTHLY,
          interestPercent: 10,
        },
        1000,
        '2026-01-31',
        BOB,
      );
      expect(plan.interestAmount).toBe(100);
      expect(plan.installments).toEqual([
        { dueOn: '2026-02-28', amount: 366.67 },
        { dueOn: '2026-03-31', amount: 366.67 },
        { dueOn: '2026-04-30', amount: 366.66 },
      ]);
    });

    it('cuotas a mano: tienen que sumar el saldo más el interés', () => {
      const input = {
        installments: [
          { dueOn: '2026-02-10', amount: 600 },
          { dueOn: '2026-03-10', amount: 400 },
        ],
      };
      expect(
        buildPlan(input, 1000, '2026-01-10', BOB).installments,
      ).toHaveLength(2);
      expect(() => buildPlan(input, 900, '2026-01-10', BOB)).toThrow(
        'deben sumar Bs 900,00',
      );
      expect(() =>
        buildPlan(
          { installments: [{ dueOn: '2026-01-10', amount: 1000 }] },
          1000,
          '2026-01-10',
          BOB,
        ),
      ).toThrow('después de la fecha de la venta');
      expect(() => buildPlan({ count: 2 }, 1000, '2026-01-10', BOB)).toThrow(
        'frecuencia',
      );
      expect(() =>
        buildPlan(
          { count: 2, frequency: InstallmentFrequency.WEEKLY },
          0,
          '2026-01-10',
          BOB,
        ),
      ).toThrow('cubre toda la venta');
    });
  });

  it('cuotas trimestrales y semestrales', () => {
    const due = (frequency: InstallmentFrequency) =>
      buildPlan(
        { count: 3, frequency },
        900,
        '2026-08-31',
        BOB,
      ).installments.map((i) => i.dueOn);
    expect(due(InstallmentFrequency.QUARTERLY)).toEqual([
      '2026-11-30',
      '2027-02-28',
      '2027-05-31',
    ]);
    expect(due(InstallmentFrequency.SEMIANNUAL)).toEqual([
      '2027-02-28',
      '2027-08-31',
      '2028-02-29',
    ]);
  });

  it('las cuotas se cubren en orden', () => {
    const rows = [
      { id: 'a', number: 0, dueOn: '2026-01-10', amount: 500, lateFee: 0 },
      { id: 'b', number: 1, dueOn: '2026-02-10', amount: 300, lateFee: 30 },
      { id: 'c', number: 2, dueOn: '2026-03-10', amount: 300, lateFee: 0 },
    ];
    const s = installmentStates(rows, 600, '2026-02-15');
    expect(s.map((x) => x.status)).toEqual([
      InstallmentStatus.PAID,
      InstallmentStatus.OVERDUE,
      InstallmentStatus.PENDING,
    ]);
    expect(s[1].pending).toBe(230);
    expect(
      installmentStates(rows, 1130, '2026-04-01').every(
        (x) => x.status === InstallmentStatus.PAID,
      ),
    ).toBe(true);
  });

  it('recargo por mora: una vez, solo a cuotas vencidas impagas', () => {
    const rows = [
      {
        id: 'a',
        number: 0,
        dueOn: '2026-01-10',
        amount: 500,
        lateFee: 0,
        lateFeeApplied: false,
      },
      {
        id: 'b',
        number: 1,
        dueOn: '2026-02-10',
        amount: 300,
        lateFee: 0,
        lateFeeApplied: false,
      },
      {
        id: 'c',
        number: 2,
        dueOn: '2026-03-10',
        amount: 300,
        lateFee: 0,
        lateFeeApplied: false,
      },
    ];
    expect(lateFeesDue(rows, 500, 5, '2026-02-10')).toEqual([]);
    expect(lateFeesDue(rows, 500, 5, '2026-02-11')).toEqual([
      { id: 'b', lateFee: 15 },
    ]);
    expect(lateFeesDue(rows, 800, 5, '2026-02-11')).toEqual([]);
    expect(lateFeesDue(rows, 500, null, '2026-04-11')).toEqual([]);
    rows[1].lateFeeApplied = true;
    expect(lateFeesDue(rows, 500, 5, '2026-03-11')).toEqual([
      { id: 'c', lateFee: 15 },
    ]);
  });

  it('devolución: baja las cuotas impagas desde la última', () => {
    const rows = [
      { id: 'a', number: 0, dueOn: '2026-01-10', amount: 500, lateFee: 0 },
      { id: 'b', number: 1, dueOn: '2026-02-10', amount: 300, lateFee: 0 },
      { id: 'c', number: 2, dueOn: '2026-03-10', amount: 300, lateFee: 0 },
    ];
    const states = installmentStates(rows, 650, '2026-01-20');
    expect(adjustInstallments(states, -400)).toEqual([
      { id: 'c', amount: 0 },
      { id: 'b', amount: 200 },
    ]);
    expect(adjustInstallments(states, 50)).toEqual([{ id: 'c', amount: 350 }]);
  });

  it('pago con descuento', () => {
    const pay = { amount: 900, currency: BOB, exchangeRate: null };
    expect(settlePayment(pay, BOB, 1000, 100)).toBe(900);
    expect(() => settlePayment(pay, BOB, 1000, 200)).toThrow(
      'ya con el descuento',
    );
  });

  it('20 minutos para anular lo propio', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const rec = (min: number, by = 'u1') => ({
      createdAt: new Date(now.getTime() - min * 60_000),
      createdBy: by,
    });
    expect(editBlockReason(rec(19), 'u1', false, 'el pago', now)).toBeNull();
    expect(editBlockReason(rec(21), 'u1', false, 'el pago', now)).toMatch(
      '20 minutos',
    );
    expect(editBlockReason(rec(1, 'u2'), 'u1', false, 'el pago', now)).toMatch(
      'Solo quien',
    );
    expect(
      editBlockReason(rec(500, 'u2'), 'u1', true, 'el pago', now),
    ).toBeNull();
  });
});
