import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BooleanQuery } from '@shared/application/transformers/boolean-query.transformer';
import { HerdPurpose, LocationType } from '../../domain/herd.enums';

export class CreateLocationDto {
  @ApiProperty({ example: 'Corral 3', description: 'Nombre único' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ enum: LocationType, default: LocationType.CORRAL })
  @IsEnum(LocationType)
  @IsOptional()
  type?: LocationType;

  @ApiPropertyOptional({ enum: HerdPurpose, default: HerdPurpose.GENERAL })
  @IsEnum(HerdPurpose)
  @IsOptional()
  purpose?: HerdPurpose;

  @ApiPropertyOptional({
    example: 40,
    nullable: true,
    description: 'Cantidad máxima de animales. null: sin límite definido',
  })
  @IsInt()
  @Min(1)
  @Max(100000)
  @IsOptional()
  capacity?: number | null;

  @ApiPropertyOptional({
    example: 'Junto al galpón de esquila',
    nullable: true,
  })
  @IsString()
  @MaxLength(255)
  @IsOptional()
  description?: string | null;
}

export class UpdateLocationDto extends PartialType(CreateLocationDto) {
  @ApiPropertyOptional({
    description:
      'false: la desactiva (no admite animales nuevos). Debe estar vacía.',
  })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class ListLocationsQueryDto {
  @ApiPropertyOptional({
    description: 'Solo activas (true) o inactivas (false)',
  })
  @BooleanQuery()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: HerdPurpose })
  @IsEnum(HerdPurpose)
  @IsOptional()
  purpose?: HerdPurpose;
}
