import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { UploadedFileData } from '@shared/infrastructure/storage/uploaded-file';
import { contentDisposition } from '@shared/infrastructure/storage/s3-file-storage.adapter';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import {
  InventoryService,
  PROOF_MAX_BYTES,
} from '../application/inventory.service';
import {
  CreateBatchDto,
  CreateInventoryItemDto,
  CreateMovementDto,
  InventoryCostsQueryDto,
  ListInventoryItemsQueryDto,
  ListMovementsQueryDto,
  UpdateBatchDto,
  UpdateInventoryItemDto,
} from '../application/inventory.dto';

/**
 * Inventario de alimentos, medicamentos, herramientas y equipos. Los montos
 * (costos, valor del stock) exigen además `inventory:read-costs`: sin él, la
 * API no los envía.
 */
@ApiTags('Inventario')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  @Get('summary')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary: 'Stock valorizado por rubro y avisos (mínimo, vencimientos)',
  })
  summary(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.summary(actor);
  }

  @Get('costs')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @ApiOperation({
    summary: 'Costos del período: compras, consumos y bajas, en Bs',
  })
  costs(@Query() query: InventoryCostsQueryDto) {
    return this.service.costs(query);
  }

  // ── Artículos ───────────────────────────────────────────────────────────

  @Get('items')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Artículos con su stock' })
  listItems(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListInventoryItemsQueryDto,
  ) {
    return this.service.listItems(actor, query);
  }

  @Get('items/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Artículo con sus lotes (compras)' })
  getItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getItem(actor, id);
  }

  @Post('items')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({ summary: 'Crear un artículo' })
  createItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateInventoryItemDto,
  ) {
    return this.service.createItem(actor, dto);
  }

  @Patch('items/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @ApiOperation({ summary: 'Editar, activar o desactivar un artículo' })
  updateItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryItemDto,
  ) {
    return this.service.updateItem(actor, id, dto);
  }

  @Delete('items/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar un artículo sin compras' })
  removeItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.service.removeItem(actor, id);
  }

  // ── Compras (lotes) ─────────────────────────────────────────────────────

  @Post('items/:id/batches')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_PURCHASE,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @ApiOperation({
    summary: 'Registrar una compra (entrada de stock con su costo)',
  })
  createBatch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateBatchDto,
  ) {
    return this.service.createBatch(actor, id, dto);
  }

  @Patch('batches/:id')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_PURCHASE,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @ApiOperation({ summary: 'Corregir una compra' })
  updateBatch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBatchDto,
  ) {
    return this.service.updateBatch(actor, id, dto);
  }

  @Delete('batches/:id')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_PURCHASE,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @ApiOperation({ summary: 'Eliminar una compra sin movimientos' })
  removeBatch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeBatch(actor, id);
  }

  @Post('purchase-proofs')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_PURCHASE,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PROOF_MAX_BYTES, files: 1 },
      defParamCharset: 'utf8',
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary:
      'Subir el comprobante o recibo de una compra (PDF, JPG, PNG o WEBP, máx. 10 MB). Devuelve el id para la compra.',
  })
  uploadProof(
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file: UploadedFileData | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Adjunte el archivo en el campo "file"');
    }
    return this.service.uploadProof(actor, {
      content: file.buffer,
      originalName: file.originalname,
    });
  }

  @Get('batches/:id/proof')
  @RequirePermissions(
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_READ_COSTS,
  )
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: 'Ver el comprobante de una compra' })
  async proof(@Param('id', ParseUUIDPipe) id: string) {
    const { file, content } = await this.service.proofFile(id);
    return new StreamableFile(content, {
      type: file.mimeType,
      length: content.length,
      disposition: contentDisposition(file.fileName, false),
    });
  }

  // ── Movimientos ─────────────────────────────────────────────────────────

  @Get('movements')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Historial: compras, consumos, ajustes y bajas' })
  listMovements(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListMovementsQueryDto,
  ) {
    return this.service.listMovements(actor, query);
  }

  @Post('items/:id/movements')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary:
      'Registrar un consumo (inventory:move) o un ajuste o baja (inventory:adjust)',
  })
  createMovement(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMovementDto,
  ) {
    return this.service.createMovement(actor, id, dto);
  }

  @Delete('movements/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary:
      'Anular un movimiento (toda la operación si se repartió entre lotes)',
  })
  removeMovement(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeMovement(actor, id);
  }
}
