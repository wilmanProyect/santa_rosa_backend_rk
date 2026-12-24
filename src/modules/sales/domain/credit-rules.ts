import { DomainError } from '@shared/domain/errors/domain.error';
import { addDays } from '@modules/animals/domain/models/animal-event-date';
import { InstallmentFrequency, InstallmentStatus } from './sales.enums';
import { MAX_AMOUNT, formatMoney, fromCents, toCents } from './sale-rules';
import type { Currency } from '@modules/exchange-rates/domain/currency';

/** Minutos en los que quien registró una venta o un pago puede anularlo. */
export const EDIT_WINDOW_MINUTES = 20;
export const MAX_INSTALLMENTS = 120;

/** Porcentaje (hasta 2 decimales) de un monto, a centavos. */
export const percentOf = (amount: number, percent: number) =>
  fromCents(Math.round((toCents(amount) * toCents(percent)) / 10_000));

/**
 * Reparte un total entre partes proporcionales a `weights`, a centavos, sin
 * perder ni sobrar un centavo (los restos van a las partes con mayor fracción).
 */
export function allocate(total: number, weights: number[]): number[] {
  const totalCents = toCents(total);
  const weightCents = weights.map(toCents);
  const sum = weightCents.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weightCents.map((w) => (totalCents * w) / sum);
  const floors = exact.map(Math.floor);
  let rest = totalCents - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, frac: e - Math.floor(e) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    floors[i]++;
    rest--;
  }
  return floors.map(fromCents);
}

// ---------- Tipo de cambio en ventas a crédito ----------

/**
 * Tipo de cambio para un pago de una venta a crédito: el del día, sin pasar
 * nunca el del contrato. Si el dólar sube, se respeta el del contrato; si
 * baja, se usa el del día.
 */
export const creditRate = (contractRate: number, rateOfDay: number) =>
  Math.min(contractRate, rateOfDay);

// ---------- Plan de pagos ----------

export interface InstallmentInput {
  dueOn: string;
  amount: number;
}

export interface PlanInput {
  /** Cuotas escritas a mano. Si no vienen, se generan con count y frequency. */
  installments?: InstallmentInput[];
  count?: number;
  frequency?: InstallmentFrequency;
  /** Fecha de la primera cuota generada. Por defecto, un período después de la venta. */
  firstDueOn?: string;
  interestPercent?: number;
  lateFeePercent?: number;
}

export interface Plan {
  interestPercent: number | null;
  interestAmount: number;
  lateFeePercent: number | null;
  /** Sin el pago inicial (cuota 0). */
  installments: InstallmentInput[];
}

const addMonths = (date: string, months: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
};

const nextDate = (date: string, frequency: InstallmentFrequency, n: number) => {
  switch (frequency) {
    case InstallmentFrequency.WEEKLY:
      return addDays(date, 7 * n);
    case InstallmentFrequency.BIWEEKLY:
      return addDays(date, 14 * n);
    case InstallmentFrequency.QUARTERLY:
      return addMonths(date, 3 * n);
    case InstallmentFrequency.SEMIANNUAL:
      return addMonths(date, 6 * n);
    default:
      return addMonths(date, n);
  }
};

/**
 * Arma el plan de una venta a crédito. `financed` es lo que queda después del
 * pago inicial; el interés (simple, una sola vez) se suma a lo financiado.
 * Las cuotas escritas a mano tienen que sumar lo financiado más el interés.
 */
export function buildPlan(
  input: PlanInput,
  financed: number,
  soldOn: string,
  currency: Currency,
): Plan {
  if (!(toCents(financed) > 0)) {
    throw new DomainError(
      'El pago inicial cubre toda la venta: no hace falta un plan de pagos',
    );
  }
  const interestPercent = input.interestPercent || null;
  const lateFeePercent = input.lateFeePercent || null;
  for (const [label, value] of [
    ['interés', interestPercent],
    ['recargo por mora', lateFeePercent],
  ] as const) {
    if (value !== null && (value < 0 || value > 100)) {
      throw new DomainError(`El porcentaje de ${label} va de 0 a 100`);
    }
  }
  const interestAmount = interestPercent
    ? percentOf(financed, interestPercent)
    : 0;
  const due = fromCents(toCents(financed) + toCents(interestAmount));
  if (due > MAX_AMOUNT)
    throw new DomainError('El monto financiado es demasiado grande');

  let installments: InstallmentInput[];
  if (input.installments?.length) {
    if (input.count || input.frequency || input.firstDueOn) {
      throw new DomainError(
        'Envíe las cuotas escritas a mano o la cantidad y la frecuencia, no las dos cosas',
      );
    }
    installments = input.installments.map((i) => ({ ...i }));
    const sum = installments.reduce((s, i) => s + toCents(i.amount), 0);
    if (sum !== toCents(due)) {
      throw new DomainError(
        `Las cuotas suman ${formatMoney(fromCents(sum), currency)} y deben sumar ${formatMoney(due, currency)}${
          interestAmount
            ? ` (saldo más ${formatMoney(interestAmount, currency)} de interés)`
            : ''
        }`,
      );
    }
  } else {
    const count = input.count;
    if (!count || !input.frequency) {
      throw new DomainError(
        'Indique las cuotas, o la cantidad de cuotas y su frecuencia',
      );
    }
    // Cada fecha se cuenta desde la base (31/01 → 28/02 → 31/03), no desde la anterior.
    const [base, offset] = input.firstDueOn
      ? [input.firstDueOn, 0]
      : [soldOn, 1];
    const amounts = allocate(due, Array<number>(count).fill(1));
    installments = amounts.map((amount, i) => ({
      dueOn: nextDate(base, input.frequency!, i + offset),
      amount,
    }));
  }

  if (installments.length > MAX_INSTALLMENTS) {
    throw new DomainError(`El plan admite hasta ${MAX_INSTALLMENTS} cuotas`);
  }
  let previous = soldOn;
  for (const [i, inst] of installments.entries()) {
    if (!(toCents(inst.amount) > 0)) {
      throw new DomainError(`La cuota ${i + 1} debe ser mayor a 0`);
    }
    if (inst.dueOn <= previous) {
      throw new DomainError(
        i === 0
          ? 'La primera cuota vence después de la fecha de la venta'
          : `La cuota ${i + 1} debe vencer después de la cuota ${i}`,
      );
    }
    previous = inst.dueOn;
  }
  return { interestPercent, interestAmount, lateFeePercent, installments };
}

export interface InstallmentRow {
  id: string;
  number: number;
  dueOn: string;
  amount: number;
  lateFee: number;
}

export interface InstallmentState extends InstallmentRow {
  /** Cuánto de la cuota (con recargo) ya está cubierto. */
  covered: number;
  pending: number;
  status: InstallmentStatus;
}

/**
 * Estado de cada cuota: lo pagado (más los descuentos) cubre las cuotas en
 * orden, empezando por la más antigua.
 */
export function installmentStates(
  rows: InstallmentRow[],
  settled: number,
  today: string,
): InstallmentState[] {
  let pool = toCents(settled);
  return [...rows]
    .sort((a, b) => a.number - b.number)
    .map((row) => {
      const due = toCents(row.amount) + toCents(row.lateFee);
      const covered = Math.max(0, Math.min(due, pool));
      pool -= covered;
      let status: InstallmentStatus;
      if (due === 0) status = InstallmentStatus.CANCELLED;
      else if (covered === due) status = InstallmentStatus.PAID;
      else if (row.dueOn < today) status = InstallmentStatus.OVERDUE;
      else if (covered > 0) status = InstallmentStatus.PARTIAL;
      else status = InstallmentStatus.PENDING;
      return {
        ...row,
        covered: fromCents(covered),
        pending: fromCents(due - covered),
        status,
      };
    });
}

/**
 * Cuotas a las que corresponde el recargo por mora: vencidas antes de hoy,
 * todavía impagas y sin recargo aplicado. Una sola vez por cuota.
 */
export function lateFeesDue(
  rows: (InstallmentRow & { lateFeeApplied: boolean })[],
  settled: number,
  percent: number | null,
  today: string,
): { id: string; lateFee: number }[] {
  if (!percent) return [];
  const states = installmentStates(rows, settled, today);
  return states
    .filter(
      (s) =>
        s.number > 0 &&
        s.dueOn < today &&
        s.pending > 0 &&
        !rows.find((r) => r.id === s.id)!.lateFeeApplied,
    )
    .map((s) => ({ id: s.id, lateFee: percentOf(s.amount, percent) }))
    .filter((f) => f.lateFee > 0);
}

/**
 * Ajusta las cuotas después de una devolución: lo que baja la deuda se quita
 * de las cuotas impagas, desde la última; lo que la sube (multa y daños
 * mayores que lo devuelto) se suma a la última.
 */
export function adjustInstallments(
  states: InstallmentState[],
  change: number,
): { id: string; amount: number }[] {
  const updates: { id: string; amount: number }[] = [];
  let cents = toCents(change);
  if (cents === 0 || states.length === 0) return updates;
  const ordered = [...states].sort((a, b) => b.number - a.number);
  if (cents > 0) {
    const last = ordered[0];
    return [{ id: last.id, amount: fromCents(toCents(last.amount) + cents) }];
  }
  for (const s of ordered) {
    if (cents === 0) break;
    // No se toca lo ya cubierto ni el recargo aplicado.
    const reducible = Math.max(
      0,
      Math.min(toCents(s.pending), toCents(s.amount)),
    );
    const cut = Math.min(reducible, -cents);
    if (cut > 0) {
      updates.push({ id: s.id, amount: fromCents(toCents(s.amount) - cut) });
      cents += cut;
    }
  }
  return updates;
}

// ---------- Devolución ----------

/** Último día para devolver: la venta más los días de plazo. */
export const returnDeadline = (soldOn: string, days: number) =>
  addDays(soldOn, days);

/**
 * Lo que vale cada animal en la venta, ya con su parte del descuento. La suma
 * es el total de la venta.
 */
export const netLinePrices = (prices: number[], discount: number) =>
  allocate(
    fromCents(prices.reduce((s, p) => s + toCents(p), 0) - toCents(discount)),
    prices,
  );

// ---------- Plazo para anular ----------

export interface Editable {
  createdAt: Date;
  createdBy: string | null;
}

/**
 * Quien registró una venta o un pago puede anularlo o corregirlo durante 20
 * minutos. Después (o si lo registró otro) hace falta sales:override.
 */
export function editBlockReason(
  record: Editable,
  actorId: string,
  canOverride: boolean,
  what: string,
  now: Date = new Date(),
): string | null {
  if (canOverride) return null;
  if (record.createdBy !== actorId) {
    return `Solo quien registró ${what} puede modificarlo; pida a un encargado`;
  }
  const minutes =
    (now.getTime() - new Date(record.createdAt).getTime()) / 60_000;
  if (minutes > EDIT_WINDOW_MINUTES) {
    return `Pasaron más de ${EDIT_WINDOW_MINUTES} minutos desde que se registró ${what}: ya no se puede modificar. Pida a un encargado`;
  }
  return null;
}
