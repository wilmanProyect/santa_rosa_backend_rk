import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  INDICATORS_TIME_ZONE,
  IndicatorsService,
} from './application/indicators.service';
import { IndicatorsTypeormRepository } from './infrastructure/indicators.typeorm.repository';
import { IndicatorsController } from './infrastructure/indicators.controller';

/**
 * Indicadores productivos (GET /indicators/*): se calculan con los datos ya
 * registrados de animales, pesajes, partos y sanidad. Solo lectura.
 */
@Module({
  controllers: [IndicatorsController],
  providers: [
    IndicatorsTypeormRepository,
    IndicatorsService,
    {
      provide: INDICATORS_TIME_ZONE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<string>('FARM_TIME_ZONE') || 'America/La_Paz',
    },
  ],
})
export class IndicatorsModule {}
