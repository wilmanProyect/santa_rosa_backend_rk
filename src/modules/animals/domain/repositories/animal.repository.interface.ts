import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type { CurrentPlacement } from '@modules/herd-management/domain/repositories/herd.repository.interface';
import { Animal } from '../models/animal.model';
import { GeneticCategoryChange } from '../models/genetic-category-change';
import {
  AnimalStatus,
  GeneticCategory,
  Sex,
  Species,
} from '../enums/animal.enums';

export interface AnimalFilters {
  /** Busca en arete, nombre, registro ABSID y registro externo. */
  search?: string;
  /** false (por defecto): animales de la cabaña. true: animales externos. */
  isExternal: boolean;
  species?: Species;
  sex?: Sex;
  status?: AnimalStatus;
  geneticCategory?: GeneticCategory;
  breedId?: string;
  colorId?: string;
  /** Crías de este animal (como madre o como padre). */
  parentId?: string;
  /** true: solo los casos especiales (arete o ABSID repetido). */
  identifierException?: boolean;
  /** Animales que hoy están en esta ubicación. */
  locationId?: string;
  /** Animales que hoy están en este lote. */
  groupId?: string;
  /** true: sin ubicación ni lote; false: con alguno de los dos. */
  unplaced?: boolean;
}

/** Otro animal que ya usa el arete o el registro ABSID indicado. */
export interface IdentifierMatch {
  id: string;
  earTag: string | null;
  name: string | null;
  absidRegistry: string | null;
  isExternal: boolean;
  identifierException: boolean;
}

/** Otro animal con el mismo nombre (aviso, no impide guardar). */
export interface NameMatch {
  id: string;
  earTag: string | null;
  name: string;
  isExternal: boolean;
  status: string;
}

export interface OffspringStats {
  count: number;
  /** Fecha de nacimiento de la cría más antigua (YYYY-MM-DD). */
  earliestBirthDate: string | null;
}

/** Parto (módulo de reproducción) en el que nació el animal. */
export interface BirthLink {
  birthId: string;
  /** true: reconstruido de los datos anteriores (sin monta). */
  isHistorical: boolean;
  birthDate: string;
}

export interface SaveAnimalOptions {
  /**
   * Reubica la cría en el parto histórico que corresponde a su madre y fecha de
   * nacimiento (lo crea si no existe) y recalcula el padre de los partos
   * afectados. Se usa al corregir la madre, el padre o la fecha de nacimiento.
   */
  syncHistoricalBirth?: { actorId: string };
  /**
   * Cierra la monta abierta de la hembra si pasó a muerta (DAM_DIED) o la
   * reabre si dejó de estarlo. Se usa en cada cambio de estado del inventario.
   */
  syncDamDeath?: { actorId: string };
  /**
   * Cierra el movimiento abierto (ubicación y lote) si el animal salió de la
   * cabaña, corrige su fecha de cierre o lo reabre si se anuló la salida.
   */
  syncPlacement?: { actorId: string };
}

export interface IAnimalRepository {
  findById(id: string): Promise<Animal | null>;
  findPaginated(
    filters: AnimalFilters,
    pagination: PaginationParams,
  ): Promise<Paginated<Animal>>;
  /**
   * Con `categoryChange`, guarda también esa fila del historial; con
   * `syncHistoricalBirth`, actualiza su parto histórico (misma transacción).
   */
  save(
    animal: Animal,
    categoryChange?: GeneticCategoryChange,
    options?: SaveAnimalOptions,
  ): Promise<void>;
  findBirthLink(id: string): Promise<BirthLink | null>;
  /**
   * Número de certificado del animal. Si todavía no tiene, guarda `candidate`
   * y lo devuelve; si ya tiene, devuelve el guardado (no cambia nunca).
   */
  assignCertificateNumber(id: string, candidate: string): Promise<string>;
  /** Historial de categoría genética, del más antiguo al más reciente. */
  findGeneticCategoryHistory(
    animalId: string,
  ): Promise<GeneticCategoryChange[]>;
  softDelete(id: string, actorId: string): Promise<void>;
  getOffspringStats(id: string): Promise<OffspringStats>;
  /** Montas y partos (módulo de reproducción) en los que es madre o padre. */
  countBreedingRecords(
    id: string,
  ): Promise<{ services: number; births: number }>;
  /**
   * Animales (no eliminados, distintos de `excludeId`) con ese arete o ese
   * registro ABSID. Los valores deben venir normalizados (mayúsculas).
   */
  /** Animales de la misma especie con ese arete o ese registro ABSID. */
  findIdentifierMatches(params: {
    species: Species;
    earTag: string | null;
    absidRegistry: string | null;
    excludeId: string;
  }): Promise<IdentifierMatch[]>;
  /**
   * Animales de la misma especie con ese nombre, sin distinguir mayúsculas,
   * tildes ni espacios alrededor. Excluye `excludeId` y los eliminados.
   */
  findNameMatches(params: {
    species: Species;
    name: string;
    excludeId?: string;
  }): Promise<NameMatch[]>;
  /** Ubicación y lote actuales (los animales sin ninguno no aparecen). */
  findPlacements(ids: string[]): Promise<Map<string, CurrentPlacement>>;
  /** true si `candidateId` es cría, nieto, etc. de `ancestorId`. */
  isDescendant(ancestorId: string, candidateId: string): Promise<boolean>;
}

export const ANIMAL_REPOSITORY = Symbol('IAnimalRepository');
