import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FILE_STORAGE } from '@shared/application/ports/file-storage.interface';
import type { IFileStorage } from '@shared/application/ports/file-storage.interface';
import { IMAGE_PROCESSOR } from '@shared/application/ports/image-processor.interface';
import type { IImageProcessor } from '@shared/application/ports/image-processor.interface';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';
import { classifyAge } from '@modules/animals/domain/animal-age';
import { growthProfile } from '@modules/animals/domain/growth';
import { daysBetween } from '@modules/animals/domain/models/animal-event-date';
import { ANIMAL_PHOTO_REPOSITORY } from '@modules/animals/domain/repositories/animal-photo.repository.interface';
import type { IAnimalPhotoRepository } from '@modules/animals/domain/repositories/animal-photo.repository.interface';
import { AnimalPhotoUrlService } from '@modules/animals/application/services/animal-photo-url.service';
import { farmProfile } from '@modules/animals/application/services/farm-profile';
import {
  OfferFilters,
  OfferRepository,
  SellableAnimal,
} from '../infrastructure/persistence/offer.repository';
import { SalesPdfRenderer } from '../infrastructure/pdf/sales-pdf.renderer';
import {
  CommissionType,
  OfferCloseReason,
  ReservationStatus,
} from '../domain/sales.enums';
import { assertCommission } from '../domain/sale-rules';
import { ExchangeRatesService } from '@modules/exchange-rates/application/exchange-rates.service';
import {
  CURRENCY_SYMBOL,
  Currency,
  convert,
} from '@modules/exchange-rates/domain/currency';
import { CustomersService, cleanText } from './customers.service';
import type {
  CatalogPdfQueryDto,
  CreateOffersDto,
  CreateReservationDto,
  ListReservationsQueryDto,
  UpdateOfferDto,
  UpdateReservationDto,
} from './dtos/offer.dto';
import type { OfferRow, OfferView, ReservationView } from './sales.views';

/** Animales por catálogo en PDF: cada uno lleva su foto. */
export const MAX_CATALOG_ANIMALS = 200;
const PHOTO_MAX_SIDE = 420;
/** Fotos que se leen y convierten a la vez. */
const PHOTO_BATCH = 6;

export const canSeeAmounts = (actor: Pick<AuthenticatedUser, 'permissions'>) =>
  actor.permissions.includes(PERMISSIONS.ANIMALS_READ_PRICE);

@Injectable()
export class OffersService {
  constructor(
    private readonly repository: OfferRepository,
    private readonly customers: CustomersService,
    private readonly rates: ExchangeRatesService,
    private readonly photoUrls: AnimalPhotoUrlService,
    @Inject(ANIMAL_PHOTO_REPOSITORY)
    private readonly photos: IAnimalPhotoRepository,
    @Inject(FILE_STORAGE) private readonly storage: IFileStorage,
    @Inject(IMAGE_PROCESSOR) private readonly images: IImageProcessor,
    private readonly pdf: SalesPdfRenderer,
    private readonly config: ConfigService,
  ) {}

  // ---------- Animales en oferta ----------

  async list(
    actor: AuthenticatedUser,
    filters: OfferFilters,
    pagination: PaginationParams,
  ): Promise<Paginated<OfferView>> {
    const page = await this.repository.findOpen(filters, pagination, today());
    return { ...page, items: await this.present(actor, page.items) };
  }

  async get(actor: AuthenticatedUser, id: string): Promise<OfferView> {
    const [view] = await this.present(actor, [await this.find(id)]);
    return view;
  }

  /** Pone animales en oferta: o entran todos o ninguno. */
  async create(
    actor: AuthenticatedUser,
    dto: CreateOffersDto,
  ): Promise<OfferView[]> {
    const ids = dto.items.map((i) => i.animalId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Hay animales repetidos en la oferta');
    }
    if (
      (dto.commission || dto.items.some((i) => i.commission)) &&
      !actor.permissions.includes(PERMISSIONS.SALES_COMMISSIONS)
    ) {
      throw new ForbiddenException(
        `Indicar la comisión requiere el permiso ${PERMISSIONS.SALES_COMMISSIONS}`,
      );
    }
    for (const c of [dto.commission, ...dto.items.map((i) => i.commission)]) {
      if (c) assertCommission(c);
    }
    const animals = await this.sellable(ids);
    let rate: number | null | undefined;
    const offers: {
      animalId: string;
      currency: Currency;
      listPrice: number;
      notes: string | null;
      commission: { type: CommissionType; value: number } | null;
    }[] = [];
    for (const item of dto.items) {
      const animal = animals.get(item.animalId)!;
      if (animal.offerId) {
        throw new ConflictException(`${animal.label} ya está en oferta`);
      }
      // Sin precio de lista se usa el del animal, en su moneda salvo que la
      // oferta pida otra: entonces se convierte con el último tipo de cambio.
      const currency =
        item.currency ?? (item.listPrice ? Currency.BOB : animal.priceCurrency);
      let listPrice = item.listPrice ?? null;
      if (!listPrice && animal.price) {
        listPrice = animal.price;
        if (animal.priceCurrency !== currency) {
          if (rate === undefined)
            rate = (await this.rates.latest())?.rate ?? null;
          if (!rate) {
            throw new DomainError(
              `Indique el precio de lista de ${animal.label}: el del animal está en ${CURRENCY_SYMBOL[animal.priceCurrency]} y no hay tipo de cambio registrado`,
            );
          }
          listPrice = convert(listPrice, animal.priceCurrency, currency, rate);
        }
      }
      if (!listPrice) {
        throw new DomainError(
          `Indique el precio de lista de ${animal.label}: el animal no tiene precio registrado`,
        );
      }
      offers.push({
        animalId: item.animalId,
        currency,
        listPrice,
        notes: cleanText(item.notes),
        commission: item.commission ?? dto.commission ?? null,
      });
    }
    const created = await this.repository.createMany(offers, today(), actor.id);
    return this.present(
      actor,
      await Promise.all(created.map((id) => this.find(id))),
    );
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateOfferDto,
  ): Promise<OfferView> {
    const offer = await this.findOpen(id);
    if (
      dto.commission !== undefined &&
      !actor.permissions.includes(PERMISSIONS.SALES_COMMISSIONS)
    ) {
      throw new ForbiddenException(
        `Cambiar la comisión requiere el permiso ${PERMISSIONS.SALES_COMMISSIONS}`,
      );
    }
    if (dto.commission) assertCommission(dto.commission);
    const currency = dto.currency ?? offer.currency;
    if (currency !== offer.currency && !dto.listPrice) {
      throw new DomainError(
        'Al cambiar la moneda, indique también el precio de lista',
      );
    }
    await this.repository.update(
      id,
      {
        currency,
        listPrice: dto.listPrice ?? offer.listPrice,
        notes: dto.notes === undefined ? offer.notes : cleanText(dto.notes),
        commission:
          dto.commission === undefined ? offer.commission : dto.commission,
      },
      actor.id,
    );
    return this.get(actor, id);
  }

  async withdraw(actor: AuthenticatedUser, id: string): Promise<OfferView> {
    await this.findOpen(id);
    await this.repository.withdraw(id, today(), actor.id);
    return this.get(actor, id);
  }

  /** Catálogo en PDF para ferias, remates o clientes. */
  async catalog(
    actor: AuthenticatedUser,
    query: CatalogPdfQueryDto,
  ): Promise<{ fileName: string; content: Buffer }> {
    const prices = query.prices ?? true;
    if (prices && !canSeeAmounts(actor)) {
      throw new ForbiddenException(
        `El catálogo con precios requiere el permiso ${PERMISSIONS.ANIMALS_READ_PRICE}. Use prices=false para emitirlo sin precios.`,
      );
    }
    const page = await this.repository.findOpen(
      {
        species: query.species,
        sex: query.sex,
        reserved: query.includeReserved ? undefined : false,
      },
      { page: 1, limit: MAX_CATALOG_ANIMALS },
      today(),
    );
    if (page.total === 0) {
      throw new DomainError('No hay animales en oferta con esos filtros');
    }
    if (page.total > MAX_CATALOG_ANIMALS) {
      throw new DomainError(
        `El catálogo admite hasta ${MAX_CATALOG_ANIMALS} animales y hay ${page.total}: filtre por especie o sexo`,
      );
    }
    const content = await this.pdf.catalog({
      farm: farmProfile(this.config),
      title: cleanText(query.title),
      date: today(),
      showPrices: prices,
      rate: await this.rates.latest(),
      animals: page.items.map((row) => ({ ...describeOffer(row), row })),
      photos: await this.photoFiles(page.items.map((o) => o.animal.id)),
    });
    return { fileName: `catalogo-${today()}.pdf`, content };
  }

  // ---------- Reservas ----------

  listReservations(
    query: ListReservationsQueryDto,
  ): Promise<Paginated<ReservationView>> {
    return this.repository.findReservations(query, query, today());
  }

  async getReservation(id: string): Promise<ReservationView> {
    const reservation = await this.repository.findReservation(id, today());
    if (!reservation) throw new NotFoundException('Reserva no encontrada');
    return reservation;
  }

  async reserve(
    actorId: string,
    dto: CreateReservationDto,
  ): Promise<ReservationView> {
    await this.customers.get(dto.customerId);
    const animal = (await this.sellable([dto.animalId])).get(dto.animalId)!;
    assertExpiry(dto.expiresOn);
    const current = await this.activeReservation(dto.animalId);
    if (current) {
      throw new ConflictException(
        `${animal.label} ya está reservado para ${current.customer.name} hasta el ${current.expiresOn.split('-').reverse().join('/')}`,
      );
    }
    const id = await this.repository.createReservation(
      {
        animalId: dto.animalId,
        customerId: dto.customerId,
        reservedOn: today(),
        expiresOn: dto.expiresOn,
        notes: cleanText(dto.notes),
      },
      actorId,
    );
    return this.getReservation(id);
  }

  async updateReservation(
    actorId: string,
    id: string,
    dto: UpdateReservationDto,
  ): Promise<ReservationView> {
    const current = await this.activeReservationById(id);
    const expiresOn = dto.expiresOn ?? current.expiresOn;
    assertExpiry(expiresOn);
    await this.repository.updateReservation(
      id,
      {
        expiresOn,
        notes: dto.notes === undefined ? current.notes : cleanText(dto.notes),
      },
      actorId,
    );
    return this.getReservation(id);
  }

  async cancelReservation(
    actorId: string,
    id: string,
    reason: string,
  ): Promise<ReservationView> {
    await this.activeReservationById(id);
    await this.repository.cancelReservation(id, reason.trim(), actorId);
    return this.getReservation(id);
  }

  // ---------- Compartido con las ventas ----------

  /** Animales que se pueden ofrecer, reservar o vender: propios y en la cabaña. */
  async sellable(ids: string[]): Promise<Map<string, SellableAnimal>> {
    const animals = await this.repository.findSellable(ids);
    const missing = ids.filter((id) => !animals.has(id));
    if (missing.length > 0) {
      throw new NotFoundException(
        `No se encontraron ${missing.length} de los animales indicados: ${missing.slice(0, 10).join(', ')}`,
      );
    }
    for (const animal of animals.values()) {
      if (animal.isExternal) {
        throw new DomainError(
          `${animal.label} es un animal externo: no pertenece a la cabaña`,
        );
      }
      if (animal.status !== AnimalStatus.ALIVE) {
        throw new ConflictException(`${animal.label} ya no está en la cabaña`);
      }
    }
    return animals;
  }

  /** Situación comercial del animal. */
  async ofAnimal(actor: AuthenticatedUser, animalId: string) {
    const offers = await this.repository.findOpen(
      { animalId },
      { page: 1, limit: 1 },
      today(),
    );
    const offer = offers.items[0];
    return {
      offer: offer
        ? {
            id: offer.id,
            offeredOn: offer.offeredOn,
            notes: offer.notes,
            currency: offer.currency,
            ...(canSeeAmounts(actor)
              ? {
                  listPrice: offer.listPrice,
                  listPriceBs: listPriceBs(
                    offer,
                    (await this.rates.latest())?.rate,
                  ),
                }
              : {}),
          }
        : null,
      reservation: await this.activeReservation(animalId),
    };
  }

  // ---------- Privados ----------

  private async activeReservation(
    animalId: string,
  ): Promise<ReservationView | null> {
    const page = await this.repository.findReservations(
      { animalId, status: ReservationStatus.ACTIVE },
      { page: 1, limit: 1 },
      today(),
    );
    return page.items[0] ?? null;
  }

  private async activeReservationById(id: string): Promise<ReservationView> {
    const reservation = await this.getReservation(id);
    if (reservation.status !== ReservationStatus.ACTIVE) {
      throw new ConflictException('La reserva ya no está activa');
    }
    return reservation;
  }

  private async find(id: string): Promise<OfferRow> {
    const offer = await this.repository.findById(id, today());
    if (!offer) throw new NotFoundException('Oferta no encontrada');
    return offer;
  }

  private async findOpen(id: string): Promise<OfferRow> {
    const offer = await this.find(id);
    if (offer.closedOn) {
      throw new ConflictException(
        offer.closeReason === OfferCloseReason.SOLD
          ? 'El animal ya se vendió: la oferta está cerrada'
          : 'La oferta ya está cerrada',
      );
    }
    return offer;
  }

  private async present(
    actor: AuthenticatedUser,
    rows: OfferRow[],
  ): Promise<OfferView[]> {
    const photos = await this.photoUrls.primaryPhotos(
      rows.map((r) => r.animal.id),
    );
    const amounts = canSeeAmounts(actor);
    const rate = (await this.rates.latest())?.rate;
    return rows.map((row) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { weighings, listPrice, commission, ...offer } = row;
      return {
        ...offer,
        ...(amounts
          ? { listPrice, listPriceBs: listPriceBs(row, rate), commission }
          : {}),
        ...describeOffer(row),
        photo: photos.get(row.animal.id) ?? null,
      };
    });
  }

  /** Foto principal en JPEG; un animal sin foto legible sale sin ella. */
  private async photoFiles(ids: string[]): Promise<Map<string, Buffer>> {
    const photos = await this.photos.findPrimaryByAnimalIds(ids);
    const result = new Map<string, Buffer>();
    for (let i = 0; i < photos.length; i += PHOTO_BATCH) {
      await Promise.all(
        photos.slice(i, i + PHOTO_BATCH).map(async (photo) => {
          try {
            const original = await this.storage.read(photo.getFile().objectKey);
            if (!original) return;
            result.set(
              photo.getAnimalId(),
              await this.images.toJpeg(original, PHOTO_MAX_SIDE),
            );
          } catch {
            // Sin foto: el catálogo se emite igual.
          }
        }),
      );
    }
    return result;
  }
}

const today = () => todayInBolivia();

/** Precio de lista en Bs; nulo si es en dólares y no hay tipo de cambio. */
function listPriceBs(
  offer: Pick<OfferRow, 'currency' | 'listPrice'>,
  rate: number | undefined,
): number | null {
  if (offer.currency === Currency.BOB) return offer.listPrice;
  return rate
    ? convert(offer.listPrice, offer.currency, Currency.BOB, rate)
    : null;
}

function assertExpiry(expiresOn: string): void {
  if (expiresOn < today()) {
    throw new DomainError('La reserva no puede vencer antes de hoy');
  }
}

/** Edad, último peso y pesos ajustados, con las mismas reglas que la ficha. */
export function describeOffer(
  row: OfferRow,
): Pick<OfferView, 'age' | 'lastWeight' | 'adjustedWeights'> {
  const { birthDate } = row.animal;
  const birth = row.weighings.find((w) => w.type === 'BIRTH');
  const growth = birthDate
    ? growthProfile(
        row.weighings
          .filter((w) => !w.isEstimated)
          .map((w) => ({
            ageDays: daysBetween(birthDate, w.weighedAt),
            weightKg: w.weightKg,
          })),
        birth?.weightKg ?? null,
        birthDate,
      )
    : null;
  const last = row.weighings.at(-1);
  return {
    age: classifyAge(birthDate, today()),
    lastWeight: last
      ? {
          weighedAt: last.weighedAt,
          weightKg: last.weightKg,
          isEstimated: last.isEstimated,
        }
      : null,
    adjustedWeights: {
      weaning: growth?.weaning ?? null,
      sixMonths: growth?.sixMonths ?? null,
      yearling: growth?.yearling ?? null,
    },
  };
}
