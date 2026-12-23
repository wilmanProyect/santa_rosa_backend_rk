import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNumber, Max, Min } from 'class-validator';
import { CommissionType } from '../../domain/sales.enums';
import { MAX_AMOUNT } from '../../domain/sale-rules';

/** Comisión de un animal o de un lote. */
export class CommissionDto {
  @ApiProperty({
    enum: CommissionType,
    description:
      'PERCENT: % del precio del animal (con su parte del descuento). FIXED: monto fijo en Bs por animal.',
  })
  @IsEnum(CommissionType)
  type: CommissionType;

  @ApiProperty({ example: 10, description: '% (0 a 100) o monto en Bs' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  value: number;
}
