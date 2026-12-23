import { addDays } from '@modules/animals/domain/models/animal-event-date';
import { MAX_RATE } from './currency';

/** De dónde salió el tipo de cambio de un día. */
export enum ExchangeRateSource {
  /** Registrado o corregido por una persona. */
  MANUAL = 'MANUAL',
  /** Tipo de cambio oficial del BCB, traído solo. */
  BCB = 'BCB',
}

/** Tipo de cambio oficial publicado, con los días en que rige. */
export interface OfficialRate {
  rate: number;
  /** Primer y último día en que rige (un viernes puede regir hasta el lunes). */
  from: string;
  to: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Tope de días de una misma publicación: ataja una respuesta rara. */
const MAX_SPAN_DAYS = 10;

/**
 * Lee la respuesta de la API del tipo de cambio oficial. Devuelve null si no
 * trae un tipo de cambio que se pueda usar: mejor no registrar nada que
 * registrar un valor dudoso.
 */
export function parseOfficialRate(body: unknown): OfficialRate | null {
  const tc = (body as { tc_oficial?: Record<string, unknown> } | null)
    ?.tc_oficial;
  if (!tc || typeof tc !== 'object') return null;
  if (tc.moneda !== undefined && tc.moneda !== 'USD/BOB') return null;
  if (tc.desactualizado === true) return null;
  const rate = tc.valor;
  if (typeof rate !== 'number' || !(rate > 0) || rate > MAX_RATE) return null;
  const from = tc.vigencia_desde ?? tc.fecha;
  const to = tc.vigencia_hasta ?? from;
  if (typeof from !== 'string' || typeof to !== 'string') return null;
  if (!DATE.test(from) || !DATE.test(to) || to < from) return null;
  if (to > addDays(from, MAX_SPAN_DAYS)) return null;
  return { rate: Math.round(rate * 10_000) / 10_000, from, to };
}

/** Los días de la publicación que ya llegaron (no se registra un día futuro). */
export function datesToRegister(
  official: OfficialRate,
  today: string,
): string[] {
  const dates: string[] = [];
  for (
    let d = official.from;
    d <= official.to && d <= today;
    d = addDays(d, 1)
  ) {
    dates.push(d);
  }
  return dates;
}
