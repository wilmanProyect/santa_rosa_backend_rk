import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  StatementEntryType,
  StatementInput,
  saleStatement,
} from './account-statement';
import { balanceOf, sumAmounts } from './sale-rules';
import { PaymentKind, PaymentMethod } from './sales.enums';

const payment = (
  receiptNumber: number,
  paidOn: string,
  appliedAmount: number,
  extra: Partial<StatementInput['payments'][number]> = {},
): StatementInput['payments'][number] => ({
  receiptNumber,
  kind: PaymentKind.PAYMENT,
  paidOn,
  amount: appliedAmount,
  currency: Currency.BOB,
  exchangeRate: null,
  appliedAmount,
  discount: 0,
  method: PaymentMethod.CASH,
  reference: null,
  voidedAt: null,
  ...extra,
});

const input = (overrides: Partial<StatementInput> = {}): StatementInput => ({
  sale: {
    number: 7,
    soldOn: '2026-10-01',
    currency: Currency.BOB,
    subtotal: 10000,
    discount: 500,
    interestAmount: 950,
    interestPercent: 10,
    animals: 3,
  },
  payments: [],
  returns: [],
  lateFees: [],
  ...overrides,
});

describe('saleStatement', () => {
  it('starts with the sale (net of discount) and its interest', () => {
    const { entries, totals } = saleStatement(input());
    expect(entries.map((e) => e.type)).toEqual([
      StatementEntryType.SALE,
      StatementEntryType.INTEREST,
    ]);
    expect(entries[0].debit).toBe(9500);
    expect(entries[0].description).toContain('3 animales');
    expect(entries[0].document).toBe('Venta 7');
    expect(entries[1].balance).toBe(10450);
    expect(totals).toEqual({ debit: 10450, credit: 0, balance: 10450 });
  });

  it('orders by date and keeps a running balance equal to the sale balance', () => {
    const data = input({
      payments: [
        payment(2, '2026-11-15', 3000, { discount: 100 }),
        payment(1, '2026-10-01', 2000),
        // Anulado: no cuenta.
        payment(3, '2026-11-20', 999, { voidedAt: new Date() }),
        payment(4, '2026-12-10', 500, {
          kind: PaymentKind.REFUND,
          method: PaymentMethod.TRANSFER,
          reference: 'TX-1',
        }),
      ],
      returns: [
        {
          returnedOn: '2026-12-01',
          createdAt: new Date('2026-12-01T10:00:00Z'),
          penaltyPercent: 10,
          creditAmount: 3000,
          penaltyAmount: 300,
          damagesAmount: 50.5,
          damagesDetail: 'cerco',
          animals: [{ earTag: 'SR-01', name: 'Toro' }],
        },
      ],
      lateFees: [
        {
          number: 1,
          dueOn: '2026-11-01',
          lateFee: 120.25,
          appliedOn: '2026-11-02',
        },
      ],
    });
    const { entries, totals } = saleStatement(data);
    expect(entries.map((e) => [e.date, e.type])).toEqual([
      ['2026-10-01', StatementEntryType.SALE],
      ['2026-10-01', StatementEntryType.INTEREST],
      ['2026-10-01', StatementEntryType.PAYMENT],
      ['2026-11-02', StatementEntryType.LATE_FEE],
      ['2026-11-15', StatementEntryType.PAYMENT],
      ['2026-11-15', StatementEntryType.DISCOUNT],
      ['2026-12-01', StatementEntryType.RETURN],
      ['2026-12-01', StatementEntryType.RETURN_CHARGE],
      ['2026-12-10', StatementEntryType.REFUND],
    ]);

    // Igual que la venta: total − (pagado − devuelto + descuentos).
    const total = sumAmounts([9500, 950, 120.25, -3000, 300, 50.5]);
    const settled = sumAmounts([2000, 3000, -500, 100]);
    expect(totals.balance).toBe(balanceOf(total, settled));
    expect(entries.at(-1)!.balance).toBe(totals.balance);
    expect(
      entries.find((e) => e.type === StatementEntryType.RETURN_CHARGE)!
        .description,
    ).toBe('Multa por devolución (10 %) y daños y perjuicios: cerco');
    expect(
      entries.find((e) => e.type === StatementEntryType.REFUND)!.description,
    ).toContain('TX-1');
    expect(
      entries.find((e) => e.type === StatementEntryType.REFUND)!.document,
    ).toBe('Recibo 00004');
    expect(
      entries.find((e) => e.type === StatementEntryType.LATE_FEE)!.document,
    ).toBe('Cuota 1');
  });

  it('shows a credit balance as negative and skips zero amounts', () => {
    const { entries, totals } = saleStatement(
      input({
        sale: {
          ...input().sale,
          discount: 0,
          interestAmount: 0,
          interestPercent: null,
        },
        payments: [payment(1, '2026-10-02', 10200)],
      }),
    );
    expect(entries.map((e) => e.type)).toEqual([
      StatementEntryType.SALE,
      StatementEntryType.PAYMENT,
    ]);
    expect(totals.balance).toBe(-200);
  });

  it('describes a dollar payment applied to a Bs sale', () => {
    const { entries } = saleStatement(
      input({
        payments: [
          payment(1, '2026-10-02', 696, {
            amount: 100,
            currency: Currency.USD,
            exchangeRate: 6.96,
          }),
        ],
      }),
    );
    expect(entries.at(-1)!.description).toContain('USD 100,00 a 6,96');
    expect(entries.at(-1)!.credit).toBe(696);
  });
});
