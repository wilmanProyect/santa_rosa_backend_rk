import { Module } from '@nestjs/common';
import { AnimalsModule } from '@modules/animals/animals.module';
import { VeterinaryModule } from '@modules/veterinary/veterinary.module';
import { InventoryModule } from '@modules/inventory/inventory.module';
import { NewbornProtocolService } from './application/newborn-protocol.service';
import { NewbornProtocolController } from './infrastructure/newborn-protocol.controller';
import { NewbornProtocolRepository } from './infrastructure/newborn-protocol.repository';

/**
 * Protocolo sanitario de recién nacidos (manejos por edad y destete). Lo
 * aplicado son registros sanitarios; las dosis salen del inventario.
 */
@Module({
  imports: [AnimalsModule, VeterinaryModule, InventoryModule],
  controllers: [NewbornProtocolController],
  providers: [NewbornProtocolRepository, NewbornProtocolService],
  exports: [NewbornProtocolRepository],
})
export class NewbornProtocolModule {}
