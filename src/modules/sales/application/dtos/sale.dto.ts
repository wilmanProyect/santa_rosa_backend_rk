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
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { Species } from '@modules/animals/domain/enums/animal.enums';
import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  CollectionStatus,
  PaymentMethod,
  SaleChannel,
  SaleStatus,
} from '../../domain/sales.enums';
import { MAX_AMOUNT } from '../../domain/sale-rules';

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
}

export class CreatePaymentDto {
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
    nullable: true,
    description: 'Venta a crédito: fecha límite para pagar el saldo',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  dueOn?: string | null;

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
    description: 'Pago al momento de la venta (exige sales:collect)',
  })
  @ValidateNested()
  @Type(() => CreatePaymentDto)
  @IsOptional()
  payment?: CreatePaymentDto;
}

export class UpdateSaleDto {
  @ApiPropertyOptional({ nullable: true })
  @IsDateString({ strict: true })
  @IsOptional()
  dueOn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string | null;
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
    description: 'true: con saldo pendiente y fecha de pago vencida',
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
