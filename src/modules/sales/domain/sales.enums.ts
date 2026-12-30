export enum CustomerType {
  PERSON = 'PERSON',
  /** Otra cabaña, estancia o empresa. */
  FARM = 'FARM',
}

export enum CustomerDocumentType {
  /** Cédula de identidad */
  CI = 'CI',
  NIT = 'NIT',
  OTHER = 'OTHER',
}

export enum CommissionType {
  /** Porcentaje del total de la venta (ya con el descuento). */
  PERCENT = 'PERCENT',
  /** Monto fijo por venta, en bolivianos. */
  FIXED = 'FIXED',
}

export enum SaleChannel {
  DIRECT = 'DIRECT',
  FAIR = 'FAIR',
  AUCTION = 'AUCTION',
}

export enum PaymentMethod {
  CASH = 'CASH',
  TRANSFER = 'TRANSFER',
  QR = 'QR',
  CHECK = 'CHECK',
  OTHER = 'OTHER',
  /**
   * En especie: productos (soya, sorgo, silo, balanceado...), terrenos u otros
   * bienes. Cada bien entra al inventario; el monto es la suma de sus valores.
   */
  IN_KIND = 'IN_KIND',
}

/** Estado de cobro. Se calcula con los pagos; no se guarda. */
export enum CollectionStatus {
  PENDING = 'PENDING',
  PARTIAL = 'PARTIAL',
  PAID = 'PAID',
}

export enum SaleStatus {
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
}

export enum ReservationStatus {
  ACTIVE = 'ACTIVE',
  /** Terminó en una venta al mismo cliente. */
  FULFILLED = 'FULFILLED',
  CANCELLED = 'CANCELLED',
  /** Pasó su fecha sin venta: ya no bloquea al animal. */
  EXPIRED = 'EXPIRED',
}

/** Por qué dejó de estar en oferta. */
export enum OfferCloseReason {
  WITHDRAWN = 'WITHDRAWN',
  SOLD = 'SOLD',
  /** El animal salió de la cabaña por otro motivo (muerte, faena...). */
  EXITED = 'EXITED',
}

/** Pago del cliente o devolución de dinero al cliente (después de una devolución). */
export enum PaymentKind {
  PAYMENT = 'PAYMENT',
  REFUND = 'REFUND',
}

/** Frecuencia de las cuotas generadas. */
export enum InstallmentFrequency {
  WEEKLY = 'WEEKLY',
  BIWEEKLY = 'BIWEEKLY',
  MONTHLY = 'MONTHLY',
  /** Cada 3 meses. */
  QUARTERLY = 'QUARTERLY',
  /** Cada 6 meses. */
  SEMIANNUAL = 'SEMIANNUAL',
}

/** Estado de una cuota. Se calcula con los pagos; no se guarda. */
export enum InstallmentStatus {
  PENDING = 'PENDING',
  PARTIAL = 'PARTIAL',
  PAID = 'PAID',
  OVERDUE = 'OVERDUE',
  /** Quedó en 0 por una devolución. */
  CANCELLED = 'CANCELLED',
}
