import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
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
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { Currency } from '@modules/exchange-rates/domain/currency';
import { ProductCategory } from '@modules/veterinary/domain/enums/veterinary.enums';
import { UpdateVeterinaryProductDto } from '@modules/veterinary/application/dtos/update-veterinary-product.dto';
import {
  AssetCondition,
  InventoryCategory,
  InventoryUnit,
  MovementType,
  PRODUCED,
  PURCHASE,
  PURCHASE_UNITS,
  type PurchaseUnit,
  REVIEW_INTERVAL_MAX,
  VetSupplyType,
} from '../domain/inventory.enums';

/** Tope de cantidades y precios: ataja errores de tipeo. */
export const MAX_QUANTITY = 10_000_000;
export const MAX_TOTAL_PRICE = 100_000_000;

/**
 * Datos del medicamento, que se guardan en su producto del catálogo
 * veterinario. El nombre del producto es el del artículo. Solo cambian los
 * campos enviados; los anulables aceptan null para vaciarlos.
 */
export class InventoryMedicineDto extends OmitType(UpdateVeterinaryProductDto, [
  'name',
  'isActive',
] as const) {}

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
    example: 'Esquila de ovinos',
    description:
      'Para qué se utiliza. Solo herramientas, equipos e insumos veterinarios no consumibles',
  })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  purpose?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 6,
    description:
      'Cada cuántos meses se revisa el estado (1 a 60). Solo herramientas, equipos e insumos veterinarios no consumibles; al crearlos, 6 si falta. null: sin revisión periódica',
  })
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(REVIEW_INTERVAL_MAX)
  @IsOptional()
  reviewIntervalMonths?: number | null;

  @ApiPropertyOptional({
    enum: VetSupplyType,
    nullable: true,
    description: 'Solo y obligatorio en insumos veterinarios',
  })
  @ValidateIf((_, v) => v !== null)
  @IsEnum(VetSupplyType)
  @IsOptional()
  supplyType?: VetSupplyType | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Solo medicamentos: producto del catálogo veterinario ya existente al que se enlaza. Sin él, `medicine` crea uno nuevo',
  })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  @IsOptional()
  veterinaryProductId?: string | null;

  @ApiPropertyOptional({
    type: InventoryMedicineDto,
    description:
      'Solo medicamentos: tipo, categoría, principio activo, retiro... Se guardan en el producto del catálogo veterinario (lo crea si no está enlazado)',
  })
  @ValidateNested()
  @Type(() => InventoryMedicineDto)
  @IsOptional()
  medicine?: InventoryMedicineDto;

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

  @ApiPropertyOptional({ enum: VetSupplyType })
  @IsEnum(VetSupplyType)
  @IsOptional()
  supplyType?: VetSupplyType;

  @ApiPropertyOptional({
    enum: ProductCategory,
    description:
      'Medicamentos de esa categoría (desparasitantes, vitaminas...)',
  })
  @IsEnum(ProductCategory)
  @IsOptional()
  productCategory?: ProductCategory;

  @ApiPropertyOptional({
    enum: AssetCondition,
    description:
      'Herramientas y equipos con unidades (con saldo) en ese estado',
  })
  @IsEnum(AssetCondition)
  @IsOptional()
  condition?: AssetCondition;

  @ApiPropertyOptional({
    description:
      'Nombre, descripción, uso, responsable, n.º de serie o principio activo',
  })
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
    enum: ['LOW_STOCK', 'EXPIRING', 'EXPIRED', 'REVIEW_DUE'],
    description:
      'LOW_STOCK: en el mínimo o debajo. EXPIRING: con un lote que vence en 30 días. EXPIRED: con saldo vencido. REVIEW_DUE: herramientas y equipos con la revisión vencida o en los próximos 15 días.',
  })
  @IsIn(['LOW_STOCK', 'EXPIRING', 'EXPIRED', 'REVIEW_DUE'])
  @IsOptional()
  alert?: 'LOW_STOCK' | 'EXPIRING' | 'EXPIRED' | 'REVIEW_DUE';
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

  @ApiPropertyOptional({
    enum: AssetCondition,
    nullable: true,
    description:
      'Estado. Obligatorio en herramientas, equipos e insumos veterinarios no consumibles (si falta al registrar, NEW); no se admite en lo que se consume',
  })
  @ValidateIf((_, v) => v !== null)
  @IsEnum(AssetCondition)
  @IsOptional()
  condition?: AssetCondition | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Juan Pérez',
    description:
      'Quién la tiene a cargo. Solo herramientas, equipos e insumos veterinarios no consumibles',
  })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  responsible?: string | null;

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

/**
 * Estado y responsable de un ingreso de herramientas o equipos, sin tocar la
 * compra (no exige permisos de compra ni de costos).
 */
export class UpdateBatchCustodyDto {
  @ApiPropertyOptional({ enum: AssetCondition })
  @IsEnum(AssetCondition)
  @IsOptional()
  condition?: AssetCondition;

  @ApiPropertyOptional({ nullable: true, description: 'null lo quita' })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  responsible?: string | null;
}

/** Revisión del estado de un ingreso de herramientas o equipos. */
export class CreateInventoryReviewDto {
  @ApiProperty({ example: '2026-12-28' })
  @IsDateString({ strict: true })
  reviewedOn: string;

  @ApiProperty({ enum: AssetCondition, description: 'Estado que se encontró' })
  @IsEnum(AssetCondition)
  condition: AssetCondition;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Quién la tiene a cargo. Sin el campo se conserva; null lo quita',
  })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  responsible?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Observaciones' })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    description:
      'Foto tomada en la revisión: id devuelto por POST /inventory/items/:id/photos',
  })
  @IsUUID()
  @IsOptional()
  photoId?: string;
}

export class UpdateItemPhotoDto {
  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  description?: string | null;
}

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

  @ApiPropertyOptional({
    enum: [PURCHASE, PRODUCED, ...Object.values(MovementType)],
  })
  @IsIn([PURCHASE, PRODUCED, ...Object.values(MovementType)])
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

/** Bienes por pago en especie: tope por pago. */
export const MAX_PAYMENT_GOODS = 30;

/**
 * Un bien recibido como pago de una venta: un artículo del inventario
 * (`itemId`) o uno nuevo (`item`), que se crea al registrar el pago. Entra al
 * inventario como una compra al valor acordado, con el cliente como proveedor.
 */
export class PaymentGoodDto extends OmitType(CreateBatchDto, [
  'receivedOn',
  'totalPrice',
  'currency',
  'supplier',
  'documentNumber',
  'proofId',
] as const) {
  @ApiPropertyOptional({
    description: 'Artículo del inventario. Sin él, `item` crea uno nuevo',
  })
  @IsUUID()
  @IsOptional()
  itemId?: string;

  @ApiPropertyOptional({
    type: CreateInventoryItemDto,
    description:
      'Artículo nuevo (rubro, nombre, unidad...). Solo si no se indica `itemId`',
  })
  @ValidateNested()
  @Type(() => CreateInventoryItemDto)
  @IsOptional()
  item?: CreateInventoryItemDto;

  @ApiProperty({
    example: 3000,
    description:
      'Valor acordado del bien, en la moneda del pago. Es su costo en el inventario',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_TOTAL_PRICE)
  value: number;
}
