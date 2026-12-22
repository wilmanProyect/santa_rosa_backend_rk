/** Moneda de un precio o un pago. El sistema lleva sus cuentas en Bs. */
export enum Currency {
  /** Bolivianos. */
  BOB = 'BOB',
  /** Dólares estadounidenses. */
  USD = 'USD',
}

export const CURRENCY_SYMBOL: Record<Currency, string> = {
  [Currency.BOB]: 'Bs',
  [Currency.USD]: 'USD',
};

/** Límite del tipo de cambio: ataja errores de tipeo como 997 por 9,97. */
export const MAX_RATE = 100;

/**
 * Convierte un monto y lo redondea a centavos. `rate` son los Bs por cada
 * dólar, con hasta 4 decimales: se opera con enteros para que el redondeo no
 * dependa de la coma flotante.
 */
export function convert(
  amount: number,
  from: Currency,
  to: Currency,
  rate: number,
): number {
  if (from === to) return amount;
  const cents = Math.round(amount * 100);
  const units = Math.round(rate * 10_000);
  const converted =
    from === Currency.USD ? (cents * units) / 10_000 : (cents * 10_000) / units;
  return Math.round(converted) / 100;
}
