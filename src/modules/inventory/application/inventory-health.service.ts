import { Injectable } from '@nestjs/common';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { MovementType } from '../domain/inventory.enums';
import {
  allocateFefo,
  doseToStock,
  roundMoney,
  type DoseUnitCode,
} from '../domain/inventory-rules';
import {
  InventoryRepository,
  type Runner,
} from '../infrastructure/inventory.repository';

export interface StockItemForProduct {
  id: string;
  name: string;
  isActive: boolean;
}

/**
 * Descuento de dosis sanitarias: un medicamento del inventario está ligado a
 * su producto del catálogo veterinario. Lo usa el protocolo de recién nacidos.
 */
@Injectable()
export class InventoryHealthService {
  constructor(private readonly repository: InventoryRepository) {}

  /** El artículo del inventario de ese producto del catálogo, si existe. */
  async findItemForProduct(
    productId: string,
    q?: Runner,
  ): Promise<StockItemForProduct | null> {
    return this.repository.findItemByProduct(productId, q);
  }

  /**
   * Descuenta la dosis del stock (FEFO, sin lotes vencidos) dentro de la
   * transacción `tx`, con un consumo ligado al registro sanitario. Devuelve lo
   * que costó, o null si el producto no está en el inventario. Los errores
   * llevan el nombre del artículo adelante.
   */
  async consumeDose(
    tx: Runner,
    data: {
      productId: string;
      dose: number;
      doseUnit: DoseUnitCode;
      date: string;
      healthRecordId: string;
      notes: string | null;
    },
    actorId: string,
  ): Promise<{ itemId: string; quantity: number; cost: number } | null> {
    const found = await this.repository.findItemByProduct(data.productId, tx);
    if (!found) return null;
    await this.repository.lockItem(tx, found.id);
    const unit = await this.repository.findItemUnit(found.id, tx);
    try {
      if (!found.isActive)
        throw new DomainError('el artículo está desactivado en el inventario');
      const quantity = doseToStock(data.dose, data.doseUnit, unit);
      const batches = await this.repository.findBatches(found.id, tx);
      const allocations = allocateFefo(
        batches,
        quantity,
        data.date,
        MovementType.CONSUMPTION,
        unit,
      );
      const operationId = new UUID().getValue();
      let cost = 0;
      for (const a of allocations) {
        const batch = batches.find((b) => b.id === a.batchId)!;
        cost += roundMoney(a.quantity * batch.unitCost);
      }
      await this.repository.insertMovements(
        tx,
        allocations.map((a) => ({
          operationId,
          itemId: found.id,
          batchId: a.batchId,
          type: MovementType.CONSUMPTION,
          quantity: a.quantity,
          date: data.date,
          reason: null,
          notes: data.notes,
          locationId: null,
          groupId: null,
          healthRecordId: data.healthRecordId,
        })),
        actorId,
      );
      return { itemId: found.id, quantity, cost: roundMoney(cost) };
    } catch (error) {
      if (error instanceof DomainError) {
        throw new DomainError(`${found.name}: ${error.message}`);
      }
      throw error;
    }
  }
}
