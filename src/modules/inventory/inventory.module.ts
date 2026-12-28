import { Module } from '@nestjs/common';
import { ExchangeRatesModule } from '@modules/exchange-rates/exchange-rates.module';
import { StorageModule } from '@shared/infrastructure/storage/storage.module';
import { ImagesModule } from '@shared/infrastructure/images/images.module';
import { VeterinaryModule } from '@modules/veterinary/veterinary.module';
import { InventoryService } from './application/inventory.service';
import { InventoryPhotosService } from './application/inventory-photos.service';
import { InventoryPhotosRepository } from './infrastructure/inventory-photos.repository';
import { InventoryController } from './infrastructure/inventory.controller';
import { InventoryRepository } from './infrastructure/inventory.repository';

/**
 * Inventario de alimentos, medicamentos veterinarios, insumos veterinarios,
 * herramientas y equipos, con su costo. Los datos de cada medicamento viven
 * en su producto del catálogo veterinario.
 */
@Module({
  imports: [ExchangeRatesModule, StorageModule, ImagesModule, VeterinaryModule],
  controllers: [InventoryController],
  providers: [
    InventoryRepository,
    InventoryPhotosRepository,
    InventoryPhotosService,
    InventoryService,
  ],
  exports: [InventoryService],
})
export class InventoryModule {}
