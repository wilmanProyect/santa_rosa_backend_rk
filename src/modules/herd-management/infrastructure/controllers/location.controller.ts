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
import { LocationsService } from '../../application/locations.service';
import {
  CreateLocationDto,
  ListLocationsQueryDto,
  UpdateLocationDto,
} from '../../application/dtos/location.dto';
import { HerdPresenter } from '../presenters/herd.presenters';

@ApiTags('Ubicaciones y lotes')
@ApiBearerAuth()
@Controller('locations')
export class LocationController {
  constructor(private readonly service: LocationsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({ summary: 'Listar ubicaciones (corrales) con su ocupación' })
  async findAll(@Query() query: ListLocationsQueryDto) {
    const rows = await this.service.list(query);
    return rows.map((r) => HerdPresenter.location(r.location, r.occupancy));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({ summary: 'Ubicación con los animales que están hoy en ella' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const detail = await this.service.detail(id);
    return {
      ...HerdPresenter.location(detail.location, detail.occupancy),
      animals: detail.animals.map((a) => HerdPresenter.placedAnimal(a)),
    };
  }

  @Post()
  @RequirePermissions(PERMISSIONS.LOCATIONS_MANAGE)
  @ApiOperation({ summary: 'Crear una ubicación' })
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateLocationDto,
  ) {
    const location = await this.service.create(actor.id, dto);
    return HerdPresenter.location(location, {
      animals: 0,
      males: 0,
      females: 0,
    });
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.LOCATIONS_MANAGE)
  @ApiOperation({
    summary: 'Editar una ubicación, o activarla/desactivarla (isActive)',
  })
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLocationDto,
  ) {
    await this.service.update(actor.id, id, dto);
    return this.findOne(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.LOCATIONS_MANAGE)
  @ApiOperation({
    summary: 'Eliminar una ubicación (solo si nunca tuvo animales)',
  })
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.service.remove(actor.id, id);
  }
}
