import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { MovementsService } from '@modules/herd-management/application/movements.service';
import type { MovementBatch } from '@modules/herd-management/domain/repositories/herd.repository.interface';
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
  ReplaceAgeFactorsDto,
  UpdatePenConsumptionDto,
} from './inventory-pen.dto';

const clean = (value: string | null | undefined) => value?.trim() || null;

/**
 * Consumo por corral: varios productos que se dan a un corral en una fecha.
 * Cada producto sale como un consumo normal (FEFO, al costo de su lote) con el
 * corral como ubicación. El costo se reparte entre los animales que estuvieron
 * en el corral en el período del consumo, según los días y el factor de
 * consumo por edad (lo hace la base de datos: pen_consumption_allocations).
 * Al registrar, los animales del corral tienen que coincidir con los que
 * comieron: si no, se indica cuáles faltan o cuáles ya no están y se mueven.
 */
@Injectable()
export class InventoryPenService {
  constructor(
    private readonly inventory: InventoryRepository,
    private readonly pens: InventoryPenRepository,
    private readonly movements: MovementsService,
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
    const present = await this.pens.animalsAt(locationId, date);
    return {
      location: { id: location.id, name: location.name, type: location.type },
      date,
      animals: present.length,
      present,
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

    const present = await this.pens.animalsAt(dto.locationId, dto.date);
    const counted = present.length;
    const moves = await this.reconcile(actor, dto, present, location.name);
    const expected = counted + moves.added - moves.removed;
    const animalCount = dto.animalCount ?? expected;
    if (animalCount !== expected) {
      const diff = animalCount - expected;
      throw new DomainError(
        diff > 0
          ? `El sistema cuenta ${expected} animal(es) en «${location.name}» el ${formatDay(dto.date)} y comieron ${animalCount}: elija los ${diff} que faltan (se moverán al corral).`
          : `El sistema cuenta ${expected} animal(es) en «${location.name}» el ${formatDay(dto.date)} y comieron ${animalCount}: marque los ${-diff} que ya no están.`,
      );
    }
    if (animalCount < 1) {
      throw new DomainError(
        `El ${dto.date === today ? 'corral no tiene' : 'corral no tenía'} animales registrados en esa fecha: elija los animales que comieron`,
      );
    }
    const notes = clean(dto.notes);

    const id = await this.pens.transaction(async (tx) => {
      // Primero los movimientos, para que el reparto del consumo ya los vea.
      for (const batch of moves.batches) {
        await this.movements.applyPrepared(batch, tx);
      }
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
    const saved = await this.get(actor, id);
    return {
      ...saved,
      moved: {
        added: moves.added,
        removed: moves.removed,
        warnings: moves.warnings,
      },
    };
  }

  /**
   * Valida y arma los movimientos para que el corral quede con los animales
   * que comieron: los agregados entran y los sacados salen en la fecha del
   * consumo.
   */
  private async reconcile(
    actor: AuthenticatedUser,
    dto: CreatePenConsumptionDto,
    present: { id: string }[],
    locationName: string,
  ): Promise<{
    batches: MovementBatch[];
    added: number;
    removed: number;
    warnings: string[];
  }> {
    const add = dto.addAnimalIds ?? [];
    const remove = dto.removeAnimalIds ?? [];
    const empty = { batches: [], added: 0, removed: 0, warnings: [] };
    if (add.length === 0 && remove.length === 0) return empty;
    if (!actor.permissions.includes(PERMISSIONS.ANIMALS_MOVE)) {
      throw new ForbiddenException(
        'Para agregar o sacar animales del corral hace falta el permiso de mover animales',
      );
    }
    const here = new Set(present.map((a) => a.id));
    if (add.some((id) => remove.includes(id))) {
      throw new DomainError(
        'Un mismo animal no se puede agregar y sacar a la vez',
      );
    }
    if (add.some((id) => here.has(id))) {
      throw new DomainError(
        `Uno de los animales a agregar ya estaba en «${locationName}» ese día`,
      );
    }
    if (remove.some((id) => !here.has(id))) {
      throw new DomainError(
        `Uno de los animales a sacar no estaba en «${locationName}» ese día`,
      );
    }
    if (remove.length > 0 && dto.removedToLocationId === dto.locationId) {
      throw new DomainError('Elija otro corral de destino para los que salen');
    }

    const batches: MovementBatch[] = [];
    const warnings: string[] = [];
    if (remove.length > 0) {
      const { batch, result } = await this.movements.prepare(actor.id, {
        animalIds: remove,
        locationId: dto.removedToLocationId ?? null,
        date: dto.date,
        reason: `Ya no estaba en ${locationName} (consumo por corral)`,
      });
      batches.push(batch);
      warnings.push(...result.warnings);
    }
    if (add.length > 0) {
      const { batch, result } = await this.movements.prepare(actor.id, {
        animalIds: add,
        locationId: dto.locationId,
        date: dto.date,
        reason: `Estaba en ${locationName} (consumo por corral)`,
      });
      batches.push(batch);
      warnings.push(...result.warnings);
    }
    return { batches, added: add.length, removed: remove.length, warnings };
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
    const [lines, allocations] = await Promise.all([
      this.pens.findLines(id),
      this.pens.findAllocations(id),
    ]);
    return this.present(actor, {
      ...withPerAnimal(row),
      allocations: allocations.map((a) => ({
        ...a,
        points: Math.round(a.points * 1000) / 1000,
        cost: roundMoney(a.share * row.totalCost),
      })),
      lines: lines.map((l) => ({
        ...l,
        quantityPerAnimal: quantityPerAnimal(l.quantity, row.animalCount),
        cost: roundMoney(l.cost),
        costPerAnimal: costPerAnimal(l.cost, row.animalCount),
      })),
    });
  }

  /**
   * Corrige las observaciones. Los productos no se editan, y los animales se
   * corrigen con sus movimientos: el reparto se rehace solo.
   */
  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePenConsumptionDto,
  ) {
    const row = await this.requireRecord(id);
    await this.pens.update(
      id,
      {
        animalCount: row.animalCount,
        notes: dto.notes === undefined ? row.notes : clean(dto.notes),
      },
      actor.id,
    );
    return this.get(actor, id);
  }

  /** Tabla de factores de consumo por edad (adulto = 1). */
  ageFactors() {
    return this.pens.findAgeFactors();
  }

  /** Reemplaza la tabla y rehace el reparto de todos los consumos. */
  async replaceAgeFactors(actor: AuthenticatedUser, dto: ReplaceAgeFactorsDto) {
    const rows = [...dto.rows]
      .map((r) => ({
        fromDay: r.fromDay,
        factor: r.factor,
        note: clean(r.note),
      }))
      .sort((a, b) => a.fromDay - b.fromDay);
    if (rows[0].fromDay !== 0) {
      throw new DomainError(
        'La tabla tiene que empezar en el día 0 (nacimiento)',
      );
    }
    const repeated = rows.find(
      (r, i) => i > 0 && rows[i - 1].fromDay === r.fromDay,
    );
    if (repeated) {
      throw new DomainError(`El día ${repeated.fromDay} está repetido`);
    }
    const consumptions = await this.pens.transaction((tx) =>
      this.pens.replaceAgeFactors(tx, rows, actor.id),
    );
    return { rows: await this.pens.findAgeFactors(), consumptions };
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

const formatDay = (date: string) => date.split('-').reverse().join('/');

/** El error de un producto, con su nombre adelante. */
function named(name: string, error: unknown): unknown {
  return error instanceof DomainError
    ? new DomainError(`${name}: ${error.message}`)
    : error;
}
