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
import { NewbornProtocolService } from '../application/newborn-protocol.service';
import {
  ApplyStepDto,
  CreateProtocolStepDto,
  PendingQueryDto,
  ProtocolSettingsDto,
  UpdateProtocolStepDto,
} from '../application/newborn-protocol.dto';

/**
 * Protocolo de recién nacidos: pasos por edad con sus productos y dosis, la
 * lista de crías con pasos pendientes y el registro de lo aplicado u omitido.
 */
@ApiTags('Sanidad')
@ApiBearerAuth()
@Controller('newborn-protocol')
export class NewbornProtocolController {
  constructor(private readonly service: NewbornProtocolService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.HEALTH_READ)
  @ApiOperation({
    summary: 'El protocolo: pasos, productos y desde qué nacimiento se sigue',
  })
  get() {
    return this.service.get();
  }

  @Put('settings')
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_PROTOCOL)
  @ApiOperation({
    summary: 'Desde qué fecha de nacimiento se siguen las crías',
  })
  settings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ProtocolSettingsDto,
  ) {
    return this.service.setTrackingFrom(actor.id, dto.trackingFrom);
  }

  @Post('steps')
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_PROTOCOL)
  @ApiOperation({ summary: 'Agregar un paso al protocolo' })
  createStep(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateProtocolStepDto,
  ) {
    return this.service.createStep(actor.id, dto);
  }

  @Patch('steps/:id')
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_PROTOCOL)
  @ApiOperation({
    summary: 'Editar un paso (productos, dosis, edad) o desactivarlo',
  })
  updateStep(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProtocolStepDto,
  ) {
    return this.service.updateStep(actor.id, id, dto);
  }

  @Delete('steps/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_PROTOCOL)
  @ApiOperation({ summary: 'Borrar un paso que nunca se aplicó' })
  removeStep(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeStep(id);
  }

  @Get('pending')
  @RequirePermissions(PERMISSIONS.HEALTH_READ)
  @ApiOperation({ summary: 'Crías con pasos atrasados, de hoy o próximos' })
  pending(@Query() query: PendingQueryDto) {
    return this.service.pending(query);
  }

  @Get('animals/:animalId')
  @RequirePermissions(PERMISSIONS.HEALTH_READ)
  @ApiOperation({ summary: 'El protocolo de una cría, paso por paso' })
  forAnimal(@Param('animalId', ParseUUIDPipe) animalId: string) {
    return this.service.forAnimal(animalId);
  }

  @Post('apply')
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_WRITE)
  @ApiOperation({
    summary:
      'Aplicar u omitir los productos de un paso a una o varias crías (descuenta las dosis del inventario)',
  })
  apply(@CurrentUser() actor: AuthenticatedUser, @Body() dto: ApplyStepDto) {
    return this.service.apply(actor.id, dto);
  }

  @Delete('applications/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.HEALTH_READ, PERMISSIONS.HEALTH_WRITE)
  @ApiOperation({
    summary:
      'Deshacer: una omisión vuelve a pendiente; una aplicación borra su registro sanitario',
  })
  removeApplication(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeApplication(actor.id, id);
  }
}
