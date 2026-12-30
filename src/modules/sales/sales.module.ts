import { Module } from '@nestjs/common';
import { ImagesModule } from '@shared/infrastructure/images/images.module';
import { StorageModule } from '@shared/infrastructure/storage/storage.module';
import { AnimalsModule } from '@modules/animals/animals.module';
import { ExchangeRatesModule } from '@modules/exchange-rates/exchange-rates.module';
import { InventoryModule } from '@modules/inventory/inventory.module';
import { CustomersService } from './application/customers.service';
import { OffersService } from './application/offers.service';
import { SalesService } from './application/sales.service';
import { CustomerRepository } from './infrastructure/persistence/customer.repository';
import { OfferRepository } from './infrastructure/persistence/offer.repository';
import { SaleRepository } from './infrastructure/persistence/sale.repository';
import { SalesPdfRenderer } from './infrastructure/pdf/sales-pdf.renderer';
import {
  CustomerController,
  SellerController,
} from './infrastructure/controllers/customer.controller';
import {
  OfferController,
  ReservationController,
} from './infrastructure/controllers/offer.controller';
import { SaleController } from './infrastructure/controllers/sale.controller';

/**
 * Comercialización de reproductores: clientes, vendedores, animales en oferta,
 * reservas, ventas con sus pagos y comisiones, y sus documentos en PDF.
 *
 * La venta cambia el estado de los animales con las reglas del módulo de
 * animales; cuando un animal sale por otro motivo, es ese módulo el que cierra
 * su oferta y su reserva (ver animal-sale.sync.ts).
 */
@Module({
  imports: [
    AnimalsModule,
    ExchangeRatesModule,
    StorageModule,
    ImagesModule,
    InventoryModule,
  ],
  controllers: [
    CustomerController,
    SellerController,
    OfferController,
    ReservationController,
    SaleController,
  ],
  providers: [
    CustomerRepository,
    OfferRepository,
    SaleRepository,
    SalesPdfRenderer,
    CustomersService,
    OffersService,
    SalesService,
  ],
})
export class SalesModule {}
