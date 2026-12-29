import { Module } from '@nestjs/common';
import { ExchangeRatesModule } from '@modules/exchange-rates/exchange-rates.module';
import { StorageModule } from '@shared/infrastructure/storage/storage.module';
import { ImagesModule } from '@shared/infrastructure/images/images.module';
import { VeterinaryModule } from '@modules/veterinary/veterinary.module';
import { HerdManagementModule } from '@modules/herd-management/herd-management.module';
import { InventoryService } from './application/inventory.service';
import { AnimalCostsService } from './application/animal-costs.service';
import { AnimalCostsController } from './infrastructure/animal-costs.controller';
import { AnimalCostsRepository } from './infrastructure/animal-costs.repository';
import { InventoryHealthService } from './application/inventory-health.service';
import { InventoryPhotosService } from './application/inventory-photos.service';
import { InventoryPenService } from './application/inventory-pen.service';
import { InventoryProductionService } from './application/inventory-production.service';
import { InventoryProductionController } from './infrastructure/inventory-production.controller';
import { InventoryProductionRepository } from './infrastructure/inventory-production.repository';
import { InventoryPenController } from './infrastructure/inventory-pen.controller';
import { InventoryPenRepository } from './infrastructure/inventory-pen.repository';
import { InventoryPhotosRepository } from './infrastructure/inventory-photos.repository';
import { InventoryController } from './infrastructure/inventory.controller';
import { InventoryRepository } from './infrastructure/inventory.repository';

/**
 * Inventario de alimentos, medicamentos veterinarios, insumos veterinarios,
 * herramientas y equipos, con su costo. Los datos de cada medicamento viven
 * en su producto del catálogo veterinario. El consumo por corral agrupa
 * consumos de varios productos para sacar el costo por animal. La elaboración
 * mezcla insumos del stock con una fórmula y da de alta lo obtenido.
 */
@Module({
  imports: [
    ExchangeRatesModule,
    StorageModule,
    ImagesModule,
    VeterinaryModule,
    HerdManagementModule,
  ],
  controllers: [
    AnimalCostsController,
    InventoryController,
    InventoryPenController,
    InventoryProductionController,
  ],
  providers: [
    AnimalCostsRepository,
    AnimalCostsService,
    InventoryHealthService,
    InventoryRepository,
    InventoryPenRepository,
    InventoryPenService,
    InventoryPhotosRepository,
    InventoryPhotosService,
    InventoryProductionRepository,
    InventoryProductionService,
    InventoryService,
  ],
  exports: [InventoryService, InventoryHealthService],
})
export class InventoryModule {}
