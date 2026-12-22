/** Fecha sin hora (YYYY-MM-DD, UTC) a partir de un Date. */
export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Bolivia no usa horario de verano: siempre UTC−4. */
const BOLIVIA_OFFSET_MS = 4 * 60 * 60 * 1000;

/** Hoy en Bolivia. En UTC, desde las 20:00 ya sería el día siguiente. */
export function todayInBolivia(now: Date = new Date()): string {
  return toDateOnly(new Date(now.getTime() - BOLIVIA_OFFSET_MS));
}
