export enum Species {
  /** Ovino */
  SHEEP = 'SHEEP',
  /** Caprino */
  GOAT = 'GOAT',
}

export enum Sex {
  MALE = 'MALE',
  FEMALE = 'FEMALE',
}

/** Estado del animal. Solo los ALIVE forman parte del inventario. */
export enum AnimalStatus {
  /** Vivo, en la cabaña */
  ALIVE = 'ALIVE',
  /** Muerto */
  DEAD = 'DEAD',
  /** Vendido */
  SOLD = 'SOLD',
  /** Faenado */
  SLAUGHTERED = 'SLAUGHTERED',
  /** Regalado */
  GIFTED = 'GIFTED',
  /** Intercambiado por otro animal */
  EXCHANGED = 'EXCHANGED',
  /** Perdido o extraviado (no se sabe si vive) */
  LOST = 'LOST',
}

/** Cómo ingresó el animal a la cabaña. */
export enum EntryOrigin {
  /** Nacido en la cabaña */
  BORN_ON_FARM = 'BORN_ON_FARM',
  /** Comprado a otra cabaña */
  PURCHASE = 'PURCHASE',
  /** Recibido en donación */
  DONATION = 'DONATION',
  /** Recibido como regalo */
  GIFT = 'GIFT',
  /**
   * Inventario inicial: ya estaba en la cabaña al empezar a usar el sistema y
   * no se sabe si nació en ella. La fecha de nacimiento es opcional.
   */
  INITIAL_STOCK = 'INITIAL_STOCK',
}

/** Categoría genética según ABSID. */
export enum GeneticCategory {
  /** Comercial / General */
  COMMERCIAL = 'COMMERCIAL',
  BASE = 'BASE',
  G1 = 'G1',
  G2 = 'G2',
  G3 = 'G3',
  G4 = 'G4',
  /** Puro de origen */
  PO = 'PO',
}

/**
 * Causa de muerte (solo en animales DEAD). Permite analizar la mortalidad;
 * el detalle sigue en el texto libre del estado.
 */
export enum DeathCause {
  /** Enfermedad infecciosa o de otro tipo (neumonía, enterotoxemia...) */
  DISEASE = 'DISEASE',
  /** Parasitosis (gastrointestinal, hemoncosis, sarna...) */
  PARASITISM = 'PARASITISM',
  /** Complicación del parto (distocia, cesárea, prolapso) */
  BIRTH_COMPLICATION = 'BIRTH_COMPLICATION',
  /** Debilidad del recién nacido: inanición, hipotermia, rechazo de la madre */
  NEONATAL_WEAKNESS = 'NEONATAL_WEAKNESS',
  /** Ataque de perros, zorros, pumas u otros predadores */
  PREDATOR = 'PREDATOR',
  /** Accidente o traumatismo */
  ACCIDENT = 'ACCIDENT',
  /** Intoxicación (plantas tóxicas, químicos) */
  POISONING = 'POISONING',
  /** Vejez */
  OLD_AGE = 'OLD_AGE',
  /** No se pudo determinar */
  UNKNOWN = 'UNKNOWN',
  OTHER = 'OTHER',
}
