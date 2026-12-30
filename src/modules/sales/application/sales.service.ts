import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { Paginated } from '@shared/domain/paginated';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { FILE_STORAGE } from '@shared/application/ports/file-storage.interface';
import type { IFileStorage } from '@shared/application/ports/file-storage.interface';
import {
  detectDocumentFileType,
  sanitizeFileName,
} from '@shared/application/document-file-type';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';
import type { Animal } from '@modules/animals/domain/models/animal.model';
import { ChangeAnimalStatusUseCase } from '@modules/animals/application/use-cases/animals/change-animal-status.use-case';
import { GetAnimalUseCase } from '@modules/animals/application/use-cases/animals/get-animal.use-case';
import { farmProfile } from '@modules/animals/application/services/farm-profile';
import { ExchangeRatesService } from '@modules/exchange-rates/application/exchange-rates.service';
import { Currency, convert } from '@modules/exchange-rates/domain/currency';
import {
  assertChannel,
  DEFAULT_COMMISSION,
  assertCommission,
  balanceOf,
  collectionStatus,
  formatMoney,
  fromCents,
  saleToBs,
  saleTotals,
  settlePayment,
  sumAmounts,
  toCents,
} from '../domain/sale-rules';
import {
  buildPlan,
  creditRate,
  editBlockReason,
  installmentStates,
  netLinePrices,
  percentOf,
  returnDeadline,
} from '../domain/credit-rules';
import { SalesReport, salesReport } from '../domain/sales-report';
import { saleStatement } from '../domain/account-statement';
import {
  CommissionType,
  PaymentKind,
  PaymentMethod,
  SaleChannel,
  SaleStatus,
} from '../domain/sales.enums';
import {
  LineCommission,
  PaymentData,
  PaymentHook,
  SaleRepository,
} from '../infrastructure/persistence/sale.repository';
import {
  CustomerStatementTotals,
  SalesPdfRenderer,
  StatementBlock,
} from '../infrastructure/pdf/sales-pdf.renderer';
import {
  InventoryService,
  PreparedGood,
} from '@modules/inventory/application/inventory.service';
import { CustomersService, cleanText } from './customers.service';
import { OffersService, canSeeAmounts } from './offers.service';
import type { CommissionDto } from './dtos/commission.dto';
import type {
  CommissionsQueryDto,
  CreatePaymentDto,
  CreateRefundDto,
  CreateReturnDto,
  CreateSaleDto,
  ListSalesQueryDto,
  SalesReportQueryDto,
  UpdateSaleDto,
} from './dtos/sale.dto';
import type {
  CustomerView,
  NamedRef,
  ProofView,
  SaleDetailView,
  SaleRow,
  SaleView,
} from './sales.views';

export const PROOF_MAX_BYTES = 10 * 1024 * 1024;

/** Métodos que exigen comprobante. */
const PROOF_REQUIRED = new Set([PaymentMethod.QR, PaymentMethod.TRANSFER]);

type Actor = Pick<AuthenticatedUser, 'id' | 'permissions'>;

export interface CommissionsReport {
  totals: { pending: number; paid: number };
  sellers: {
    seller: NamedRef;
    sales: number;
    pending: number;
    paid: number;
  }[];
  sales: SaleView[];
}

const can = (actor: Actor, permission: string) =>
  actor.permissions.includes(permission);

/** Sin sales:read-all, un usuario ve solo las ventas de su vendedor o las que cargó. */
const ownerFilter = (actor: Actor) =>
  can(actor, PERMISSIONS.SALES_READ_ALL) ? undefined : actor.id;

const isOwn = (sale: SaleRow, actor: Actor) =>
  sale.sellerUserId === actor.id || sale.createdBy === actor.id;

@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly repository: SaleRepository,
    private readonly customers: CustomersService,
    private readonly offers: OffersService,
    private readonly changeStatus: ChangeAnimalStatusUseCase,
    private readonly getAnimal: GetAnimalUseCase,
    private readonly rates: ExchangeRatesService,
    private readonly pdf: SalesPdfRenderer,
    private readonly config: ConfigService,
    private readonly inventory: InventoryService,
    @Inject(FILE_STORAGE) private readonly files: IFileStorage,
  ) {}

  // ---------- Consultas ----------

  async list(
    actor: Actor,
    query: ListSalesQueryDto,
  ): Promise<Paginated<SaleView>> {
    const page = await this.repository.findPaginated(
      { ...query, ownerUserId: ownerFilter(actor) },
      query,
    );
    return { ...page, items: page.items.map((s) => presentSale(s, actor)) };
  }

  async get(actor: Actor, id: string): Promise<SaleDetailView> {
    const sale = await this.find(actor, id);
    const [lines, payments, installments, returns] = await Promise.all([
      this.repository.findLines(id),
      this.repository.findPayments(id),
      this.repository.findInstallments(id),
      this.repository.findReturns(id),
    ]);
    const amounts = canSeeAmounts(actor);
    const commissions = canSeeCommission(sale, actor);
    const override = can(actor, PERMISSIONS.SALES_OVERRIDE);
    const cancelled = sale.cancelledAt !== null;
    return {
      ...presentSale(sale, actor),
      lines: lines.map((line) => ({
        id: line.id,
        animal: line.animal,
        isActive: line.isActive,
        returnId: line.returnId,
        ...(amounts ? { price: line.price } : {}),
        ...(commissions
          ? {
              commission:
                line.commissionType === null
                  ? null
                  : {
                      type: line.commissionType,
                      value: line.commissionValue!,
                      amount: line.commissionAmount!,
                    },
            }
          : {}),
      })),
      payments: payments.map(
        ({ amount, appliedAmount, discount, createdBy, ...payment }) => ({
          ...payment,
          // Sin permiso para ver montos, los bienes van sin su valor.
          goods:
            payment.goods &&
            (amounts
              ? payment.goods
              : payment.goods.map((good) => ({ ...good, value: undefined }))),
          ...(amounts ? { amount, appliedAmount, discount } : {}),
          canVoid:
            !cancelled &&
            !payment.voidedAt &&
            can(actor, PERMISSIONS.SALES_COLLECT) &&
            editBlockReason(
              { createdAt: payment.createdAt, createdBy },
              actor.id,
              override,
              'el pago',
            ) === null,
        }),
      ),
      installments: installmentStates(
        installments,
        sale.paid + sale.discounts,
        today(),
      ).map(({ amount, lateFee, covered, pending, ...inst }) => ({
        ...inst,
        ...(amounts ? { amount, lateFee, covered, pending } : {}),
      })),
      returns: returns.map(
        ({ creditAmount, penaltyAmount, damagesAmount, ...ret }) => ({
          ...ret,
          ...(amounts ? { creditAmount, penaltyAmount, damagesAmount } : {}),
        }),
      ),
    };
  }

  /** Ficha del cliente con sus compras y lo que debe. */
  async customerDetail(
    actor: Actor,
    id: string,
  ): Promise<
    CustomerView & {
      purchases: SaleView[];
      summary: {
        sales: number;
        animals: number;
        total?: number;
        balance?: number;
        balances?: Record<Currency, number>;
      };
    }
  > {
    const customer = await this.customers.get(id);
    const sales = await this.repository.findAll({
      customerId: id,
      ownerUserId: ownerFilter(actor),
    });
    const valid = sales.filter((s) => !s.cancelledAt);
    const owedIn = (currency: Currency) =>
      sumAmounts(valid.filter((s) => s.currency === currency).map(saleBalance));
    return {
      ...customer,
      summary: {
        sales: valid.length,
        animals: valid.reduce((sum, s) => sum + s.animals, 0),
        ...(canSeeAmounts(actor)
          ? {
              // En Bs, con el tipo de cambio de cada venta.
              total: sumAmounts(valid.map((s) => saleToBs(s.total, s))),
              balance: sumAmounts(
                valid.map((s) => saleToBs(saleBalance(s), s)),
              ),
              // Lo que debe en cada moneda.
              balances: {
                [Currency.BOB]: owedIn(Currency.BOB),
                [Currency.USD]: owedIn(Currency.USD),
              },
            }
          : {}),
      },
      purchases: sales.map((s) => presentSale(s, actor)),
    };
  }

  /** Oferta, reserva y venta vigentes del animal. */
  async commercial(actor: AuthenticatedUser, animalId: string) {
    await this.getAnimal.execute(animalId);
    const [current, sale] = await Promise.all([
      this.offers.ofAnimal(actor, animalId),
      this.repository.findActiveByAnimal(animalId),
    ]);
    const visible = sale && (!ownerFilter(actor) || isOwn(sale, actor));
    return { ...current, sale: visible ? presentSale(sale, actor) : null };
  }

  async report(query: SalesReportQueryDto): Promise<SalesReport> {
    assertPeriod(query);
    const [lines, sales] = await Promise.all([
      this.repository.findSoldLines(query.from, query.to),
      this.repository.findAll({
        from: query.from,
        to: query.to,
        status: SaleStatus.CONFIRMED,
      }),
    ]);
    // El total se reparte entre los animales que siguen vendidos (sin los devueltos).
    const activeSubtotal = new Map<string, number>();
    for (const line of lines) {
      activeSubtotal.set(
        line.saleId,
        fromCents(
          toCents(activeSubtotal.get(line.saleId) ?? 0) + toCents(line.price),
        ),
      );
    }
    return salesReport(
      lines,
      sales.map((s) => ({
        saleId: s.id,
        subtotal: activeSubtotal.get(s.id) ?? 0,
        total: saleToBs(s.total, s),
        paid: saleToBs(s.paid, s),
      })),
      query.species,
    );
  }

  async commissions(
    actor: Actor,
    query: CommissionsQueryDto,
  ): Promise<CommissionsReport> {
    assertPeriod(query);
    const sales = await this.repository.findAll({
      from: query.from,
      to: query.to,
      sellerId: query.sellerId,
      commissionPaid: query.paid,
      status: SaleStatus.CONFIRMED,
      withSeller: true,
    });
    const split = (own: SaleRow[]) => {
      const sum = (paid: boolean) =>
        sumAmounts(
          own
            .filter((s) => (s.commissionPaidOn !== null) === paid)
            .map((s) => s.commissionAmount ?? 0),
        );
      return { pending: sum(false), paid: sum(true) };
    };
    const sellers = new Map(sales.map((s) => [s.seller!.id, s.seller!]));
    return {
      totals: split(sales),
      sellers: [...sellers.values()]
        .map((seller) => {
          const own = sales.filter((s) => s.seller!.id === seller.id);
          return { seller, sales: own.length, ...split(own) };
        })
        .sort((a, b) => a.seller.name.localeCompare(b.seller.name, 'es')),
      sales: sales.map((s) => presentSale(s, actor)),
    };
  }

  // ---------- Venta ----------

  /**
   * Registra la venta y la salida de sus animales en una sola operación. Los
   * animales pasan por las mismas validaciones que un cambio de estado manual
   * (fechas, período de retiro).
   */
  async create(
    actor: Actor,
    dto: CreateSaleDto,
  ): Promise<{ sale: SaleDetailView; warnings: string[] }> {
    if (dto.payment && !can(actor, PERMISSIONS.SALES_COLLECT)) {
      throw new ForbiddenException(
        `Registrar un pago requiere el permiso ${PERMISSIONS.SALES_COLLECT}`,
      );
    }
    const customCommission =
      dto.commission || dto.lines.some((l) => l.commission);
    if (customCommission && !can(actor, PERMISSIONS.SALES_COMMISSIONS)) {
      throw new ForbiddenException(
        `Cambiar la comisión requiere el permiso ${PERMISSIONS.SALES_COMMISSIONS}`,
      );
    }
    const channel = dto.channel ?? SaleChannel.DIRECT;
    const eventName = cleanText(dto.eventName);
    assertChannel(channel, eventName);
    const soldOn = dto.soldOn ?? today();
    assertNotFuture(soldOn, 'La fecha de la venta');
    const plan = dto.paymentPlan;
    if (plan && !dto.payment) {
      throw new DomainError('Una venta a crédito necesita un pago inicial');
    }
    const dueOn = dto.dueOn ?? null;
    if (dueOn && plan) {
      throw new DomainError(
        'Una venta a crédito no lleva fecha prevista de pago: las fechas son las de sus cuotas',
      );
    }
    if (dueOn && dueOn < soldOn) {
      throw new DomainError(
        'La fecha prevista de pago no puede ser anterior a la venta',
      );
    }

    const sellerId = await this.resolveSeller(actor, dto.sellerId ?? null);
    const customer = await this.customers.get(dto.customerId);
    const animals = await this.offers.sellable(
      dto.lines.map((l) => l.animalId),
    );
    const currency = dto.currency ?? Currency.BOB;
    // Precio que no viene en la venta: el de la oferta o el del animal, cada
    // uno en su moneda (se convierte con el tipo de cambio del día de la venta).
    const amounts = dto.lines.map((line) => {
      if (line.price) return { amount: line.price, currency };
      const animal = animals.get(line.animalId)!;
      if (animal.offerPrice) {
        return {
          amount: animal.offerPrice,
          currency: animal.offerCurrency ?? Currency.BOB,
        };
      }
      if (!animal.price) {
        throw new DomainError(
          `Indique el precio de ${animal.label}: no está en oferta ni tiene precio registrado`,
        );
      }
      return { amount: animal.price, currency: animal.priceCurrency };
    });
    // En crédito el tipo de cambio del día de la venta es el del contrato.
    const exchangeRate =
      plan ||
      currency === Currency.USD ||
      amounts.some((a) => a.currency !== currency)
        ? await this.rates.required(soldOn)
        : null;
    const prices = amounts.map((a) =>
      convert(a.amount, a.currency, currency, exchangeRate ?? 1),
    );
    const discount = dto.discount ?? 0;
    const { total } = saleTotals(prices, discount);
    const sale = { currency, isCredit: !!plan, exchangeRate };
    const payment = dto.payment
      ? await this.paymentData(
          actor,
          dto.payment,
          sale,
          PaymentKind.PAYMENT,
          customer.name,
        )
      : null;
    const applied = payment
      ? settlePayment(payment, currency, total, payment.discount)
      : 0;
    if (
      dueOn &&
      payment &&
      toCents(applied) + toCents(payment.discount) >= toCents(total)
    ) {
      throw new DomainError(
        'La venta queda pagada: no lleva fecha prevista de pago',
      );
    }

    let credit = null;
    if (plan) {
      const down = fromCents(toCents(applied) + toCents(payment!.discount));
      const built = buildPlan(
        plan,
        fromCents(toCents(total) - toCents(down)),
        soldOn,
        currency,
      );
      credit = {
        interestPercent: built.interestPercent,
        interestAmount: built.interestAmount,
        lateFeePercent: built.lateFeePercent,
        installments: [{ dueOn: soldOn, amount: down }, ...built.installments],
      };
    }

    // Comisión de cada animal: la indicada, la de la venta, la de su oferta o
    // el 10 %; sobre su precio en Bs con su parte del descuento.
    const seller = sellerId ? await this.activeSeller(sellerId) : null;
    if (!seller && customCommission) {
      throw new DomainError('Para indicar la comisión, elija el vendedor');
    }
    const nets = netLinePrices(prices, discount);
    const commissions: (LineCommission | null)[] = dto.lines.map((line, i) => {
      if (!seller) return null;
      const offer = animals.get(line.animalId)!.offerCommission;
      const rule =
        line.commission ?? dto.commission ?? offer ?? DEFAULT_COMMISSION;
      return lineCommission(rule, saleToBs(nets[i], sale));
    });

    const warnings: string[] = [];
    const lines: SaleRowLine[] = [];
    for (const [i, line] of dto.lines.entries()) {
      const change = await this.changeStatus.prepare(actor, line.animalId, {
        status: AnimalStatus.SOLD,
        date: soldOn,
        reason: `Vendido a ${customer.name}${eventName ? ` (${eventName})` : ''}`,
      });
      lines.push({
        animal: change.animal,
        price: prices[i],
        commission: commissions[i],
      });
      const { label } = animals.get(line.animalId)!;
      warnings.push(...change.warnings.map((w) => `${label}: ${w}`));
    }

    const id = await this.repository.create(
      {
        channel,
        eventName,
        customerId: customer.id,
        soldOn,
        currency,
        exchangeRate,
        discount,
        notes: cleanText(dto.notes),
        seller: seller && {
          id: seller.id,
          commissionType: (dto.commission ?? DEFAULT_COMMISSION).type,
          commissionValue: (dto.commission ?? DEFAULT_COMMISSION).value,
          commissionAmount: sumAmounts(commissions.map((c) => c!.amount)),
        },
        lines,
        payment: payment && { ...payment, applied },
        credit,
        returnTerms: dto.returnTerms ?? null,
        dueOn,
      },
      today(),
      actor.id,
      this.goodsHook(payment?.prepared ?? null, actor.id),
    );
    return { sale: await this.get(actor, id), warnings };
  }

  /** Las notas y el plazo de devolución: lo demás se corrige anulando. */
  async update(
    actor: Actor,
    id: string,
    dto: UpdateSaleDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(actor, id);
    // La fecha prevista de pago sola la cambia quien cobra, en cualquier momento (al vender
    // muchas veces no está definida); lo demás, dentro del plazo para editar.
    const onlyDueOn =
      dto.dueOn !== undefined &&
      dto.notes === undefined &&
      dto.returnTerms === undefined;
    if (onlyDueOn) {
      if (!can(actor, PERMISSIONS.SALES_COLLECT)) {
        throw new ForbiddenException(
          `Cambiar la fecha prevista de pago requiere el permiso ${PERMISSIONS.SALES_COLLECT}`,
        );
      }
    } else {
      this.assertCanModify(actor, sale, 'la venta');
    }
    if (dto.dueOn !== undefined && dto.dueOn !== null) {
      if (sale.isCredit) {
        throw new DomainError(
          'Una venta a crédito no lleva fecha prevista de pago: las fechas son las de sus cuotas',
        );
      }
      if (dto.dueOn < sale.soldOn) {
        throw new DomainError(
          'La fecha prevista de pago no puede ser anterior a la venta',
        );
      }
    }
    await this.repository.update(
      id,
      {
        dueOn: sale.isCredit ? undefined : dto.dueOn,
        notes: dto.notes === undefined ? sale.notes : cleanText(dto.notes),
        returnTerms:
          dto.returnTerms === undefined
            ? sale.returnDays === null
              ? null
              : {
                  days: sale.returnDays,
                  penaltyPercent: sale.returnPenaltyPercent!,
                }
            : dto.returnTerms,
      },
      actor.id,
    );
    return this.get(actor, id);
  }

  /** Anula la venta: sus animales vuelven al inventario y queda el documento. */
  async cancel(
    actor: Actor,
    id: string,
    reason: string,
  ): Promise<SaleDetailView> {
    const clean = cleanText(reason);
    if (!clean) throw new DomainError('Indique el motivo de la anulación');
    const sale = await this.find(actor, id);
    this.assertCanModify(actor, sale, 'la venta');
    const lines = await this.repository.findLines(id);
    const animals: Animal[] = [];
    for (const line of lines.filter((l) => l.isActive)) {
      const change = await this.changeStatus.prepare(actor, line.animal.id, {
        status: AnimalStatus.ALIVE,
      });
      animals.push(change.animal);
    }
    await this.repository.cancel(id, clean, animals, actor.id);
    return this.get(actor, id);
  }

  // ---------- Devoluciones ----------

  /**
   * Devolución de animales dentro del plazo de la venta: vuelven a la cabaña,
   * su comisión se anula y se cobra la multa (y los daños, si hay).
   */
  async createReturn(
    actor: Actor,
    saleId: string,
    dto: CreateReturnDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(actor, saleId);
    if (sale.cancelledAt) {
      throw new DomainError(`La venta N.º ${sale.number} está anulada`);
    }
    if (sale.returnDays === null) {
      throw new DomainError(
        'La venta no tiene plazo de devolución: no admite devoluciones',
      );
    }
    const reason = cleanText(dto.reason);
    if (!reason) throw new DomainError('Indique la justificación');
    const returnedOn = dto.returnedOn ?? today();
    assertNotFuture(returnedOn, 'La fecha de la devolución');
    if (returnedOn < sale.soldOn) {
      throw new DomainError('La devolución no puede ser anterior a la venta');
    }
    const deadline = returnDeadline(sale.soldOn, sale.returnDays);
    if (returnedOn > deadline || today() > deadline) {
      throw new DomainError(
        `El plazo de devolución venció el ${formatDate(deadline)}`,
      );
    }
    const lines = await this.repository.findLines(saleId);
    const nets = netLinePrices(
      lines.map((l) => l.price),
      sale.discount,
    );
    const chosen = dto.lineIds.map((lineId) => {
      const index = lines.findIndex((l) => l.id === lineId);
      if (index < 0) {
        throw new NotFoundException('El animal no pertenece a esta venta');
      }
      if (!lines[index].isActive) {
        throw new DomainError(`${label(lines[index].animal)} ya fue devuelto`);
      }
      return { line: lines[index], net: nets[index] };
    });
    const creditAmount = sumAmounts(chosen.map((c) => c.net));
    const penaltyPercent = sale.returnPenaltyPercent!;
    const animals: Animal[] = [];
    for (const { line } of chosen) {
      const change = await this.changeStatus.prepare(actor, line.animal.id, {
        status: AnimalStatus.ALIVE,
      });
      animals.push(change.animal);
    }
    await this.repository.createReturn(
      saleId,
      {
        returnedOn,
        reason,
        penaltyPercent,
        creditAmount,
        penaltyAmount: percentOf(creditAmount, penaltyPercent),
        damagesAmount: dto.damages ?? 0,
        damagesDetail: cleanText(dto.damagesDetail),
        lineIds: dto.lineIds,
        animals,
      },
      actor.id,
    );
    return this.get(actor, saleId);
  }

  // ---------- Pagos ----------

  async addPayment(
    actor: Actor,
    saleId: string,
    dto: CreatePaymentDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(actor, saleId);
    const payment = await this.paymentData(
      actor,
      dto,
      sale,
      PaymentKind.PAYMENT,
      sale.customer.name,
    );
    await this.repository.addPayment(
      saleId,
      payment,
      today(),
      actor.id,
      this.goodsHook(payment.prepared, actor.id),
    );
    return this.get(actor, saleId);
  }

  /** Devuelve al cliente el saldo a su favor (después de una devolución). */
  async addRefund(
    actor: Actor,
    saleId: string,
    dto: CreateRefundDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(actor, saleId);
    const payment = await this.paymentData(
      actor,
      dto,
      sale,
      PaymentKind.REFUND,
      sale.customer.name,
    );
    await this.repository.addPayment(saleId, payment, today(), actor.id);
    return this.get(actor, saleId);
  }

  async voidPayment(
    actor: Actor,
    saleId: string,
    paymentId: string,
    reason: string,
  ): Promise<SaleDetailView> {
    const clean = cleanText(reason);
    if (!clean) throw new DomainError('Indique el motivo de la anulación');
    await this.find(actor, saleId);
    const payment = (await this.repository.findPayments(saleId)).find(
      (p) => p.id === paymentId,
    );
    if (!payment) throw new NotFoundException('Pago no encontrado');
    this.assertCanModify(actor, payment, 'el pago');
    // Lo recibido en especie sale del inventario junto con el pago.
    await this.repository.voidPayment(
      saleId,
      paymentId,
      clean,
      actor.id,
      payment.method === PaymentMethod.IN_KIND
        ? (manager) => this.inventory.removePaymentGoods(manager, paymentId)
        : undefined,
    );
    return this.get(actor, saleId);
  }

  /** Recibo de pago en PDF. El de un pago anulado sale marcado como ANULADO. */
  async receipt(
    actor: Actor,
    saleId: string,
    paymentId: string,
  ): Promise<{ fileName: string; content: Buffer }> {
    const sale = await this.find(actor, saleId);
    const [lines, payments, installments] = await Promise.all([
      this.repository.findLines(saleId),
      this.repository.findPayments(saleId),
      this.repository.findInstallments(saleId),
    ]);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) throw new NotFoundException('Pago no encontrado');
    // Lo cobrado hasta este recibo: reimprimirlo después no cambia el saldo.
    const settled = sumAmounts(
      payments
        .filter((p) => !p.voidedAt && p.receiptNumber <= payment.receiptNumber)
        .map((p) =>
          p.kind === PaymentKind.REFUND
            ? -p.appliedAmount
            : p.appliedAmount + p.discount,
        ),
    );
    const content = await this.pdf.receipt({
      farm: farmProfile(this.config),
      sale,
      customer: await this.customers.get(sale.customer.id),
      lines: lines.filter((l) => l.isActive || !sale.cancelledAt),
      payment,
      balance: balanceOf(sale.total, settled),
      installments: installmentStates(installments, settled, payment.paidOn),
    });
    return {
      fileName: `recibo-${String(payment.receiptNumber).padStart(5, '0')}.pdf`,
      content,
    };
  }

  // ---------- Estado de cuenta ----------

  /** Estado de cuenta de una venta, a hoy, en PDF. */
  async statement(
    actor: Actor,
    saleId: string,
  ): Promise<{ fileName: string; content: Buffer }> {
    const sale = await this.find(actor, saleId);
    if (sale.cancelledAt) {
      throw new DomainError(
        `La venta N.º ${sale.number} está anulada: no tiene estado de cuenta`,
      );
    }
    const date = today();
    const content = await this.pdf.saleStatement({
      farm: farmProfile(this.config),
      customer: await this.customers.get(sale.customer.id),
      date,
      block: await this.statementBlock(sale, date),
    });
    return { fileName: `estado-de-cuenta-venta-${sale.number}.pdf`, content };
  }

  /**
   * Estado de cuenta de un cliente, a hoy, en PDF: sus ventas vigentes y el
   * detalle de las que tienen saldo. Sin sales:read-all, solo las propias.
   */
  async customerStatement(
    actor: Actor,
    customerId: string,
  ): Promise<{ fileName: string; content: Buffer }> {
    const customer = await this.customers.get(customerId);
    const sales = (
      await this.repository.findAll({
        customerId,
        ownerUserId: ownerFilter(actor),
      })
    )
      .filter((s) => !s.cancelledAt)
      .sort((a, b) => a.soldOn.localeCompare(b.soldOn) || a.number - b.number);
    const date = today();
    const totals: Partial<Record<Currency, CustomerStatementTotals>> = {};
    for (const sale of sales) {
      const t = (totals[sale.currency] ??= {
        sales: 0,
        total: 0,
        paid: 0,
        balance: 0,
      });
      t.sales += 1;
      t.total = sumAmounts([t.total, sale.total]);
      t.paid = sumAmounts([t.paid, sale.paid, sale.discounts]);
      t.balance = sumAmounts([t.balance, saleBalance(sale)]);
    }
    const details: StatementBlock[] = [];
    for (const sale of sales.filter((s) => toCents(saleBalance(s)) !== 0)) {
      details.push(await this.statementBlock(sale, date));
    }
    const content = await this.pdf.customerStatement({
      farm: farmProfile(this.config),
      customer,
      date,
      sales: sales.map((sale) => ({
        sale,
        settled: sumAmounts([sale.paid, sale.discounts]),
        balance: saleBalance(sale),
      })),
      totals,
      details,
    });
    const slug =
      customer.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'cliente';
    return { fileName: `estado-de-cuenta-${slug}.pdf`, content };
  }

  private async statementBlock(
    sale: SaleRow,
    date: string,
  ): Promise<StatementBlock> {
    const [lines, payments, returns, installments, lateFees] =
      await Promise.all([
        this.repository.findLines(sale.id),
        this.repository.findPayments(sale.id),
        this.repository.findReturns(sale.id),
        this.repository.findInstallments(sale.id),
        this.repository.findLateFees(sale.id),
      ]);
    return {
      sale,
      statement: saleStatement({
        sale: { ...sale, animals: lines.length },
        payments,
        returns,
        lateFees,
      }),
      installments: installmentStates(
        installments,
        sale.paid + sale.discounts,
        date,
      ),
    };
  }

  // ---------- Comprobantes ----------

  /** Sube el comprobante; después se indica su id al registrar el pago. */
  async uploadProof(
    actor: Actor,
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
      fileKey: `sales/payment-proofs/${id}.${type.extension}`,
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
    actor: Actor,
    saleId: string,
    paymentId: string,
  ): Promise<{ file: ProofView; content: Buffer }> {
    await this.find(actor, saleId);
    const proof = await this.repository.findProofOfPayment(saleId, paymentId);
    if (!proof) throw new NotFoundException('El pago no tiene comprobante');
    const content = await this.files.read(proof.fileKey);
    if (!content) {
      throw new NotFoundException('No se encontró el archivo del comprobante');
    }
    return { file: proof, content };
  }

  // ---------- Comisiones ----------

  async payCommission(
    actor: Actor,
    saleId: string,
    paidOn: string = today(),
  ): Promise<SaleDetailView> {
    const sale = await this.find(actor, saleId);
    assertNotFuture(paidOn, 'La fecha de pago');
    if (paidOn < sale.soldOn) {
      throw new DomainError(
        `La comisión no se puede pagar antes de la venta (${sale.soldOn})`,
      );
    }
    await this.repository.setCommissionPaid(saleId, paidOn, actor.id);
    return this.get(actor, saleId);
  }

  async undoCommissionPayment(
    actor: Actor,
    saleId: string,
  ): Promise<SaleDetailView> {
    await this.find(actor, saleId);
    await this.repository.setCommissionPaid(saleId, null, actor.id);
    return this.get(actor, saleId);
  }

  // ---------- Privados ----------

  /** La venta, si el usuario puede verla (si no, 404). */
  private async find(actor: Actor, id: string): Promise<SaleRow> {
    const sale = await this.repository.findById(id);
    if (!sale || (ownerFilter(actor) && !isOwn(sale, actor))) {
      throw new NotFoundException('Venta no encontrada');
    }
    return sale;
  }

  private assertCanModify(
    actor: Actor,
    record: { createdAt: Date; createdBy: string | null },
    what: string,
  ): void {
    const reason = editBlockReason(
      record,
      actor.id,
      can(actor, PERMISSIONS.SALES_OVERRIDE),
      what,
    );
    if (reason) throw new ForbiddenException(reason);
  }

  /** Un vendedor con usuario vende siempre a su nombre. */
  private async resolveSeller(
    actor: Actor,
    requested: string | null,
  ): Promise<string | null> {
    const own = await this.customers.sellerOfUser(actor.id);
    if (!own) return requested;
    if (
      requested &&
      requested !== own.id &&
      !can(actor, PERMISSIONS.SALES_OVERRIDE)
    ) {
      throw new ForbiddenException(
        'Un vendedor solo registra ventas a su nombre',
      );
    }
    return requested ?? own.id;
  }

  private async activeSeller(sellerId: string) {
    const seller = await this.customers.getSeller(sellerId);
    if (!seller.isActive) {
      throw new DomainError(`El vendedor ${seller.name} está desactivado`);
    }
    return seller;
  }

  /**
   * Arma el pago. Si es en otra moneda hace falta el tipo de cambio de ese
   * día; en una venta a crédito, sin pasar el del contrato.
   */
  private async paymentData(
    actor: Actor,
    dto: CreatePaymentDto | CreateRefundDto,
    sale: {
      currency: Currency;
      isCredit: boolean;
      exchangeRate: number | null;
    },
    kind: PaymentKind,
    customerName: string,
  ): Promise<PaymentData & { prepared: PreparedGood[] | null }> {
    const paidOn = dto.paidOn ?? today();
    assertNotFuture(paidOn, 'La fecha del pago');
    const currency = dto.currency ?? sale.currency;
    let exchangeRate: number | null = null;
    if (currency !== sale.currency) {
      const ofDay = await this.rates.required(paidOn);
      exchangeRate =
        sale.isCredit && sale.exchangeRate
          ? creditRate(sale.exchangeRate, ofDay)
          : ofDay;
    }
    if (PROOF_REQUIRED.has(dto.method) && !dto.proofId) {
      throw new DomainError(
        'Adjunte el comprobante del pago (obligatorio en QR y transferencia)',
      );
    }
    if (dto.proofId) {
      const proof = await this.repository.findProof(dto.proofId);
      if (!proof) throw new NotFoundException('Comprobante no encontrado');
      if (proof.paymentId) {
        throw new DomainError('El comprobante ya está en otro pago');
      }
      if (
        proof.createdBy !== actor.id &&
        !can(actor, PERMISSIONS.SALES_OVERRIDE)
      ) {
        throw new ForbiddenException('El comprobante lo subió otro usuario');
      }
    }
    const goods = (dto as CreatePaymentDto).goods;
    let prepared: PreparedGood[] | null = null;
    if (dto.method === PaymentMethod.IN_KIND) {
      if (kind === PaymentKind.REFUND) {
        throw new DomainError(
          'La devolución de dinero no puede ser en especie: elija efectivo, transferencia, QR o cheque',
        );
      }
      if (!goods?.length) {
        throw new DomainError(
          'Indique los productos o bienes que entrega el cliente',
        );
      }
      const sum = sumAmounts(goods.map((g) => g.value));
      if (toCents(sum) !== toCents(dto.amount)) {
        throw new DomainError(
          `El pago en especie vale la suma de sus bienes (${formatMoney(sum, currency)}), no ${formatMoney(dto.amount, currency)}`,
        );
      }
      prepared = await this.inventory.preparePaymentGoods(actor, goods, {
        paidOn,
        currency,
        supplier: customerName,
        documentNumber: null,
      });
    } else if (goods?.length) {
      throw new DomainError(
        'Los productos o bienes se indican solo en el pago en especie',
      );
    }
    return {
      prepared,
      goods:
        prepared?.map((g) => ({
          name: g.name,
          category: g.category,
          purchaseQuantity: g.batch.purchaseQuantity,
          purchaseUnit: g.batch.purchaseUnit,
          kgPerUnit: g.batch.kgPerUnit,
          quantity: g.batch.quantity,
          unit: g.unit,
          value: g.batch.totalPrice,
        })) ?? null,
      kind,
      paidOn,
      amount: dto.amount,
      currency,
      exchangeRate,
      method: dto.method,
      reference: cleanText(dto.reference),
      notes: cleanText(dto.notes),
      discount:
        kind === PaymentKind.PAYMENT
          ? ((dto as CreatePaymentDto).discount ?? 0)
          : 0,
      proofId: dto.proofId ?? null,
    };
  }

  /** Da de alta en el inventario los bienes de un pago en especie, en su transacción. */
  private goodsHook(
    prepared: PreparedGood[] | null,
    actorId: string,
  ): PaymentHook | undefined {
    if (!prepared) return undefined;
    return (manager, saved) =>
      this.inventory.applyPaymentGoods(
        manager,
        prepared.map((g) => ({
          ...g,
          batch: {
            ...g.batch,
            documentNumber: `Venta N.º ${saved.saleNumber}, recibo N.º ${saved.receiptNumber}`,
          },
        })),
        saved.paymentId,
        actorId,
      );
  }

  private async deleteFileQuietly(key: string): Promise<void> {
    try {
      await this.files.delete(key);
    } catch (error) {
      this.logger.warn(`No se pudo borrar ${key}: ${String(error)}`);
    }
  }
}

type SaleRowLine = {
  animal: Animal;
  price: number;
  commission: LineCommission | null;
};

const today = () => todayInBolivia();

const formatDate = (date: string) => date.split('-').reverse().join('/');

const label = (animal: { earTag: string | null; name: string | null }) =>
  animal.earTag ?? animal.name ?? 'El animal';

/** Lo que falta cobrar; negativo: saldo a favor del cliente. */
export const saleBalance = (sale: SaleRow) =>
  balanceOf(sale.total, sale.paid + sale.discounts);

function lineCommission(
  rule: CommissionDto | { type: CommissionType; value: number },
  netBs: number,
): LineCommission {
  assertCommission(rule);
  if (rule.type === CommissionType.FIXED) {
    if (toCents(rule.value) > toCents(netBs)) {
      throw new DomainError(
        `La comisión (${formatMoney(rule.value, Currency.BOB)}) no puede ser mayor que el precio del animal`,
      );
    }
    return { ...rule, amount: rule.value };
  }
  return { ...rule, amount: percentOf(netBs, rule.value) };
}

function canSeeCommission(sale: SaleRow, actor: Actor): boolean {
  return (
    canSeeAmounts(actor) &&
    (can(actor, PERMISSIONS.SALES_COMMISSIONS) ||
      (sale.sellerUserId !== null && sale.sellerUserId === actor.id))
  );
}

function assertNotFuture(date: string, label: string): void {
  if (date > today()) throw new DomainError(`${label} no puede ser futura`);
}

function assertPeriod({ from, to }: { from?: string; to?: string }): void {
  if (from && to && from > to) {
    throw new DomainError(
      'El período es inválido: "desde" es posterior a "hasta"',
    );
  }
}

export function presentSale(sale: SaleRow, actor: Actor): SaleView {
  const cancelled = sale.cancelledAt !== null;
  const settled = sale.paid + sale.discounts;
  const amounts = canSeeAmounts(actor);
  const deadline =
    sale.returnDays === null
      ? null
      : returnDeadline(sale.soldOn, sale.returnDays);
  return {
    id: sale.id,
    number: sale.number,
    status: cancelled ? SaleStatus.CANCELLED : SaleStatus.CONFIRMED,
    channel: sale.channel,
    eventName: sale.eventName,
    customer: sale.customer,
    seller: sale.seller,
    soldOn: sale.soldOn,
    dueOn: sale.dueOn,
    notes: sale.notes,
    animals: sale.animals,
    collectionStatus: cancelled ? null : collectionStatus(sale.total, settled),
    overdue: sale.overdue,
    currency: sale.currency,
    exchangeRate: sale.exchangeRate,
    credit: sale.isCredit
      ? {
          interestPercent: sale.interestPercent,
          lateFeePercent: sale.lateFeePercent,
        }
      : null,
    returnTerms:
      deadline === null
        ? null
        : {
            days: sale.returnDays!,
            penaltyPercent: sale.returnPenaltyPercent!,
            deadline,
            open: !cancelled && today() <= deadline && sale.animals > 0,
          },
    ...(amounts
      ? {
          amounts: {
            subtotal: sale.subtotal,
            discount: sale.discount,
            returned: sale.returned,
            charges: sale.charges,
            interest: sale.interestAmount,
            lateFees: sale.lateFees,
            total: sale.total,
            paid: sale.paid,
            discounts: sale.discounts,
            // Una venta anulada no se cobra.
            balance: cancelled ? 0 : saleBalance(sale),
            totalBs: saleToBs(sale.total, sale),
          },
        }
      : {}),
    ...(canSeeCommission(sale, actor)
      ? {
          commission:
            sale.commissionAmount === null
              ? null
              : {
                  type: sale.commissionType,
                  value: sale.commissionValue,
                  amount: sale.commissionAmount,
                  paidOn: sale.commissionPaidOn,
                },
        }
      : {}),
    canModify:
      !cancelled &&
      editBlockReason(
        sale,
        actor.id,
        can(actor, PERMISSIONS.SALES_OVERRIDE),
        'la venta',
      ) === null,
    cancelledAt: sale.cancelledAt,
    cancelReason: sale.cancelReason,
    createdAt: sale.createdAt,
    createdBy: sale.createdBy,
  };
}
