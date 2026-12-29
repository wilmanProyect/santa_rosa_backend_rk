import { Injectable, NotFoundException } from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { MovementType } from '../domain/inventory.enums';
import {
  allocateFefo,
  assertBatchDates,
  assertMovementAllowed,
  assertProductionLines,
  assertQuantity,
  CATEGORY_LABEL,
  isConsumable,
  productionCost,
  roundMoney,
  shrinkage,
} from '../domain/inventory-rules';
import {
  InventoryRepository,
  ItemRow,
  MovementData,
} from '../infrastructure/inventory.repository';
import {
  InventoryProductionRepository,
  ProductionRow,
  RecipeRow,
} from '../infrastructure/inventory-production.repository';
import { hideCosts } from './inventory.service';
import type {
  CreateProductionDto,
  CreateRecipeDto,
  ListProductionsQueryDto,
  ListRecipesQueryDto,
  ProductionLineDto,
  UpdateProductionDto,
  UpdateRecipeDto,
} from './inventory-production.dto';

const clean = (value: string | null | undefined) => value?.trim() || null;

/**
 * Elaboración: con una fórmula guardada (p. ej. un balanceado) se mezclan
 * insumos del stock. Cada insumo sale como `PRODUCTION` (FEFO, al costo de su
 * lote) y lo obtenido entra como un lote nuevo del producto elaborado, cuyo
 * costo es lo que costaron sus insumos repartido en lo que se pesó.
 */
@Injectable()
export class InventoryProductionService {
  constructor(
    private readonly inventory: InventoryRepository,
    private readonly productions: InventoryProductionRepository,
  ) {}

  private present<T>(actor: AuthenticatedUser, data: T): T {
    return actor.permissions.includes(PERMISSIONS.INVENTORY_READ_COSTS)
      ? data
      : hideCosts(data);
  }

  /** Lo que se elabora: un artículo consumible y activo. */
  private async requireOutput(today: string, id: string): Promise<ItemRow> {
    const item = await this.inventory.findItem(today, id);
    if (!item) throw new DomainError('El producto elaborado no existe');
    if (!isConsumable(item.category, item.supplyType)) {
      throw new DomainError(
        `«${item.name}» es de ${CATEGORY_LABEL[item.category].toLowerCase()}: solo se elaboran productos que se consumen (alimentos, medicamentos, insumos)`,
      );
    }
    if (!item.isActive) {
      throw new DomainError(`«${item.name}» está desactivado`);
    }
    return item;
  }

  /** Insumos: existen, se consumen y su cantidad cabe en su unidad. */
  private async requireInputs(
    today: string,
    outputItemId: string,
    lines: ProductionLineDto[],
  ): Promise<Map<string, ItemRow>> {
    assertProductionLines(
      outputItemId,
      lines.map((l) => l.itemId),
    );
    const items = new Map<string, ItemRow>();
    for (const line of lines) {
      const item = await this.inventory.findItem(today, line.itemId);
      if (!item) throw new DomainError('Uno de los insumos no existe');
      try {
        assertMovementAllowed(
          item.category,
          MovementType.PRODUCTION,
          item.supplyType,
        );
        assertQuantity(line.quantity, item.unit);
      } catch (error) {
        throw named(item.name, error);
      }
      items.set(item.id, item);
    }
    return items;
  }

  // ── Fórmulas ────────────────────────────────────────────────────────────

  private async requireRecipe(id: string): Promise<RecipeRow> {
    const recipe = await this.productions.findRecipe(id);
    if (!recipe) throw new NotFoundException('Fórmula no encontrada');
    return recipe;
  }

  async listRecipes(actor: AuthenticatedUser, query: ListRecipesQueryDto) {
    const rows = await this.productions.findRecipes(query);
    return this.present(actor, rows.map(withEstimate));
  }

  async getRecipe(actor: AuthenticatedUser, id: string) {
    return this.present(actor, withEstimate(await this.requireRecipe(id)));
  }

  async createRecipe(actor: AuthenticatedUser, dto: CreateRecipeDto) {
    const id = await this.saveRecipe(actor, null, {
      outputItemId: dto.outputItemId,
      name: dto.name,
      baseQuantity: dto.baseQuantity,
      notes: dto.notes ?? null,
      isActive: true,
      lines: dto.lines,
    });
    return this.getRecipe(actor, id);
  }

  async updateRecipe(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateRecipeDto,
  ) {
    const current = await this.requireRecipe(id);
    await this.saveRecipe(actor, id, {
      outputItemId: dto.outputItemId ?? current.output.id,
      name: dto.name ?? current.name,
      baseQuantity: dto.baseQuantity ?? current.baseQuantity,
      notes: dto.notes === undefined ? current.notes : dto.notes,
      isActive: dto.isActive ?? current.isActive,
      lines:
        dto.lines ??
        current.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
    });
    return this.getRecipe(actor, id);
  }

  private async saveRecipe(
    actor: AuthenticatedUser,
    id: string | null,
    data: {
      outputItemId: string;
      name: string;
      baseQuantity: number;
      notes: string | null;
      isActive: boolean;
      lines: ProductionLineDto[];
    },
  ): Promise<string> {
    const today = todayInBolivia();
    const name = data.name.trim();
    if (!name) throw new DomainError('Indique el nombre de la fórmula');
    const output = await this.requireOutput(today, data.outputItemId);
    assertQuantity(data.baseQuantity, output.unit);
    await this.requireInputs(today, output.id, data.lines);
    if (await this.productions.recipeNameTaken(name, id ?? undefined)) {
      throw new DomainError(`Ya existe una fórmula «${name}»`);
    }
    return this.inventory.transaction((tx) =>
      this.productions.saveRecipe(
        tx,
        id,
        {
          outputItemId: output.id,
          name,
          baseQuantity: data.baseQuantity,
          notes: clean(data.notes),
          isActive: data.isActive,
          lines: data.lines,
        },
        actor.id,
      ),
    );
  }

  /** Solo se borra una fórmula que nunca se usó; si se usó, se desactiva. */
  async removeRecipe(id: string): Promise<void> {
    const recipe = await this.requireRecipe(id);
    if (recipe.productions > 0) {
      throw new DomainError(
        `La fórmula se usó en ${recipe.productions} elaboración(es): desactívela en lugar de borrarla`,
      );
    }
    await this.productions.removeRecipe(id);
  }

  // ── Elaboraciones ───────────────────────────────────────────────────────

  private async requireProduction(id: string): Promise<ProductionRow> {
    const row = await this.productions.findProduction(id);
    if (!row) throw new NotFoundException('Elaboración no encontrada');
    return row;
  }

  async createProduction(actor: AuthenticatedUser, dto: CreateProductionDto) {
    const today = todayInBolivia();
    if (dto.date > today) {
      throw new DomainError('La fecha no puede ser futura');
    }
    const output = await this.requireOutput(today, dto.outputItemId);
    if (dto.recipeId) {
      const recipe = await this.requireRecipe(dto.recipeId);
      if (recipe.output.id !== output.id) {
        throw new DomainError(
          `La fórmula «${recipe.name}» es para «${recipe.output.name}»`,
        );
      }
      if (!recipe.isActive) {
        throw new DomainError(`La fórmula «${recipe.name}» está desactivada`);
      }
    }
    assertQuantity(dto.producedQuantity, output.unit);
    if (dto.plannedQuantity !== undefined) {
      assertQuantity(dto.plannedQuantity, output.unit);
    }
    const expiresOn = dto.expiresOn ?? null;
    try {
      assertBatchDates(
        output.category,
        dto.date,
        expiresOn,
        today,
        output.supplyType,
      );
    } catch (error) {
      // Mismas reglas que una compra, dichas para una elaboración.
      if (error instanceof DomainError) {
        throw new DomainError(
          error.message
            .replace('fecha de compra', 'fecha de elaboración')
            .replace('del medicamento', 'de lo elaborado'),
        );
      }
      throw error;
    }
    const items = await this.requireInputs(today, output.id, dto.lines);
    const notes = clean(dto.notes);

    const id = await this.inventory.transaction(async (tx) => {
      // Siempre en el mismo orden, para que dos registros a la vez no se bloqueen entre sí.
      const locks = [...new Set([output.id, ...items.keys()])].sort();
      for (const itemId of locks) await this.inventory.lockItem(tx, itemId);

      // Primero se reparte cada insumo entre sus lotes: su costo da el de lo elaborado.
      let inputCost = 0;
      const outgoing: Omit<MovementData, 'productionId'>[] = [];
      const lines = [...dto.lines].sort((a, b) =>
        a.itemId.localeCompare(b.itemId),
      );
      for (const line of lines) {
        const item = items.get(line.itemId)!;
        const batches = await this.inventory.findBatches(item.id, tx);
        let allocations: { batchId: string; quantity: number }[];
        try {
          allocations = allocateFefo(
            batches,
            line.quantity,
            dto.date,
            MovementType.PRODUCTION,
            item.unit,
          );
        } catch (error) {
          throw named(item.name, error);
        }
        const operationId = new UUID().getValue();
        for (const a of allocations) {
          const batch = batches.find((b) => b.id === a.batchId)!;
          inputCost += roundMoney(a.quantity * batch.unitCost);
          outgoing.push({
            operationId,
            itemId: item.id,
            batchId: a.batchId,
            type: MovementType.PRODUCTION,
            quantity: a.quantity,
            date: dto.date,
            reason: null,
            notes,
            locationId: null,
            groupId: null,
          });
        }
      }
      inputCost = roundMoney(inputCost);
      const cost = productionCost(inputCost, dto.producedQuantity);

      const outputBatchId = await this.productions.createOutputBatch(
        tx,
        {
          itemId: output.id,
          unit: output.unit,
          date: dto.date,
          quantity: dto.producedQuantity,
          totalCost: cost.totalCost,
          unitCost: cost.unitCost,
          expiresOn,
          batchNumber: clean(dto.batchNumber),
          notes,
        },
        actor.id,
      );
      const productionId = new UUID().getValue();
      await this.productions.createProduction(
        tx,
        {
          id: productionId,
          recipeId: dto.recipeId ?? null,
          outputItemId: output.id,
          outputBatchId,
          date: dto.date,
          plannedQuantity: dto.plannedQuantity ?? null,
          producedQuantity: dto.producedQuantity,
          inputCost: cost.totalCost,
          notes,
        },
        actor.id,
      );
      await this.inventory.insertMovements(
        tx,
        outgoing.map((m) => ({ ...m, productionId })),
        actor.id,
      );
      return productionId;
    });
    return this.getProduction(actor, id);
  }

  async listProductions(
    actor: AuthenticatedUser,
    query: ListProductionsQueryDto,
  ) {
    const page = await this.productions.listProductions(
      {
        outputItemId: query.outputItemId,
        recipeId: query.recipeId,
        inputItemId: query.inputItemId,
        from: query.from,
        to: query.to,
      },
      query,
    );
    return this.present(actor, {
      ...page,
      items: page.items.map(withUnitCost),
      totals: {
        ...page.totals,
        inputCost: roundMoney(page.totals.inputCost),
      },
    });
  }

  async getProduction(actor: AuthenticatedUser, id: string) {
    const row = await this.requireProduction(id);
    const inputs = await this.productions.findInputs(id);
    return this.present(actor, {
      ...withUnitCost(row),
      lines: inputs.map((l) => ({ ...l, cost: roundMoney(l.cost) })),
      shrinkage: shrinkage(row.producedQuantity, inputs, row.output.unit),
    });
  }

  /** Solo se corrigen las observaciones: los insumos y lo obtenido se corrigen anulando. */
  async updateProduction(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateProductionDto,
  ) {
    const row = await this.requireProduction(id);
    await this.productions.updateNotes(
      id,
      dto.notes === undefined ? row.notes : clean(dto.notes),
      actor.id,
    );
    return this.getProduction(actor, id);
  }

  /**
   * Anula la elaboración: los insumos vuelven a sus lotes y el lote elaborado
   * se borra. Si ya se usó algo de lo elaborado, primero hay que anular eso.
   */
  async removeProduction(id: string): Promise<void> {
    const row = await this.requireProduction(id);
    await this.inventory.transaction(async (tx) => {
      await this.inventory.lockItem(tx, row.output.id);
      const current = await this.productions.findProduction(id, tx);
      if (!current) throw new NotFoundException('Elaboración no encontrada');
      if (current.batch.movements > 0) {
        throw new DomainError(
          `Ya se registraron ${current.batch.movements} movimiento(s) con lo elaborado (consumos, bajas o ajustes): anúlelos antes de anular la elaboración`,
        );
      }
      await this.productions.removeProduction(tx, id, current.batch.id);
    });
  }
}

/** Costo estimado de la fórmula con el costo promedio actual de cada insumo. */
function withEstimate(recipe: RecipeRow) {
  const known = recipe.lines.every((l) => l.averageCost !== null);
  const estimatedCost = known
    ? roundMoney(
        recipe.lines.reduce((s, l) => s + l.quantity * (l.averageCost ?? 0), 0),
      )
    : null;
  return {
    ...recipe,
    lines: recipe.lines.map((l) => ({
      ...l,
      estimatedCost:
        l.averageCost === null ? null : roundMoney(l.quantity * l.averageCost),
    })),
    estimatedCost,
    estimatedUnitCost:
      estimatedCost === null
        ? null
        : Math.round((estimatedCost / recipe.baseQuantity) * 100) / 100,
    /** Suma de insumos de la fórmula, si todos van en la unidad de lo elaborado. */
    inputQuantity:
      shrinkage(recipe.baseQuantity, recipe.lines, recipe.output.unit)
        ?.inputQuantity ?? null,
  };
}

function withUnitCost(row: ProductionRow) {
  return {
    ...row,
    inputCost: roundMoney(row.inputCost),
    unitCost: productionCost(row.inputCost, row.producedQuantity).unitCost,
  };
}

/** El error de un insumo, con su nombre adelante. */
function named(name: string, error: unknown): unknown {
  return error instanceof DomainError
    ? new DomainError(`${name}: ${error.message}`)
    : error;
}
