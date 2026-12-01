import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Species } from '../../domain/enums/animal.enums';

export class NameCheckQueryDto {
  @ApiProperty({ example: 'Sol' })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiProperty({ enum: Species })
  @IsEnum(Species)
  species: Species;

  @ApiPropertyOptional({
    description:
      'Al editar: el propio animal, para no compararlo consigo mismo',
  })
  @IsUUID()
  @IsOptional()
  excludeId?: string;
}
