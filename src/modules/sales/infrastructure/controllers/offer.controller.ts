import {
  Body,
  Controller,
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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { contentDisposition } from '@shared/infrastructure/storage/s3-file-storage.adapter';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { OffersService } from '../../application/offers.service';
import {
  CatalogPdfQueryDto,
  CreateOffersDto,
  CreateReservationDto,
  ListReservationsQueryDto,
  OfferFiltersDto,
  ReasonDto,
  UpdateOfferDto,
  UpdateReservationDto,
} from '../../application/dtos/offer.dto';

/** PDF para ver en el navegador. */
export const pdfFile = (file: { fileName: string; content: Buffer }) =>
  new StreamableFile(file.content, {
    type: 'application/pdf',
    length: file.content.length,
    disposition: contentDisposition(file.fileName, false),
  });

@ApiTags('Comercialización')
@ApiBearerAuth()
@Controller('sale-offers')
export class OfferController {
  constructor(private readonly service: OffersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({
    summary: 'Animales en oferta (catálogo): foto, pesos, categoría y padres',
  })
  findAll(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: OfferFiltersDto,
  ) {
    return this.service.list(actor, query, query);
  }

  // Antes de ':id': si no, "catalog.pdf" se tomaría como un id.
  @Get('catalog.pdf')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Catálogo de venta en PDF, con o sin precios' })
  async catalog(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: CatalogPdfQueryDto,
  ) {
    return pdfFile(await this.service.catalog(actor, query));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Una oferta (abierta o cerrada)' })
  findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(actor, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SALES_CREATE, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({ summary: 'Poner uno o varios animales en oferta' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateOffersDto,
  ) {
    return this.service.create(actor, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.SALES_CREATE, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({ summary: 'Cambiar el precio de lista o las notas' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOfferDto,
  ) {
    return this.service.update(actor, id, dto);
  }

  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SALES_CREATE)
  @ApiOperation({ summary: 'Retirar el animal de la oferta' })
  withdraw(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.withdraw(actor, id);
  }
}

@ApiTags('Comercialización')
@ApiBearerAuth()
@Controller('reservations')
export class ReservationController {
  constructor(private readonly service: OffersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Listar reservas (primero las activas)' })
  findAll(@Query() query: ListReservationsQueryDto) {
    return this.service.listReservations(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SALES_CREATE)
  @ApiOperation({
    summary: 'Reservar un animal para un cliente hasta una fecha',
  })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateReservationDto,
  ) {
    return this.service.reserve(actor.id, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.SALES_CREATE)
  @ApiOperation({ summary: 'Prorrogar una reserva activa o cambiar sus notas' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReservationDto,
  ) {
    return this.service.updateReservation(actor.id, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SALES_CREATE)
  @ApiOperation({ summary: 'Cancelar una reserva activa, con motivo' })
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.cancelReservation(actor.id, id, dto.reason);
  }
}
