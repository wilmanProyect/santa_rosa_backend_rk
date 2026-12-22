import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Inject,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { GenerateAnimalCertificateUseCase } from '../../application/use-cases/animals/generate-animal-certificate.use-case';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { RequirePermissions } from '@modules/auth/infrastructure/decorators/require-permissions.decorator';
import { CurrentUser } from '@modules/auth/infrastructure/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import type { UploadedFileData } from '@shared/infrastructure/storage/uploaded-file';
import { contentDisposition } from '@shared/infrastructure/storage/s3-file-storage.adapter';
import { CreateAnimalUseCase } from '../../application/use-cases/animals/create-animal.use-case';
import { UpdateAnimalUseCase } from '../../application/use-cases/animals/update-animal.use-case';
import { GetAnimalUseCase } from '../../application/use-cases/animals/get-animal.use-case';
import { ListAnimalsUseCase } from '../../application/use-cases/animals/list-animals.use-case';
import { ChangeAnimalStatusUseCase } from '../../application/use-cases/animals/change-animal-status.use-case';
import { DeleteAnimalUseCase } from '../../application/use-cases/animals/delete-animal.use-case';
import {
  CERTIFICATE_MAX_BYTES,
  UploadAnimalCertificateUseCase,
} from '../../application/use-cases/animals/upload-animal-certificate.use-case';
import { GetAnimalCertificateUseCase } from '../../application/use-cases/animals/get-animal-certificate.use-case';
import { DeleteAnimalCertificateUseCase } from '../../application/use-cases/animals/delete-animal-certificate.use-case';
import { CreateAnimalDto } from '../../application/dtos/create-animal.dto';
import { UpdateAnimalDto } from '../../application/dtos/update-animal.dto';
import { ListAnimalsQueryDto } from '../../application/dtos/list-animals-query.dto';
import { ChangeAnimalStatusDto } from '../../application/dtos/change-animal-status.dto';
import { AnimalPresenter } from '../presenters/animal.presenter';
import type { PriceContext } from '../presenters/animal.presenter';
import { ExchangeRatesService } from '@modules/exchange-rates/application/exchange-rates.service';
import { AnimalPhotoUrlService } from '../../application/services/animal-photo-url.service';
import { HealthRecordService } from '../../application/use-cases/health/health-record.service';
import { ANIMAL_WEIGHING_REPOSITORY } from '../../domain/repositories/animal-weighing.repository.interface';
import { ANIMAL_REPOSITORY } from '../../domain/repositories/animal.repository.interface';
import type { IAnimalRepository } from '../../domain/repositories/animal.repository.interface';
import { NameCheckQueryDto } from '../../application/dtos/name-check-query.dto';
import type { IAnimalWeighingRepository } from '../../domain/repositories/animal-weighing.repository.interface';
import { Animal } from '../../domain/models/animal.model';
import {
  animalAge,
  animalGrowth,
} from '../../application/services/animal-growth';
import {
  AUDIT_EVENTS,
  AuditEventType,
} from '@shared/application/ports/audit-events.interface';
import type { IAuditEvents } from '@shared/application/ports/audit-events.interface';

@ApiTags('Animales')
@ApiBearerAuth()
@Controller('animals')
export class AnimalController {
  constructor(
    private readonly createAnimalUseCase: CreateAnimalUseCase,
    private readonly updateAnimalUseCase: UpdateAnimalUseCase,
    private readonly getAnimalUseCase: GetAnimalUseCase,
    private readonly listAnimalsUseCase: ListAnimalsUseCase,
    private readonly changeAnimalStatusUseCase: ChangeAnimalStatusUseCase,
    private readonly deleteAnimalUseCase: DeleteAnimalUseCase,
    private readonly uploadCertificateUseCase: UploadAnimalCertificateUseCase,
    private readonly getCertificateUseCase: GetAnimalCertificateUseCase,
    private readonly deleteCertificateUseCase: DeleteAnimalCertificateUseCase,
    private readonly generateCertificateUseCase: GenerateAnimalCertificateUseCase,
    private readonly photoUrls: AnimalPhotoUrlService,
    private readonly health: HealthRecordService,
    @Inject(ANIMAL_WEIGHING_REPOSITORY)
    private readonly weighingRepository: IAnimalWeighingRepository,
    @Inject(AUDIT_EVENTS) private readonly auditEvents: IAuditEvents,
    @Inject(ANIMAL_REPOSITORY)
    private readonly animalRepository: IAnimalRepository,
    private readonly rates: ExchangeRatesService,
  ) {}

  @Post()
  @RequirePermissions(PERMISSIONS.ANIMALS_CREATE)
  @ApiOperation({
    summary: 'Registrar un animal de la cabaña o un animal externo',
  })
  @ApiResponse({ status: 201, description: 'Animal registrado.' })
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateAnimalDto,
  ) {
    assertCanSetPrice(actor, dto);
    const animal = await this.createAnimalUseCase.execute(actor.id, dto);
    return this.present(animal, actor);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary: 'Listar animales (paginado, con búsqueda y filtros)',
  })
  async findAll(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListAnimalsQueryDto,
  ) {
    const result = await this.listAnimalsUseCase.execute(
      {
        search: query.search,
        isExternal: query.isExternal ?? false,
        species: query.species,
        sex: query.sex,
        status: query.status,
        geneticCategory: query.geneticCategory,
        breedId: query.breedId,
        colorId: query.colorId,
        parentId: query.parentId,
        identifierException: query.identifierException,
        locationId: query.locationId,
        groupId: query.groupId,
        unplaced: query.unplaced,
        ageStage: query.ageStage,
        minAgeMonths: query.minAgeMonths,
        maxAgeMonths: query.maxAgeMonths,
      },
      { page: query.page, limit: query.limit },
    );
    const ids = result.items.map((animal) => animal.getId());
    const [primaryPhotos, placements, price] = await Promise.all([
      this.photoUrls.primaryPhotos(ids),
      this.animalRepository.findPlacements(ids),
      this.priceContext(actor),
    ]);
    return {
      ...result,
      items: result.items.map((animal) =>
        AnimalPresenter.toSummary(
          animal,
          primaryPhotos.get(animal.getId()) ?? null,
          price,
          placements.get(animal.getId()) ?? null,
        ),
      ),
    };
  }

  @Get('name-check')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({
    summary:
      'Animales de la especie con ese nombre (aviso de nombre repetido mientras se escribe; no impide registrar)',
  })
  async nameCheck(@Query() query: NameCheckQueryDto) {
    const matches = await this.animalRepository.findNameMatches(query);
    return {
      duplicated: matches.length > 0,
      message: nameDuplicateMessage(query.name, matches.length),
      animals: matches,
    };
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @ApiOperation({ summary: 'Obtener un animal' })
  async findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const animal = await this.getAnimalUseCase.execute(id);
    return this.present(animal, actor);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.ANIMALS_UPDATE)
  @ApiOperation({ summary: 'Actualizar los datos de un animal' })
  async update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnimalDto,
  ) {
    assertCanSetPrice(actor, dto);
    const animal = await this.updateAnimalUseCase.execute(actor.id, id, dto);
    return this.present(animal, actor);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.ANIMALS_CHANGE_STATUS)
  @ApiOperation({
    summary:
      'Registrar la salida del animal (muerte, venta, faena, regalo, intercambio). La faena se bloquea en período de retiro.',
  })
  async changeStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeAnimalStatusDto,
  ) {
    const { animal, warnings } = await this.changeAnimalStatusUseCase.execute(
      actor,
      id,
      dto,
    );
    return { ...(await this.present(animal, actor)), warnings };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.ANIMALS_DELETE)
  @ApiOperation({
    summary: 'Eliminar un animal registrado por error (borrado lógico)',
  })
  async remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.deleteAnimalUseCase.execute(actor.id, id);
  }

  // ---------- Certificado ABSID escaneado ----------

  @Put(':id/certificate-file')
  @RequirePermissions(PERMISSIONS.ANIMALS_UPDATE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: CERTIFICATE_MAX_BYTES, files: 1 },
      // Conserva tildes y ñ en el nombre del archivo.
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
      'Adjuntar o reemplazar el certificado ABSID escaneado (PDF, JPG, PNG o WEBP, máx. 10 MB)',
  })
  async uploadCertificate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileData | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Adjunte el archivo en el campo "file"');
    }
    const animal = await this.uploadCertificateUseCase.execute(actor.id, id, {
      content: file.buffer,
      originalName: file.originalname,
    });
    return this.present(animal, actor);
  }

  @Get(':id/certificate-file')
  @RequirePermissions(PERMISSIONS.ANIMALS_READ)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: 'Descargar el certificado ABSID escaneado' })
  async downloadCertificate(@Param('id', ParseUUIDPipe) id: string) {
    const { file, content } = await this.getCertificateUseCase.execute(id);
    return new StreamableFile(content, {
      type: file.mimeType,
      length: content.length,
      disposition: contentDisposition(file.originalName, false),
    });
  }

  @Delete(':id/certificate-file')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.ANIMALS_UPDATE)
  @ApiOperation({ summary: 'Quitar el certificado ABSID escaneado' })
  async removeCertificate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.deleteCertificateUseCase.execute(actor.id, id);
  }

  // ---------- Certificado del animal (generado) ----------

  @Get(':id/certificate')
  @RequirePermissions(PERMISSIONS.ANIMALS_ISSUE_CERTIFICATE)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary:
      'Generar el certificado del animal en PDF (identificación, ABSID, origen, estado, genealogía, pesos y registro sanitario)',
  })
  async generateCertificate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('download', new ParseBoolPipe({ optional: true }))
    download: boolean | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const certificate = await this.generateCertificateUseCase.execute(
      actor.id,
      id,
    );
    await this.auditEvents.record({
      event: AuditEventType.CERTIFICATE_ISSUED,
      entity: 'animals',
      recordId: id,
      animalIds: [id],
      summary: `Certificado N.º ${certificate.number}`,
      details: { number: certificate.number },
    });
    res.setHeader('X-Certificate-Number', certificate.number);
    return new StreamableFile(certificate.content, {
      type: 'application/pdf',
      length: certificate.content.length,
      disposition: contentDisposition(certificate.fileName, download === true),
    });
  }

  /** Ficha completa, con la miniatura de su foto principal. */
  /** null si el usuario no ve precios; si los ve, el último tipo de cambio. */
  private async priceContext(
    actor: AuthenticatedUser,
  ): Promise<PriceContext | null> {
    if (!canSeePrice(actor)) return null;
    const latest = await this.rates.latest();
    return { rate: latest ? { date: latest.date, rate: latest.rate } : null };
  }

  private async present(animal: Animal, actor: AuthenticatedUser) {
    const name = animal.getName();
    const [
      primaryPhotos,
      weights,
      weighings,
      withdrawal,
      nameDuplicates,
      placements,
      price,
    ] = await Promise.all([
      this.photoUrls.primaryPhotos([animal.getId()]),
      this.weighingRepository.findSummary(animal.getId()),
      this.weighingRepository.findByAnimal(animal.getId()),
      this.health.withdrawal(animal),
      name
        ? this.animalRepository.findNameMatches({
            species: animal.getSpecies(),
            name,
            excludeId: animal.getId(),
          })
        : Promise.resolve([]),
      this.animalRepository.findPlacements([animal.getId()]),
      this.priceContext(actor),
    ]);
    return AnimalPresenter.toResponse(animal, {
      primaryPhoto: primaryPhotos.get(animal.getId()) ?? null,
      weights,
      withdrawal,
      price,
      nameDuplicates,
      age: animalAge(animal),
      growth: animalGrowth(animal, weighings),
      placement: placements.get(animal.getId()) ?? null,
    });
  }
}

function nameDuplicateMessage(name: string, count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? `Ya hay otro animal llamado "${name.trim()}". Puede registrarlo igual.`
    : `Ya hay ${count} animales llamados "${name.trim()}". Puede registrarlo igual.`;
}

/** Quien carga el precio también lo ve, aunque no tenga animals:read-price. */
function canSeePrice(actor: AuthenticatedUser): boolean {
  return (
    actor.permissions.includes(PERMISSIONS.ANIMALS_READ_PRICE) ||
    actor.permissions.includes(PERMISSIONS.ANIMALS_SET_PRICE)
  );
}

function assertCanSetPrice(
  actor: AuthenticatedUser,
  dto: { price?: number | null; priceCurrency?: unknown },
): void {
  if (
    (dto.price !== undefined || dto.priceCurrency !== undefined) &&
    !actor.permissions.includes(PERMISSIONS.ANIMALS_SET_PRICE)
  ) {
    throw new ForbiddenException(
      'No tiene permiso para asignar el precio del animal',
    );
  }
}
