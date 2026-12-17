import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { MovementsService } from '../../application/movements.service';
import { MoveAnimalsDto } from '../../application/dtos/movement.dto';
import { HerdPresenter } from '../presenters/herd.presenters';

@ApiTags('Ubicaciones y lotes')
@ApiBearerAuth()
@Controller()
export class MovementController {
  constructor(private readonly service: MovementsService) {}

  @Post('movements')
  @RequirePermissions(PERMISSIONS.ANIMALS_MOVE)
  @ApiOperation({
    summary:
      'Mover animales (una selección, o todos los de una ubicación o lote) a otra ubicación o lote',
  })
  move(@CurrentUser() actor: AuthenticatedUser, @Body() dto: MoveAnimalsDto) {
    return this.service.move(actor.id, dto);
  }

  @Get('animals/:animalId/movements')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({ summary: 'Historial de ubicaciones y lotes del animal' })
  async history(@Param('animalId', ParseUUIDPipe) animalId: string) {
    const movements = await this.service.history(animalId);
    return movements.map((m) => HerdPresenter.movement(m));
  }

  @Delete('animals/:animalId/movements/current')
  @RequirePermissions(PERMISSIONS.ANIMALS_MOVE)
  @ApiOperation({
    summary:
      'Deshacer el movimiento actual del animal (registrado por error); devuelve el historial',
  })
  async undo(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('animalId', ParseUUIDPipe) animalId: string,
  ) {
    const movements = await this.service.undo(actor.id, animalId);
    return movements.map((m) => HerdPresenter.movement(m));
  }
}
