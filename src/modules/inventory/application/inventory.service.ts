import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FILE_STORAGE } from '@shared/application/ports/file-storage.interface';
import type { IFileStorage } from '@shared/application/ports/file-storage.interface';
import {
  detectDocumentFileType,
  sanitizeFileName,
} from '@shared/application/document-file-type';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated } from '@shared/domain/paginated';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { Currency } from '@modules/exchange-rates/domain/currency';
import { ExchangeRatesService } from '@modules/exchange-rates/application/exchange-rates.service';
import { VETERINARY_PRODUCT_REPOSITORY } from '@modules/veterinary/domain/repositories/veterinary-product.repository.interface';
import type { IVeterinaryProductRepository } from '@modules/veterinary/domain/repositories/veterinary-product.repository.interface';
import { VeterinaryProduct } from '@modules/veterinary/domain/models/veterinary-product.model';
import { InventoryPhotosService } from './inventory-photos.service';
import { MAX_PAYMENT_GOODS } from './inventory.dto';
import {
  AssetCondition,
  EXPIRING_DAYS,
  INCOMING,
  InventoryCategory,
  InventoryUnit,
  MovementType,
  PRODUCED,
  PURCHASE,
  REVIEW_INTERVAL_DEFAULT,
  REVIEW_SOON_DAYS,
} from '../domain/inventory.enums';
import {
  allocateFefo,
  assertBatchDates,
  assertBatchMovement,
  assertCustody,
  assertItemUnit,
  assertMovementAllowed,
  assertPurpose,
  assertQuantity,
  assertReviewDate,
  assertReviewInterval,
  assertSupplyType,
  isConsumable,
  isDurable,
  CATEGORY_LABEL,
  fromMilli,
  isExpiredOn,
  nextReview,
  reviewStatus,
  roundMoney,
  toMilli,
  toStockQuantity,
  unitAmount,
  UNIT_LABEL,
  valueOf,
} from '../domain/inventory-rules';
import {
  BatchData,
  BatchRow,
  CostRow,
  InventoryRepository,
  ItemData,
  ItemRow,
  MovementData,
  MovementRow,
  ProofView,
  Runner,
} from '../infrastructure/inventory.repository';
import type {
  CreateBatchDto,
  CreateInventoryReviewDto,
  UpdateBatchCustodyDto,
  CreateInventoryItemDto,
  CreateMovementDto,
  InventoryCostsQueryDto,
  InventoryMedicineDto,
  ListInventoryItemsQueryDto,
  ListMovementsQueryDto,
  PaymentGoodDto,
  UpdateBatchDto,
  UpdateInventoryItemDto,
} from './inventory.dto';

/** Campos con montos: sin `inventory:read-costs` no se envían. */
const COST_FIELDS = new Set([
  'stockValue',
  'averageCost',
  'unitCost',
  'unitPrice',
  'totalPrice',
  'totalCost',
  'proof',
  'proofId',
  'hasProof',
  'exchangeRate',
  'value',
  'totalCost',
  'cost',
  'purchases',
  'consumption',
  'losses',
  'adjustmentsIn',
  'currency',
  'costPerAnimal',
  'produced',
  'usedInProduction',
  'inputCost',
  'estimatedCost',
  'estimatedUnitCost',
]);

/** Lo elaborado no se corrige ni se borra como una compra: se anula la elaboración. */
function assertNotProduced(batch: BatchRow): void {
  if (batch.productionId) {
    throw new DomainError(
      'Este lote salió de una elaboración: para corregirlo, anule la elaboración y regístrela de nuevo',
    );
  }
  if (batch.salePayment) {
    throw new DomainError(
      `Este lote se recibió como pago de la venta N.º ${batch.salePayment.saleNumber}: para corregirlo, anule el pago (recibo N.º ${batch.salePayment.receiptNumber}) y regístrelo de nuevo`,
    );
  }
}

/** Lo que un bien de un pago en especie necesita del artículo. */
type GoodItem = Pick<ItemRow, 'category' | 'unit' | 'supplyType'>;

/** Bien de un pago en especie listo para guardar (artículo nuevo o existente). */
export interface PreparedGood {
  itemId: string | null;
  newItem: { data: ItemData; product: VeterinaryProduct | null } | null;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  batch: BatchData;
}

/** Datos del pago en especie que van a cada lote. */
export interface PaymentGoodsContext {
  paidOn: string;
  currency: Currency;
  /** El cliente que paga: queda como proveedor. */
  supplier: string;
  /** Venta y recibo, como n.º de documento. */
  documentNumber: string | null;
}

export function hideCosts<T>(data: T): T {
  if (Array.isArray(data)) return data.map(hideCosts) as T;
  if (data && typeof data === 'object' && !(data instanceof Date)) {
    return Object.fromEntries(
      Object.entries(data)
        .filter(([key]) => !COST_FIELDS.has(key))
        .map(([key, value]) => [key, hideCosts(value)]),
    ) as T;
  }
  return data;
}

/** Tamaño máximo de un comprobante de compra. */
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;

const clean = (value: string | null | undefined) => value?.trim() || null;

/** Datos del medicamento que no se pueden vaciar. */
const MEDICINE_REQUIRED: (keyof InventoryMedicineDto)[] = [
  'category',
  'forSheep',
  'forGoats',
  'meatWithdrawalDays',
  'requiresPrescription',
  'requiresRefrigeration',
];
const formatDate = (date: string) => date.split('-').reverse().join('/');

type BatchStatus = 'OK' | 'EXPIRING' | 'EXPIRED' | 'EMPTY';

function batchStatus(b: BatchRow, today: string): BatchStatus {
  if (b.remaining <= 0) return 'EMPTY';
  if (isExpiredOn(b.expiresOn, today)) return 'EXPIRED';
  if (b.expiresOn && b.expiresOn <= addDays(today, EXPIRING_DAYS))
    return 'EXPIRING';
  return 'OK';
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const item = (row: ItemRow) => ({
  ...row,
  averageCost: row.stock > 0 ? roundMoney(row.stockValue / row.stock) : null,
});

/** Próxima revisión de un ingreso con saldo de una herramienta o equipo. */
function batchReview(b: BatchRow, months: number | null, today: string) {
  if (months === null || !b.condition || b.remaining <= 0) {
    return { nextReviewOn: null, reviewStatus: null };
  }
  const next = nextReview(b.receivedOn, b.lastReviewOn, months);
  return { nextReviewOn: next, reviewStatus: reviewStatus(next, today) };
}

export interface CostTotals {
  purchases: number;
  consumption: number;
  losses: number;
  adjustmentsIn: number;
  /** Valor de lo elaborado (balanceado): no es compra, sale de los insumos. */
  produced: number;
  /** Insumos que salieron a elaboraciones: no es consumo, pasa a lo elaborado. */
  usedInProduction: number;
}
const emptyTotals = (): CostTotals => ({
  produced: 0,
  usedInProduction: 0,
  purchases: 0,
  consumption: 0,
  losses: 0,
  adjustmentsIn: 0,
});

/** Suma una fila del reporte a sus totales. */
function addCost(t: CostTotals, row: CostRow): void {
  if (row.type === PURCHASE) t.purchases += row.cost;
  else if (row.type === PRODUCED) t.produced += row.cost;
  else if (row.type === MovementType.PRODUCTION) t.usedInProduction += row.cost;
  else if (row.type === MovementType.CONSUMPTION) t.consumption += row.cost;
  else if (row.type === MovementType.ADJUSTMENT_IN) t.adjustmentsIn += row.cost;
  else t.losses += row.cost;
}
const rounded = (t: CostTotals): CostTotals => ({
  purchases: roundMoney(t.purchases),
  consumption: roundMoney(t.consumption),
  losses: roundMoney(t.losses),
  adjustmentsIn: roundMoney(t.adjustmentsIn),
  produced: roundMoney(t.produced),
  usedInProduction: roundMoney(t.usedInProduction),
});

/**
 * Inventario de alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos.
 *
 * Cada compra es un lote con su costo unitario en Bs; consumos, ajustes y
 * bajas salen de un lote, así cada salida vale lo que costó. El stock y su
 * valor se calculan siempre de los lotes y movimientos.
 */
@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly repository: InventoryRepository,
    private readonly exchangeRates: ExchangeRatesService,
    @Inject(FILE_STORAGE) private readonly files: IFileStorage,
    @Inject(VETERINARY_PRODUCT_REPOSITORY)
    private readonly products: IVeterinaryProductRepository,
    private readonly photos: InventoryPhotosService,
  ) {}

  /** El artículo con su miniatura principal firmada. */
  private async withPhoto(row: ItemRow) {
    const { primaryPhoto, ...rest } = item(row);
    return { ...rest, primaryPhoto: await this.photos.primary(primaryPhoto) };
  }

  /** Consumos: inventory:move. Ajustes y bajas: inventory:adjust. */
  private assertCanMove(actor: AuthenticatedUser, type: MovementType): void {
    const needed =
      type === MovementType.CONSUMPTION
        ? PERMISSIONS.INVENTORY_MOVE
        : PERMISSIONS.INVENTORY_ADJUST;
    if (!actor.permissions.includes(needed)) {
      throw new ForbiddenException(
        type === MovementType.CONSUMPTION
          ? 'No tiene permiso para registrar consumos'
          : 'No tiene permiso para registrar ajustes ni bajas',
      );
    }
  }

  private present<T>(actor: AuthenticatedUser, data: T): T {
    return actor.permissions.includes(PERMISSIONS.INVENTORY_READ_COSTS)
      ? data
      : hideCosts(data);
  }

  // ── Artículos ───────────────────────────────────────────────────────────

  async listItems(actor: AuthenticatedUser, query: ListInventoryItemsQueryDto) {
    const page = await this.repository.findItems(
      todayInBolivia(),
      query,
      query,
    );
    const items = await Promise.all(page.items.map((r) => this.withPhoto(r)));
    return this.present(actor, { ...page, items });
  }

  async getItem(actor: AuthenticatedUser, id: string) {
    const today = todayInBolivia();
    const row = await this.requireItem(id);
    const [batches, reviews, photoList] = await Promise.all([
      this.repository.findBatches(id),
      this.repository.findReviews(id),
      this.photos.list(id),
    ]);
    const photoById = new Map(photoList.map((p) => [p.id, p]));
    return this.present(actor, {
      ...(await this.withPhoto(row)),
      batchList: batches.map((b) => ({
        ...b,
        value: valueOf(b.remaining, b.unitCost),
        status: batchStatus(b, today),
        ...batchReview(b, row.reviewIntervalMonths, today),
      })),
      photoList,
      reviewList: reviews.map((r) => {
        const photo = r.photoId ? photoById.get(r.photoId) : undefined;
        return {
          ...r,
          photo: photo
            ? {
                id: photo.id,
                url: photo.url,
                thumbnailUrl: photo.thumbnailUrl,
                urlsExpireAt: photo.urlsExpireAt,
              }
            : null,
        };
      }),
    });
  }

  async createItem(actor: AuthenticatedUser, dto: CreateInventoryItemDto) {
    const { data, product } = await this.itemData(actor, dto, null);
    const id = await this.repository.transaction(async (tx) => {
      if (product) await this.repository.saveProduct(tx, product, actor.id);
      return this.repository.createItem(data, actor.id, tx);
    });
    return this.getItem(actor, id);
  }

  async updateItem(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateInventoryItemDto,
  ) {
    const current = await this.requireItem(id);
    const { data, product } = await this.itemData(actor, dto, current);
    if (current.batches > 0) {
      if (data.category !== current.category) {
        throw new DomainError(
          'El artículo ya tiene compras: no se puede cambiar de rubro. Cree otro artículo',
        );
      }
      if (data.unit !== current.unit) {
        throw new DomainError(
          'El artículo ya tiene compras: no se puede cambiar la unidad, cambiaría el sentido de las cantidades registradas',
        );
      }
      if (
        isConsumable(data.category, data.supplyType) !==
        isConsumable(current.category, current.supplyType)
      ) {
        throw new DomainError(
          'El insumo ya tiene compras: no se puede cambiar entre consumible y no consumible. Cree otro artículo',
        );
      }
    }
    await this.repository.transaction(async (tx) => {
      if (product) await this.repository.saveProduct(tx, product, actor.id);
      await this.repository.updateItem(id, data, actor.id, tx);
    });
    return this.getItem(actor, id);
  }

  async removeItem(actor: AuthenticatedUser, id: string): Promise<void> {
    const current = await this.requireItem(id);
    if (current.batches > 0) {
      throw new DomainError(
        'El artículo tiene compras registradas: desactívelo en lugar de eliminarlo',
      );
    }
    await this.repository.removeItem(id, actor.id);
  }

  private async itemData(
    actor: Pick<AuthenticatedUser, 'id'>,
    dto: UpdateInventoryItemDto,
    current: ItemRow | null,
  ): Promise<{ data: ItemData; product: VeterinaryProduct | null }> {
    const category = dto.category ?? current?.category;
    const unit = dto.unit ?? current?.unit;
    const name = dto.name !== undefined ? clean(dto.name) : current?.name;
    if (!category || !unit || !name) {
      throw new DomainError('Indique rubro, nombre y unidad del artículo');
    }
    // Un alimento anterior al cambio, con compras en otra unidad, se conserva.
    const legacy =
      current !== null &&
      current.batches > 0 &&
      current.category === category &&
      current.unit === unit;
    if (!legacy) assertItemUnit(category, unit);
    const supplyType =
      category !== InventoryCategory.VET_SUPPLY
        ? (dto.supplyType ?? null)
        : dto.supplyType !== undefined
          ? dto.supplyType
          : (current?.supplyType ?? null);
    assertSupplyType(category, supplyType);
    const { productId, product } = await this.medicineProduct(
      actor,
      dto,
      current,
      category,
      name,
    );
    // Al pasar a un rubro que se consume, el uso se descarta.
    const purpose = isDurable(category, supplyType)
      ? dto.purpose !== undefined
        ? clean(dto.purpose)
        : (current?.purpose ?? null)
      : clean(dto.purpose);
    assertPurpose(category, supplyType, purpose);
    // Revisión periódica: al crear una herramienta o equipo, cada 6 meses si
    // no se indica; al pasar a un rubro que se consume, se quita.
    const durable = isDurable(category, supplyType);
    const wasDurable =
      current !== null && isDurable(current.category, current.supplyType);
    const reviewIntervalMonths = durable
      ? dto.reviewIntervalMonths !== undefined
        ? dto.reviewIntervalMonths
        : wasDurable
          ? current.reviewIntervalMonths
          : category === InventoryCategory.OTHER
            ? null // un terreno no se revisa cada tantos meses
            : REVIEW_INTERVAL_DEFAULT
      : (dto.reviewIntervalMonths ?? null);
    assertReviewInterval(category, supplyType, reviewIntervalMonths);
    const data: ItemData = {
      category,
      supplyType,
      unit,
      name,
      purpose,
      reviewIntervalMonths,
      description:
        dto.description !== undefined
          ? clean(dto.description)
          : (current?.description ?? null),
      veterinaryProductId: productId,
      minStock:
        dto.minStock !== undefined ? dto.minStock : (current?.minStock ?? null),
      isActive: dto.isActive ?? current?.isActive ?? true,
    };
    return { data, product };
  }

  /**
   * Un medicamento se enlaza a su producto del catálogo veterinario, que
   * guarda su tipo, categoría, principio activo, dosis y retiro. Sin
   * `veterinaryProductId` ni enlace previo, `medicine` crea el producto; el
   * nombre del producto es siempre el del artículo. Devuelve el producto a
   * guardar (null si no cambia nada).
   */
  private async medicineProduct(
    actor: Pick<AuthenticatedUser, 'id'>,
    dto: UpdateInventoryItemDto,
    current: ItemRow | null,
    category: InventoryCategory,
    name: string,
  ): Promise<{ productId: string | null; product: VeterinaryProduct | null }> {
    if (category !== InventoryCategory.MEDICINE) {
      if (dto.veterinaryProductId || dto.medicine) {
        throw new DomainError(
          'Solo los medicamentos llevan datos del catálogo de productos veterinarios',
        );
      }
      return { productId: null, product: null };
    }
    const medicine = dto.medicine;
    for (const key of MEDICINE_REQUIRED) {
      if (medicine?.[key] === null) {
        throw new DomainError('Faltan datos del medicamento');
      }
    }
    const linkedId =
      dto.veterinaryProductId !== undefined
        ? dto.veterinaryProductId
        : current?.category === InventoryCategory.MEDICINE
          ? (current.veterinaryProduct?.id ?? null)
          : null;

    let product: VeterinaryProduct;
    let changed = medicine !== undefined;
    if (linkedId) {
      const found = await this.products.findById(linkedId);
      if (!found) throw new DomainError('El producto veterinario no existe');
      const other = await this.repository.itemByProduct(linkedId);
      if (other && other !== current?.id) {
        throw new DomainError(
          `"${found.getName()}" ya tiene su artículo en el inventario`,
        );
      }
      if (
        !found.getIsActive() &&
        current?.veterinaryProduct?.id !== found.getId()
      ) {
        throw new DomainError(
          `El producto "${found.getName()}" está inactivo en el catálogo`,
        );
      }
      product = found;
    } else if (medicine) {
      if (!medicine.category) {
        throw new DomainError(
          'Indique la categoría del medicamento: desparasitante, vitaminas, vacuna...',
        );
      }
      product = VeterinaryProduct.create({
        name,
        category: medicine.category,
        createdBy: actor.id,
      });
      changed = true;
    } else if (current?.category === InventoryCategory.MEDICINE) {
      // Medicamento anterior al cambio, sin datos: se conserva así.
      return { productId: null, product: null };
    } else {
      throw new DomainError(
        'Complete los datos del medicamento: tipo, categoría, principio activo...',
      );
    }

    if (medicine) product.update({ ...medicine });
    if (product.getName() !== name) {
      product.update({ name });
      changed = true;
    }
    if (!changed) return { productId: product.getId(), product: null };
    const same = await this.products.findByName(name);
    if (same && same.getId() !== product.getId()) {
      throw new ConflictException(
        `"${same.getName()}" ya está en el catálogo de productos veterinarios: elíjalo en "Producto del catálogo" en lugar de crear otro`,
      );
    }
    product.markUpdatedBy(actor.id);
    return { productId: product.getId(), product };
  }

  private async requireItem(id: string): Promise<ItemRow> {
    const row = await this.repository.findItem(todayInBolivia(), id);
    if (!row) throw new NotFoundException('Artículo no encontrado');
    return row;
  }

  // ── Compras (lotes) ─────────────────────────────────────────────────────

  async createBatch(
    actor: AuthenticatedUser,
    itemId: string,
    dto: CreateBatchDto,
  ) {
    const current = await this.requireItem(itemId);
    if (!current.isActive) {
      throw new DomainError(
        'El artículo está desactivado: actívelo para registrar compras',
      );
    }
    await this.photos.assertHasPhoto(current);
    const data = await this.batchData(current, dto, null);
    if (data.proofId) await this.assertProofUsable(actor, data.proofId, null);
    await this.repository.createBatch(itemId, data, actor.id);
    return this.getItem(actor, itemId);
  }

  async updateBatch(actor: AuthenticatedUser, id: string, dto: UpdateBatchDto) {
    const existing = await this.requireBatch(id);
    assertNotProduced(existing);
    const current = await this.requireItem(existing.itemId);
    const data = await this.batchData(current, dto, existing);
    if (data.proofId && data.proofId !== existing.proofId) {
      await this.assertProofUsable(actor, data.proofId, id);
    }
    const replacedProof =
      existing.proofId && existing.proofId !== data.proofId
        ? existing.proofId
        : null;
    let oldFile: string | null = null;
    await this.repository.transaction(async (tx) => {
      await this.repository.lockItem(tx, current.id);
      const batch = (await this.repository.findBatch(id, tx))!;
      const used = toMilli(batch.quantity) - toMilli(batch.remaining);
      if (toMilli(data.quantity) < used) {
        throw new DomainError(
          `Del lote ya salieron ${fromMilli(used)} ${UNIT_LABEL[current.unit]} (descontando ajustes): la cantidad comprada no puede ser menor`,
        );
      }
      const dates = await this.repository.batchMovementDates(tx, id);
      if (dates.firstDate && data.receivedOn > dates.firstDate) {
        throw new DomainError(
          `El lote tiene movimientos desde el ${formatDate(dates.firstDate)}: la compra no puede ser posterior`,
        );
      }
      if (
        dates.lastConsumption &&
        isExpiredOn(data.expiresOn, dates.lastConsumption)
      ) {
        throw new DomainError(
          `Se usó del lote el ${formatDate(dates.lastConsumption)}: el vencimiento no puede ser anterior`,
        );
      }
      if (
        dates.firstExpired &&
        !isExpiredOn(data.expiresOn, dates.firstExpired)
      ) {
        throw new DomainError(
          `El lote se dio de baja por vencido el ${formatDate(dates.firstExpired)}: el vencimiento debe ser anterior a esa fecha`,
        );
      }
      await this.repository.updateBatch(tx, id, data, actor.id);
      if (replacedProof) {
        oldFile = await this.repository.deleteProof(tx, replacedProof);
      }
    });
    if (oldFile) await this.deleteFileQuietly(oldFile);
    return this.getItem(actor, current.id);
  }

  async removeBatch(actor: AuthenticatedUser, id: string) {
    const batch = await this.requireBatch(id);
    assertNotProduced(batch);
    let oldFile: string | null = null;
    await this.repository.transaction(async (tx) => {
      await this.repository.lockItem(tx, batch.itemId);
      const fresh = (await this.repository.findBatch(id, tx))!;
      if (fresh.movements > 0) {
        throw new DomainError(
          'El lote tiene consumos, ajustes o bajas: anúlelos antes de eliminar la compra',
        );
      }
      await this.repository.removeBatch(tx, id);
      if (fresh.proofId) {
        oldFile = await this.repository.deleteProof(tx, fresh.proofId);
      }
    });
    if (oldFile) await this.deleteFileQuietly(oldFile);
    return this.getItem(actor, batch.itemId);
  }

  // ── Pagos en especie ────────────────────────────────────────────────────

  /**
   * Valida los bienes de un pago en especie y los arma sin guardar: artículos
   * existentes y activos, o nuevos (con los mismos datos que al crearlos a
   * mano). Cada bien es una compra al valor acordado, con fecha del pago.
   */
  async preparePaymentGoods(
    actor: Pick<AuthenticatedUser, 'id'>,
    goods: PaymentGoodDto[],
    context: PaymentGoodsContext,
  ): Promise<PreparedGood[]> {
    if (goods.length === 0) {
      throw new DomainError(
        'Indique los productos o bienes que entrega el cliente',
      );
    }
    if (goods.length > MAX_PAYMENT_GOODS) {
      throw new DomainError(
        `Un pago en especie admite hasta ${MAX_PAYMENT_GOODS} productos o bienes`,
      );
    }
    const prepared: PreparedGood[] = [];
    const newNames = new Set<string>();
    const existingIds = new Set<string>();
    for (const [i, good] of goods.entries()) {
      const where = goods.length > 1 ? ` (bien ${i + 1})` : '';
      if (!!good.itemId === !!good.item) {
        throw new DomainError(
          `Elija un artículo del inventario o cree uno nuevo${where}`,
        );
      }
      let item: GoodItem;
      let name: string;
      let itemId: string | null = null;
      let newItem: PreparedGood['newItem'] = null;
      if (good.itemId) {
        const current = await this.requireItem(good.itemId);
        if (!current.isActive) {
          throw new DomainError(
            `"${current.name}" está desactivado en el inventario: actívelo para recibirlo como pago`,
          );
        }
        if (existingIds.has(current.id)) {
          throw new DomainError(
            `"${current.name}" está dos veces en el pago: súmelo en una sola línea`,
          );
        }
        existingIds.add(current.id);
        item = current;
        name = current.name;
        itemId = current.id;
      } else {
        const { data, product } = await this.itemData(actor, good.item!, null);
        const key = `${data.category}:${data.name.toLowerCase()}`;
        if (
          newNames.has(key) ||
          (await this.repository.itemIdByName(data.category, data.name))
        ) {
          throw new DomainError(
            `"${data.name}" ya está en ${CATEGORY_LABEL[data.category]}: elíjalo del inventario en lugar de crear otro`,
          );
        }
        newNames.add(key);
        item = data;
        name = data.name;
        newItem = { data, product };
      }
      const batch = await this.batchData(
        item,
        {
          receivedOn: context.paidOn,
          purchaseQuantity: good.purchaseQuantity,
          purchaseUnit: good.purchaseUnit,
          kgPerUnit: good.kgPerUnit,
          totalPrice: good.value,
          currency: context.currency,
          batchNumber: good.batchNumber,
          expiresOn: good.expiresOn,
          condition: good.condition,
          responsible: good.responsible,
          notes: good.notes,
          supplier: context.supplier,
          documentNumber: context.documentNumber,
        },
        null,
      ).catch((error: unknown) => {
        if (error instanceof DomainError && where) {
          throw new DomainError(`${name}: ${error.message}`);
        }
        throw error;
      });
      prepared.push({
        itemId,
        newItem,
        name,
        category: item.category,
        unit: item.unit,
        batch,
      });
    }
    return prepared;
  }

  /**
   * Guarda los bienes de un pago en especie dentro de la transacción del pago:
   * crea los artículos nuevos y da de alta un lote por bien, ligado al pago.
   */
  async applyPaymentGoods(
    tx: Runner,
    goods: PreparedGood[],
    paymentId: string,
    actorId: string,
  ): Promise<void> {
    for (const good of goods) {
      let itemId = good.itemId;
      if (good.newItem) {
        if (good.newItem.product) {
          await this.repository.saveProduct(tx, good.newItem.product, actorId);
        }
        itemId = await this.repository.createItem(
          good.newItem.data,
          actorId,
          tx,
        );
      }
      await this.repository.createBatch(
        itemId!,
        good.batch,
        actorId,
        tx,
        paymentId,
      );
    }
  }

  /**
   * Al anular un pago en especie, sus bienes salen del inventario. Si de alguno
   * ya se usó, se ajustó o se revisó, primero hay que anular eso. Los artículos
   * creados con el pago quedan (sin stock).
   */
  async removePaymentGoods(tx: Runner, paymentId: string): Promise<void> {
    const batches = await this.repository.batchesOfPayment(tx, paymentId);
    for (const { id, itemId } of batches) {
      await this.repository.lockItem(tx, itemId);
      const batch = (await this.repository.findBatch(id, tx))!;
      if (batch.movements > 0 || batch.reviews > 0) {
        const [{ name }] = await tx.query<{ name: string }[]>(
          `SELECT name FROM inventory_items WHERE id = $1`,
          [itemId],
        );
        throw new DomainError(
          `De "${name}", recibido en este pago, ya hay ${batch.movements > 0 ? 'consumos, ajustes o bajas' : 'revisiones'} en el inventario: anúlelos antes de anular el pago`,
        );
      }
      await this.repository.removeBatch(tx, id);
    }
  }

  /**
   * Datos de una compra. Se escribe la cantidad en la medida de compra y el
   * monto total; se guarda lo que entra al stock (en la unidad del artículo:
   * los alimentos, en kg) y el costo por unidad que resulta del total.
   */
  private async batchData(
    current: GoodItem,
    dto: UpdateBatchDto,
    existing: BatchRow | null,
  ): Promise<BatchData> {
    const keep = <T>(value: T | undefined, fallback: T): T =>
      value !== undefined ? value : fallback;

    const receivedOn = keep(dto.receivedOn, existing?.receivedOn);
    const purchaseQuantity = keep(
      dto.purchaseQuantity,
      existing?.purchaseQuantity,
    );
    const totalPrice = keep(dto.totalPrice, existing?.totalPrice);
    if (
      !receivedOn ||
      purchaseQuantity === undefined ||
      totalPrice === undefined
    ) {
      throw new DomainError(
        'Indique fecha, cantidad y monto total de la compra',
      );
    }
    const purchaseUnit =
      dto.purchaseUnit ?? existing?.purchaseUnit ?? current.unit;
    // Al cambiar la medida, los kg por envase se vuelven a indicar.
    const kgPerUnit = keep(
      dto.kgPerUnit,
      purchaseUnit === existing?.purchaseUnit ? existing.kgPerUnit : null,
    );
    const currency = dto.currency ?? existing?.currency ?? Currency.BOB;
    const expiresOn = keep(dto.expiresOn, existing?.expiresOn ?? null);

    const stock = toStockQuantity(
      current.unit,
      purchaseUnit,
      purchaseQuantity,
      kgPerUnit,
    );
    assertBatchDates(
      current.category,
      receivedOn,
      expiresOn,
      todayInBolivia(),
      current.supplyType,
    );
    const durable = isDurable(current.category, current.supplyType);
    const condition = keep(
      dto.condition,
      existing ? existing.condition : durable ? AssetCondition.NEW : null,
    );
    const responsible = clean(
      keep(dto.responsible, existing?.responsible ?? null),
    );
    assertCustody(current.category, current.supplyType, condition, responsible);

    let exchangeRate: number | null = null;
    let totalCost = totalPrice;
    if (currency === Currency.USD) {
      // Al corregir otra cosa se conserva el tipo de cambio que se usó.
      const sameRate =
        existing?.currency === Currency.USD &&
        existing.receivedOn === receivedOn;
      exchangeRate = sameRate
        ? existing.exchangeRate!
        : await this.exchangeRates.required(receivedOn);
      totalCost = roundMoney(totalPrice * exchangeRate);
    }

    return {
      receivedOn,
      quantity: stock.quantity,
      purchaseQuantity,
      purchaseUnit,
      kgPerUnit: stock.kgPerUnit,
      currency,
      exchangeRate,
      totalPrice,
      totalCost,
      unitPrice: unitAmount(totalPrice, stock.quantity),
      unitCost: unitAmount(totalCost, stock.quantity),
      expiresOn,
      batchNumber: clean(keep(dto.batchNumber, existing?.batchNumber ?? null)),
      supplier: clean(keep(dto.supplier, existing?.supplier ?? null)),
      documentNumber: clean(
        keep(dto.documentNumber, existing?.documentNumber ?? null),
      ),
      notes: clean(keep(dto.notes, existing?.notes ?? null)),
      proofId: keep(dto.proofId, existing?.proofId ?? null),
      condition,
      responsible,
    };
  }

  /**
   * Cambia el estado o el responsable de un ingreso de herramientas o
   * equipos, sin tocar la compra.
   */
  async updateCustody(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateBatchCustodyDto,
  ) {
    const batch = await this.requireBatch(id);
    const current = await this.requireItem(batch.itemId);
    if (!isDurable(current.category, current.supplyType)) {
      throw new DomainError(
        'Solo las herramientas, los equipos y los insumos veterinarios no consumibles llevan estado y responsable',
      );
    }
    if (batch.remaining <= 0) {
      throw new DomainError(
        'De este ingreso no queda nada en el inventario: no se puede cambiar su estado',
      );
    }
    const condition = dto.condition ?? batch.condition ?? AssetCondition.GOOD;
    const responsible =
      dto.responsible !== undefined
        ? clean(dto.responsible)
        : batch.responsible;
    assertCustody(current.category, current.supplyType, condition, responsible);
    await this.repository.updateCustody(id, condition, responsible, actor.id);
    return this.getItem(actor, current.id);
  }

  /**
   * Revisión del estado de un ingreso de herramientas o equipos: registra lo
   * que se encontró y, si es la más reciente, actualiza su estado y
   * responsable. Puede llevar una foto del artículo, subida antes.
   */
  async createReview(
    actor: AuthenticatedUser,
    batchId: string,
    dto: CreateInventoryReviewDto,
  ) {
    const batch = await this.requireBatch(batchId);
    const current = await this.requireItem(batch.itemId);
    if (!isDurable(current.category, current.supplyType)) {
      throw new DomainError(
        'Solo se revisan las herramientas, los equipos y los insumos veterinarios no consumibles',
      );
    }
    if (batch.remaining <= 0) {
      throw new DomainError(
        'De este ingreso no queda nada en el inventario: no se revisa',
      );
    }
    assertReviewDate(dto.reviewedOn, batch.receivedOn, todayInBolivia());
    const responsible =
      dto.responsible !== undefined
        ? clean(dto.responsible)
        : batch.responsible;
    if (dto.photoId)
      await this.photos.requireForReview(current.id, dto.photoId);
    await this.repository.transaction(async (tx) => {
      const reviewId = await this.repository.createReview(
        tx,
        {
          itemId: current.id,
          batchId,
          reviewedOn: dto.reviewedOn,
          condition: dto.condition,
          responsible,
          notes: clean(dto.notes),
        },
        actor.id,
      );
      if (dto.photoId) {
        await this.photos.linkToReview(tx, dto.photoId, reviewId);
      }
      // Una revisión cargada con fecha anterior a la última no cambia el estado.
      if (!batch.lastReviewOn || dto.reviewedOn >= batch.lastReviewOn) {
        await this.repository.updateCustody(
          batchId,
          dto.condition,
          responsible,
          actor.id,
          tx,
        );
      }
    });
    return this.getItem(actor, current.id);
  }

  /** Anula una revisión cargada por error; el estado del ingreso no cambia. */
  async removeReview(actor: AuthenticatedUser, id: string) {
    const review = await this.repository.findReview(id);
    if (!review) throw new NotFoundException('Revisión no encontrada');
    await this.repository.removeReview(id);
    return this.getItem(actor, review.itemId);
  }

  /** Responsables ya usados, para sugerirlos al escribir. */
  responsibles(): Promise<string[]> {
    return this.repository.responsibles();
  }

  // ── Comprobantes de compra ──────────────────────────────────────────────

  /** Sube el comprobante; después se indica su id al registrar la compra. */
  async uploadProof(
    actor: AuthenticatedUser,
    upload: { content: Buffer; originalName: string },
  ): Promise<ProofView & { id: string }> {
    const type = detectDocumentFileType(upload.content);
    if (!type) {
      throw new BadRequestException(
        'El comprobante debe ser un PDF o una imagen JPG, PNG o WEBP',
      );
    }
    const id = new UUID().getValue();
    const proof = {
      id,
      fileKey: `inventory/purchase-proofs/${id}.${type.extension}`,
      fileName: sanitizeFileName(
        upload.originalName,
        `comprobante.${type.extension}`,
      ),
      mimeType: type.mimeType,
      sizeBytes: upload.content.length,
    };
    await this.files.save(proof.fileKey, upload.content, proof.mimeType);
    try {
      await this.repository.createProof(proof, actor.id);
    } catch (error) {
      await this.deleteFileQuietly(proof.fileKey);
      throw error;
    }
    // Limpieza: los comprobantes que nadie usó en un día.
    for (const key of await this.repository.deleteUnusedProofs()) {
      await this.deleteFileQuietly(key);
    }
    return {
      id,
      fileName: proof.fileName,
      mimeType: proof.mimeType,
      sizeBytes: proof.sizeBytes,
    };
  }

  async proofFile(
    batchId: string,
  ): Promise<{ file: ProofView; content: Buffer }> {
    const batch = await this.requireBatch(batchId);
    const proof = batch.proofId
      ? await this.repository.findProof(batch.proofId)
      : null;
    if (!proof) throw new NotFoundException('La compra no tiene comprobante');
    const content = await this.files.read(proof.fileKey);
    if (!content) {
      throw new NotFoundException('No se encontró el archivo del comprobante');
    }
    return { file: proof, content };
  }

  /** Un comprobante sin usar, subido por el mismo usuario. */
  private async assertProofUsable(
    actor: AuthenticatedUser,
    proofId: string,
    batchId: string | null,
  ): Promise<void> {
    const proof = await this.repository.findProof(proofId);
    if (!proof) throw new NotFoundException('Comprobante no encontrado');
    if (proof.batchId && proof.batchId !== batchId) {
      throw new DomainError('El comprobante ya está en otra compra');
    }
    if (proof.createdBy !== actor.id) {
      throw new DomainError('Suba el comprobante usted mismo');
    }
  }

  private async deleteFileQuietly(key: string): Promise<void> {
    try {
      await this.files.delete(key);
    } catch (error) {
      this.logger.warn(`No se pudo borrar ${key}: ${String(error)}`);
    }
  }

  private async requireBatch(id: string): Promise<BatchRow> {
    const batch = await this.repository.findBatch(id);
    if (!batch) throw new NotFoundException('Compra (lote) no encontrada');
    return batch;
  }

  // ── Movimientos ─────────────────────────────────────────────────────────

  async createMovement(
    actor: AuthenticatedUser,
    itemId: string,
    dto: CreateMovementDto,
  ) {
    if (dto.type === MovementType.PRODUCTION) {
      throw new DomainError(
        'La salida a elaboración se registra desde «Elaboración»',
      );
    }
    this.assertCanMove(actor, dto.type);
    const current = await this.requireItem(itemId);
    const { type, quantity, date } = dto;
    assertMovementAllowed(current.category, type, current.supplyType);
    assertQuantity(quantity, current.unit);
    if (date > todayInBolivia()) {
      throw new DomainError('La fecha no puede ser futura');
    }
    const reason = clean(dto.reason);
    if (type !== MovementType.CONSUMPTION && !reason) {
      throw new DomainError('Indique el motivo del ajuste o la baja');
    }
    const isConsumption = type === MovementType.CONSUMPTION;
    if (!isConsumption && (dto.locationId || dto.groupId)) {
      throw new DomainError(
        'La ubicación y el lote de manejo son solo para consumos',
      );
    }
    if (
      dto.locationId &&
      !(await this.repository.placeExists('locations', dto.locationId))
    ) {
      throw new DomainError('La ubicación no existe');
    }
    if (
      dto.groupId &&
      !(await this.repository.placeExists('animal_groups', dto.groupId))
    ) {
      throw new DomainError('El lote de manejo no existe');
    }
    if (
      !dto.batchId &&
      (type === MovementType.ADJUSTMENT_IN || type === MovementType.EXPIRED)
    ) {
      throw new DomainError(
        type === MovementType.EXPIRED
          ? 'Elija el lote vencido'
          : 'Elija el lote al que corresponde el ajuste: de él toma el costo',
      );
    }

    await this.repository.transaction(async (tx) => {
      await this.repository.lockItem(tx, itemId);
      const batches = await this.repository.findBatches(itemId, tx);
      let allocations: { batchId: string; quantity: number }[];
      if (dto.batchId) {
        const batch = batches.find((b) => b.id === dto.batchId);
        if (!batch) throw new DomainError('El lote no es de este artículo');
        assertBatchMovement(batch, type, quantity, date, current.unit);
        allocations = [{ batchId: batch.id, quantity }];
      } else {
        allocations = allocateFefo(batches, quantity, date, type, current.unit);
      }
      const operationId = new UUID().getValue();
      const rows: MovementData[] = allocations.map((a) => ({
        operationId,
        itemId,
        batchId: a.batchId,
        type,
        quantity: a.quantity,
        date,
        reason,
        notes: clean(dto.notes),
        locationId: isConsumption ? (dto.locationId ?? null) : null,
        groupId: isConsumption ? (dto.groupId ?? null) : null,
      }));
      await this.repository.insertMovements(tx, rows, actor.id);
    });
    return this.getItem(actor, itemId);
  }

  /** Anula un movimiento; si se repartió entre lotes, la operación completa. */
  async removeMovement(actor: AuthenticatedUser, id: string) {
    const itemId = await this.repository.transaction(async (tx) => {
      const rows = await this.repository.findOperation(tx, id);
      if (rows.length === 0)
        throw new NotFoundException('Movimiento no encontrado');
      const { itemId } = rows[0];
      this.assertCanMove(actor, rows[0].type);
      if (rows[0].productionId) {
        throw new DomainError(
          'Este movimiento es parte de una elaboración: anule la elaboración',
        );
      }
      if (rows[0].penConsumptionId) {
        throw new DomainError(
          'Este consumo es parte de un consumo por corral: anúlelo o corríjalo desde allí',
        );
      }
      if (rows[0].healthRecordId) {
        throw new DomainError(
          'Este consumo es la dosis de una aplicación sanitaria: borre el registro sanitario y el stock vuelve solo',
        );
      }
      await this.repository.lockItem(tx, itemId);
      for (const row of rows.filter((r) => INCOMING.has(r.type))) {
        const batch = (await this.repository.findBatch(row.batchId, tx))!;
        if (toMilli(batch.remaining) < toMilli(row.quantity)) {
          throw new DomainError(
            `Del ajuste ya se usó parte (el lote tiene ${batch.remaining}): anule antes las salidas posteriores`,
          );
        }
      }
      await this.repository.removeOperation(tx, id);
      return itemId;
    });
    return this.getItem(actor, itemId);
  }

  async listMovements(
    actor: AuthenticatedUser,
    query: ListMovementsQueryDto,
  ): Promise<
    Paginated<MovementRow & { direction: 'IN' | 'OUT'; totalCost: number }>
  > {
    const page = await this.repository.findMovements(query, query);
    return this.present(actor, {
      ...page,
      items: page.items.map((m) => ({
        ...m,
        direction:
          m.type === PURCHASE || m.type === PRODUCED || INCOMING.has(m.type)
            ? 'IN'
            : 'OUT',
        // Una compra vale su total exacto; una salida, lo que costó su lote.
        totalCost: m.totalCost ?? valueOf(m.quantity, m.unitCost),
      })),
    });
  }

  // ── Resumen y costos ────────────────────────────────────────────────────

  /** Stock valorizado por rubro y los avisos: bajo el mínimo, por vencer, vencido. */
  async summary(actor: AuthenticatedUser) {
    const today = todayInBolivia();
    const [items, batches] = await Promise.all([
      this.repository.findAllItems(today),
      this.repository.findExpiringBatches(today),
    ]);
    const byCategory = Object.values(InventoryCategory).map((category) => {
      const own = items.filter((i) => i.category === category);
      return {
        category,
        items: own.filter((i) => i.isActive).length,
        stockValue: roundMoney(own.reduce((s, i) => s + i.stockValue, 0)),
        lowStock: own.filter((i) => i.isActive && i.lowStock).length,
        expiring: own.reduce((s, i) => s + i.expiringBatches, 0),
        expired: own.reduce((s, i) => s + i.expiredBatches, 0),
      };
    });
    return this.present(actor, {
      date: today,
      expiringDays: EXPIRING_DAYS,
      stockValue: roundMoney(byCategory.reduce((s, c) => s + c.stockValue, 0)),
      byCategory,
      lowStock: items
        .filter((i) => i.isActive && i.lowStock)
        .map((i) => ({
          itemId: i.id,
          name: i.name,
          category: i.category,
          unit: i.unit,
          stock: i.stock,
          minStock: i.minStock,
        })),
      expiring: batches
        .filter((b) => !isExpiredOn(b.expiresOn, today))
        .map((b) => ({ ...b, daysLeft: daysBetween(today, b.expiresOn) })),
      expired: batches.filter((b) => isExpiredOn(b.expiresOn, today)),
      reviewSoonDays: REVIEW_SOON_DAYS,
      reviewDue: items
        .filter(
          (i) =>
            i.nextReview !== null && reviewStatus(i.nextReview, today) !== 'OK',
        )
        .map((i) => ({
          itemId: i.id,
          name: i.name,
          category: i.category,
          nextReview: i.nextReview!,
          overdue: i.overdueReviews,
        })),
    });
  }

  /** Lo comprado, consumido y perdido en un período, en Bs. */
  async costs(query: InventoryCostsQueryDto) {
    if (query.from > query.to) {
      throw new DomainError('La fecha inicial debe ser anterior a la final');
    }
    const rows = await this.repository.findCostRows(
      query.from,
      query.to,
      query.category,
    );

    const totals = emptyTotals();
    const byCategory = new Map<InventoryCategory, CostTotals>();
    const byMonth = new Map<string, CostTotals>();
    const byItem = new Map<
      string,
      CostTotals & {
        itemId: string;
        name: string;
        category: InventoryCategory;
        unit: string;
        purchasedQuantity: number;
        consumedQuantity: number;
        lostQuantity: number;
        producedQuantity: number;
        usedInProductionQuantity: number;
      }
    >();
    const byLocation = new Map<
      string,
      { id: string | null; name: string; consumption: number }
    >();
    const byGroup = new Map<
      string,
      { id: string | null; name: string; consumption: number }
    >();

    for (const row of rows) {
      addCost(totals, row);
      if (!byCategory.has(row.category))
        byCategory.set(row.category, emptyTotals());
      addCost(byCategory.get(row.category)!, row);
      if (!byMonth.has(row.month)) byMonth.set(row.month, emptyTotals());
      addCost(byMonth.get(row.month)!, row);

      let entry = byItem.get(row.itemId);
      if (!entry) {
        entry = {
          itemId: row.itemId,
          name: row.name,
          category: row.category,
          unit: row.unit,
          purchasedQuantity: 0,
          consumedQuantity: 0,
          lostQuantity: 0,
          producedQuantity: 0,
          usedInProductionQuantity: 0,
          ...emptyTotals(),
        };
        byItem.set(row.itemId, entry);
      }
      addCost(entry, row);
      if (row.type === PURCHASE) entry.purchasedQuantity += row.quantity;
      else if (row.type === PRODUCED) entry.producedQuantity += row.quantity;
      else if (row.type === MovementType.PRODUCTION)
        entry.usedInProductionQuantity += row.quantity;
      else if (row.type === MovementType.CONSUMPTION)
        entry.consumedQuantity += row.quantity;
      else if (row.type !== MovementType.ADJUSTMENT_IN)
        entry.lostQuantity += row.quantity;

      if (row.type === MovementType.CONSUMPTION) {
        const lk = row.locationId ?? '';
        const loc = byLocation.get(lk) ?? {
          id: row.locationId,
          name: row.locationName ?? 'Sin ubicación',
          consumption: 0,
        };
        loc.consumption += row.cost;
        byLocation.set(lk, loc);
        const gk = row.groupId ?? '';
        const grp = byGroup.get(gk) ?? {
          id: row.groupId,
          name: row.groupName ?? 'Sin lote de manejo',
          consumption: 0,
        };
        grp.consumption += row.cost;
        byGroup.set(gk, grp);
      }
    }

    const round3 = (n: number) => fromMilli(toMilli(n));
    return {
      from: query.from,
      to: query.to,
      category: query.category ?? null,
      totals: rounded(totals),
      byCategory: Object.values(InventoryCategory)
        .filter((c) => !query.category || c === query.category)
        .map((category) => ({
          category,
          label: CATEGORY_LABEL[category],
          ...rounded(byCategory.get(category) ?? emptyTotals()),
        })),
      byMonth: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, t]) => ({ month, ...rounded(t) })),
      byItem: [...byItem.values()]
        .map((e) => ({
          ...e,
          ...rounded(e),
          purchasedQuantity: round3(e.purchasedQuantity),
          consumedQuantity: round3(e.consumedQuantity),
          lostQuantity: round3(e.lostQuantity),
          producedQuantity: round3(e.producedQuantity),
          usedInProductionQuantity: round3(e.usedInProductionQuantity),
        }))
        .sort(
          (a, b) =>
            b.consumption + b.losses - (a.consumption + a.losses) ||
            a.name.localeCompare(b.name),
        ),
      byLocation: [...byLocation.values()]
        .map((l) => ({ ...l, consumption: roundMoney(l.consumption) }))
        .sort((a, b) => b.consumption - a.consumption),
      byGroup: [...byGroup.values()]
        .map((g) => ({ ...g, consumption: roundMoney(g.consumption) }))
        .sort((a, b) => b.consumption - a.consumption),
    };
  }
}
