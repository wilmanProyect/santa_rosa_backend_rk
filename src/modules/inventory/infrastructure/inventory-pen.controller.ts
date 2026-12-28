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
  UpdatePenConsumptionDto,
} from '../application/inventory-pen.dto';

/**
 * Consumo por corral: varios productos del inventario dados a un corral en
 * una fecha, con los animales que había para sacar el costo por animal. Los
 * montos exigen `inventory:read-costs`.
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
  @ApiOperation({ summary: 'Corregir los animales o las observaciones' })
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
