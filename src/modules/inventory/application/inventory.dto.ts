import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  InventoryCategory,
  InventoryUnit,
  MovementType,
  PURCHASE,
  PURCHASE_UNITS,
  type PurchaseUnit,
} from '../domain/inventory.enums';

/** Tope de cantidades y precios: ataja errores de tipeo. */
export const MAX_QUANTITY = 10_000_000;
export const MAX_TOTAL_PRICE = 100_000_000;

export class CreateInventoryItemDto {
  @ApiProperty({ enum: InventoryCategory })
  @IsEnum(InventoryCategory)
  category: InventoryCategory;

  @ApiProperty({ example: 'Balanceado ovino 18 %' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @ApiProperty({ enum: InventoryUnit })
  @IsEnum(InventoryUnit)
  unit: InventoryUnit;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Marca, modelo, presentación',
  })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  description?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Solo medicamentos: producto del catálogo veterinario',
  })
  @IsUUID()
  @IsOptional()
  veterinaryProductId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Stock mínimo: en él o por debajo se avisa',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_QUANTITY)
  @IsOptional()
  minStock?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateInventoryItemDto extends PartialType(
  CreateInventoryItemDto,
) {}

export class ListInventoryItemsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: InventoryCategory })
  @IsEnum(InventoryCategory)
  @IsOptional()
  category?: InventoryCategory;

  @ApiPropertyOptional({ description: 'Nombre o descripción' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    enum: ['ACTIVE', 'INACTIVE', 'ALL'],
    default: 'ACTIVE',
  })
  @IsIn(['ACTIVE', 'INACTIVE', 'ALL'])
  @IsOptional()
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';

  @ApiPropertyOptional({
    enum: ['LOW_STOCK', 'EXPIRING', 'EXPIRED'],
    description:
      'LOW_STOCK: en el mínimo o debajo. EXPIRING: con un lote que vence en 30 días. EXPIRED: con saldo vencido.',
  })
  @IsIn(['LOW_STOCK', 'EXPIRING', 'EXPIRED'])
  @IsOptional()
  alert?: 'LOW_STOCK' | 'EXPIRING' | 'EXPIRED';
}

export class CreateBatchDto {
  @ApiProperty({
    example: '2026-12-20',
    description: 'Fecha de compra o ingreso',
  })
  @IsDateString({ strict: true })
  receivedOn: string;

  @ApiProperty({
    example: 2,
    description: 'Cantidad comprada, en la medida de compra',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  purchaseQuantity: number;

  @ApiPropertyOptional({
    enum: PURCHASE_UNITS,
    description:
      'Medida de compra; por defecto, la unidad del artículo. Un artículo en kg (todos los alimentos) se compra también en G, QUINTAL (46 kg), ARROBA (11,5 kg), POUND (0,46 kg), TON (1000 kg), BAG o BALE (con kgPerUnit). Se convierte a la unidad del artículo.',
  })
  @IsIn(PURCHASE_UNITS)
  @IsOptional()
  purchaseUnit?: PurchaseUnit;

  @ApiPropertyOptional({
    nullable: true,
    example: 40,
    description:
      'Kg por bolsa o fardo. Solo al comprar por bolsa o fardo un artículo en kg',
  })
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  @IsOptional()
  kgPerUnit?: number | null;

  @ApiProperty({
    example: 1000,
    description:
      'Monto total pagado, en la moneda de la compra. El costo por unidad se calcula',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_TOTAL_PRICE)
  totalPrice: number;

  @ApiPropertyOptional({
    enum: Currency,
    default: Currency.BOB,
    description: 'En USD se usa el tipo de cambio de la fecha de compra',
  })
  @IsEnum(Currency)
  @IsOptional()
  currency?: Currency;

  @ApiPropertyOptional({
    nullable: true,
    description: 'N.º de lote o de serie',
  })
  @IsString()
  @MaxLength(60)
  @IsOptional()
  batchNumber?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Obligatorio en medicamentos; no se admite en herramientas y equipos',
  })
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @IsOptional()
  expiresOn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  supplier?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'N.º de factura o nota' })
  @IsString()
  @MaxLength(60)
  @IsOptional()
  documentNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Comprobante o recibo (opcional): id devuelto por POST /inventory/purchase-proofs. Al editar, null lo quita',
  })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  @IsOptional()
  proofId?: string | null;
}

export class UpdateBatchDto extends PartialType(CreateBatchDto) {}

export class CreateMovementDto {
  @ApiProperty({ enum: MovementType })
  @IsEnum(MovementType)
  type: MovementType;

  @ApiProperty({ example: 12.5 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(MAX_QUANTITY)
  quantity: number;

  @ApiProperty({ example: '2026-12-22' })
  @IsDateString({ strict: true })
  date: string;

  @ApiPropertyOptional({
    description:
      'Lote. Obligatorio en ajustes a favor y en bajas por vencimiento; si falta, se reparte entre los lotes empezando por el que vence antes.',
  })
  @IsUUID()
  @IsOptional()
  batchId?: string;

  @ApiPropertyOptional({
    description: 'Obligatorio salvo en consumos',
  })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({
    description: 'Solo consumos: dónde se usó (corral, potrero)',
  })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({
    description: 'Solo consumos: para qué lote de manejo',
  })
  @IsUUID()
  @IsOptional()
  groupId?: string;
}

export class ListMovementsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  itemId?: string;

  @ApiPropertyOptional({ enum: InventoryCategory })
  @IsEnum(InventoryCategory)
  @IsOptional()
  category?: InventoryCategory;

  @ApiPropertyOptional({ enum: [PURCHASE, ...Object.values(MovementType)] })
  @IsIn([PURCHASE, ...Object.values(MovementType)])
  @IsOptional()
  type?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional()
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}

export class InventoryCostsQueryDto {
  @ApiProperty({ example: '2026-01-01' })
  @IsDateString({ strict: true })
  from: string;

  @ApiProperty({ example: '2026-12-31' })
  @IsDateString({ strict: true })
  to: string;

  @ApiPropertyOptional({ enum: InventoryCategory })
  @IsEnum(InventoryCategory)
  @IsOptional()
  category?: InventoryCategory;
}
