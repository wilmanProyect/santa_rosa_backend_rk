import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { GroupStatus, HerdPurpose } from '../../domain/herd.enums';

export class CreateAnimalGroupDto {
  @ApiProperty({
    example: 'Destetados 2026',
    description: 'Único entre los lotes abiertos',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ enum: HerdPurpose, example: HerdPurpose.REARING })
  @IsEnum(HerdPurpose)
  purpose: HerdPurpose;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(255)
  @IsOptional()
  description?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Fecha de apertura. Por defecto, hoy.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  openedOn?: string;
}

export class UpdateAnimalGroupDto extends PartialType(CreateAnimalGroupDto) {}

export class CloseAnimalGroupDto {
  @ApiPropertyOptional({
    example: '2026-12-17',
    description: 'Fecha de cierre. Por defecto, hoy.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  date?: string;
}

export class ListAnimalGroupsQueryDto {
  @ApiPropertyOptional({ enum: GroupStatus })
  @IsEnum(GroupStatus)
  @IsOptional()
  status?: GroupStatus;

  @ApiPropertyOptional({ enum: HerdPurpose })
  @IsEnum(HerdPurpose)
  @IsOptional()
  purpose?: HerdPurpose;
}
