import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { toDateOnly } from '@shared/domain/date-only';
import { AnimalGroup } from '../domain/models/animal-group.model';
import {
  ANIMAL_GROUP_REPOSITORY,
  MOVEMENT_REPOSITORY,
} from '../domain/repositories/herd.repository.interface';
import type {
  GroupFilters,
  IAnimalGroupRepository,
  IMovementRepository,
  Occupancy,
  PlacedAnimal,
} from '../domain/repositories/herd.repository.interface';
import {
  CloseAnimalGroupDto,
  CreateAnimalGroupDto,
  UpdateAnimalGroupDto,
} from './dtos/animal-group.dto';
import { EMPTY_OCCUPANCY, countOccupancy } from './locations.service';

export interface GroupWithOccupancy {
  group: AnimalGroup;
  occupancy: Occupancy;
}

@Injectable()
export class AnimalGroupsService {
  constructor(
    @Inject(ANIMAL_GROUP_REPOSITORY)
    private readonly groups: IAnimalGroupRepository,
    @Inject(MOVEMENT_REPOSITORY)
    private readonly movements: IMovementRepository,
  ) {}

  async list(filters: GroupFilters): Promise<GroupWithOccupancy[]> {
    const [groups, occupancy] = await Promise.all([
      this.groups.findAll(filters),
      this.movements.occupancy('group'),
    ]);
    return groups.map((group) => ({
      group,
      occupancy: occupancy.get(group.getId()) ?? EMPTY_OCCUPANCY,
    }));
  }

  async get(id: string): Promise<AnimalGroup> {
    const group = await this.groups.findById(id);
    if (!group) throw new NotFoundException('Lote no encontrado');
    return group;
  }

  /** Detalle con los animales que están hoy en el lote. */
  async detail(
    id: string,
  ): Promise<GroupWithOccupancy & { animals: PlacedAnimal[] }> {
    const group = await this.get(id);
    const animals = await this.movements.animalsIn({ groupId: id });
    return { group, occupancy: countOccupancy(animals), animals };
  }

  async create(
    actorId: string,
    dto: CreateAnimalGroupDto,
  ): Promise<AnimalGroup> {
    await this.assertNameFree(dto.name);
    const today = toDateOnly(new Date());
    const group = AnimalGroup.create(
      { ...dto, openedOn: dto.openedOn ?? today },
      today,
      actorId,
    );
    await this.groups.save(group);
    return group;
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateAnimalGroupDto,
  ): Promise<AnimalGroup> {
    const group = await this.get(id);
    if (
      group.isOpen() &&
      dto.name !== undefined &&
      dto.name.trim().toLowerCase() !== group.getName().toLowerCase()
    ) {
      await this.assertNameFree(dto.name, id);
    }
    const usage = await this.groups.usage(id);
    group.update(dto, toDateOnly(new Date()), usage.firstEntryOn);
    group.markUpdatedBy(actorId);
    await this.groups.save(group);
    return group;
  }

  /** Cierra el lote. Debe estar vacío: primero se mueven sus animales. */
  async close(
    actorId: string,
    id: string,
    dto: CloseAnimalGroupDto,
  ): Promise<AnimalGroup> {
    const group = await this.get(id);
    const present = await this.movements.animalIdsIn({ groupId: id });
    if (present.length > 0) {
      throw new ConflictException(
        `El lote todavía tiene ${present.length} ${present.length === 1 ? 'animal' : 'animales'}: muévalos o sáquelos del lote antes de cerrarlo`,
      );
    }
    const today = toDateOnly(new Date());
    const usage = await this.groups.usage(id);
    group.close(dto.date ?? today, today, usage.lastExitOn);
    group.markUpdatedBy(actorId);
    await this.groups.save(group);
    return group;
  }

  async reopen(actorId: string, id: string): Promise<AnimalGroup> {
    const group = await this.get(id);
    if (!group.isOpen()) await this.assertNameFree(group.getName(), id);
    group.reopen();
    group.markUpdatedBy(actorId);
    await this.groups.save(group);
    return group;
  }

  /** Solo se elimina si nunca tuvo animales; si no, se cierra. */
  async remove(actorId: string, id: string): Promise<void> {
    const group = await this.get(id);
    const usage = await this.groups.usage(id);
    if (usage.movements > 0) {
      throw new ConflictException(
        `El lote "${group.getName()}" tiene historial de movimientos y no se puede eliminar: ciérrelo`,
      );
    }
    await this.groups.softDelete(id, actorId);
  }

  private async assertNameFree(name: string, exceptId?: string) {
    const existing = await this.groups.findOpenByName(name.trim());
    if (existing && existing.getId() !== exceptId) {
      throw new ConflictException(
        `Ya hay un lote abierto con el nombre "${existing.getName()}"`,
      );
    }
  }
}
