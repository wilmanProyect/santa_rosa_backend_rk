import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { PaginationQueryDto } from '@shared/application/dtos/pagination-query.dto';
import { CustomerDocumentType, CustomerType } from '../../domain/sales.enums';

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
  @ApiProperty({
    description:
      'Usuario del sistema que vende. Su nombre y teléfono salen del usuario, y recibe el rol Vendedor.',
  })
  @IsUUID()
  userId: string;
}

export class UpdateSellerDto {
  @ApiPropertyOptional({
    description:
      'Otro usuario para este vendedor (el anterior pierde el rol Vendedor).',
  })
  @IsUUID()
  @IsOptional()
  userId?: string;

  @ApiPropertyOptional({
    description:
      'false: ya no se ofrece en las ventas nuevas y su usuario pierde el rol Vendedor',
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
