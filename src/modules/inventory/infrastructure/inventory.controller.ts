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
  Put,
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
  ITEM_PHOTO_MAX_BYTES,
  InventoryPhotosService,
} from '../application/inventory-photos.service';
import {
  CreateBatchDto,
  CreateInventoryItemDto,
  CreateMovementDto,
  CreateInventoryReviewDto,
  UpdateItemPhotoDto,
  InventoryCostsQueryDto,
  ListInventoryItemsQueryDto,
  ListMovementsQueryDto,
  UpdateBatchCustodyDto,
  UpdateBatchDto,
  UpdateInventoryItemDto,
} from '../application/inventory.dto';

/**
 * Inventario de alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos. Los montos
 * (costos, valor del stock) exigen además `inventory:read-costs`: sin él, la
 * API no los envía.
 */
@ApiTags('Inventario')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly service: InventoryService,
    private readonly photos: InventoryPhotosService,
  ) {}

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

  @Patch('batches/:id/custody')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_ADJUST)
  @ApiOperation({
    summary:
      'Cambiar el estado o el responsable de un ingreso de herramientas o equipos',
  })
  updateCustody(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBatchCustodyDto,
  ) {
    return this.service.updateCustody(actor, id, dto);
  }

  // ── Revisiones ──────────────────────────────────────────────────────────

  @Post('batches/:id/reviews')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_ADJUST)
  @ApiOperation({
    summary:
      'Registrar la revisión del estado de un ingreso de herramientas o equipos',
  })
  createReview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateInventoryReviewDto,
  ) {
    return this.service.createReview(actor, id, dto);
  }

  @Delete('reviews/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ, PERMISSIONS.INVENTORY_ADJUST)
  @ApiOperation({
    summary:
      'Anular una revisión cargada por error (el estado del ingreso no cambia)',
  })
  removeReview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeReview(actor, id);
  }

  // ── Fotos ───────────────────────────────────────────────────────────────

  @Get('items/:id/photos')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Fotos del artículo (URL temporales)' })
  listPhotos(@Param('id', ParseUUIDPipe) id: string) {
    return this.photos.list(id);
  }

  @Post('items/:id/photos')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: ITEM_PHOTO_MAX_BYTES, files: 1 },
      defParamCharset: 'utf8',
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        description: { type: 'string', maxLength: 300 },
      },
    },
  })
  @ApiOperation({
    summary:
      'Subir una foto del artículo (JPG, PNG o WEBP, máx. 15 MB). Pide inventory:manage o inventory:adjust',
  })
  uploadPhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileData | undefined,
    @Body() body: UpdateItemPhotoDto,
  ) {
    if (!file) {
      throw new BadRequestException('Adjunte la foto en el campo "file"');
    }
    return this.photos.upload(
      actor,
      id,
      { content: file.buffer, originalName: file.originalname },
      body.description ?? null,
    );
  }

  @Patch('photos/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Cambiar la descripción de una foto' })
  updatePhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateItemPhotoDto,
  ) {
    return this.photos.update(actor, id, dto.description ?? null);
  }

  @Put('photos/:id/primary')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Marcar la foto principal del artículo' })
  setPrimaryPhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.photos.setPrimary(actor, id);
  }

  @Delete('photos/:id')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary:
      'Eliminar una foto (una herramienta o equipo con ingresos no se queda sin ninguna)',
  })
  removePhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.photos.remove(actor, id);
  }

  @Get('responsibles')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({
    summary: 'Responsables ya usados en herramientas y equipos (sugerencias)',
  })
  responsibles(): Promise<string[]> {
    return this.service.responsibles();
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
