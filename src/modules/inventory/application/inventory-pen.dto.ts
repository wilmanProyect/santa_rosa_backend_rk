import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { MAX_QUANTITY } from './inventory.dto';

/** Productos por registro de consumo por corral. */
export const PEN_CONSUMPTION_MAX_LINES = 30;
/** Animales por corral, como tope de lo que se puede escribir. */
export const PEN_MAX_ANIMALS = 100_000;

export class PenConsumptionLineDto {
  @ApiProperty({ description: 'Artículo consumible del inventario' })
  @IsUUID()
  itemId: string;

  @ApiProperty({ example: 25.5, description: 'En la unidad del artículo' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  quantity: number;
}

export class CreatePenConsumptionDto {
  @ApiProperty({ description: 'Corral (ubicación)' })
  @IsUUID()
  locationId: string;

  @ApiProperty({ example: '2026-12-28' })
  @IsDateString({ strict: true })
  date: string;

  @ApiPropertyOptional({
    description:
      'Animales que comieron. Sin el campo, los que el sistema cuenta en el corral en esa fecha.',
  })
  @IsInt()
  @Min(1)
  @Max(PEN_MAX_ANIMALS)
  @IsOptional()
  animalCount?: number;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  @ApiProperty({ type: [PenConsumptionLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PEN_CONSUMPTION_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => PenConsumptionLineDto)
  lines: PenConsumptionLineDto[];
}

export class UpdatePenConsumptionDto {
  @ApiPropertyOptional({ description: 'Corrige los animales que comieron' })
  @IsInt()
  @Min(1)
  @Max(PEN_MAX_ANIMALS)
  @IsOptional()
  animalCount?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class ListPenConsumptionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Registros que incluyen este artículo' })
  @IsUUID()
  @IsOptional()
  itemId?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}

export class PenHeadcountQueryDto {
  @ApiProperty()
  @IsUUID()
  locationId: string;

  @ApiProperty({ example: '2026-12-28' })
  @IsDateString({ strict: true })
  date: string;
}
