import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  assertChannel,
  collectionStatus,
  commissionAmount,
  formatAmount,
  formatRate,
  saleTotals,
  settlePayment,
  sumAmounts,
} from './sale-rules';
import { amountInWords } from './amount-in-words';
import { CollectionStatus, CommissionType, SaleChannel } from './sales.enums';

describe('saleTotals', () => {
  it('suma en centavos y resta el descuento', () => {
    expect(sumAmounts([0.1, 0.2])).toBe(0.3);
    expect(saleTotals([1500.1, 2000.2], 0.3)).toEqual({
      subtotal: 3500.3,
      discount: 0.3,
      total: 3500,
    });
  });

  it('rechaza ventas vacías, precios en 0 y descuentos que dejan el total en 0', () => {
    expect(() => saleTotals([], 0)).toThrow('al menos un animal');
    expect(() => saleTotals([100, 0], 0)).toThrow('mayor a 0');
    expect(() => saleTotals([100], 100)).toThrow('menor que el subtotal');
    expect(() => saleTotals([100], -1)).toThrow('negativo');
  });
});

describe('commissionAmount', () => {
  it('porcentaje sobre el total, a centavos', () => {
    const pct = (value: number) => ({ type: CommissionType.PERCENT, value });
    expect(commissionAmount(pct(5), 12345.67)).toBe(617.28);
    expect(commissionAmount(pct(2.5), 1000)).toBe(25);
    expect(commissionAmount(pct(0), 100)).toBe(0);
    expect(() => commissionAmount(pct(101), 100)).toThrow('100');
  });

  it('monto fijo, nunca mayor que la venta', () => {
    const fixed = { type: CommissionType.FIXED, value: 200 };
    expect(commissionAmount(fixed, 5000)).toBe(200);
    expect(() => commissionAmount(fixed, 150)).toThrow('mayor que el total');
  });
});

describe('cobro', () => {
  it('estado según lo pagado', () => {
    expect(collectionStatus(100, 0)).toBe(CollectionStatus.PENDING);
    expect(collectionStatus(100, 99.99)).toBe(CollectionStatus.PARTIAL);
    expect(collectionStatus(0.3, sumAmounts([0.1, 0.2]))).toBe(
      CollectionStatus.PAID,
    );
  });

  it('un pago no puede pasar del saldo', () => {
    const pay = (amount: number, balance: number) =>
      settlePayment(
        { amount, currency: Currency.BOB, exchangeRate: null },
        Currency.BOB,
        balance,
      );
    expect(pay(100, 100)).toBe(100);
    expect(() => pay(100.01, 100)).toThrow('saldo pendiente (Bs 100,00)');
    expect(() => pay(1, 0)).toThrow('ya está pagada');
    expect(() => pay(0, 100)).toThrow('mayor a 0');
  });

  it('un pago en otra moneda descuenta su equivalente', () => {
    const { BOB, USD } = Currency;
    const inBs = (amount: number, exchangeRate = 9.97) => ({
      amount,
      currency: BOB,
      exchangeRate,
    });
    const inUsd = { currency: USD, exchangeRate: 9.97 };
    expect(settlePayment(inBs(4985), USD, 1000)).toBe(500);
    // Subió el dólar: la deuda en dólares sigue siendo la misma.
    expect(settlePayment(inBs(10500, 10.5), USD, 1000)).toBe(1000);
    // El equivalente exacto del saldo lo cancela, sin dejar un centavo.
    expect(settlePayment({ ...inUsd, amount: 100.3 }, BOB, 1000)).toBe(1000);
    expect(() =>
      settlePayment({ ...inUsd, amount: 100.31 }, BOB, 1000),
    ).toThrow('USD 100,31, equivalente a Bs 1.000,09');
    expect(() => settlePayment(inBs(0.01), USD, 1000)).toThrow('mayor a 0');
  });
});

it('assertChannel: el evento va solo en ferias y remates', () => {
  expect(() => assertChannel(SaleChannel.DIRECT, null)).not.toThrow();
  expect(() => assertChannel(SaleChannel.FAIR, 'Expocruz')).not.toThrow();
  expect(() => assertChannel(SaleChannel.AUCTION, null)).toThrow('nombre');
  expect(() => assertChannel(SaleChannel.DIRECT, 'Expocruz')).toThrow('evento');
});

it('formatRate', () => {
  expect([6.96, 10, 9.975, 6.9675].map(formatRate)).toEqual([
    '6,96',
    '10,00',
    '9,975',
    '6,9675',
  ]);
});

it('amountInWords en dólares', () => {
  expect(amountInWords(1000, Currency.USD)).toBe(
    'Mil 00/100 dólares estadounidenses',
  );
});

it('formatAmount', () => {
  expect(formatAmount(1234567.5)).toBe('1.234.567,50');
  expect(formatAmount(999)).toBe('999,00');
});

it.each([
  [0.5, 'Cero 50/100 bolivianos'],
  [1, 'Uno 00/100 bolivianos'],
  [100, 'Cien 00/100 bolivianos'],
  [1500.5, 'Mil quinientos 50/100 bolivianos'],
  [21000, 'Veintiún mil 00/100 bolivianos'],
  [31121, 'Treinta y un mil ciento veintiuno 00/100 bolivianos'],
  [1000000, 'Un millón 00/100 bolivianos'],
  [
    2345678.09,
    'Dos millones trescientos cuarenta y cinco mil seiscientos setenta y ocho 09/100 bolivianos',
  ],
])('amountInWords(%d)', (amount, words) => {
  expect(amountInWords(amount)).toBe(words);
});
