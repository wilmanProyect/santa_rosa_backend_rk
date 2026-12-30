import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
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
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { Species } from '@modules/animals/domain/enums/animal.enums';
import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  CollectionStatus,
  InstallmentFrequency,
  PaymentMethod,
  SaleChannel,
  SaleStatus,
} from '../../domain/sales.enums';
import { MAX_AMOUNT } from '../../domain/sale-rules';
import { MAX_INSTALLMENTS } from '../../domain/credit-rules';
import {
  MAX_PAYMENT_GOODS,
  PaymentGoodDto,
} from '@modules/inventory/application/inventory.dto';
import { CommissionDto } from './commission.dto';

export class SaleLineDto {
  @ApiProperty()
  @IsUUID()
  animalId: string;

  @ApiPropertyOptional({
    example: 4500,
    description:
      'Precio en la moneda de la venta. Omitido: el de su oferta o, si no está en oferta, el precio del animal, convertido si hace falta.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_AMOUNT)
  @IsOptional()
  price?: number;

  @ApiPropertyOptional({
    type: CommissionDto,
    description:
      'Comisión de este animal. Omitida: la de la venta, la de su oferta o la del vendedor. Exige sales:commissions.',
  })
  @ValidateNested()
  @Type(() => CommissionDto)
  @IsOptional()
  commission?: CommissionDto;
}

export class CreateRefundDto {
  @ApiProperty({ example: 2000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_AMOUNT)
  amount: number;

  @ApiPropertyOptional({
    enum: Currency,
    description:
      'Por defecto, la de la venta. Si es otra, se convierte con el tipo de cambio del día del pago.',
  })
  @IsEnum(Currency)
  @IsOptional()
  currency?: Currency;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional({
    example: '2026-12-21',
    description: 'Por defecto, hoy',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  paidOn?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'N.º de transferencia, cheque, etc.',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  reference?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    description:
      'Comprobante subido con POST /sales/payment-proofs. Obligatorio en QR y transferencia.',
  })
  @IsUUID()
  @IsOptional()
  proofId?: string;
}

export class CreatePaymentDto extends CreateRefundDto {
  @ApiPropertyOptional({
    example: 50,
    default: 0,
    description:
      'Descuento en este pago, en la moneda de la venta: baja el saldo y sale en el recibo',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  @IsOptional()
  discount?: number;

  @ApiPropertyOptional({
    type: [PaymentGoodDto],
    description:
      'Solo y obligatorio en pago en especie (IN_KIND): productos, terrenos u otros bienes que entrega el cliente. Cada uno entra al inventario (si el artículo no existe se crea) y `amount` debe ser la suma de sus valores.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PAYMENT_GOODS)
  @ValidateNested({ each: true })
  @Type(() => PaymentGoodDto)
  @IsOptional()
  goods?: PaymentGoodDto[];
}

export class InstallmentDto {
  @ApiProperty({ example: '2027-02-10' })
  @IsDateString({ strict: true })
  dueOn: string;

  @ApiProperty({ example: 1500 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_AMOUNT)
  amount: number;
}

export class PaymentPlanDto {
  @ApiPropertyOptional({
    type: [InstallmentDto],
    description:
      'Cuotas escritas a mano (sin el pago inicial). Deben sumar el saldo más el interés.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_INSTALLMENTS)
  @ValidateNested({ each: true })
  @Type(() => InstallmentDto)
  @IsOptional()
  installments?: InstallmentDto[];

  @ApiPropertyOptional({ example: 6, description: 'Cuotas a generar' })
  @IsInt()
  @Min(1)
  @Max(MAX_INSTALLMENTS)
  @IsOptional()
  count?: number;

  @ApiPropertyOptional({ enum: InstallmentFrequency })
  @IsEnum(InstallmentFrequency)
  @IsOptional()
  frequency?: InstallmentFrequency;

  @ApiPropertyOptional({
    description:
      'Vencimiento de la primera cuota generada. Por defecto, un período después de la venta.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  firstDueOn?: string;

  @ApiPropertyOptional({
    example: 5,
    description:
      'Interés simple sobre el saldo, una sola vez (según el contrato)',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @IsOptional()
  interestPercent?: number;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Recargo por mora: % de la cuota, una vez, si sigue impaga al día siguiente de vencer (según el contrato)',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @IsOptional()
  lateFeePercent?: number;
}

export class ReturnTermsDto {
  @ApiProperty({
    example: 15,
    description: 'Días desde la venta para devolver',
  })
  @IsInt()
  @Min(1)
  @Max(365)
  days: number;

  @ApiProperty({
    example: 10,
    description: '% de multa sobre el valor del animal devuelto',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  penaltyPercent: number;
}

export class CreateSaleDto {
  @ApiPropertyOptional({ enum: SaleChannel, default: SaleChannel.DIRECT })
  @IsEnum(SaleChannel)
  @IsOptional()
  channel?: SaleChannel;

  @ApiPropertyOptional({
    example: 'Expocruz 2027',
    nullable: true,
    description: 'Obligatorio en feria o remate',
  })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  eventName?: string | null;

  @ApiProperty()
  @IsUUID()
  customerId: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Quien vendió; define la comisión',
  })
  @IsUUID()
  @IsOptional()
  sellerId?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-21',
    description: 'Por defecto, hoy',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  soldOn?: string;

  @ApiPropertyOptional({
    enum: Currency,
    default: Currency.BOB,
    description:
      'Moneda de los precios y del descuento. En USD exige el tipo de cambio de la fecha de la venta.',
  })
  @IsEnum(Currency)
  @IsOptional()
  currency?: Currency;

  @ApiProperty({ type: [SaleLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: SaleLineDto) => line?.animalId)
  @ValidateNested({ each: true })
  @Type(() => SaleLineDto)
  lines: SaleLineDto[];

  @ApiPropertyOptional({
    default: 0,
    description: 'Descuento sobre el total, en la moneda de la venta',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  @IsOptional()
  discount?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    type: CreatePaymentDto,
    description:
      'Pago al momento de la venta (exige sales:collect). En crédito es el pago inicial, obligatorio.',
  })
  @ValidateNested()
  @Type(() => CreatePaymentDto)
  @IsOptional()
  payment?: CreatePaymentDto;

  @ApiPropertyOptional({
    example: '2027-01-31',
    nullable: true,
    description:
      'Fecha prevista de pago del saldo (opcional; no en crédito, que tiene sus cuotas). Si pasa sin pagarse, la venta figura vencida.',
  })
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @IsOptional()
  dueOn?: string | null;

  @ApiPropertyOptional({
    type: CommissionDto,
    description:
      'Comisión para todos los animales que no traen la suya. Exige sales:commissions.',
  })
  @ValidateNested()
  @Type(() => CommissionDto)
  @IsOptional()
  commission?: CommissionDto;

  @ApiPropertyOptional({
    type: PaymentPlanDto,
    description: 'Venta a crédito: plan de pagos',
  })
  @ValidateNested()
  @Type(() => PaymentPlanDto)
  @IsOptional()
  paymentPlan?: PaymentPlanDto;

  @ApiPropertyOptional({
    type: ReturnTermsDto,
    description: 'Plazo para devolver y multa',
  })
  @ValidateNested()
  @Type(() => ReturnTermsDto)
  @IsOptional()
  returnTerms?: ReturnTermsDto;
}

export class UpdateSaleDto {
  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    example: '2027-01-31',
    nullable: true,
    description:
      'Fecha prevista de pago del saldo; null la quita. No en ventas a crédito.',
  })
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @IsOptional()
  dueOn?: string | null;

  @ApiPropertyOptional({
    type: ReturnTermsDto,
    nullable: true,
    description: 'Plazo para devolver y multa; null lo quita',
  })
  @ValidateNested()
  @Type(() => ReturnTermsDto)
  @IsOptional()
  returnTerms?: ReturnTermsDto | null;
}

export class CreateReturnDto {
  @ApiProperty({
    type: [String],
    description: 'Animales devueltos (id de la línea de la venta)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  lineIds: string[];

  @ApiProperty({ description: 'Justificación de la devolución' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;

  @ApiPropertyOptional({
    example: 500,
    default: 0,
    description: 'Daños y perjuicios, en la moneda de la venta',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  @IsOptional()
  damages?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  damagesDetail?: string | null;

  @ApiPropertyOptional({ description: 'Por defecto, hoy' })
  @IsDateString({ strict: true })
  @IsOptional()
  returnedOn?: string;
}

export class SalePeriodDto {
  @ApiPropertyOptional({ description: 'Vendidas desde (incluido)' })
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({ description: 'Vendidas hasta (incluido)' })
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}

export class ListSalesQueryDto extends IntersectionType(
  PaginationQueryDto,
  SalePeriodDto,
) {
  @ApiPropertyOptional({
    description: 'Número de venta, cliente, evento, arete o nombre del animal',
  })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: SaleStatus })
  @IsEnum(SaleStatus)
  @IsOptional()
  status?: SaleStatus;

  @ApiPropertyOptional({ enum: SaleChannel })
  @IsEnum(SaleChannel)
  @IsOptional()
  channel?: SaleChannel;

  @ApiPropertyOptional({
    enum: CollectionStatus,
    description: 'Excluye las ventas anuladas',
  })
  @IsEnum(CollectionStatus)
  @IsOptional()
  collectionStatus?: CollectionStatus;

  @ApiPropertyOptional({
    description: 'true: con cuotas vencidas impagas',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  overdue?: boolean;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  customerId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  sellerId?: string;
}

export class SalesReportQueryDto extends SalePeriodDto {
  @ApiPropertyOptional({ enum: Species })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;
}

export class CommissionsQueryDto extends SalePeriodDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  sellerId?: string;

  @ApiPropertyOptional({ description: 'true: pagadas; false: por pagar' })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  paid?: boolean;
}

export class PayCommissionDto {
  @ApiPropertyOptional({
    example: '2026-12-21',
    description: 'Por defecto, hoy',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  paidOn?: string;
}
