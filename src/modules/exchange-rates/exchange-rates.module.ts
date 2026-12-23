import { Module } from '@nestjs/common';
import { ExchangeRatesService } from './application/exchange-rates.service';
import { ExchangeRateController } from './infrastructure/exchange-rate.controller';
import { ExchangeRateRepository } from './infrastructure/exchange-rate.repository';
import { ExchangeRateScheduler } from './infrastructure/exchange-rate-scheduler';
import { OfficialRateClient } from './infrastructure/official-rate.client';

/** Tipo de cambio diario del dólar, común a todo el sistema (oficial del BCB o a mano). */
@Module({
  controllers: [ExchangeRateController],
  providers: [
    ExchangeRateRepository,
    ExchangeRatesService,
    OfficialRateClient,
    ExchangeRateScheduler,
  ],
  exports: [ExchangeRatesService, ExchangeRateScheduler],
})
export class ExchangeRatesModule {}
