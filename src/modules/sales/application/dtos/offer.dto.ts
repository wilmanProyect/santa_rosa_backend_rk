import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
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
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { Sex, Species } from '@modules/animals/domain/enums/animal.enums';
import { ReservationStatus } from '../../domain/sales.enums';
import { MAX_AMOUNT } from '../../domain/sale-rules';

import { Currency } from '@modules/exchange-rates/domain/currency';

export class OfferItemDto {
  @ApiProperty()
  @IsUUID()
  animalId: string;

  @ApiPropertyOptional({
    enum: Currency,
    default: Currency.BOB,
    description: 'Moneda del precio de lista',
  })
  @IsEnum(Currency)
  @IsOptional()
  currency?: Currency;

  @ApiPropertyOptional({
    example: 4500,
    description:
      'Precio de lista. Omitido: el precio que ya tiene el animal, en Bs.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_AMOUNT)
  @IsOptional()
  listPrice?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class CreateOffersDto {
  @ApiProperty({ type: [OfferItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OfferItemDto)
  items: OfferItemDto[];
}

export class UpdateOfferDto {
  @ApiPropertyOptional({
    enum: Currency,
    description: 'Al cambiarla hay que enviar también listPrice',
  })
  @IsEnum(Currency)
  @IsOptional()
  currency?: Currency;

  @ApiPropertyOptional({ example: 4200 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_AMOUNT)
  @IsOptional()
  listPrice?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class OfferFiltersDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Busca en arete, nombre y ABSID' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: Species })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;

  @ApiPropertyOptional({ enum: Sex })
  @IsEnum(Sex)
  @IsOptional()
  sex?: Sex;

  @ApiPropertyOptional({ description: 'true: solo reservados; false: libres' })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  reserved?: boolean;
}

export class CatalogPdfQueryDto {
  @ApiPropertyOptional({ enum: Species })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;

  @ApiPropertyOptional({ enum: Sex })
  @IsEnum(Sex)
  @IsOptional()
  sex?: Sex;

  @ApiPropertyOptional({
    example: 'Expocruz 2027',
    description: 'Título del catálogo (feria o remate)',
  })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  title?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Incluir los precios de lista (exige animals:read-price). false para remates.',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  prices?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Incluir también los animales reservados',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  includeReserved?: boolean;
}

export class CreateReservationDto {
  @ApiProperty()
  @IsUUID()
  animalId: string;

  @ApiProperty()
  @IsUUID()
  customerId: string;

  @ApiProperty({
    example: '2027-01-15',
    description: 'Último día de la reserva (incluido)',
  })
  @IsDateString({ strict: true })
  expiresOn: string;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class UpdateReservationDto {
  @ApiPropertyOptional({ example: '2027-01-31' })
  @IsDateString({ strict: true })
  @IsOptional()
  expiresOn?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class ReasonDto {
  @ApiProperty({ example: 'El comprador desistió' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class ListReservationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ReservationStatus })
  @IsEnum(ReservationStatus)
  @IsOptional()
  status?: ReservationStatus;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  customerId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  animalId?: string;
}
