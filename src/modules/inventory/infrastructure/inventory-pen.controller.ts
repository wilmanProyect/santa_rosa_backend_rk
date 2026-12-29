import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { InventoryPenService } from '../application/inventory-pen.service';
import {
  CreatePenConsumptionDto,
  ListPenConsumptionsQueryDto,
  PenHeadcountQueryDto,
  ReplaceAgeFactorsDto,
  UpdatePenConsumptionDto,
} from '../application/inventory-pen.dto';

/**
 * Consumo por corral: varios productos del inventario dados a un corral en
 * una fecha. El costo se reparte entre los animales del corral según los días
 * que estuvieron y su factor de consumo por edad. Los montos exigen
 * `inventory:read-costs`.
 */
@ApiTags('Inventario')
@ApiBearerAuth()
@Controller('inventory/pen-consumptions')
export class InventoryPenController {
  constructor(private readonly service: InventoryPenService) {}

  @Get('headcount')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Animales que había en el corral en una fecha' })
  headcount(@Query() query: PenHeadcountQueryDto) {
    return this.service.headcount(query.locationId, query.date);
  }

  @Get('age-factors')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary: 'Factores de consumo por edad (adulto = 1) para repartir el costo',
  })
  ageFactors() {
    return this.service.ageFactors();
  }

  @Put('age-factors')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({
    summary:
      'Reemplazar la tabla de factores (rehace el reparto de todos los consumos)',
  })
  replaceAgeFactors(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ReplaceAgeFactorsDto,
  ) {
    return this.service.replaceAgeFactors(actor, dto);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Consumos por corral, con totales del filtro' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListPenConsumptionsQueryDto,
  ) {
    return this.service.list(actor, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Consumo por corral con sus productos' })
  get(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(actor, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MOVE)
  @ApiOperation({
    summary: 'Registrar el consumo de varios productos en un corral',
  })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreatePenConsumptionDto,
  ) {
    return this.service.create(actor, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MOVE)
  @ApiOperation({ summary: 'Corregir las observaciones' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePenConsumptionDto,
  ) {
    return this.service.update(actor, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MOVE)
  @ApiOperation({
    summary: 'Anular el consumo por corral (el stock vuelve a sus lotes)',
  })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.service.remove(id);
  }
}
