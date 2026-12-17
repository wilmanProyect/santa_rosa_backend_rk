import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { IndicatorsService } from '../application/indicators.service';
import {
  GrowthQueryDto,
  InventoryFlowQueryDto,
  PeriodQueryDto,
  SpeciesQueryDto,
} from '../application/indicators.dto';

@ApiTags('Indicadores')
@ApiBearerAuth()
@Controller('indicators')
export class IndicatorsController {
  constructor(private readonly indicators: IndicatorsService) {}

  @Get('herd')
  @RequirePermissions(PERMISSIONS.INDICATORS_READ, PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary:
      'Composición del rebaño hoy: por especie, etapa de edad, categoría de pista y categoría genética',
  })
  herd(@Query() query: SpeciesQueryDto) {
    return this.indicators.herd(query.species);
  }

  @Get('inventory-flow')
  @RequirePermissions(PERMISSIONS.INDICATORS_READ, PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary:
      'Evolución mensual del inventario: existencias, entradas por origen y salidas por motivo (máx. 60 meses)',
  })
  inventoryFlow(@Query() query: InventoryFlowQueryDto) {
    return this.indicators.inventoryFlow(query);
  }

  @Get('growth')
  @RequirePermissions(PERMISSIONS.INDICATORS_READ, PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary:
      'Crecimiento de los nacidos en el período: pesos ajustados a 90, 180 y 365 días y ganancias diarias, por sexo, tipo de parto y padre',
  })
  growth(@Query() query: GrowthQueryDto) {
    return this.indicators.growth(query);
  }

  @Get('mortality')
  @RequirePermissions(PERMISSIONS.INDICATORS_READ, PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary:
      'Mortalidad del período: muertes por causa, edad y mes; tasa sobre animales expuestos; pre-destete y al nacer',
  })
  mortality(@Query() query: PeriodQueryDto) {
    return this.indicators.mortality(query);
  }

  @Get('health-costs')
  @RequirePermissions(PERMISSIONS.INDICATORS_READ, PERMISSIONS.HEALTH_READ)
  @ApiOperation({
    summary:
      'Costos del registro sanitario del período: total, por tipo, por mes, por producto y por animal',
  })
  healthCosts(@Query() query: PeriodQueryDto) {
    return this.indicators.healthCosts(query);
  }
}
