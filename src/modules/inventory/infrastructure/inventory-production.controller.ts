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
import { InventoryProductionService } from '../application/inventory-production.service';
import {
  CreateProductionDto,
  CreateRecipeDto,
  ListProductionsQueryDto,
  ListRecipesQueryDto,
  UpdateProductionDto,
  UpdateRecipeDto,
} from '../application/inventory-production.dto';

/**
 * Fórmulas (p. ej. de balanceado) y elaboraciones: los insumos salen del
 * stock y lo obtenido entra como un lote al costo de sus insumos. Los montos
 * exigen `inventory:read-costs`.
 */
@ApiTags('Inventario')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryProductionController {
  constructor(private readonly service: InventoryProductionService) {}

  // ── Fórmulas ────────────────────────────────────────────────────────────

  @Get('recipes')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Fórmulas, con su costo estimado al día' })
  listRecipes(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListRecipesQueryDto,
  ) {
    return this.service.listRecipes(actor, query);
  }

  @Get('recipes/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Fórmula con sus insumos' })
  getRecipe(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getRecipe(actor, id);
  }

  @Post('recipes')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({ summary: 'Crear una fórmula' })
  createRecipe(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateRecipeDto,
  ) {
    return this.service.createRecipe(actor, dto);
  }

  @Patch('recipes/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({
    summary: 'Editar una fórmula (los insumos se reemplazan) o desactivarla',
  })
  updateRecipe(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecipeDto,
  ) {
    return this.service.updateRecipe(actor, id, dto);
  }

  @Delete('recipes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({ summary: 'Borrar una fórmula que nunca se usó' })
  removeRecipe(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeRecipe(id);
  }

  // ── Elaboraciones ───────────────────────────────────────────────────────

  @Get('productions')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Elaboraciones, con totales del filtro' })
  listProductions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListProductionsQueryDto,
  ) {
    return this.service.listProductions(actor, query);
  }

  @Get('productions/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Elaboración con sus insumos, lotes y merma' })
  getProduction(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getProduction(actor, id);
  }

  @Post('productions')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_PRODUCE)
  @ApiOperation({
    summary:
      'Registrar una elaboración: descuenta los insumos y da de alta lo obtenido',
  })
  createProduction(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateProductionDto,
  ) {
    return this.service.createProduction(actor, dto);
  }

  @Patch('productions/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_PRODUCE)
  @ApiOperation({ summary: 'Corregir las observaciones de una elaboración' })
  updateProduction(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductionDto,
  ) {
    return this.service.updateProduction(actor, id, dto);
  }

  @Delete('productions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_PRODUCE)
  @ApiOperation({
    summary: 'Anular una elaboración: los insumos vuelven al stock',
  })
  removeProduction(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeProduction(id);
  }
}
