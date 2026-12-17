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
import { AnimalGroupsService } from '../../application/animal-groups.service';
import {
  CloseAnimalGroupDto,
  CreateAnimalGroupDto,
  ListAnimalGroupsQueryDto,
  UpdateAnimalGroupDto,
} from '../../application/dtos/animal-group.dto';
import { HerdPresenter } from '../presenters/herd.presenters';

@ApiTags('Ubicaciones y lotes')
@ApiBearerAuth()
@Controller('animal-groups')
export class AnimalGroupController {
  constructor(private readonly service: AnimalGroupsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary: 'Listar lotes de manejo con su cantidad de animales',
  })
  async findAll(@Query() query: ListAnimalGroupsQueryDto) {
    const rows = await this.service.list(query);
    return rows.map((r) => HerdPresenter.group(r.group, r.occupancy));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({ summary: 'Lote con los animales que están hoy en él' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const detail = await this.service.detail(id);
    return {
      ...HerdPresenter.group(detail.group, detail.occupancy),
      animals: detail.animals.map((a) => HerdPresenter.placedAnimal(a)),
    };
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ANIMAL_GROUPS_MANAGE)
  @ApiOperation({ summary: 'Crear un lote de manejo' })
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateAnimalGroupDto,
  ) {
    const group = await this.service.create(actor.id, dto);
    return HerdPresenter.group(group, { animals: 0, males: 0, females: 0 });
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.ANIMAL_GROUPS_MANAGE)
  @ApiOperation({ summary: 'Editar un lote (nombre, propósito, apertura)' })
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnimalGroupDto,
  ) {
    await this.service.update(actor.id, id, dto);
    return this.findOne(id);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ANIMAL_GROUPS_MANAGE)
  @ApiOperation({ summary: 'Cerrar un lote (debe estar vacío)' })
  async close(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseAnimalGroupDto,
  ) {
    await this.service.close(actor.id, id, dto);
    return this.findOne(id);
  }

  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ANIMAL_GROUPS_MANAGE)
  @ApiOperation({ summary: 'Reabrir un lote cerrado' })
  async reopen(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.service.reopen(actor.id, id);
    return this.findOne(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.ANIMAL_GROUPS_MANAGE)
  @ApiOperation({ summary: 'Eliminar un lote (solo si nunca tuvo animales)' })
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.service.remove(actor.id, id);
  }
}
