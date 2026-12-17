import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Sex } from '@modules/animals/domain/enums/animal.enums';
import { Location } from '../domain/models/location.model';
import {
  LOCATION_REPOSITORY,
  MOVEMENT_REPOSITORY,
} from '../domain/repositories/herd.repository.interface';
import type {
  ILocationRepository,
  IMovementRepository,
  LocationFilters,
  Occupancy,
  PlacedAnimal,
} from '../domain/repositories/herd.repository.interface';
import { CreateLocationDto, UpdateLocationDto } from './dtos/location.dto';

export const EMPTY_OCCUPANCY: Occupancy = { animals: 0, males: 0, females: 0 };

export interface LocationWithOccupancy {
  location: Location;
  occupancy: Occupancy;
}

@Injectable()
export class LocationsService {
  constructor(
    @Inject(LOCATION_REPOSITORY)
    private readonly locations: ILocationRepository,
    @Inject(MOVEMENT_REPOSITORY)
    private readonly movements: IMovementRepository,
  ) {}

  async list(filters: LocationFilters): Promise<LocationWithOccupancy[]> {
    const [locations, occupancy] = await Promise.all([
      this.locations.findAll(filters),
      this.movements.occupancy('location'),
    ]);
    return locations.map((location) => ({
      location,
      occupancy: occupancy.get(location.getId()) ?? EMPTY_OCCUPANCY,
    }));
  }

  async get(id: string): Promise<Location> {
    const location = await this.locations.findById(id);
    if (!location) throw new NotFoundException('Ubicación no encontrada');
    return location;
  }

  /** Detalle con los animales que están hoy en la ubicación. */
  async detail(
    id: string,
  ): Promise<LocationWithOccupancy & { animals: PlacedAnimal[] }> {
    const location = await this.get(id);
    const animals = await this.movements.animalsIn({ locationId: id });
    return { location, occupancy: countOccupancy(animals), animals };
  }

  async create(actorId: string, dto: CreateLocationDto): Promise<Location> {
    await this.assertNameFree(dto.name);
    const location = Location.create(dto, actorId);
    await this.locations.save(location);
    return location;
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateLocationDto,
  ): Promise<Location> {
    const location = await this.get(id);
    if (
      dto.name !== undefined &&
      dto.name.trim().toLowerCase() !== location.getName().toLowerCase()
    ) {
      await this.assertNameFree(dto.name, id);
    }
    const { isActive, ...changes } = dto;
    location.update(changes);
    if (isActive === false && location.getIsActive()) {
      const present = await this.movements.animalIdsIn({ locationId: id });
      if (present.length > 0) {
        throw new ConflictException(
          `${location.getName()} todavía tiene ${present.length} ${present.length === 1 ? 'animal' : 'animales'}: muévalos antes de desactivarla`,
        );
      }
      location.deactivate();
    } else if (isActive === true) {
      location.activate();
    }
    location.markUpdatedBy(actorId);
    await this.locations.save(location);
    return location;
  }

  /** Solo se elimina si nunca se usó; si tiene historial, se desactiva. */
  async remove(actorId: string, id: string): Promise<void> {
    const location = await this.get(id);
    const usage = await this.locations.usage(id);
    if (usage.movements > 0) {
      throw new ConflictException(
        `${location.getName()} tiene historial de movimientos y no se puede eliminar: desactívela`,
      );
    }
    await this.locations.softDelete(id, actorId);
  }

  private async assertNameFree(name: string, exceptId?: string) {
    const existing = await this.locations.findByName(name.trim());
    if (existing && existing.getId() !== exceptId) {
      throw new ConflictException(
        `Ya existe una ubicación con el nombre "${existing.getName()}"`,
      );
    }
  }
}

export function countOccupancy(animals: PlacedAnimal[]): Occupancy {
  return {
    animals: animals.length,
    males: animals.filter((a) => a.sex === Sex.MALE).length,
    females: animals.filter((a) => a.sex === Sex.FEMALE).length,
  };
}
