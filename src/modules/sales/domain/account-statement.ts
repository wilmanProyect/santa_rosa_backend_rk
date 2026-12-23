import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  PAYMENT_METHOD_LABEL,
  formatMoney,
  formatRate,
  fromCents,
  toCents,
} from './sale-rules';
import { PaymentKind, PaymentMethod } from './sales.enums';

/** Tipo de movimiento del estado de cuenta. */
export enum StatementEntryType {
  SALE = 'SALE',
  INTEREST = 'INTEREST',
  LATE_FEE = 'LATE_FEE',
  PAYMENT = 'PAYMENT',
  DISCOUNT = 'DISCOUNT',
  RETURN = 'RETURN',
  RETURN_CHARGE = 'RETURN_CHARGE',
  REFUND = 'REFUND',
}

/**
 * Un asiento de la cuenta del cliente: el debe aumenta lo que debe; el haber
 * lo baja.
 */
export interface StatementEntry {
  date: string;
  type: StatementEntryType;
  /** Documento que respalda el asiento: "Venta 4", "Recibo 00006"… */
  document: string;
  description: string;
  debit: number;
  credit: number;
  /** Saldo después del asiento: deudor si es positivo, acreedor (a favor del cliente) si es negativo. */
  balance: number;
}

export interface StatementSale {
  number: number;
  soldOn: string;
  currency: Currency;
  subtotal: number;
  discount: number;
  interestAmount: number;
  interestPercent: number | null;
  /** Animales de la venta, también los devueltos. */
  animals: number;
}

export interface StatementPayment {
  receiptNumber: number;
  kind: PaymentKind;
  paidOn: string;
  amount: number;
  currency: Currency;
  exchangeRate: number | null;
  appliedAmount: number;
  discount: number;
  method: PaymentMethod;
  reference: string | null;
  voidedAt: Date | null;
}

export interface StatementReturn {
  returnedOn: string;
  createdAt: Date;
  penaltyPercent: number;
  creditAmount: number;
  penaltyAmount: number;
  damagesAmount: number;
  damagesDetail: string | null;
  animals: { earTag: string | null; name: string | null }[];
}

export interface StatementLateFee {
  number: number;
  dueOn: string;
  lateFee: number;
  appliedOn: string;
}

export interface StatementInput {
  sale: StatementSale;
  payments: StatementPayment[];
  returns: StatementReturn[];
  lateFees: StatementLateFee[];
}

export interface SaleStatement {
  entries: StatementEntry[];
  /** Sumas del debe y del haber, y el saldo final. */
  totals: { debit: number; credit: number; balance: number };
}

/** Orden dentro de un mismo día: primero la venta y su interés. */
const RANK: Record<StatementEntryType, number> = {
  [StatementEntryType.SALE]: 0,
  [StatementEntryType.INTEREST]: 1,
  [StatementEntryType.LATE_FEE]: 2,
  [StatementEntryType.RETURN]: 3,
  [StatementEntryType.RETURN_CHARGE]: 3,
  [StatementEntryType.PAYMENT]: 4,
  [StatementEntryType.DISCOUNT]: 4,
  [StatementEntryType.REFUND]: 4,
};

const receipt = (n: number) => `Recibo ${String(n).padStart(5, '0')}`;
const animalName = (a: { earTag: string | null; name: string | null }) =>
  [a.earTag, a.name].filter(Boolean).join(' ') || 'animal';
const percent = (value: number) => `${value.toLocaleString('es-BO')} %`;
const formatDate = (date: string) => date.split('-').reverse().join('/');

/**
 * Movimientos de una venta en orden de fecha, con el saldo después de cada
 * uno. La suma da el mismo saldo que la venta: total − pagado − descuentos de
 * los pagos (los pagos anulados no cuentan).
 */
export function saleStatement({
  sale,
  payments,
  returns,
  lateFees,
}: StatementInput): SaleStatement {
  const money = (amount: number) => formatMoney(amount, sale.currency);
  const saleDoc = `Venta ${sale.number}`;
  // [orden dentro del día, desempate, movimiento sin saldo]
  const raw: [number, number, Omit<StatementEntry, 'balance'>][] = [];
  const add = (
    tiebreak: number,
    entry: Omit<StatementEntry, 'balance' | 'debit' | 'credit' | 'document'> &
      Partial<Pick<StatementEntry, 'debit' | 'credit' | 'document'>>,
  ) => {
    const full = { debit: 0, credit: 0, document: saleDoc, ...entry };
    if (toCents(full.debit) === 0 && toCents(full.credit) === 0) return;
    raw.push([RANK[entry.type], tiebreak, full]);
  };

  add(0, {
    date: sale.soldOn,
    type: StatementEntryType.SALE,
    description: `Venta de ${sale.animals === 1 ? '1 animal' : `${sale.animals} animales`}${
      sale.discount > 0
        ? ` (${money(sale.subtotal)} menos ${money(sale.discount)} de descuento)`
        : ''
    }`,
    debit: fromCents(toCents(sale.subtotal) - toCents(sale.discount)),
  });
  add(0, {
    date: sale.soldOn,
    type: StatementEntryType.INTEREST,
    description: `Interés por venta a crédito${sale.interestPercent ? ` (${percent(sale.interestPercent)})` : ''}`,
    debit: sale.interestAmount,
  });

  for (const fee of lateFees) {
    add(fee.number, {
      date: fee.appliedOn,
      type: StatementEntryType.LATE_FEE,
      document: `Cuota ${fee.number}`,
      description: `Recargo por mora, cuota vencida el ${formatDate(fee.dueOn)}`,
      debit: fee.lateFee,
    });
  }

  returns.forEach((r, i) => {
    const tiebreak = r.createdAt.getTime() + i;
    add(tiebreak, {
      date: r.returnedOn,
      type: StatementEntryType.RETURN,
      document: 'Devolución',
      description: `Devolución de ${r.animals.map(animalName).join(', ')}`,
      credit: r.creditAmount,
    });
    add(tiebreak, {
      date: r.returnedOn,
      type: StatementEntryType.RETURN_CHARGE,
      document: 'Devolución',
      description: [
        r.penaltyAmount > 0
          ? `Multa por devolución (${percent(r.penaltyPercent)})`
          : null,
        r.damagesAmount > 0
          ? `daños y perjuicios${r.damagesDetail ? `: ${r.damagesDetail}` : ''}`
          : null,
      ]
        .filter(Boolean)
        .join(' y '),
      debit: fromCents(toCents(r.penaltyAmount) + toCents(r.damagesAmount)),
    });
  });

  for (const p of payments) {
    if (p.voidedAt) continue;
    const foreign =
      p.exchangeRate !== null
        ? ` — ${formatMoney(p.amount, p.currency)} a ${formatRate(p.exchangeRate)}`
        : '';
    const how = `${PAYMENT_METHOD_LABEL[p.method]}${p.reference ? ` ${p.reference}` : ''}`;
    if (p.kind === PaymentKind.REFUND) {
      add(p.receiptNumber, {
        date: p.paidOn,
        type: StatementEntryType.REFUND,
        document: receipt(p.receiptNumber),
        description: `Devolución de dinero al cliente, forma de pago: ${how}${foreign}`,
        debit: p.appliedAmount,
      });
      continue;
    }
    add(p.receiptNumber, {
      date: p.paidOn,
      type: StatementEntryType.PAYMENT,
      document: receipt(p.receiptNumber),
      description: `Cobro, forma de pago: ${how}${foreign}`,
      credit: p.appliedAmount,
    });
    add(p.receiptNumber, {
      date: p.paidOn,
      type: StatementEntryType.DISCOUNT,
      document: receipt(p.receiptNumber),
      description: 'Descuento concedido en el cobro',
      credit: p.discount,
    });
  }

  raw.sort(
    ([rankA, tieA, a], [rankB, tieB, b]) =>
      a.date.localeCompare(b.date) || rankA - rankB || tieA - tieB,
  );

  let balance = 0;
  let debits = 0;
  let credits = 0;
  const entries = raw.map(([, , entry]) => {
    debits += toCents(entry.debit);
    credits += toCents(entry.credit);
    balance += toCents(entry.debit) - toCents(entry.credit);
    return { ...entry, balance: fromCents(balance) };
  });
  return {
    entries,
    totals: {
      debit: fromCents(debits),
      credit: fromCents(credits),
      balance: fromCents(balance),
    },
  };
}
