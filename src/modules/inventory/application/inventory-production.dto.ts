import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { PRODUCTION_MAX_LINES } from '../domain/inventory-rules';
import { MAX_QUANTITY } from './inventory.dto';

export class ProductionLineDto {
  @ApiProperty({ description: 'Insumo (artículo consumible del inventario)' })
  @IsUUID()
  itemId: string;

  @ApiProperty({ example: 60, description: 'En la unidad del insumo' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  quantity: number;
}

export class CreateRecipeDto {
  @ApiProperty({
    description: 'Lo que se elabora (p. ej. el artículo «Balanceado engorde»)',
  })
  @IsUUID()
  outputItemId: string;

  @ApiProperty({ example: 'Balanceado engorde 16 %' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({
    example: 100,
    description:
      'Cantidad que da la fórmula, en la unidad del producto elaborado',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  baseQuantity: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiProperty({
    type: [ProductionLineDto],
    description: 'Cuánto de cada insumo lleva para la cantidad base',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCTION_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ProductionLineDto)
  lines: ProductionLineDto[];
}

export class UpdateRecipeDto extends PartialType(CreateRecipeDto) {
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class ListRecipesQueryDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  outputItemId?: string;

  @ApiPropertyOptional({
    enum: ['ACTIVE', 'INACTIVE', 'ALL'],
    default: 'ACTIVE',
  })
  @IsIn(['ACTIVE', 'INACTIVE', 'ALL'])
  @IsOptional()
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
}

export class CreateProductionDto {
  @ApiPropertyOptional({ description: 'Fórmula usada (como referencia)' })
  @IsUUID()
  @IsOptional()
  recipeId?: string;

  @ApiProperty({ description: 'Lo que se elaboró' })
  @IsUUID()
  outputItemId: string;

  @ApiProperty({ example: '2026-12-28' })
  @IsDateString({ strict: true })
  date: string;

  @ApiPropertyOptional({
    description: 'Lo que se quiso elaborar (con la fórmula escalada)',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  @IsOptional()
  plannedQuantity?: number;

  @ApiProperty({
    example: 98,
    description:
      'Lo que se obtuvo (pesado), en la unidad del producto elaborado',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  producedQuantity: number;

  @ApiPropertyOptional({ description: 'Vencimiento de lo elaborado' })
  @IsDateString({ strict: true })
  @IsOptional()
  expiresOn?: string;

  @ApiPropertyOptional({ description: 'N.º de lote de lo elaborado' })
  @IsString()
  @MaxLength(60)
  @IsOptional()
  batchNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  @ApiProperty({
    type: [ProductionLineDto],
    description: 'Insumos que se usaron',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCTION_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ProductionLineDto)
  lines: ProductionLineDto[];
}

export class UpdateProductionDto {
  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class ListProductionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  outputItemId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  recipeId?: string;

  @ApiPropertyOptional({ description: 'Elaboraciones que usaron este insumo' })
  @IsUUID()
  @IsOptional()
  inputItemId?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}
