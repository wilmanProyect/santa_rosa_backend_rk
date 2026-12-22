import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_ANIMAL_PRICE } from '../../domain/models/animal.model';
import { Currency } from '@modules/exchange-rates/domain/currency';
import {
  EntryOrigin,
  GeneticCategory,
  Sex,
  Species,
} from '../../domain/enums/animal.enums';

const notNull = (_: object, value: unknown) => value !== null;

/**
 * Solo se actualizan los campos enviados. Los anulables aceptan null para vaciarlos.
 * isExternal no se puede cambiar; el estado y el certificado tienen endpoints propios.
 */
export class UpdateAnimalDto {
  @ApiPropertyOptional({ example: 'SR-0154', nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(30)
  @IsOptional()
  earTag?: string | null;

  @ApiPropertyOptional({ example: 'Lucero', nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(100)
  @IsOptional()
  name?: string | null;

  @ApiPropertyOptional({
    enum: Species,
    description: 'Si cambia, envíe también un breedId de la nueva especie',
  })
  @IsEnum(Species)
  @IsOptional()
  species?: Species;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  breedId?: string;

  @ApiPropertyOptional({ enum: Sex })
  @IsEnum(Sex)
  @IsOptional()
  sex?: Sex;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsUUID()
  @IsOptional()
  colorId?: string | null;

  @ApiPropertyOptional({ enum: GeneticCategory, nullable: true })
  @ValidateIf(notNull)
  @IsEnum(GeneticCategory)
  @IsOptional()
  geneticCategory?: GeneticCategory | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(50)
  @IsOptional()
  absidRegistry?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(50)
  @IsOptional()
  absidCertificateCode?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(100)
  @IsOptional()
  externalRegistry?: string | null;

  @ApiPropertyOptional({
    description:
      'Caso especial (arete o ABSID repetido). En false se borra el motivo.',
  })
  @IsBoolean()
  @IsOptional()
  identifierException?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(500)
  @IsOptional()
  identifierExceptionReason?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsUUID()
  @IsOptional()
  damId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsUUID()
  @IsOptional()
  sireId?: string | null;

  @ApiPropertyOptional({ example: '2025-08-14', nullable: true })
  @ValidateIf(notNull)
  @IsDateString({ strict: true })
  @IsOptional()
  birthDate?: string | null;

  @ApiPropertyOptional({ enum: EntryOrigin })
  @IsEnum(EntryOrigin)
  @IsOptional()
  entryOrigin?: EntryOrigin;

  @ApiPropertyOptional({ example: '2026-03-02', nullable: true })
  @ValidateIf(notNull)
  @IsDateString({ strict: true })
  @IsOptional()
  entryDate?: string | null;

  @ApiPropertyOptional({ example: 'Cabaña San Isidro', nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(150)
  @IsOptional()
  sourceFarm?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string | null;

  @ApiPropertyOptional({
    example: 2500,
    nullable: true,
    description:
      'Precio (valorización) en la moneda de priceCurrency; null lo quita. Requiere el permiso animals:set-price.',
  })
  @ValidateIf(notNull)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_ANIMAL_PRICE)
  @IsOptional()
  price?: number | null;

  @ApiPropertyOptional({
    enum: Currency,
    description:
      'Moneda del precio. Al cambiarla hay que enviar también price (no se convierte solo). Requiere el permiso animals:set-price.',
  })
  @IsEnum(Currency)
  @IsOptional()
  priceCurrency?: Currency;
}
