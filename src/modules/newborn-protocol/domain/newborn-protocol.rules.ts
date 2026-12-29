import { DomainError } from '@shared/domain/errors/domain.error';
import {
  addDays,
  daysBetween,
} from '@modules/animals/domain/models/animal-event-date';

/** Tipos de registro sanitario que puede llevar un producto del protocolo. */
export const PROTOCOL_ITEM_TYPES = [
  'VACCINATION',
  'INTERNAL_DEWORMING',
  'EXTERNAL_DEWORMING',
  'VITAMINS',
  'MINERALS',
  'TREATMENT',
  'DIAGNOSIS',
  'OTHER_PROCEDURE',
] as const;
export type ProtocolItemType = (typeof PROTOCOL_ITEM_TYPES)[number];

export const MAX_AGE_DAYS = 730;
export const MAX_ITEMS_PER_STEP = 10;
/** Por defecto, "próximos" son los pasos de los próximos 7 días. */
export const DEFAULT_UPCOMING_DAYS = 7;

export type ApplicationStatus = 'APPLIED' | 'SKIPPED';
/** Cómo está un paso para una cría. */
export type StepStatus = 'DONE' | 'OVERDUE' | 'TODAY' | 'UPCOMING' | 'LATER';

/** Día en que toca el paso: el nacimiento más la edad del paso. */
export const dueDate = (birthDate: string, ageDays: number) =>
  addDays(birthDate, ageDays);

/** Estado de un paso según su fecha y si ya se resolvió (aplicado u omitido). */
export function stepStatus(
  due: string,
  today: string,
  resolved: boolean,
  upcomingDays = DEFAULT_UPCOMING_DAYS,
): StepStatus {
  if (resolved) return 'DONE';
  if (due < today) return 'OVERDUE';
  if (due === today) return 'TODAY';
  return daysBetween(today, due) <= upcomingDays ? 'UPCOMING' : 'LATER';
}

export interface StepItemInput {
  productId: string | null;
  productName: string;
  type: string;
  doseQuantity: number | null;
  doseUnit: string | null;
}

/** Un paso: nombre, edad entera de 0 a 730 días y de 1 a 10 productos distintos. */
export function assertStep(input: {
  name: string;
  ageDays: number;
  items: StepItemInput[];
}): void {
  if (!input.name.trim()) throw new DomainError('Indique el nombre del paso');
  if (
    !Number.isInteger(input.ageDays) ||
    input.ageDays < 0 ||
    input.ageDays > MAX_AGE_DAYS
  ) {
    throw new DomainError(
      `La edad del paso debe ser un número entero de días, de 0 a ${MAX_AGE_DAYS}`,
    );
  }
  if (input.items.length === 0) {
    throw new DomainError('Agregue al menos un producto al paso');
  }
  if (input.items.length > MAX_ITEMS_PER_STEP) {
    throw new DomainError(`Hasta ${MAX_ITEMS_PER_STEP} productos por paso`);
  }
  const seen = new Set<string>();
  for (const item of input.items) {
    const name = item.productName.trim();
    if (!name) throw new DomainError('Indique el nombre de cada producto');
    const key = item.productId ?? name.toLowerCase();
    if (seen.has(key)) {
      throw new DomainError(`«${name}» está repetido en el paso`);
    }
    seen.add(key);
    if (!(PROTOCOL_ITEM_TYPES as readonly string[]).includes(item.type)) {
      throw new DomainError(`«${name}»: tipo de aplicación no válido`);
    }
    if ((item.doseQuantity === null) !== (item.doseUnit === null)) {
      throw new DomainError(`«${name}»: indique la dosis junto con su unidad`);
    }
    if (item.doseQuantity !== null && !(item.doseQuantity > 0)) {
      throw new DomainError(`«${name}»: la dosis debe ser mayor a 0`);
    }
  }
}

/** Omitir una aplicación exige explicar por qué. */
export function assertSkipReason(reason: string | null | undefined): string {
  const text = reason?.trim() ?? '';
  if (text.length < 3) {
    throw new DomainError(
      'Explique por qué no se aplica (al menos 3 caracteres)',
    );
  }
  return text;
}
