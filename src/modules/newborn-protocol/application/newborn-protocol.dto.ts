import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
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
import {
  AdministrationRoute,
  DoseUnit,
} from '@modules/veterinary/domain/enums/veterinary.enums';
import { Species } from '@modules/animals/domain/enums/animal.enums';
import {
  MAX_AGE_DAYS,
  MAX_ITEMS_PER_STEP,
  PROTOCOL_ITEM_TYPES,
  type ProtocolItemType,
} from '../domain/newborn-protocol.rules';

export class ProtocolItemDto {
  @ApiPropertyOptional({
    description: 'Al editar: el producto que ya estaba en el paso',
  })
  @IsUUID()
  @IsOptional()
  id?: string;

  @ApiPropertyOptional({
    description: 'Producto del catálogo veterinario',
    nullable: true,
  })
  @IsUUID()
  @IsOptional()
  productId?: string | null;

  @ApiPropertyOptional({
    example: 'Selenio',
    description: 'Obligatorio sin productId; con productId se toma su nombre',
  })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  productName?: string;

  @ApiProperty({ enum: PROTOCOL_ITEM_TYPES, example: 'MINERALS' })
  @IsIn(PROTOCOL_ITEM_TYPES)
  type: ProtocolItemType;

  @ApiPropertyOptional({ example: 0.25, nullable: true })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10000)
  @IsOptional()
  doseQuantity?: number | null;

  @ApiPropertyOptional({ enum: DoseUnit, nullable: true })
  @IsIn(Object.values(DoseUnit))
  @IsOptional()
  doseUnit?: DoseUnit | null;

  @ApiPropertyOptional({ enum: AdministrationRoute, nullable: true })
  @IsIn(Object.values(AdministrationRoute))
  @IsOptional()
  route?: AdministrationRoute | null;
}

export class CreateProtocolStepDto {
  @ApiProperty({ example: '15 días de nacido' })
  @IsString()
  @MaxLength(80)
  name: string;

  @ApiPropertyOptional({
    example: 'Manejo',
    description: 'Etapa: Manejo, Destete…',
  })
  @IsString()
  @MaxLength(40)
  @IsOptional()
  stage?: string | null;

  @ApiProperty({ example: 15, description: 'Días de nacido en que toca' })
  @IsInt()
  @Min(0)
  @Max(MAX_AGE_DAYS)
  ageDays: number;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiProperty({ type: [ProtocolItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS_PER_STEP)
  @ValidateNested({ each: true })
  @Type(() => ProtocolItemDto)
  items: ProtocolItemDto[];
}

export class UpdateProtocolStepDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(80)
  @IsOptional()
  name?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  stage?: string | null;

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AGE_DAYS)
  @IsOptional()
  ageDays?: number;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [ProtocolItemDto],
    description:
      'Reemplaza los productos: los que traen `id` se actualizan; los que faltan se borran (o se desactivan si ya se aplicaron)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS_PER_STEP)
  @ValidateNested({ each: true })
  @Type(() => ProtocolItemDto)
  @IsOptional()
  items?: ProtocolItemDto[];
}

export class ProtocolSettingsDto {
  @ApiProperty({
    example: '2026-12-29',
    description: 'Se siguen las crías nacidas desde esta fecha',
  })
  @IsDateString({ strict: true })
  trackingFrom: string;
}

export class PendingQueryDto {
  @ApiPropertyOptional({
    enum: ['OVERDUE', 'TODAY', 'UPCOMING', 'ALL'],
    default: 'ALL',
    description: 'ALL: atrasados, de hoy y próximos',
  })
  @IsIn(['OVERDUE', 'TODAY', 'UPCOMING', 'ALL'])
  @IsOptional()
  status?: 'OVERDUE' | 'TODAY' | 'UPCOMING' | 'ALL';

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  stepId?: string;

  @ApiPropertyOptional({ enum: Species })
  @IsIn(Object.values(Species))
  @IsOptional()
  species?: Species;

  @ApiPropertyOptional({ description: 'Ubicación actual (corral)' })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({
    default: 7,
    description: 'Días que cuentan como «próximos»',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  @IsOptional()
  days?: number;
}

export class ApplyItemDto {
  @ApiProperty()
  @IsUUID()
  itemId: string;

  @ApiPropertyOptional({
    default: false,
    description: 'No se aplica: pide `reason`',
  })
  @IsBoolean()
  @IsOptional()
  skip?: boolean;

  @ApiPropertyOptional({
    example: 'Cría débil, se posterga a criterio del veterinario',
  })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional({
    description: 'Otro producto en lugar del del protocolo',
  })
  @IsUUID()
  @IsOptional()
  productId?: string;

  @ApiPropertyOptional({ description: 'Otra dosis' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(10000)
  @IsOptional()
  doseQuantity?: number;

  @ApiPropertyOptional({ enum: DoseUnit })
  @IsIn(Object.values(DoseUnit))
  @IsOptional()
  doseUnit?: DoseUnit;
}

export class ApplyStepDto {
  @ApiProperty()
  @IsUUID()
  stepId: string;

  @ApiProperty({ example: '2026-12-29' })
  @IsDateString({ strict: true })
  appliedAt: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  animalIds: string[];

  @ApiProperty({
    type: [ApplyItemDto],
    description: 'Qué se hace con cada producto del paso',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS_PER_STEP)
  @ValidateNested({ each: true })
  @Type(() => ApplyItemDto)
  items: ApplyItemDto[];

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(150)
  @IsOptional()
  appliedBy?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Descontar las dosis del inventario (si el producto está en él)',
  })
  @IsBoolean()
  @IsOptional()
  deductStock?: boolean;
}
