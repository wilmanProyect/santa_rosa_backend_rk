import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import {
  ILocationRepository,
  LocationFilters,
  PlaceUsage,
} from '../../domain/repositories/herd.repository.interface';
import { Location } from '../../domain/models/location.model';
import { LocationOrmEntity } from './entities/location.orm-entity';
import { LocationMapper } from './herd.mappers';
import { placeUsage } from './place-usage';

@Injectable()
export class LocationTypeormRepository implements ILocationRepository {
  constructor(
    @InjectRepository(LocationOrmEntity)
    private readonly repository: Repository<LocationOrmEntity>,
  ) {}

  async findById(id: string): Promise<Location | null> {
    const entity = await this.repository.findOne({ where: { id } });
    return entity ? LocationMapper.toDomain(entity) : null;
  }

  async findByName(name: string): Promise<Location | null> {
    const entity = await this.repository
      .createQueryBuilder('l')
      .where('LOWER(l.name) = LOWER(:name)', { name })
      .getOne();
    return entity ? LocationMapper.toDomain(entity) : null;
  }

  async findAll(filters: LocationFilters): Promise<Location[]> {
    const where: FindOptionsWhere<LocationOrmEntity> = {};
    if (filters.isActive !== undefined) where.isActive = filters.isActive;
    if (filters.purpose) where.purpose = filters.purpose;
    const entities = await this.repository.find({
      where,
      order: { name: 'ASC' },
    });
    return entities.map((e) => LocationMapper.toDomain(e));
  }

  async save(location: Location): Promise<void> {
    await this.repository.save(LocationMapper.toOrm(location));
  }

  async softDelete(id: string, actorId: string): Promise<void> {
    await this.repository.update({ id }, { updatedBy: actorId });
    await this.repository.softDelete({ id });
  }

  usage(id: string): Promise<PlaceUsage> {
    return placeUsage(this.repository.manager, 'location_id', id);
  }
}
