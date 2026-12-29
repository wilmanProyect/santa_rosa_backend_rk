import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min, ValidateIf } from 'class-validator';

export class SetPurchaseCostDto {
  @ApiProperty({
    nullable: true,
    example: 1800,
    description: 'En bolivianos; null lo quita',
  })
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999)
  purchaseCost: number | null;
}
