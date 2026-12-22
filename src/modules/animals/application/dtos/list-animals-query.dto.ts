import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import {
  AnimalStatus,
  GeneticCategory,
  Sex,
  Species,
} from '../../domain/enums/animal.enums';
import { AgeStage } from '../../domain/animal-age';

export class ListAnimalsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Busca en arete, nombre, registro ABSID y registro externo',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'false: animales de la cabaña. true: animales externos.',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  isExternal?: boolean;

  @ApiPropertyOptional({ enum: Species })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;

  @ApiPropertyOptional({ enum: Sex })
  @IsEnum(Sex)
  @IsOptional()
  sex?: Sex;

  @ApiPropertyOptional({
    enum: AnimalStatus,
    description: 'ALIVE = inventario actual',
  })
  @IsEnum(AnimalStatus)
  @IsOptional()
  status?: AnimalStatus;

  @ApiPropertyOptional({ enum: GeneticCategory })
  @IsEnum(GeneticCategory)
  @IsOptional()
  geneticCategory?: GeneticCategory;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  breedId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  colorId?: string;

  @ApiPropertyOptional({
    description: 'Crías de este animal (como madre o padre)',
  })
  @IsUUID()
  @IsOptional()
  parentId?: string;

  @ApiPropertyOptional({
    description: 'true: solo los casos especiales (arete o ABSID repetido)',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  identifierException?: boolean;

  @ApiPropertyOptional({
    description: 'Animales que hoy están en esta ubicación (corral)',
  })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({
    description: 'Animales que hoy están en este lote de manejo',
  })
  @IsUUID()
  @IsOptional()
  groupId?: string;

  @ApiPropertyOptional({
    description:
      'true: solo animales sin ubicación ni lote (para ubicarlos por primera vez)',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  unplaced?: boolean;

  @ApiPropertyOptional({
    enum: AgeStage,
    description:
      'Etapa por edad: a hoy si está en la cabaña, a la fecha de salida si salió',
  })
  @IsEnum(AgeStage)
  @IsOptional()
  ageStage?: AgeStage;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 600,
    description: 'Edad mínima en meses cumplidos (incluida)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(600)
  @IsOptional()
  minAgeMonths?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 600,
    description:
      'Edad máxima en meses cumplidos (incluida: 12 abarca hasta el día antes de cumplir 13)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(600)
  @IsOptional()
  maxAgeMonths?: number;
}
