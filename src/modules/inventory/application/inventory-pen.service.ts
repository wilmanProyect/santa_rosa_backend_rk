import { Injectable, NotFoundException } from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { MovementType } from '../domain/inventory.enums';
import {
  allocateFefo,
  assertMovementAllowed,
  assertPenLines,
  assertQuantity,
  costPerAnimal,
  quantityPerAnimal,
  roundMoney,
} from '../domain/inventory-rules';
import {
  InventoryRepository,
  ItemRow,
  MovementData,
} from '../infrastructure/inventory.repository';
import {
  InventoryPenRepository,
  PenConsumptionRow,
} from '../infrastructure/inventory-pen.repository';
import { hideCosts } from './inventory.service';
import type {
  CreatePenConsumptionDto,
  ListPenConsumptionsQueryDto,
  UpdatePenConsumptionDto,
} from './inventory-pen.dto';

const clean = (value: string | null | undefined) => value?.trim() || null;

/**
 * Consumo por corral: varios productos que se dan a un corral en una fecha.
 * Cada producto sale como un consumo normal (FEFO, al costo de su lote) con el
 * corral como ubicación; el registro guarda cuántos animales había para sacar
 * el costo por animal.
 */
@Injectable()
export class InventoryPenService {
  constructor(
    private readonly inventory: InventoryRepository,
    private readonly pens: InventoryPenRepository,
  ) {}

  private present<T>(actor: AuthenticatedUser, data: T): T {
    return actor.permissions.includes(PERMISSIONS.INVENTORY_READ_COSTS)
      ? data
      : hideCosts(data);
  }

  private async requireLocation(id: string) {
    const location = await this.pens.findLocation(id);
    if (!location) throw new DomainError('El corral no existe');
    return location;
  }

  private async requireRecord(id: string): Promise<PenConsumptionRow> {
    const row = await this.pens.findById(id);
    if (!row) throw new NotFoundException('Consumo por corral no encontrado');
    return row;
  }

  /** Cuántos animales cuenta el sistema en el corral ese día. */
  async headcount(locationId: string, date: string) {
    if (date > todayInBolivia()) {
      throw new DomainError('La fecha no puede ser futura');
    }
    const location = await this.requireLocation(locationId);
    return {
      location: { id: location.id, name: location.name, type: location.type },
      date,
      animals: await this.pens.countAnimals(locationId, date),
    };
  }

  async create(actor: AuthenticatedUser, dto: CreatePenConsumptionDto) {
    const today = todayInBolivia();
    if (dto.date > today) {
      throw new DomainError('La fecha no puede ser futura');
    }
    const location = await this.requireLocation(dto.locationId);
    if (!location.isActive) {
      throw new DomainError(`El corral «${location.name}» está desactivado`);
    }
    assertPenLines(dto.lines.map((l) => l.itemId));

    // Valida todo antes de tocar el stock, para avisar del primer problema con su nombre.
    const items = new Map<string, ItemRow>();
    for (const line of dto.lines) {
      const item = await this.inventory.findItem(today, line.itemId);
      if (!item) throw new DomainError('Uno de los productos no existe');
      try {
        assertMovementAllowed(
          item.category,
          MovementType.CONSUMPTION,
          item.supplyType,
        );
        assertQuantity(line.quantity, item.unit);
      } catch (error) {
        throw named(item.name, error);
      }
      items.set(item.id, item);
    }

    const counted = await this.pens.countAnimals(dto.locationId, dto.date);
    const animalCount = dto.animalCount ?? counted;
    if (animalCount < 1) {
      throw new DomainError(
        `El ${dto.date === today ? 'corral no tiene' : 'corral no tenía'} animales registrados en esa fecha: indique cuántos animales comieron`,
      );
    }
    const notes = clean(dto.notes);

    const id = await this.inventory.transaction(async (tx) => {
      const recordId = await this.pens.create(
        tx,
        {
          locationId: dto.locationId,
          date: dto.date,
          animalCount,
          countedAnimals: counted,
          notes,
        },
        actor.id,
      );
      // Siempre en el mismo orden, para que dos registros a la vez no se bloqueen entre sí.
      const lines = [...dto.lines].sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      );
      for (const line of lines) {
        const item = items.get(line.itemId)!;
        await this.inventory.lockItem(tx, item.id);
        const batches = await this.inventory.findBatches(item.id, tx);
        let allocations: { batchId: string; quantity: number }[];
        try {
          allocations = allocateFefo(
            batches,
            line.quantity,
            dto.date,
            MovementType.CONSUMPTION,
            item.unit,
          );
        } catch (error) {
          throw named(item.name, error);
        }
        const operationId = new UUID().getValue();
        const rows: MovementData[] = allocations.map((a) => ({
          operationId,
          itemId: item.id,
          batchId: a.batchId,
          type: MovementType.CONSUMPTION,
          quantity: a.quantity,
          date: dto.date,
          reason: null,
          notes,
          locationId: dto.locationId,
          groupId: null,
          penConsumptionId: recordId,
        }));
        await this.inventory.insertMovements(tx, rows, actor.id);
      }
      return recordId;
    });
    return this.get(actor, id);
  }

  async list(actor: AuthenticatedUser, query: ListPenConsumptionsQueryDto) {
    const filters = {
      locationId: query.locationId,
      itemId: query.itemId,
      from: query.from,
      to: query.to,
    };
    const [page, totals] = await Promise.all([
      this.pens.list(filters, query),
      this.pens.totals(filters),
    ]);
    return this.present(actor, {
      ...page,
      items: page.items.map((r) => withPerAnimal(r)),
      totals: {
        ...totals,
        totalCost: roundMoney(totals.totalCost),
        costPerAnimal: roundMoney(totals.costPerAnimal),
      },
    });
  }

  async get(actor: AuthenticatedUser, id: string) {
    const row = await this.requireRecord(id);
    const lines = await this.pens.findLines(id);
    return this.present(actor, {
      ...withPerAnimal(row),
      lines: lines.map((l) => ({
        ...l,
        quantityPerAnimal: quantityPerAnimal(l.quantity, row.animalCount),
        cost: roundMoney(l.cost),
        costPerAnimal: costPerAnimal(l.cost, row.animalCount),
      })),
    });
  }

  /** Corrige los animales que comieron o las observaciones; los productos no se editan. */
  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePenConsumptionDto,
  ) {
    const row = await this.requireRecord(id);
    await this.pens.update(
      id,
      {
        animalCount: dto.animalCount ?? row.animalCount,
        notes: dto.notes === undefined ? row.notes : clean(dto.notes),
      },
      actor.id,
    );
    return this.get(actor, id);
  }

  /** Anula el registro completo: sus consumos se borran y el stock vuelve a sus lotes. */
  async remove(id: string): Promise<void> {
    if (!(await this.pens.remove(id))) {
      throw new NotFoundException('Consumo por corral no encontrado');
    }
  }
}

function withPerAnimal(row: PenConsumptionRow) {
  return {
    ...row,
    totalCost: roundMoney(row.totalCost),
    costPerAnimal: costPerAnimal(row.totalCost, row.animalCount),
  };
}

/** El error de un producto, con su nombre adelante. */
function named(name: string, error: unknown): unknown {
  return error instanceof DomainError
    ? new DomainError(`${name}: ${error.message}`)
    : error;
}
