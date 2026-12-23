import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import {
  CommissionType,
  CustomerDocumentType,
  CustomerType,
} from '../../domain/sales.enums';
import { MAX_AMOUNT } from '../../domain/sale-rules';

export class CreateCustomerDto {
  @ApiPropertyOptional({ enum: CustomerType, default: CustomerType.PERSON })
  @IsEnum(CustomerType)
  @IsOptional()
  type?: CustomerType;

  @ApiProperty({ example: 'Cabaña El Porvenir' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional({
    enum: CustomerDocumentType,
    nullable: true,
    description: 'Obligatorio si se indica documentNumber',
  })
  @IsEnum(CustomerDocumentType)
  @IsOptional()
  documentType?: CustomerDocumentType | null;

  @ApiPropertyOptional({ example: '1023456789', nullable: true })
  @IsString()
  @MaxLength(30)
  @IsOptional()
  documentNumber?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Persona de contacto (cuando el cliente es una cabaña)',
  })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  contactName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(30)
  @IsOptional()
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsEmail()
  @MaxLength(150)
  @IsOptional()
  email?: string | null;

  @ApiPropertyOptional({ example: 'Montero', nullable: true })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  locality?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class UpdateCustomerDto extends PartialType(CreateCustomerDto) {}

export class ListCustomersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Busca en nombre, documento, contacto, teléfono y localidad',
  })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: CustomerType })
  @IsEnum(CustomerType)
  @IsOptional()
  type?: CustomerType;
}

export class CreateSellerDto {
  @ApiProperty({ example: 'Juan Pérez', description: 'Nombre único' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(30)
  @IsOptional()
  phone?: string | null;

  @ApiProperty({
    enum: CommissionType,
    description:
      'PERCENT: porcentaje del total de la venta (con descuento). FIXED: monto fijo en Bs por venta.',
  })
  @IsEnum(CommissionType)
  commissionType: CommissionType;

  @ApiProperty({ example: 10, description: '% (0 a 100) o monto en Bs' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  commissionValue: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Usuario con el que vende (asígnele el rol Vendedor). Sus ventas quedan a nombre de este vendedor.',
  })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  @IsOptional()
  userId?: string | null;
}

export class UpdateSellerDto extends PartialType(CreateSellerDto) {
  @ApiPropertyOptional({
    description: 'false: ya no se ofrece en las ventas nuevas',
  })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class ListSellersQueryDto {
  @ApiPropertyOptional()
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
