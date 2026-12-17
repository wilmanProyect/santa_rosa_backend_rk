import { AuditInfo } from '@shared/domain/audit-info';
import { AuditableOrmEntity } from '@shared/infrastructure/persistence/audit-columns';
import { Location } from '../../domain/models/location.model';
import { AnimalGroup } from '../../domain/models/animal-group.model';
import { LocationOrmEntity } from './entities/location.orm-entity';
import { AnimalGroupOrmEntity } from './entities/animal-group.orm-entity';

const auditOf = (e: AuditableOrmEntity): AuditInfo => ({
  createdAt: e.createdAt,
  createdBy: e.createdBy,
  updatedAt: e.updatedAt,
  updatedBy: e.updatedBy,
});

export class LocationMapper {
  static toDomain(e: LocationOrmEntity): Location {
    return new Location({
      id: e.id,
      name: e.name,
      type: e.type,
      purpose: e.purpose,
      capacity: e.capacity,
      description: e.description,
      isActive: e.isActive,
      audit: auditOf(e),
    });
  }

  static toOrm(location: Location): LocationOrmEntity {
    const audit = location.getAudit();
    const e = new LocationOrmEntity();
    e.id = location.getId();
    e.name = location.getName();
    e.type = location.getType();
    e.purpose = location.getPurpose();
    e.capacity = location.getCapacity();
    e.description = location.getDescription();
    e.isActive = location.getIsActive();
    e.createdBy = audit.createdBy;
    e.updatedBy = audit.updatedBy;
    return e;
  }
}

export class AnimalGroupMapper {
  static toDomain(e: AnimalGroupOrmEntity): AnimalGroup {
    return new AnimalGroup({
      id: e.id,
      name: e.name,
      purpose: e.purpose,
      description: e.description,
      openedOn: e.openedOn,
      closedOn: e.closedOn,
      audit: auditOf(e),
    });
  }

  static toOrm(group: AnimalGroup): AnimalGroupOrmEntity {
    const audit = group.getAudit();
    const e = new AnimalGroupOrmEntity();
    e.id = group.getId();
    e.name = group.getName();
    e.purpose = group.getPurpose();
    e.description = group.getDescription();
    e.openedOn = group.getOpenedOn();
    e.closedOn = group.getClosedOn();
    e.createdBy = audit.createdBy;
    e.updatedBy = audit.updatedBy;
    return e;
  }
}
