import type {
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import type { Currency } from '@modules/exchange-rates/domain/currency';
import type { PaymentGood } from '../infrastructure/persistence/sale.repository';
import type { AgeClassification } from '@modules/animals/domain/animal-age';
import type { AdjustedWeight } from '@modules/animals/domain/growth';
import type { PrimaryPhotoSummary } from '@modules/animals/application/services/animal-photo-url.service';
import type {
  CollectionStatus,
  CommissionType,
  CustomerDocumentType,
  CustomerType,
  InstallmentStatus,
  OfferCloseReason,
  PaymentKind,
  PaymentMethod,
  ReservationStatus,
  SaleChannel,
  SaleStatus,
} from '../domain/sales.enums';

export interface NamedRef {
  id: string;
  name: string;
}

export interface AnimalRef {
  id: string;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: Sex;
}

export interface CustomerView {
  id: string;
  type: CustomerType;
  name: string;
  documentType: CustomerDocumentType | null;
  documentNumber: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  locality: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SellerView {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  /** Usuario con el que vende; nulo solo en vendedores antiguos sin usuario. */
  user: { id: string; username: string; name: string } | null;
}

export interface ReservationView {
  id: string;
  animal: AnimalRef;
  customer: NamedRef;
  reservedOn: string;
  expiresOn: string;
  /** EXPIRED también si pasó su fecha y todavía no se guardó el cambio. */
  status: ReservationStatus;
  saleId: string | null;
  notes: string | null;
  cancelReason: string | null;
}

/** Oferta tal como sale de la base de datos. */
export interface OfferRow {
  id: string;
  currency: Currency;
  listPrice: number;
  /** Comisión del animal (o del lote); nula: la del vendedor. */
  commission: { type: CommissionType; value: number } | null;
  notes: string | null;
  offeredOn: string;
  closedOn: string | null;
  closeReason: OfferCloseReason | null;
  animal: AnimalRef & {
    birthDate: string | null;
    breed: string;
    geneticCategory: GeneticCategory | null;
    geneticCategoryConfirmed: boolean;
    absidRegistry: string | null;
  };
  dam: Omit<AnimalRef, 'species' | 'sex'> | null;
  sire: Omit<AnimalRef, 'species' | 'sex'> | null;
  reservation: {
    id: string;
    customer: NamedRef;
    expiresOn: string;
  } | null;
  weighings: {
    weighedAt: string;
    weightKg: number;
    type: string;
    isEstimated: boolean;
  }[];
}

/** Animal del catálogo de venta. */
export interface OfferView extends Omit<
  OfferRow,
  'weighings' | 'listPrice' | 'commission'
> {
  /** Solo con animals:read-price. */
  commission?: { type: CommissionType; value: number } | null;
  /** Solo con animals:read-price. En la moneda de la oferta. */
  listPrice?: number;
  /** Equivalente en Bs con el último tipo de cambio; nulo si no hay ninguno. */
  listPriceBs?: number | null;
  age: AgeClassification | null;
  lastWeight: {
    weighedAt: string;
    weightKg: number;
    isEstimated: boolean;
  } | null;
  adjustedWeights: {
    weaning: AdjustedWeight | null;
    sixMonths: AdjustedWeight | null;
    yearling: AdjustedWeight | null;
  };
  photo: PrimaryPhotoSummary | null;
}

/** Venta tal como sale de la base de datos. */
export interface SaleRow {
  id: string;
  number: number;
  channel: SaleChannel;
  eventName: string | null;
  customer: NamedRef;
  seller: NamedRef | null;
  /** Usuario del vendedor (para ver solo las propias). No sale en la API. */
  sellerUserId: string | null;
  soldOn: string;
  dueOn: string | null;
  notes: string | null;
  /** Animales vigentes (sin los devueltos). */
  animals: number;
  currency: Currency;
  /** Bs por dólar en la fecha de la venta (en crédito, el del contrato). */
  exchangeRate: number | null;
  /** Precio de todos los animales, también los devueltos. */
  subtotal: number;
  discount: number;
  /** Valor de los animales devueltos (con su parte del descuento). */
  returned: number;
  /** Multas y daños de las devoluciones. */
  charges: number;
  interestAmount: number;
  lateFees: number;
  total: number;
  /** Cobrado menos lo devuelto al cliente. */
  paid: number;
  /** Descuentos hechos en los pagos. */
  discounts: number;
  isCredit: boolean;
  interestPercent: number | null;
  lateFeePercent: number | null;
  returnDays: number | null;
  returnPenaltyPercent: number | null;
  /** Tiene cuotas vencidas impagas (o pasó la fecha límite de las ventas anteriores). */
  overdue: boolean;
  commissionType: CommissionType | null;
  commissionValue: number | null;
  /** En Bs: la suma de los animales vigentes. */
  commissionAmount: number | null;
  commissionPaidOn: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

export interface SaleLineRow {
  id: string;
  animal: AnimalRef;
  price: number;
  /** Falso si se devolvió (o si la venta está anulada). */
  isActive: boolean;
  returnId: string | null;
  commissionType: CommissionType | null;
  commissionValue: number | null;
  /** En Bs; 0 si el animal se devolvió. */
  commissionAmount: number | null;
}

export interface ProofView {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PaymentRow {
  id: string;
  receiptNumber: number;
  /** PAYMENT: pago del cliente. REFUND: dinero devuelto al cliente. */
  kind: PaymentKind;
  paidOn: string;
  amount: number;
  currency: Currency;
  /** Solo si se pagó en una moneda distinta a la de la venta. */
  exchangeRate: number | null;
  /** Lo que descontó del saldo, en la moneda de la venta. */
  appliedAmount: number;
  /** Descuento hecho en este pago, en la moneda de la venta. */
  discount: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  proof: ProofView | null;
  /** Pago en especie: lo que entregó el cliente (entró al inventario). */
  goods: PaymentGood[] | null;
  voidedAt: Date | null;
  voidReason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

export interface InstallmentView {
  id: string;
  /** 0: pago inicial. */
  number: number;
  dueOn: string;
  status: InstallmentStatus;
  amount?: number;
  lateFee?: number;
  covered?: number;
  pending?: number;
}

export interface ReturnRow {
  id: string;
  returnedOn: string;
  reason: string;
  penaltyPercent: number;
  creditAmount: number;
  penaltyAmount: number;
  damagesAmount: number;
  damagesDetail: string | null;
  animals: AnimalRef[];
  createdAt: Date;
  createdBy: string | null;
}

/**
 * Venta para la API. Los montos solo están con animals:read-price; la
 * comisión, además, con sales:commissions (o si es la venta del vendedor).
 */
export interface SaleView {
  id: string;
  number: number;
  status: SaleStatus;
  channel: SaleChannel;
  eventName: string | null;
  customer: NamedRef;
  seller: NamedRef | null;
  soldOn: string;
  /** Venta a crédito: vencimiento de la última cuota. */
  dueOn: string | null;
  notes: string | null;
  animals: number;
  /** Nulo si la venta está anulada. */
  collectionStatus: CollectionStatus | null;
  /** Tiene cuotas vencidas impagas. */
  overdue: boolean;
  currency: Currency;
  exchangeRate: number | null;
  /** Plan de pagos; nulo si es al contado. */
  credit: {
    interestPercent: number | null;
    lateFeePercent: number | null;
  } | null;
  /** Plazo de devolución; nulo si no se fijó. */
  returnTerms: {
    days: number;
    penaltyPercent: number;
    /** Último día para devolver. */
    deadline: string;
    /** Todavía se puede devolver. */
    open: boolean;
  } | null;
  /** En la moneda de la venta. */
  amounts?: {
    subtotal: number;
    discount: number;
    returned: number;
    charges: number;
    interest: number;
    lateFees: number;
    total: number;
    paid: number;
    discounts: number;
    /** Negativo: saldo a favor del cliente (hay que devolverle dinero). */
    balance: number;
    /** Total en Bs con el tipo de cambio de la venta. */
    totalBs: number;
  };
  /** El monto está siempre en Bs. */
  commission?: {
    type: CommissionType | null;
    value: number | null;
    amount: number;
    paidOn: string | null;
  } | null;
  /** El usuario puede anularla o corregirla (es suya y no pasaron 20 minutos, o tiene sales:override). */
  canModify: boolean;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

export interface SaleDetailView extends SaleView {
  lines: {
    id: string;
    animal: AnimalRef;
    isActive: boolean;
    returnId: string | null;
    price?: number;
    commission?: {
      type: CommissionType;
      value: number;
      amount: number;
    } | null;
  }[];
  payments: (Omit<
    PaymentRow,
    'amount' | 'appliedAmount' | 'discount' | 'createdBy' | 'goods'
  > & {
    amount?: number;
    appliedAmount?: number;
    discount?: number;
    /** Sin permiso para ver montos, sin `value`. */
    goods: (Omit<PaymentGood, 'value'> & { value?: number })[] | null;
    canVoid: boolean;
  })[];
  installments: InstallmentView[];
  returns: (Omit<
    ReturnRow,
    'creditAmount' | 'penaltyAmount' | 'damagesAmount'
  > & {
    creditAmount?: number;
    penaltyAmount?: number;
    damagesAmount?: number;
  })[];
}
