import { toDateOnly } from '@shared/domain/date-only';
import { Animal } from '../../domain/models/animal.model';
import {
  AnimalWeighing,
  WeighingType,
} from '../../domain/models/animal-weighing.model';
import { daysBetween } from '../../domain/models/animal-event-date';
import { AnimalStatus } from '../../domain/enums/animal.enums';
import { AgeClassification, classifyAge } from '../../domain/animal-age';
import { GrowthProfile, growthProfile } from '../../domain/growth';

/**
 * Edad del animal: hoy si está en la cabaña; si salió, a la fecha de salida.
 * Nula sin fecha de nacimiento (o sin fecha de salida conocida).
 */
export function animalAge(
  animal: Animal,
  today: string = toDateOnly(new Date()),
): AgeClassification | null {
  if (animal.getIsExternal()) return null;
  const at =
    animal.getStatus() === AnimalStatus.ALIVE ? today : animal.getStatusDate();
  return at ? classifyAge(animal.getBirthDate(), at) : null;
}

/**
 * Pesos ajustados, ganancias y pico de crecimiento del animal. Usa el peso al nacer registrado y
 * los pesajes con balanza; nulo sin fecha de nacimiento.
 */
export function animalGrowth(
  animal: Animal,
  weighings: AnimalWeighing[],
): GrowthProfile | null {
  const birthDate = animal.getBirthDate();
  if (!birthDate) return null;
  const birth = weighings.find((w) => w.getType() === WeighingType.BIRTH);
  const points = weighings
    .filter((w) => !w.getIsEstimated())
    .map((w) => ({
      ageDays: daysBetween(birthDate, w.getWeighedAt()),
      weightKg: w.getWeightKg(),
    }));
  return growthProfile(points, birth?.getWeightKg() ?? null, birthDate);
}
