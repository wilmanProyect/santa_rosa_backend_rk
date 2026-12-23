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
import { CustomersService } from '../../application/customers.service';
import { SalesService } from '../../application/sales.service';
import type { SellerView } from '../../application/sales.views';
import { pdfFile } from './offer.controller';
import {
  CreateCustomerDto,
  CreateSellerDto,
  ListCustomersQueryDto,
  ListSellersQueryDto,
  UpdateCustomerDto,
  UpdateSellerDto,
} from '../../application/dtos/customer.dto';

@ApiTags('Comercialización')
@ApiBearerAuth()
@Controller('customers')
export class CustomerController {
  constructor(
    private readonly service: CustomersService,
    private readonly sales: SalesService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Listar clientes' })
  findAll(@Query() query: ListCustomersQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({ summary: 'Cliente con sus compras y su saldo' })
  findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sales.customerDetail(actor, id);
  }

  @Get(':id/statement.pdf')
  @RequirePermissions(PERMISSIONS.SALES_READ, PERMISSIONS.ANIMALS_READ_PRICE)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary:
      'Estado de cuenta del cliente en PDF (ventas vigentes, saldos por moneda y detalle)',
  })
  async statement(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return pdfFile(await this.sales.customerStatement(actor, id));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Crear un cliente' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateCustomerDto,
  ) {
    return this.service.create(actor.id, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Editar un cliente' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.service.update(actor.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Eliminar un cliente sin ventas ni reservas' })
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(actor.id, id);
  }
}

@ApiTags('Comercialización')
@ApiBearerAuth()
@Controller('sellers')
export class SellerController {
  constructor(private readonly service: CustomersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SALES_READ)
  @ApiOperation({
    summary: 'Listar vendedores (su comisión, solo con sales:commissions)',
  })
  async findAll(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListSellersQueryDto,
  ) {
    const sellers = await this.service.listSellers(query.isActive);
    return sellers.map((s) => presentSeller(s, actor));
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SALES_COMMISSIONS)
  @ApiOperation({ summary: 'Crear un vendedor con su comisión' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateSellerDto,
  ) {
    return this.service.createSeller(actor.id, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.SALES_COMMISSIONS)
  @ApiOperation({
    summary: 'Editar o desactivar un vendedor (no cambia las ventas hechas)',
  })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSellerDto,
  ) {
    return this.service.updateSeller(actor.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.SALES_COMMISSIONS)
  @ApiOperation({ summary: 'Eliminar un vendedor sin ventas' })
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeSeller(actor.id, id);
  }
}

function presentSeller(
  { commissionType, commissionValue, ...seller }: SellerView,
  actor: AuthenticatedUser,
) {
  return actor.permissions.includes(PERMISSIONS.SALES_COMMISSIONS)
    ? { ...seller, commissionType, commissionValue }
    : seller;
}
