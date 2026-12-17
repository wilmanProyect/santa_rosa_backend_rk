/** Tipo de instalación. La cabaña trabaja con corrales. */
export enum LocationType {
  CORRAL = 'CORRAL',
  PADDOCK = 'PADDOCK',
  SHED = 'SHED',
  OTHER = 'OTHER',
}

/** Para qué se usa una ubicación o un lote de manejo. */
export enum HerdPurpose {
  GENERAL = 'GENERAL',
  BREEDING = 'BREEDING',
  MATERNITY = 'MATERNITY',
  REARING = 'REARING',
  FATTENING = 'FATTENING',
  SALE = 'SALE',
  QUARANTINE = 'QUARANTINE',
  INFIRMARY = 'INFIRMARY',
}

/** Estado de un lote: abierto (en uso) o cerrado. */
export enum GroupStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}
