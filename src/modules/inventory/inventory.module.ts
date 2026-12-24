import { Module } from '@nestjs/common';
import { ExchangeRatesModule } from '@modules/exchange-rates/exchange-rates.module';
import { StorageModule } from '@shared/infrastructure/storage/storage.module';
import { InventoryService } from './application/inventory.service';
import { InventoryController } from './infrastructure/inventory.controller';
import { InventoryRepository } from './infrastructure/inventory.repository';

/** Inventario de alimentos, medicamentos, herramientas y equipos, con su costo. */
@Module({
  imports: [ExchangeRatesModule, StorageModule],
  controllers: [InventoryController],
  providers: [InventoryRepository, InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
