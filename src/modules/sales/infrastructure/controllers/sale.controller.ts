import {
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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { SalesService } from '../../application/sales.service';
import { ReasonDto } from '../../application/dtos/offer.dto';
import {
  CommissionsQueryDto,
  CreatePaymentDto,
  CreateSaleDto,
  ListSalesQueryDto,
  PayCommissionDto,
  SalesReportQueryDto,
  UpdateSaleDto,
} from '../../application/dtos/sale.dto';
import { pdfFile } from './offer.controller';

@ApiTags('Comercialización')
@ApiBearerAuth()
@Controller()
export class SaleController {
  constructor(private readonly service: SalesService) {}

  @Get('sales')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Listar ventas' })
  findAll(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListSalesQueryDto,
  ) {
    return this.service.list(actor, query);
  }

  // Las rutas fijas van antes de 'sales/:id'.
  @Get('sales/report')
  @RequirePermissions(PERMISSIONS.SALES_READ, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({
    summary:
      'Reporte de ventas: totales, por mes, canal, evento, cliente, especie y categoría genética',
  })
  report(@Query() query: SalesReportQueryDto) {
    return this.service.report(query);
  }

  @Get('sales/commissions')
  @RequirePermissions(
    PERMISSIONS.SALES_COMMISSIONS,
    PERMISSIONS.ANIMALS_READ_PRICE,
  )
  @ApiOperation({ summary: 'Comisiones por vendedor: por pagar y pagadas' })
  commissions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: CommissionsQueryDto,
  ) {
    return this.service.commissions(actor, query);
  }

  @Get('sales/:id')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Venta con sus animales y pagos' })
  findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(actor, id);
  }

  @Post('sales')
  @RequirePermissions(PERMISSIONS.SALES_CREATE, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({
    summary:
      'Registrar una venta: los animales pasan a vendidos en la misma operación',
  })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateSaleDto) {
    return this.service.create(actor, dto);
  }

  @Patch('sales/:id')
  @RequirePermissions(PERMISSIONS.SALES_CREATE)
  @ApiOperation({ summary: 'Cambiar la fecha límite de pago o las notas' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSaleDto,
  ) {
    return this.service.update(actor, id, dto);
  }

  @Post('sales/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SALES_CANCEL)
  @ApiOperation({
    summary: 'Anular la venta con motivo: los animales vuelven al inventario',
  })
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.cancel(actor, id, dto.reason);
  }

  // ---------- Pagos ----------

  @Post('sales/:id/payments')
  @RequirePermissions(PERMISSIONS.SALES_COLLECT, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({ summary: 'Registrar un pago (genera un recibo)' })
  addPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.service.addPayment(actor, id, dto);
  }

  @Post('sales/:id/payments/:paymentId/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SALES_COLLECT, PERMISSIONS.ANIMALS_READ_PRICE)
  @ApiOperation({ summary: 'Anular un pago, con motivo' })
  voidPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.voidPayment(actor, id, paymentId, dto.reason);
  }

  @Get('sales/:id/payments/:paymentId/receipt.pdf')
  @RequirePermissions(PERMISSIONS.SALES_READ, PERMISSIONS.ANIMALS_READ_PRICE)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Recibo de pago en PDF' })
  async receipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return pdfFile(await this.service.receipt(id, paymentId));
  }

  // ---------- Comisión ----------

  @Post('sales/:id/commission-payment')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(
    PERMISSIONS.SALES_COMMISSIONS,
    PERMISSIONS.ANIMALS_READ_PRICE,
  )
  @ApiOperation({ summary: 'Marcar como pagada la comisión de la venta' })
  payCommission(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayCommissionDto,
  ) {
    return this.service.payCommission(actor, id, dto.paidOn);
  }

  @Delete('sales/:id/commission-payment')
  @RequirePermissions(
    PERMISSIONS.SALES_COMMISSIONS,
    PERMISSIONS.ANIMALS_READ_PRICE,
  )
  @ApiOperation({
    summary: 'Quitar el pago de la comisión (registrado por error)',
  })
  undoCommission(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.undoCommissionPayment(actor, id);
  }

  // ---------- Ficha del animal ----------

  @Get('animals/:animalId/commercial')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Oferta, reserva y venta vigentes del animal' })
  commercial(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('animalId', ParseUUIDPipe) animalId: string,
  ) {
    return this.service.commercial(actor, animalId);
  }
}
