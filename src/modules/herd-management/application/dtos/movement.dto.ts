import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Máximo de animales por movimiento. */
export const MAX_ANIMALS_PER_MOVE = 1000;

/**
 * Qué animales se mueven (uno de: `animalIds`, `fromLocationId`,
 * `fromGroupId`) y adónde. En `locationId` y `groupId`: un id lo cambia,
 * `null` lo quita y omitir el campo lo deja como está.
 */
export class MoveAnimalsDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Animales a mover (una selección)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ANIMALS_PER_MOVE)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  @IsOptional()
  animalIds?: string[];

  @ApiPropertyOptional({
    description: 'Mueve todos los animales que hoy están en esta ubicación',
  })
  @IsUUID()
  @IsOptional()
  fromLocationId?: string;

  @ApiPropertyOptional({
    description: 'Mueve todos los animales que hoy están en este lote',
  })
  @IsUUID()
  @IsOptional()
  fromGroupId?: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Ubicación de destino. null: sacarlos de su ubicación. Omitido: no cambia.',
  })
  @IsUUID()
  @IsOptional()
  locationId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Lote de destino. null: sacarlos del lote. Omitido: no cambia.',
  })
  @IsUUID()
  @IsOptional()
  groupId?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-17',
    description: 'Fecha del movimiento. Por defecto, hoy.',
  })
  @IsDateString({ strict: true })
  @IsOptional()
  date?: string;

  @ApiPropertyOptional({ example: 'Destete', nullable: true })
  @IsString()
  @MaxLength(255)
  @IsOptional()
  reason?: string | null;
}
