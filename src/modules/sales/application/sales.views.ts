import type {
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import type { Currency } from '@modules/exchange-rates/domain/currency';
import type { AgeClassification } from '@modules/animals/domain/animal-age';
import type { AdjustedWeight } from '@modules/animals/domain/growth';
import type { PrimaryPhotoSummary } from '@modules/animals/application/services/animal-photo-url.service';
import type {
  CollectionStatus,
  CommissionType,
  CustomerDocumentType,
  CustomerType,
  OfferCloseReason,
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
  commissionType: CommissionType;
  commissionValue: number;
  isActive: boolean;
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
export interface OfferView extends Omit<OfferRow, 'weighings' | 'listPrice'> {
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
  soldOn: string;
  dueOn: string | null;
  notes: string | null;
  animals: number;
  currency: Currency;
  /** Bs por dólar en la fecha de la venta; nulo si no se usó. */
  exchangeRate: number | null;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  commissionType: CommissionType | null;
  commissionValue: number | null;
  /** En Bs. */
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
}

export interface PaymentRow {
  id: string;
  receiptNumber: number;
  paidOn: string;
  amount: number;
  currency: Currency;
  /** Solo si se pagó en una moneda distinta a la de la venta. */
  exchangeRate: number | null;
  /** Lo que descontó del saldo, en la moneda de la venta. */
  appliedAmount: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
  createdAt: Date;
}

/**
 * Venta para la API. Los montos solo están con animals:read-price; la
 * comisión, además, con sales:commissions.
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
  dueOn: string | null;
  notes: string | null;
  animals: number;
  /** Nulo si la venta está anulada. */
  collectionStatus: CollectionStatus | null;
  /** Pasó la fecha de vencimiento y todavía tiene saldo. */
  overdue: boolean;
  currency: Currency;
  exchangeRate: number | null;
  /** En la moneda de la venta. */
  amounts?: {
    subtotal: number;
    discount: number;
    total: number;
    paid: number;
    balance: number;
    /** Total en Bs con el tipo de cambio de la venta. */
    totalBs: number;
  };
  /** El monto está siempre en Bs. */
  commission?: {
    type: CommissionType;
    value: number;
    amount: number;
    paidOn: string | null;
  } | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

export interface SaleDetailView extends SaleView {
  lines: (Omit<SaleLineRow, 'price'> & { price?: number })[];
  payments: (Omit<PaymentRow, 'amount' | 'appliedAmount'> & {
    amount?: number;
    appliedAmount?: number;
  })[];
}
