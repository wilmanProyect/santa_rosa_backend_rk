import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import { ANIMAL_REPOSITORY } from '../../../domain/repositories/animal.repository.interface';
import type {
  AnimalFilters,
  IAnimalRepository,
} from '../../../domain/repositories/animal.repository.interface';
import { Animal } from '../../../domain/models/animal.model';

@Injectable()
export class ListAnimalsUseCase {
  constructor(
    @Inject(ANIMAL_REPOSITORY)
    private readonly animalRepository: IAnimalRepository,
  ) {}

  async execute(
    filters: AnimalFilters,
    pagination: PaginationParams,
  ): Promise<Paginated<Animal>> {
    const { minAgeMonths: min, maxAgeMonths: max } = filters;
    if (min !== undefined && max !== undefined && min > max) {
      throw new BadRequestException(
        'La edad mínima no puede ser mayor que la máxima',
      );
    }
    return this.animalRepository.findPaginated(filters, pagination);
  }
}
