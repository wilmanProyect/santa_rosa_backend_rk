import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  GroupFilters,
  IAnimalGroupRepository,
  PlaceUsage,
} from '../../domain/repositories/herd.repository.interface';
import { AnimalGroup } from '../../domain/models/animal-group.model';
import { GroupStatus } from '../../domain/herd.enums';
import { AnimalGroupOrmEntity } from './entities/animal-group.orm-entity';
import { AnimalGroupMapper } from './herd.mappers';
import { placeUsage } from './place-usage';

@Injectable()
export class AnimalGroupTypeormRepository implements IAnimalGroupRepository {
  constructor(
    @InjectRepository(AnimalGroupOrmEntity)
    private readonly repository: Repository<AnimalGroupOrmEntity>,
  ) {}

  async findById(id: string): Promise<AnimalGroup | null> {
    const entity = await this.repository.findOne({ where: { id } });
    return entity ? AnimalGroupMapper.toDomain(entity) : null;
  }

  async findOpenByName(name: string): Promise<AnimalGroup | null> {
    const entity = await this.repository
      .createQueryBuilder('g')
      .where('LOWER(g.name) = LOWER(:name)', { name })
      .andWhere('g.closedOn IS NULL')
      .getOne();
    return entity ? AnimalGroupMapper.toDomain(entity) : null;
  }

  async findAll(filters: GroupFilters): Promise<AnimalGroup[]> {
    const query = this.repository.createQueryBuilder('g');
    if (filters.status === GroupStatus.OPEN) {
      query.andWhere('g.closedOn IS NULL');
    } else if (filters.status === GroupStatus.CLOSED) {
      query.andWhere('g.closedOn IS NOT NULL');
    }
    if (filters.purpose) {
      query.andWhere('g.purpose = :purpose', { purpose: filters.purpose });
    }
    const entities = await query
      .orderBy('g.closedOn', 'DESC', 'NULLS FIRST')
      .addOrderBy('g.name', 'ASC')
      .getMany();
    return entities.map((e) => AnimalGroupMapper.toDomain(e));
  }

  async save(group: AnimalGroup): Promise<void> {
    await this.repository.save(AnimalGroupMapper.toOrm(group));
  }

  async softDelete(id: string, actorId: string): Promise<void> {
    await this.repository.update({ id }, { updatedBy: actorId });
    await this.repository.softDelete({ id });
  }

  usage(id: string): Promise<PlaceUsage> {
    return placeUsage(this.repository.manager, 'group_id', id);
  }
}
