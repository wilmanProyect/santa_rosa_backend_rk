import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DomainError } from '@shared/domain/errors/domain.error';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import { toDateOnly } from '@shared/domain/date-only';
import { GetVeterinaryProductUseCase } from '@modules/veterinary/application/use-cases/veterinary-product.use-cases';
import { VeterinaryProduct } from '@modules/veterinary/domain/models/veterinary-product.model';
import { HEALTH_RECORD_REPOSITORY } from '../../../domain/repositories/health-record.repository.interface';
import type {
  ActiveWithdrawal,
  HealthRecordFilters,
  IHealthRecordRepository,
  PendingDose,
} from '../../../domain/repositories/health-record.repository.interface';
import { randomUUID } from 'crypto';
import {
  HEALTH_EVENT_CATEGORY,
  HealthCategory,
  HealthRecord,
  HealthRecordData,
  LEGACY_HEALTH_TYPES,
} from '../../../domain/models/health-record.model';
import { Animal } from '../../../domain/models/animal.model';
import { addDays } from '../../../domain/models/animal-event-date';
import { GetAnimalUseCase } from '../animals/get-animal.use-case';
import {
  BatchHealthRecordDto,
  CreateHealthEventDto,
  CreateHealthRecordDto,
  UpdateHealthRecordDto,
} from '../../dtos/health-record.dto';

export interface AnimalWithdrawal {
  meat: ActiveWithdrawal | null;
  milk: ActiveWithdrawal | null;
}

@Injectable()
export class HealthRecordService {
  constructor(
    @Inject(HEALTH_RECORD_REPOSITORY)
    private readonly repository: IHealthRecordRepository,
    private readonly getAnimal: GetAnimalUseCase,
    private readonly getProduct: GetVeterinaryProductUseCase,
  ) {}

  async get(id: string): Promise<HealthRecord> {
    const record = await this.repository.findById(id);
    if (!record) {
      throw new NotFoundException(
        `No se encontró el registro sanitario con ID "${id}"`,
      );
    }
    return record;
  }

  list(
    filters: HealthRecordFilters,
    pagination: PaginationParams,
  ): Promise<Paginated<HealthRecord>> {
    return this.repository.findPaginated(filters, pagination);
  }

  async create(
    actorId: string,
    dto: CreateHealthRecordDto,
  ): Promise<HealthRecord> {
    const { animalId, productId, ...fields } = dto;
    const animal = animalId ? await this.getAnimal.execute(animalId) : null;
    const product = productId
      ? await this.getProduct.executeActive(productId)
      : null;
    const record = HealthRecord.create({
      animal,
      product,
      data: withProductDefaults(fields, product),
      createdBy: actorId,
      now: new Date(),
    });
    await this.repository.save(record);
    return record;
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateHealthRecordDto,
  ): Promise<HealthRecord> {
    const record = await this.get(id);
    const animal = record.getAnimalId()
      ? await this.getAnimal.execute(record.getAnimalId()!)
      : null;
    const { productId, ...fields } = dto;
    // Los registros antiguos conservan su tipo, pero nadie puede pasar otro a él.
    if (
      fields.type !== undefined &&
      fields.type !== record.getType() &&
      LEGACY_HEALTH_TYPES.includes(fields.type)
    ) {
      throw new BadRequestException(
        '"Vitaminas y minerales" ya no se usa: elija VITAMINS o MINERALS',
      );
    }

    let product: VeterinaryProduct | null | undefined;
    if (productId === null) product = null;
    else if (productId !== undefined && productId !== record.getProduct()?.id) {
      // Solo se exige que esté activo al cambiarlo por otro.
      product = await this.getProduct.executeActive(productId);
    }

    record.update({ ...fields, product }, animal, new Date());
    record.markUpdatedBy(actorId);
    await this.repository.save(record);
    return record;
  }

  async delete(actorId: string, id: string): Promise<void> {
    await this.get(id);
    await this.repository.softDelete(id, actorId);
  }

  /** Mismo evento para varios animales. Si uno no cumple las reglas, no se guarda ninguno. */
  async batch(
    actorId: string,
    dto: BatchHealthRecordDto,
  ): Promise<HealthRecord[]> {
    const { items, productId, ...fields } = dto;
    const ids = items.map((i) => i.animalId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Hay animales repetidos en la lista');
    }
    const product = productId
      ? await this.getProduct.executeActive(productId)
      : null;

    const now = new Date();
    const records: HealthRecord[] = [];
    const errors: { animalId: string; message: string }[] = [];
    for (const item of items) {
      try {
        const animal = await this.getAnimal.execute(item.animalId);
        const notes = [fields.notes, item.notes].filter(Boolean).join(' · ');
        records.push(
          HealthRecord.create({
            animal,
            product,
            data: withProductDefaults(
              {
                ...fields,
                doseQuantity: item.doseQuantity ?? fields.doseQuantity,
                notes: notes || undefined,
              },
              product,
            ),
            createdBy: actorId,
            now,
          }),
        );
      } catch (error) {
        if (
          error instanceof DomainError ||
          error instanceof NotFoundException
        ) {
          errors.push({ animalId: item.animalId, message: error.message });
        } else {
          throw error;
        }
      }
    }
    if (errors.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `No se guardó ningún registro: ${errors.length} animal(es) con errores`,
        errors,
      });
    }
    await this.repository.saveMany(records);
    return records;
  }

  /**
   * Evento con varias aplicaciones (tipos y productos) a uno o varios animales:
   * un registro por aplicación y animal, con el mismo eventId. Si algo no
   * cumple las reglas, no se guarda nada.
   */
  async createEvent(
    actorId: string,
    dto: CreateHealthEventDto,
  ): Promise<{ eventId: string; records: HealthRecord[] }> {
    const animalIds = dto.animalIds ?? [];
    const apps = dto.applications;

    const keys = apps.map((a) => `${a.type}:${a.productId ?? ''}`);
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException(
        'Hay aplicaciones repetidas (mismo tipo y producto)',
      );
    }
    const facility = apps.filter(
      (a) => HEALTH_EVENT_CATEGORY[a.type] === HealthCategory.FACILITY,
    ).length;
    if (facility > 0 && facility < apps.length) {
      throw new BadRequestException(
        'La limpieza de corral se registra aparte: no se mezcla con aplicaciones a animales',
      );
    }
    if (facility > 0 && animalIds.length > 0) {
      throw new BadRequestException(
        'La limpieza de corral es un evento general: no lleva animales',
      );
    }
    if (facility === 0 && animalIds.length === 0) {
      throw new BadRequestException('Indique al menos un animal');
    }

    const products = new Map<string, VeterinaryProduct>();
    for (const id of new Set(apps.flatMap((a) => a.productId ?? []))) {
      products.set(id, await this.getProduct.executeActive(id));
    }

    const errors: { animalId: string | null; message: string }[] = [];
    const animals: (Animal | null)[] = animalIds.length ? [] : [null];
    for (const id of animalIds) {
      try {
        animals.push(await this.getAnimal.execute(id));
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
        errors.push({ animalId: id, message: error.message });
      }
    }

    const eventId = randomUUID();
    const now = new Date();
    const records: HealthRecord[] = [];
    for (const animal of animals) {
      for (const { productId, notes, ...fields } of apps) {
        const product = productId ? products.get(productId)! : null;
        try {
          records.push(
            HealthRecord.create({
              animal,
              product,
              eventId,
              data: withProductDefaults(
                {
                  ...fields,
                  appliedAt: dto.appliedAt,
                  isDateEstimated: dto.isDateEstimated,
                  appliedBy: dto.appliedBy,
                  location: dto.location,
                  notes:
                    [dto.notes, notes].filter(Boolean).join(' · ') || undefined,
                },
                product,
              ),
              createdBy: actorId,
              now,
            }),
          );
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          errors.push({
            animalId: animal?.getId() ?? null,
            message: error.message,
          });
        }
      }
    }
    if (errors.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `No se guardó ningún registro: ${errors.length} error(es)`,
        errors,
      });
    }
    await this.repository.saveMany(records);
    return { eventId, records };
  }

  /** Período de retiro vigente en esa fecha (por defecto hoy). */
  withdrawal(
    animal: Animal | string,
    onDate?: string,
  ): Promise<AnimalWithdrawal> {
    const id = typeof animal === 'string' ? animal : animal.getId();
    return this.repository.findActiveWithdrawal(
      id,
      onDate ?? toDateOnly(new Date()),
    );
  }

  pending(until?: string): Promise<PendingDose[]> {
    return this.repository.findPendingDoses(
      until ?? addDays(toDateOnly(new Date()), 7),
    );
  }
}

/** Si no se indica la unidad o la vía, se toman las habituales del producto. */
function withProductDefaults<
  T extends Partial<HealthRecordData> &
    Pick<HealthRecordData, 'type' | 'appliedAt'>,
>(fields: T, product: VeterinaryProduct | null): T {
  if (!product) return fields;
  return {
    ...fields,
    doseUnit:
      fields.doseUnit ??
      (fields.doseQuantity != null ? product.getDoseUnit() : undefined) ??
      undefined,
    route: fields.route ?? product.getDefaultRoute() ?? undefined,
  };
}
