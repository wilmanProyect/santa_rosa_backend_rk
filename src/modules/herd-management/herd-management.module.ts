import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LocationOrmEntity } from './infrastructure/persistence/entities/location.orm-entity';
import { AnimalGroupOrmEntity } from './infrastructure/persistence/entities/animal-group.orm-entity';
import { AnimalMovementOrmEntity } from './infrastructure/persistence/entities/animal-movement.orm-entity';
import {
  ANIMAL_GROUP_REPOSITORY,
  LOCATION_REPOSITORY,
  MOVEMENT_REPOSITORY,
} from './domain/repositories/herd.repository.interface';
import { LocationTypeormRepository } from './infrastructure/persistence/location.typeorm.repository';
import { AnimalGroupTypeormRepository } from './infrastructure/persistence/animal-group.typeorm.repository';
import { MovementTypeormRepository } from './infrastructure/persistence/movement.typeorm.repository';
import { LocationsService } from './application/locations.service';
import { AnimalGroupsService } from './application/animal-groups.service';
import { MovementsService } from './application/movements.service';
import { LocationController } from './infrastructure/controllers/location.controller';
import { AnimalGroupController } from './infrastructure/controllers/animal-group.controller';
import { MovementController } from './infrastructure/controllers/movement.controller';

/**
 * Ubicaciones (corrales), lotes de manejo y movimientos de los animales.
 * Las salidas del animal y los partos actualizan los movimientos desde los
 * módulos de animales y reproducción (ver animal-placement.ts).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      LocationOrmEntity,
      AnimalGroupOrmEntity,
      AnimalMovementOrmEntity,
    ]),
  ],
  controllers: [LocationController, AnimalGroupController, MovementController],
  providers: [
    { provide: LOCATION_REPOSITORY, useClass: LocationTypeormRepository },
    {
      provide: ANIMAL_GROUP_REPOSITORY,
      useClass: AnimalGroupTypeormRepository,
    },
    { provide: MOVEMENT_REPOSITORY, useClass: MovementTypeormRepository },
    LocationsService,
    AnimalGroupsService,
    MovementsService,
  ],
  exports: [MovementsService],
})
export class HerdManagementModule {}
