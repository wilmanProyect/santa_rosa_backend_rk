import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { DomainError } from '@shared/domain/errors/domain.error';
import { toDateOnly } from '@shared/domain/date-only';
import {
  PlacementPlan,
  PlacementTarget,
  capacityWarning,
  planPlacement,
} from '../domain/movement-rules';
import {
  ANIMAL_GROUP_REPOSITORY,
  LOCATION_REPOSITORY,
  MOVEMENT_REPOSITORY,
} from '../domain/repositories/herd.repository.interface';
import type {
  IAnimalGroupRepository,
  ILocationRepository,
  IMovementRepository,
  MovementBatch,
  MovementView,
} from '../domain/repositories/herd.repository.interface';
import { MAX_ANIMALS_PER_MOVE, MoveAnimalsDto } from './dtos/movement.dto';

export interface MoveResult {
  /** Animales con un movimiento nuevo o corregido. */
  moved: number;
  /** Animales que ya estaban en el destino. */
  unchanged: number;
  /** Avisos que no impidieron el movimiento (capacidad superada). */
  warnings: string[];
}

/** Errores de validación que se muestran de una vez, como máximo. */
const MAX_ERRORS = 10;

@Injectable()
export class MovementsService {
  constructor(
    @Inject(MOVEMENT_REPOSITORY)
    private readonly movements: IMovementRepository,
    @Inject(LOCATION_REPOSITORY)
    private readonly locations: ILocationRepository,
    @Inject(ANIMAL_GROUP_REPOSITORY)
    private readonly groups: IAnimalGroupRepository,
  ) {}

  /**
   * Mueve una selección de animales, o todos los de una ubicación o un lote,
   * en una sola operación: o se registran todos o ninguno.
   */
  async move(actorId: string, dto: MoveAnimalsDto): Promise<MoveResult> {
    const { batch, result } = await this.prepare(actorId, dto);
    await this.movements.apply(batch);
    return result;
  }

  /**
   * Valida un movimiento y arma lo que hay que registrar, sin guardarlo: para
   * registrarlo junto con otra operación (p. ej. un consumo por corral) con
   * `applyPrepared` dentro de la misma transacción.
   */
  async prepare(
    actorId: string,
    dto: MoveAnimalsDto,
  ): Promise<{ batch: MovementBatch; result: MoveResult }> {
    const sources = [dto.animalIds, dto.fromLocationId, dto.fromGroupId];
    if (sources.filter((s) => s !== undefined).length !== 1) {
      throw new BadRequestException(
        'Indique qué animales mover: animalIds, fromLocationId o fromGroupId (solo uno)',
      );
    }
    const target: PlacementTarget = {
      locationId: dto.locationId,
      groupId: dto.groupId,
    };
    if (target.locationId === undefined && target.groupId === undefined) {
      throw new BadRequestException(
        'Indique la ubicación (locationId) o el lote (groupId) de destino',
      );
    }

    const today = toDateOnly(new Date());
    const date = dto.date ?? today;
    const location = await this.targetLocation(target.locationId);
    await this.assertTargetGroup(target.groupId, date);

    const ids = await this.resolveAnimals(dto);
    const animals = await this.movements.findMovableAnimals(ids);
    const found = new Set(animals.map((a) => a.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new NotFoundException(
        `No se encontraron ${missing.length} de los animales indicados: ${missing.slice(0, MAX_ERRORS).join(', ')}`,
      );
    }

    const errors: string[] = [];
    const plans: { animalId: string; plan: PlacementPlan }[] = [];
    let entering = 0;
    for (const animal of animals) {
      try {
        const plan = planPlacement(animal, target, date, today);
        plans.push({ animalId: animal.id, plan });
        if (
          location &&
          plan.kind !== 'UNCHANGED' &&
          animal.open?.locationId !== location.id
        ) {
          entering++;
        }
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        errors.push(error.message);
      }
    }
    if (errors.length > 0) {
      const more =
        errors.length > MAX_ERRORS
          ? ` (y ${errors.length - MAX_ERRORS} más)`
          : '';
      throw new DomainError(
        `No se registró ningún movimiento. ${errors.slice(0, MAX_ERRORS).join(' · ')}${more}`,
      );
    }

    const warnings: string[] = [];
    if (location && entering > 0) {
      const present = await this.movements.animalIdsIn({
        locationId: location.id,
      });
      const warning = capacityWarning(location, present.length + entering);
      if (warning) warnings.push(warning);
    }

    const batch: MovementBatch = {
      date,
      reason: dto.reason?.trim() || null,
      actorId,
      plans,
    };
    const unchanged = plans.filter((p) => p.plan.kind === 'UNCHANGED').length;
    return {
      batch,
      result: { moved: plans.length - unchanged, unchanged, warnings },
    };
  }

  /** Registra un movimiento armado con `prepare` dentro de `tx`. */
  applyPrepared(batch: MovementBatch, tx: EntityManager): Promise<void> {
    return this.movements.apply(batch, tx);
  }

  async history(animalId: string): Promise<MovementView[]> {
    await this.assertAnimal(animalId);
    return this.movements.history(animalId);
  }

  /** Deshace el movimiento abierto del animal (registrado por error). */
  async undo(actorId: string, animalId: string): Promise<MovementView[]> {
    await this.assertAnimal(animalId);
    const undone = await this.movements.undoOpen(animalId, actorId);
    if (!undone) {
      throw new ConflictException(
        'El animal no tiene un movimiento abierto que deshacer',
      );
    }
    return this.movements.history(animalId);
  }

  private async resolveAnimals(dto: MoveAnimalsDto): Promise<string[]> {
    if (dto.animalIds) return dto.animalIds;
    const ids = dto.fromLocationId
      ? await this.movements.animalIdsIn({ locationId: dto.fromLocationId })
      : await this.movements.animalIdsIn({ groupId: dto.fromGroupId! });
    if (ids.length === 0) {
      throw new BadRequestException(
        dto.fromLocationId
          ? 'La ubicación de origen no tiene animales'
          : 'El lote de origen no tiene animales',
      );
    }
    if (ids.length > MAX_ANIMALS_PER_MOVE) {
      throw new BadRequestException(
        `Se pueden mover hasta ${MAX_ANIMALS_PER_MOVE} animales por vez`,
      );
    }
    return ids;
  }

  private async targetLocation(locationId: string | null | undefined) {
    if (!locationId) return null;
    const location = await this.locations.findById(locationId);
    if (!location) throw new NotFoundException('Ubicación no encontrada');
    if (!location.getIsActive()) {
      throw new DomainError(
        `${location.getName()} está desactivada: actívela para ubicar animales`,
      );
    }
    return {
      id: location.getId(),
      name: location.getName(),
      capacity: location.getCapacity(),
    };
  }

  private async assertTargetGroup(
    groupId: string | null | undefined,
    date: string,
  ): Promise<void> {
    if (!groupId) return;
    const group = await this.groups.findById(groupId);
    if (!group) throw new NotFoundException('Lote no encontrado');
    if (!group.isOpen()) {
      throw new DomainError(
        `El lote "${group.getName()}" está cerrado: reábralo para agregar animales`,
      );
    }
    if (date < group.getOpenedOn()) {
      throw new DomainError(
        `La fecha del movimiento es anterior a la apertura del lote "${group.getName()}" (${group.getOpenedOn()})`,
      );
    }
  }

  private async assertAnimal(animalId: string): Promise<void> {
    const [animal] = await this.movements.findMovableAnimals([animalId]);
    if (!animal) throw new NotFoundException('Animal no encontrado');
  }
}
