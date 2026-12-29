import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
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
/** Animales que se pueden agregar o sacar del corral al registrar un consumo. */
export const PEN_MAX_RECONCILE = 1000;
/** Filas de la tabla de factores de consumo por edad. */
export const AGE_FACTORS_MAX_ROWS = 60;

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
      'Animales que comieron. Sin el campo, los que el sistema cuenta en el corral en esa fecha (más los agregados, menos los sacados). Si no coincide, hay que indicar cuáles faltan (addAnimalIds) o cuáles ya no están (removeAnimalIds).',
  })
  @IsInt()
  @Min(1)
  @Max(PEN_MAX_ANIMALS)
  @IsOptional()
  animalCount?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Animales que estaban en el corral y el sistema no tenía ahí: se mueven al corral en la fecha del consumo (si estaban en otro, se cierra esa estadía).',
  })
  @IsArray()
  @ArrayMaxSize(PEN_MAX_RECONCILE)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  @IsOptional()
  addAnimalIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Animales que el sistema tenía en el corral y ya no están: salen del corral en la fecha del consumo.',
  })
  @IsArray()
  @ArrayMaxSize(PEN_MAX_RECONCILE)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  @IsOptional()
  removeAnimalIds?: string[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Adónde van los animales de removeAnimalIds. null u omitido: quedan sin corral.',
  })
  @IsUUID()
  @IsOptional()
  removedToLocationId?: string | null;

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

/**
 * Solo las observaciones: los animales se corrigen con sus movimientos (el
 * reparto se rehace solo).
 */
export class UpdatePenConsumptionDto {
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

export class AgeFactorRowDto {
  @ApiProperty({
    example: 35,
    description: 'Desde este día de vida (0 = nacimiento)',
  })
  @IsInt()
  @Min(0)
  @Max(3650)
  fromDay: number;

  @ApiProperty({
    example: 0.163,
    description: 'Consumo respecto de un adulto (adulto = 1)',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(5)
  factor: number;

  @ApiPropertyOptional({ nullable: true, example: 'Semana 6' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  note?: string | null;
}

export class ReplaceAgeFactorsDto {
  @ApiProperty({
    type: [AgeFactorRowDto],
    description: 'La tabla completa. Tiene que empezar en el día 0.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(AGE_FACTORS_MAX_ROWS)
  @ValidateNested({ each: true })
  @Type(() => AgeFactorRowDto)
  rows: AgeFactorRowDto[];
}
