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
