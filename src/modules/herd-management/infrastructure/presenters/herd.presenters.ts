import { Location } from '../../domain/models/location.model';
import { AnimalGroup } from '../../domain/models/animal-group.model';
import {
  MovementView,
  Occupancy,
  PlacedAnimal,
} from '../../domain/repositories/herd.repository.interface';

const occupancyRate = (animals: number, capacity: number | null) =>
  capacity ? Math.round((animals / capacity) * 1000) / 10 : null;

export class HerdPresenter {
  static location(location: Location, occupancy: Occupancy) {
    const audit = location.getAudit();
    const capacity = location.getCapacity();
    return {
      id: location.getId(),
      name: location.getName(),
      type: location.getType(),
      purpose: location.getPurpose(),
      capacity,
      description: location.getDescription(),
      isActive: location.getIsActive(),
      occupancy: {
        ...occupancy,
        /** % de la capacidad ocupado; null sin capacidad definida. */
        rate: occupancyRate(occupancy.animals, capacity),
      },
      createdAt: audit.createdAt,
      createdBy: audit.createdBy,
      updatedAt: audit.updatedAt,
      updatedBy: audit.updatedBy,
    };
  }

  static group(group: AnimalGroup, occupancy: Occupancy) {
    const audit = group.getAudit();
    return {
      id: group.getId(),
      name: group.getName(),
      purpose: group.getPurpose(),
      description: group.getDescription(),
      openedOn: group.getOpenedOn(),
      closedOn: group.getClosedOn(),
      status: group.getStatus(),
      occupancy,
      createdAt: audit.createdAt,
      createdBy: audit.createdBy,
      updatedAt: audit.updatedAt,
      updatedBy: audit.updatedBy,
    };
  }

  static placedAnimal(animal: PlacedAnimal) {
    return animal;
  }

  static movement(movement: MovementView) {
    return movement;
  }
}
