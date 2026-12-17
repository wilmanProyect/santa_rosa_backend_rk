import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, Matches } from 'class-validator';
import { Sex, Species } from '@modules/animals/domain/enums/animal.enums';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export class SpeciesQueryDto {
  @ApiPropertyOptional({
    enum: Species,
    description: 'Sin especie: ovinos y caprinos juntos',
  })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;
}

export class PeriodQueryDto extends SpeciesQueryDto {
  @ApiPropertyOptional({
    example: '2026-01-01',
    description: 'Desde (incluido). Por defecto, un año antes de "to".',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Hasta (incluido). Por defecto, hoy.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;
}

export class InventoryFlowQueryDto extends SpeciesQueryDto {
  @ApiPropertyOptional({
    example: '2026-01',
    description: 'Primer mes (YYYY-MM). Por defecto, 11 meses antes de "to".',
  })
  @Matches(MONTH_RE, { message: 'from debe tener el formato YYYY-MM' })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Último mes (YYYY-MM). Por defecto, el mes actual.',
  })
  @Matches(MONTH_RE, { message: 'to debe tener el formato YYYY-MM' })
  @IsOptional()
  to?: string;
}

export class GrowthQueryDto {
  @ApiProperty({
    enum: Species,
    description: 'Obligatoria: ovinos y caprinos crecen distinto',
  })
  @IsEnum(Species)
  species: Species;

  @ApiPropertyOptional({ enum: Sex })
  @IsEnum(Sex)
  @IsOptional()
  sex?: Sex;

  @ApiPropertyOptional({
    example: '2025-01-01',
    description:
      'Nacidos desde (incluido). Por defecto, dos años antes de "bornTo".',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  bornFrom?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Nacidos hasta (incluido). Por defecto, hoy.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  bornTo?: string;
}
