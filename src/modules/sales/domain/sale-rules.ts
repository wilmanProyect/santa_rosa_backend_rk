import { DomainError } from '@shared/domain/errors/domain.error';
import {
  CURRENCY_SYMBOL,
  Currency,
  convert,
} from '@modules/exchange-rates/domain/currency';
import {
  CollectionStatus,
  CommissionType,
  PaymentMethod,
  SaleChannel,
} from './sales.enums';

/** Límite de las columnas numeric(12,2). */
export const MAX_AMOUNT = 9_999_999_999.99;

/**
 * Los montos se suman en centavos enteros: 0.1 + 0.2 no es 0.3 en coma
 * flotante, y un saldo de 0.0000001 dejaría una venta "pendiente".
 */
export const toCents = (amount: number) => Math.round(amount * 100);
export const fromCents = (cents: number) => cents / 100;

export const sumAmounts = (amounts: number[]) =>
  fromCents(amounts.reduce((sum, a) => sum + toCents(a), 0));

export interface SaleTotals {
  subtotal: number;
  discount: number;
  total: number;
}

/** Subtotal, descuento y total. El total siempre es mayor a 0. */
export function saleTotals(prices: number[], discount: number): SaleTotals {
  if (prices.length === 0) {
    throw new DomainError('La venta debe tener al menos un animal');
  }
  if (prices.some((p) => !(toCents(p) > 0))) {
    throw new DomainError('El precio de cada animal debe ser mayor a 0');
  }
  if (toCents(discount) < 0) {
    throw new DomainError('El descuento no puede ser negativo');
  }
  const subtotal = sumAmounts(prices);
  const total = fromCents(toCents(subtotal) - toCents(discount));
  if (total <= 0) {
    throw new DomainError('El descuento debe ser menor que el subtotal');
  }
  if (total > MAX_AMOUNT) {
    throw new DomainError('El total de la venta es demasiado grande');
  }
  return { subtotal, discount, total };
}

export interface Commission {
  type: CommissionType;
  /** Porcentaje (0 a 100) o monto fijo en Bs, también en ventas en dólares. */
  value: number;
}

/**
 * Comisión de un animal sin comisión en su oferta ni al vender: 10 % de su
 * precio (con su parte del descuento).
 */
export const DEFAULT_COMMISSION: Commission = {
  type: CommissionType.PERCENT,
  value: 10,
};

export function assertCommission({ type, value }: Commission): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new DomainError('La comisión no puede ser negativa');
  }
  if (type === CommissionType.PERCENT && value > 100) {
    throw new DomainError('El porcentaje de comisión no puede pasar de 100');
  }
}

/** Comisión en Bs de una venta, sobre su total en Bs, a centavos. */
export function commissionAmount(
  commission: Commission,
  total: number,
): number {
  assertCommission(commission);
  if (commission.type === CommissionType.FIXED) {
    if (toCents(commission.value) > toCents(total)) {
      throw new DomainError(
        'La comisión no puede ser mayor que el total de la venta',
      );
    }
    return fromCents(toCents(commission.value));
  }
  // El porcentaje tiene hasta 2 decimales: con enteros no hay error de coma flotante.
  return fromCents(
    Math.round((toCents(total) * toCents(commission.value)) / 10_000),
  );
}

export function collectionStatus(
  total: number,
  paid: number,
): CollectionStatus {
  if (toCents(paid) <= 0) return CollectionStatus.PENDING;
  return toCents(paid) >= toCents(total)
    ? CollectionStatus.PAID
    : CollectionStatus.PARTIAL;
}

export const balanceOf = (total: number, paid: number) =>
  fromCents(toCents(total) - toCents(paid));

export interface PaymentMoney {
  amount: number;
  currency: Currency;
  /** Bs por dólar del día del pago; nulo si no hubo que convertir. */
  exchangeRate: number | null;
}

/**
 * Lo que el pago descuenta del saldo, en la moneda de la venta. Debe ser mayor
 * a 0 y no pasar del saldo.
 *
 * Pagar el equivalente exacto del saldo lo deja en 0: Bs 1.000 a 9,97 son
 * USD 100,30, que de vuelta son Bs 999,99, y ese centavo no queda como deuda.
 */
export function settlePayment(
  payment: PaymentMoney,
  saleCurrency: Currency,
  balance: number,
  /** Descuento en la moneda de la venta: también baja el saldo. */
  discount = 0,
): number {
  const { amount, currency, exchangeRate } = payment;
  if (toCents(balance) <= 0) {
    throw new DomainError('La venta ya está pagada por completo');
  }
  if (toCents(discount) < 0) {
    throw new DomainError('El descuento no puede ser negativo');
  }
  const rest = fromCents(toCents(balance) - toCents(discount));
  if (toCents(rest) < 0) {
    throw new DomainError(
      `El descuento (${formatMoney(discount, saleCurrency)}) es mayor que el saldo pendiente (${formatMoney(balance, saleCurrency)})`,
    );
  }
  let applied = amount;
  if (currency !== saleCurrency) {
    if (!exchangeRate) throw new DomainError('Falta el tipo de cambio');
    const due = convert(rest, saleCurrency, currency, exchangeRate);
    applied =
      toCents(due) === toCents(amount)
        ? rest
        : convert(amount, currency, saleCurrency, exchangeRate);
  }
  if (!(toCents(applied) > 0)) {
    throw new DomainError('El monto del pago debe ser mayor a 0');
  }
  if (toCents(applied) > toCents(rest)) {
    const entered = formatMoney(amount, currency);
    throw new DomainError(
      `El pago (${entered}${
        currency === saleCurrency
          ? ''
          : `, equivalente a ${formatMoney(applied, saleCurrency)}`
      }) es mayor que el saldo pendiente (${formatMoney(rest, saleCurrency)}${
        toCents(discount) > 0 ? ', ya con el descuento' : ''
      })`,
    );
  }
  return applied;
}

/**
 * Lo que una devolución de dinero baja del saldo a favor del cliente, en la
 * moneda de la venta. No puede pasar de lo que se le debe.
 */
export function settleRefund(
  payment: PaymentMoney,
  saleCurrency: Currency,
  credit: number,
): number {
  if (toCents(credit) <= 0) {
    throw new DomainError(
      'La venta no tiene saldo a favor del cliente para devolver',
    );
  }
  try {
    return settlePayment(payment, saleCurrency, credit);
  } catch (error) {
    if (error instanceof DomainError) {
      throw new DomainError(
        error.message
          .replace('El pago', 'La devolución')
          .replace('saldo pendiente', 'saldo a favor del cliente'),
      );
    }
    throw error;
  }
}

/** Monto de la venta en Bs, con el tipo de cambio de su fecha. */
export const saleToBs = (
  amount: number,
  sale: { currency: Currency; exchangeRate: number | null },
) => convert(amount, sale.currency, Currency.BOB, sale.exchangeRate ?? 1);

/** Una feria o un remate llevan el nombre del evento; la venta directa no. */
export function assertChannel(
  channel: SaleChannel,
  eventName: string | null,
): void {
  if (channel === SaleChannel.DIRECT) {
    if (eventName) {
      throw new DomainError('La venta directa no lleva nombre de evento');
    }
  } else if (!eventName) {
    throw new DomainError('Indique el nombre de la feria o del remate');
  }
}

/** Monto con el formato del país: 12.345,50 */
export function formatAmount(amount: number): string {
  const [integer, decimals] = Math.abs(amount).toFixed(2).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${amount < 0 ? '-' : ''}${grouped},${decimals}`;
}

/** "Bs 12.345,50" o "USD 1.000,00". */
export const formatMoney = (amount: number, currency: Currency) =>
  `${CURRENCY_SYMBOL[currency]} ${formatAmount(amount)}`;

/** Tipo de cambio con 2 a 4 decimales: 9,97 o 6,9675. */
export const formatRate = (rate: number) =>
  rate
    .toFixed(4)
    .replace(/0{1,2}$/, '')
    .replace('.', ',');

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  [PaymentMethod.CASH]: 'Efectivo',
  [PaymentMethod.TRANSFER]: 'Transferencia bancaria',
  [PaymentMethod.QR]: 'Pago por QR',
  [PaymentMethod.CHECK]: 'Cheque',
  [PaymentMethod.OTHER]: 'Otro',
  [PaymentMethod.IN_KIND]: 'En especie',
};

export const SALE_CHANNEL_LABEL: Record<SaleChannel, string> = {
  [SaleChannel.DIRECT]: 'Venta directa',
  [SaleChannel.FAIR]: 'Feria',
  [SaleChannel.AUCTION]: 'Remate',
};
