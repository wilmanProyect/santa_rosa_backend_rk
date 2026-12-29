import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { AnimalCostsService } from '../application/animal-costs.service';
import { SetPurchaseCostDto } from '../application/animal-costs.dto';

/**
 * Costo acumulado de cada animal: compra, sanidad y alimento (su parte de los
 * consumos por corral). Exige ver los costos del inventario.
 */
@ApiTags('Costos por animal')
@ApiBearerAuth()
@Controller('animals/:animalId')
export class AnimalCostsController {
  constructor(private readonly service: AnimalCostsService) {}

  @Get('costs')
  @RequirePermissions(
    PERMISSIONS.ANIMALS_READ,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @ApiOperation({
    summary:
      'Costo acumulado del animal: compra + sanidad + alimento, con el detalle',
  })
  get(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('animalId', ParseUUIDPipe) animalId: string,
  ) {
    return this.service.get(actor, animalId);
  }

  @Put('purchase-cost')
  @RequirePermissions(
    PERMISSIONS.ANIMALS_READ,
    PERMISSIONS.INVENTORY_READ_COSTS,
    PERMISSIONS.ANIMALS_SET_PRICE,
  )
  @ApiOperation({ summary: 'Cargar o corregir lo que costó comprar el animal' })
  setPurchaseCost(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('animalId', ParseUUIDPipe) animalId: string,
    @Body() dto: SetPurchaseCostDto,
  ) {
    return this.service.setPurchaseCost(actor, animalId, dto.purchaseCost);
  }
}
