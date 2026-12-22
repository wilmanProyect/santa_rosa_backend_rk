import { Currency } from '@modules/exchange-rates/domain/currency';
import { toCents } from './sale-rules';

const UNITS =
  'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve'.split(
    ' ',
  );
const TENS =
  '- - - treinta cuarenta cincuenta sesenta setenta ochenta noventa'.split(' ');
const HUNDREDS =
  '- ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos'.split(
    ' ',
  );

function belowThousand(n: number): string {
  if (n < 30) return UNITS[n];
  if (n < 100) {
    const unit = n % 10;
    return TENS[Math.floor(n / 10)] + (unit ? ` y ${UNITS[unit]}` : '');
  }
  if (n === 100) return 'cien';
  const rest = n % 100;
  return (
    HUNDREDS[Math.floor(n / 100)] + (rest ? ` ${belowThousand(rest)}` : '')
  );
}

/** "uno" se acorta delante de "mil" y "millones": veintiún mil, treinta y un mil. */
const shorten = (words: string) =>
  words.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');

function integerInWords(n: number): string {
  if (n < 1000) return belowThousand(n);
  if (n < 1_000_000) {
    const thousands = Math.floor(n / 1000);
    const rest = n % 1000;
    const head =
      thousands === 1 ? 'mil' : `${shorten(belowThousand(thousands))} mil`;
    return head + (rest ? ` ${belowThousand(rest)}` : '');
  }
  const millions = Math.floor(n / 1_000_000);
  const rest = n % 1_000_000;
  const head =
    millions === 1
      ? 'un millón'
      : `${shorten(integerInWords(millions))} millones`;
  return head + (rest ? ` ${integerInWords(rest)}` : '');
}

const CURRENCY_NAME: Record<Currency, string> = {
  [Currency.BOB]: 'bolivianos',
  [Currency.USD]: 'dólares estadounidenses',
};

/** Monto en letras, como en los recibos: "Mil quinientos 50/100 bolivianos". */
export function amountInWords(
  amount: number,
  currency: Currency = Currency.BOB,
): string {
  const cents = toCents(amount);
  const words = integerInWords(Math.floor(cents / 100));
  const decimals = String(cents % 100).padStart(2, '0');
  return `${words[0].toUpperCase()}${words.slice(1)} ${decimals}/100 ${CURRENCY_NAME[currency]}`;
}
