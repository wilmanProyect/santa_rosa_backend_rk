import type { EntityManager } from 'typeorm';
import { Sex, Species } from '@modules/animals/domain/enums/animal.enums';
import { GroupStatus, HerdPurpose } from '../herd.enums';
import { Location } from '../models/location.model';
import { AnimalGroup } from '../models/animal-group.model';
import { MovableAnimal, PlacementPlan } from '../movement-rules';

export interface PlaceRef {
  id: string;
  name: string;
}

/** Ubicación y lote actuales de un animal. */
export interface CurrentPlacement {
  location: PlaceRef | null;
  group: PlaceRef | null;
  /** Desde cuándo está en esta situación. */
  since: string;
}

/** Animales presentes (vivos) en una ubicación o un lote. */
export interface Occupancy {
  animals: number;
  males: number;
  females: number;
}

/** Animal presente en una ubicación o un lote, con su situación actual. */
export interface PlacedAnimal {
  id: string;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: Sex;
  birthDate: string | null;
  location: PlaceRef | null;
  group: PlaceRef | null;
  /** Desde cuándo está en esta situación (corral y lote actuales). */
  since: string;
}

/** Cuántas veces se usó y cuándo fue el último movimiento que salió de ahí. */
export interface PlaceUsage {
  movements: number;
  firstEntryOn: string | null;
  lastExitOn: string | null;
}

export interface LocationFilters {
  isActive?: boolean;
  purpose?: HerdPurpose;
}

export interface ILocationRepository {
  findById(id: string): Promise<Location | null>;
  findByName(name: string): Promise<Location | null>;
  findAll(filters: LocationFilters): Promise<Location[]>;
  save(location: Location): Promise<void>;
  softDelete(id: string, actorId: string): Promise<void>;
  usage(id: string): Promise<PlaceUsage>;
}

export interface GroupFilters {
  status?: GroupStatus;
  purpose?: HerdPurpose;
}

export interface IAnimalGroupRepository {
  findById(id: string): Promise<AnimalGroup | null>;
  findOpenByName(name: string): Promise<AnimalGroup | null>;
  findAll(filters: GroupFilters): Promise<AnimalGroup[]>;
  save(group: AnimalGroup): Promise<void>;
  softDelete(id: string, actorId: string): Promise<void>;
  usage(id: string): Promise<PlaceUsage>;
}

/** Un movimiento del historial del animal. */
export interface MovementView {
  id: string;
  location: PlaceRef | null;
  group: PlaceRef | null;
  enteredOn: string;
  leftOn: string | null;
  /** true: lo cerró la salida del animal de la cabaña (muerte, venta...). */
  closedByExit: boolean;
  reason: string | null;
  createdAt: Date;
  createdBy: string | null;
}

export interface MovementBatch {
  date: string;
  reason: string | null;
  actorId: string;
  plans: { animalId: string; plan: PlacementPlan }[];
}

export type PlaceKey = { locationId: string } | { groupId: string };

export interface IMovementRepository {
  /** Los animales pedidos con su movimiento abierto. Los que no existen no aparecen. */
  findMovableAnimals(ids: string[]): Promise<MovableAnimal[]>;
  /** Ids de los animales vivos que están hoy en esa ubicación o lote. */
  animalIdsIn(place: PlaceKey): Promise<string[]>;
  /** Animales vivos que están hoy en esa ubicación o lote. */
  animalsIn(place: PlaceKey): Promise<PlacedAnimal[]>;
  /** Ocupación actual de cada ubicación o lote (los que no tienen animales no aparecen). */
  occupancy(by: 'location' | 'group'): Promise<Map<string, Occupancy>>;
  /** Aplica todos los planes en una sola transacción. */
  /** Registra el lote; con `tx`, dentro de esa transacción. */
  apply(batch: MovementBatch, tx?: EntityManager): Promise<void>;
  /** Historial del animal, del más reciente al más antiguo. */
  history(animalId: string): Promise<MovementView[]>;
  /**
   * Deshace el movimiento abierto del animal (registrado por error) y reabre
   * el anterior si se había cerrado ese mismo día. Devuelve false si el
   * animal no tiene un movimiento abierto.
   */
  undoOpen(animalId: string, actorId: string): Promise<boolean>;
}

export const LOCATION_REPOSITORY = Symbol('ILocationRepository');
export const ANIMAL_GROUP_REPOSITORY = Symbol('IAnimalGroupRepository');
export const MOVEMENT_REPOSITORY = Symbol('IMovementRepository');
