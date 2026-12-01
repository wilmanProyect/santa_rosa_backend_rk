import { Animal } from '../../domain/models/animal.model';
import { AnimalParent } from '../../domain/models/animal-parent';
import { BreedPresenter } from './breed.presenter';
import { AnimalColorPresenter } from './animal-color.presenter';
import type { PrimaryPhotoSummary } from '../../application/services/animal-photo-url.service';
import type { WeightSummary } from '../../domain/repositories/animal-weighing.repository.interface';
import type { AnimalWithdrawal } from '../../application/use-cases/health/health-record.service';
import type { NameMatch } from '../../domain/repositories/animal.repository.interface';

export interface AnimalDetailExtras {
  primaryPhoto?: PrimaryPhotoSummary | null;
  weights?: WeightSummary;
  withdrawal?: AnimalWithdrawal;
  /** El usuario puede ver el precio (si no, el campo no se incluye). */
  showPrice?: boolean;
  /** Otros animales de la misma especie con el mismo nombre. */
  nameDuplicates?: NameMatch[];
}

export class AnimalPresenter {
  /** Versión resumida para listados. */
  static toSummary(
    animal: Animal,
    primaryPhoto: PrimaryPhotoSummary | null = null,
    showPrice = false,
  ) {
    return {
      id: animal.getId(),
      isExternal: animal.getIsExternal(),
      earTag: animal.getEarTag(),
      name: animal.getName(),
      species: animal.getSpecies(),
      breed: BreedPresenter.toSummary(animal.getBreed()),
      sex: animal.getSex(),
      color: AnimalColorPresenter.toSummary(animal.getColor()),
      geneticCategory: animal.getGeneticCategory(),
      geneticCategoryConfirmed: animal.getGeneticCategoryConfirmed(),
      absidRegistry: animal.getAbsidRegistry(),
      identifierException: animal.getIdentifierException(),
      birthDate: animal.getBirthDate(),
      status: animal.getStatus(),
      dam: this.parent(animal.getDam()),
      sire: this.parent(animal.getSire()),
      primaryPhoto,
      // Dato reservado: sin el permiso, el campo no aparece en la respuesta.
      ...(showPrice ? { price: animal.getPrice() } : {}),
    };
  }

  /** Versión completa, con datos de ingreso, estado, certificado, pesos, retiro y auditoría. */
  static toResponse(animal: Animal, extras: AnimalDetailExtras = {}) {
    const audit = animal.getAudit();
    const primaryPhoto = extras.primaryPhoto ?? null;
    const file = animal.getCertificateFile();
    return {
      ...this.toSummary(animal, primaryPhoto, extras.showPrice === true),
      absidCertificateCode: animal.getAbsidCertificateCode(),
      certificateFile: file
        ? {
            fileName: file.originalName,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            uploadedAt: file.uploadedAt,
          }
        : null,
      externalRegistry: animal.getExternalRegistry(),
      identifierExceptionReason: animal.getIdentifierExceptionReason(),
      // Tomados del historial de pesajes.
      birthWeightKg: extras.weights?.birth?.weightKg ?? null,
      weaningDate: extras.weights?.weaning?.weighedAt ?? null,
      weaningWeightKg: extras.weights?.weaning?.weightKg ?? null,
      lastWeighing: extras.weights?.last ?? null,
      // Período de retiro vigente hoy (null si no hay).
      withdrawal:
        extras.withdrawal?.meat || extras.withdrawal?.milk
          ? extras.withdrawal
          : null,
      entryOrigin: animal.getEntryOrigin(),
      entryDate: animal.getEntryDate(),
      sourceFarm: animal.getSourceFarm(),
      statusDate: animal.getStatusDate(),
      statusReason: animal.getStatusReason(),
      notes: animal.getNotes(),
      // Aviso (no bloquea): otros animales de la especie con el mismo nombre.
      nameDuplicates: extras.nameDuplicates ?? [],
      createdAt: audit.createdAt,
      createdBy: audit.createdBy,
      updatedAt: audit.updatedAt,
      updatedBy: audit.updatedBy,
    };
  }

  private static parent(parent: AnimalParent | null) {
    if (!parent) return null;
    return {
      id: parent.id,
      earTag: parent.earTag,
      name: parent.name,
      isExternal: parent.isExternal,
    };
  }
}
