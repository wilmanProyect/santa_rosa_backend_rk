import { Module } from '@nestjs/common';
import { ExchangeRatesService } from './application/exchange-rates.service';
import { ExchangeRateController } from './infrastructure/exchange-rate.controller';
import { ExchangeRateRepository } from './infrastructure/exchange-rate.repository';

/** Tipo de cambio diario del dólar, común a todo el sistema. */
@Module({
  controllers: [ExchangeRateController],
  providers: [ExchangeRateRepository, ExchangeRatesService],
  exports: [ExchangeRatesService],
})
export class ExchangeRatesModule {}
