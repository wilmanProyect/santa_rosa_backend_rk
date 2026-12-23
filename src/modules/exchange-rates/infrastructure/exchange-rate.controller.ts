import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { ExchangeRatesService } from '../application/exchange-rates.service';
import {
  ExchangeRateDateDto,
  ListExchangeRatesQueryDto,
  SetExchangeRateDto,
} from '../application/exchange-rate.dto';

/** Consultarlo está abierto a todo el personal; registrarlo pide permiso. */
@ApiTags('Tipo de cambio')
@ApiBearerAuth()
@Controller('exchange-rates')
export class ExchangeRateController {
  constructor(private readonly service: ExchangeRatesService) {}

  @Get()
  @ApiOperation({ summary: 'Historial del tipo de cambio del dólar' })
  findAll(@Query() query: ListExchangeRatesQueryDto) {
    return this.service.list(query);
  }

  @Get('current')
  @ApiOperation({ summary: 'Tipo de cambio de hoy y el último registrado' })
  current() {
    return this.service.current();
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @ApiOperation({
    summary:
      'Traer el tipo de cambio oficial del BCB (no pisa lo registrado a mano)',
  })
  sync(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.syncOfficial(actor.id);
  }

  @Put(':date')
  @RequirePermissions(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @ApiOperation({ summary: 'Registrar o corregir el de una fecha' })
  set(
    @CurrentUser() actor: AuthenticatedUser,
    @Param() { date }: ExchangeRateDateDto,
    @Body() dto: SetExchangeRateDto,
  ) {
    return this.service.set(actor.id, date, dto.rate);
  }

  @Delete(':date')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.EXCHANGE_RATES_MANAGE)
  @ApiOperation({ summary: 'Quitar el de una fecha, registrado por error' })
  remove(@Param() { date }: ExchangeRateDateDto): Promise<void> {
    return this.service.remove(date);
  }
}
