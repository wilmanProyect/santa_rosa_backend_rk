import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsPositive,
  Matches,
  Max,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { MAX_RATE } from '../domain/currency';

export class SetExchangeRateDto {
  @ApiProperty({
    example: 9.97,
    description: 'Bolivianos por 1 dólar, hasta 4 decimales',
  })
  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  @Max(MAX_RATE)
  rate: number;
}

export class ExchangeRateDateDto {
  @ApiProperty({ example: '2026-12-21' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha debe tener el formato YYYY-MM-DD',
  })
  @IsDateString({ strict: true })
  date: string;
}

export class ListExchangeRatesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Desde esta fecha (incluida)' })
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({ description: 'Hasta esta fecha (incluida)' })
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}
