import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { Paginated } from '@shared/domain/paginated';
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
  balanceOf,
  collectionStatus,
  commissionAmount,
  saleToBs,
  saleTotals,
  settlePayment,
  sumAmounts,
} from '../domain/sale-rules';
import { SalesReport, salesReport } from '../domain/sales-report';
import { SaleChannel, SaleStatus } from '../domain/sales.enums';
import {
  PaymentData,
  SaleRepository,
} from '../infrastructure/persistence/sale.repository';
import { SalesPdfRenderer } from '../infrastructure/pdf/sales-pdf.renderer';
import { CustomersService, cleanText } from './customers.service';
import { OffersService, canSeeAmounts } from './offers.service';
import type {
  CommissionsQueryDto,
  CreatePaymentDto,
  CreateSaleDto,
  ListSalesQueryDto,
  SalesReportQueryDto,
  UpdateSaleDto,
} from './dtos/sale.dto';
import type {
  CustomerView,
  NamedRef,
  SaleDetailView,
  SaleRow,
  SaleView,
} from './sales.views';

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

@Injectable()
export class SalesService {
  constructor(
    private readonly repository: SaleRepository,
    private readonly customers: CustomersService,
    private readonly offers: OffersService,
    private readonly changeStatus: ChangeAnimalStatusUseCase,
    private readonly getAnimal: GetAnimalUseCase,
    private readonly rates: ExchangeRatesService,
    private readonly pdf: SalesPdfRenderer,
    private readonly config: ConfigService,
  ) {}

  // ---------- Consultas ----------

  async list(
    actor: AuthenticatedUser,
    query: ListSalesQueryDto,
  ): Promise<Paginated<SaleView>> {
    const page = await this.repository.findPaginated(query, query, today());
    return { ...page, items: page.items.map((s) => presentSale(s, actor)) };
  }

  async get(actor: AuthenticatedUser, id: string): Promise<SaleDetailView> {
    const sale = await this.find(id);
    const [lines, payments] = await Promise.all([
      this.repository.findLines(id),
      this.repository.findPayments(id),
    ]);
    const amounts = canSeeAmounts(actor);
    return {
      ...presentSale(sale, actor),
      lines: lines.map(({ price, ...line }) => ({
        ...line,
        ...(amounts ? { price } : {}),
      })),
      payments: payments.map(({ amount, appliedAmount, ...payment }) => ({
        ...payment,
        ...(amounts ? { amount, appliedAmount } : {}),
      })),
    };
  }

  /** Ficha del cliente con sus compras y lo que debe. */
  async customerDetail(
    actor: AuthenticatedUser,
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
    const sales = await this.repository.findAll({ customerId: id }, today());
    const valid = sales.filter((s) => !s.cancelledAt);
    const owed = (s: SaleRow) => balanceOf(s.total, s.paid);
    const owedIn = (currency: Currency) =>
      sumAmounts(valid.filter((s) => s.currency === currency).map(owed));
    return {
      ...customer,
      summary: {
        sales: valid.length,
        animals: valid.reduce((sum, s) => sum + s.animals, 0),
        ...(canSeeAmounts(actor)
          ? {
              // En Bs, con el tipo de cambio de cada venta.
              total: sumAmounts(valid.map((s) => saleToBs(s.total, s))),
              balance: sumAmounts(valid.map((s) => saleToBs(owed(s), s))),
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
    return { ...current, sale: sale ? presentSale(sale, actor) : null };
  }

  async report(query: SalesReportQueryDto): Promise<SalesReport> {
    assertPeriod(query);
    const [lines, sales] = await Promise.all([
      this.repository.findSoldLines(query.from, query.to),
      this.repository.findAll(
        { from: query.from, to: query.to, status: SaleStatus.CONFIRMED },
        today(),
      ),
    ]);
    return salesReport(
      lines,
      sales.map((s) => ({
        saleId: s.id,
        subtotal: s.subtotal,
        total: saleToBs(s.total, s),
        paid: saleToBs(s.paid, s),
      })),
      query.species,
    );
  }

  async commissions(
    actor: AuthenticatedUser,
    query: CommissionsQueryDto,
  ): Promise<CommissionsReport> {
    assertPeriod(query);
    const sales = await this.repository.findAll(
      {
        from: query.from,
        to: query.to,
        sellerId: query.sellerId,
        commissionPaid: query.paid,
        status: SaleStatus.CONFIRMED,
        withSeller: true,
      },
      today(),
    );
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
    actor: AuthenticatedUser,
    dto: CreateSaleDto,
  ): Promise<{ sale: SaleDetailView; warnings: string[] }> {
    if (dto.payment && !actor.permissions.includes(PERMISSIONS.SALES_COLLECT)) {
      throw new ForbiddenException(
        `Registrar un pago requiere el permiso ${PERMISSIONS.SALES_COLLECT}`,
      );
    }
    const channel = dto.channel ?? SaleChannel.DIRECT;
    const eventName = cleanText(dto.eventName);
    assertChannel(channel, eventName);
    const soldOn = dto.soldOn ?? today();
    assertNotFuture(soldOn, 'La fecha de la venta');
    assertDueOn(dto.dueOn, soldOn);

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
    const exchangeRate =
      currency === Currency.USD || amounts.some((a) => a.currency !== currency)
        ? await this.rates.required(soldOn)
        : null;
    const prices = amounts.map((a) =>
      convert(a.amount, a.currency, currency, exchangeRate ?? 1),
    );
    const discount = dto.discount ?? 0;
    const { total } = saleTotals(prices, discount);
    const payment = dto.payment
      ? await this.paymentData(dto.payment, currency)
      : null;
    const applied = payment ? settlePayment(payment, currency, total) : 0;
    const seller = dto.sellerId
      ? await this.sellerCommission(
          dto.sellerId,
          saleToBs(total, { currency, exchangeRate }),
        )
      : null;

    const warnings: string[] = [];
    const lines: { animal: Animal; price: number }[] = [];
    for (const [i, line] of dto.lines.entries()) {
      const change = await this.changeStatus.prepare(actor, line.animalId, {
        status: AnimalStatus.SOLD,
        date: soldOn,
        reason: `Vendido a ${customer.name}${eventName ? ` (${eventName})` : ''}`,
      });
      lines.push({ animal: change.animal, price: prices[i] });
      const { label } = animals.get(line.animalId)!;
      warnings.push(...change.warnings.map((w) => `${label}: ${w}`));
    }

    const id = await this.repository.create(
      {
        channel,
        eventName,
        customerId: customer.id,
        soldOn,
        dueOn: dto.dueOn ?? null,
        currency,
        exchangeRate,
        discount,
        notes: cleanText(dto.notes),
        seller,
        lines,
        payment: payment && { ...payment, applied },
      },
      today(),
      actor.id,
    );
    return { sale: await this.get(actor, id), warnings };
  }

  /** Solo la fecha de pago y las notas: lo demás se corrige anulando. */
  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateSaleDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(id);
    if (dto.dueOn !== undefined) assertDueOn(dto.dueOn, sale.soldOn);
    await this.repository.update(
      id,
      {
        dueOn: dto.dueOn === undefined ? sale.dueOn : dto.dueOn,
        notes: dto.notes === undefined ? sale.notes : cleanText(dto.notes),
      },
      actor.id,
    );
    return this.get(actor, id);
  }

  /** Anula la venta: sus animales vuelven al inventario y queda el documento. */
  async cancel(
    actor: AuthenticatedUser,
    id: string,
    reason: string,
  ): Promise<SaleDetailView> {
    const clean = cleanText(reason);
    if (!clean) throw new DomainError('Indique el motivo de la anulación');
    await this.find(id);
    const lines = await this.repository.findLines(id);
    const animals: Animal[] = [];
    for (const line of lines) {
      const change = await this.changeStatus.prepare(actor, line.animal.id, {
        status: AnimalStatus.ALIVE,
      });
      animals.push(change.animal);
    }
    await this.repository.cancel(id, clean, animals, actor.id);
    return this.get(actor, id);
  }

  // ---------- Pagos ----------

  async addPayment(
    actor: AuthenticatedUser,
    saleId: string,
    dto: CreatePaymentDto,
  ): Promise<SaleDetailView> {
    const sale = await this.find(saleId);
    const payment = await this.paymentData(dto, sale.currency);
    await this.repository.addPayment(saleId, payment, actor.id);
    return this.get(actor, saleId);
  }

  async voidPayment(
    actor: AuthenticatedUser,
    saleId: string,
    paymentId: string,
    reason: string,
  ): Promise<SaleDetailView> {
    const clean = cleanText(reason);
    if (!clean) throw new DomainError('Indique el motivo de la anulación');
    await this.repository.voidPayment(saleId, paymentId, clean, actor.id);
    return this.get(actor, saleId);
  }

  /** Recibo de pago en PDF. El de un pago anulado sale marcado como ANULADO. */
  async receipt(
    saleId: string,
    paymentId: string,
  ): Promise<{ fileName: string; content: Buffer }> {
    const sale = await this.find(saleId);
    const [lines, payments] = await Promise.all([
      this.repository.findLines(saleId),
      this.repository.findPayments(saleId),
    ]);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) throw new NotFoundException('Pago no encontrado');
    // Lo cobrado hasta este recibo: reimprimirlo después no cambia el saldo.
    const paid = sumAmounts(
      payments
        .filter((p) => !p.voidedAt && p.receiptNumber <= payment.receiptNumber)
        .map((p) => p.appliedAmount),
    );
    const content = await this.pdf.receipt({
      farm: farmProfile(this.config),
      sale,
      customer: await this.customers.get(sale.customer.id),
      lines,
      payment,
      balance: balanceOf(sale.total, paid),
    });
    return {
      fileName: `recibo-${String(payment.receiptNumber).padStart(5, '0')}.pdf`,
      content,
    };
  }

  // ---------- Comisiones ----------

  async payCommission(
    actor: AuthenticatedUser,
    saleId: string,
    paidOn: string = today(),
  ): Promise<SaleDetailView> {
    const sale = await this.find(saleId);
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
    actor: AuthenticatedUser,
    saleId: string,
  ): Promise<SaleDetailView> {
    await this.repository.setCommissionPaid(saleId, null, actor.id);
    return this.get(actor, saleId);
  }

  // ---------- Privados ----------

  private async find(id: string): Promise<SaleRow> {
    const sale = await this.repository.findById(id);
    if (!sale) throw new NotFoundException('Venta no encontrada');
    return sale;
  }

  /** Si se paga en otra moneda, hace falta el tipo de cambio de ese día. */
  private async paymentData(
    dto: CreatePaymentDto,
    saleCurrency: Currency,
  ): Promise<PaymentData> {
    const paidOn = dto.paidOn ?? today();
    assertNotFuture(paidOn, 'La fecha del pago');
    const currency = dto.currency ?? saleCurrency;
    return {
      paidOn,
      amount: dto.amount,
      currency,
      exchangeRate:
        currency === saleCurrency ? null : await this.rates.required(paidOn),
      method: dto.method,
      reference: cleanText(dto.reference),
      notes: cleanText(dto.notes),
    };
  }

  /** Comisión en Bs, sobre el total de la venta en Bs. */
  private async sellerCommission(sellerId: string, total: number) {
    const seller = await this.customers.getSeller(sellerId);
    if (!seller.isActive) {
      throw new DomainError(`El vendedor ${seller.name} está desactivado`);
    }
    return {
      id: seller.id,
      commissionType: seller.commissionType,
      commissionValue: seller.commissionValue,
      commissionAmount: commissionAmount(
        { type: seller.commissionType, value: seller.commissionValue },
        total,
      ),
    };
  }
}

const today = () => todayInBolivia();

function assertNotFuture(date: string, label: string): void {
  if (date > today()) throw new DomainError(`${label} no puede ser futura`);
}

function assertDueOn(dueOn: string | null | undefined, soldOn: string): void {
  if (dueOn && dueOn < soldOn) {
    throw new DomainError(
      'La fecha límite de pago no puede ser anterior a la venta',
    );
  }
}

function assertPeriod({ from, to }: { from?: string; to?: string }): void {
  if (from && to && from > to) {
    throw new DomainError(
      'El período es inválido: "desde" es posterior a "hasta"',
    );
  }
}

export function presentSale(
  sale: SaleRow,
  actor: Pick<AuthenticatedUser, 'permissions'>,
): SaleView {
  const cancelled = sale.cancelledAt !== null;
  const balance = balanceOf(sale.total, sale.paid);
  const amounts = canSeeAmounts(actor);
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
    collectionStatus: cancelled
      ? null
      : collectionStatus(sale.total, sale.paid),
    overdue:
      !cancelled && sale.dueOn !== null && sale.dueOn < today() && balance > 0,
    currency: sale.currency,
    exchangeRate: sale.exchangeRate,
    ...(amounts
      ? {
          amounts: {
            subtotal: sale.subtotal,
            discount: sale.discount,
            total: sale.total,
            paid: sale.paid,
            // Una venta anulada no se cobra.
            balance: cancelled ? 0 : balance,
            totalBs: saleToBs(sale.total, sale),
          },
        }
      : {}),
    ...(amounts && actor.permissions.includes(PERMISSIONS.SALES_COMMISSIONS)
      ? {
          commission:
            sale.commissionType === null
              ? null
              : {
                  type: sale.commissionType,
                  value: sale.commissionValue!,
                  amount: sale.commissionAmount!,
                  paidOn: sale.commissionPaidOn,
                },
        }
      : {}),
    cancelledAt: sale.cancelledAt,
    cancelReason: sale.cancelReason,
    createdAt: sale.createdAt,
    createdBy: sale.createdBy,
  };
}
