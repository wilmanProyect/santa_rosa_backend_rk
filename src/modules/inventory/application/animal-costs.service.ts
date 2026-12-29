import { Injectable, NotFoundException } from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { roundMoney } from '../domain/inventory-rules';
import {
  AnimalCostsRepository,
  CostAnimalRow,
} from '../infrastructure/animal-costs.repository';

/** Días entre dos fechas (YYYY-MM-DD), contando los dos extremos. */
function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.floor(ms / 86_400_000) + 1;
}

/**
 * Costo de un animal: compra + sanidad (costo de sus registros sanitarios) +
 * alimento (su parte de cada consumo por corral). Todo en bolivianos.
 */
@Injectable()
export class AnimalCostsService {
  constructor(private readonly costs: AnimalCostsRepository) {}

  private async requireAnimal(id: string): Promise<CostAnimalRow> {
    const animal = await this.costs.findAnimal(id);
    if (!animal) throw new NotFoundException('Animal no encontrado');
    return animal;
  }

  async get(actor: AuthenticatedUser, animalId: string) {
    const animal = await this.requireAnimal(animalId);
    const [health, feed, sale] = await Promise.all([
      this.costs.health(animalId),
      this.costs.feed(animalId),
      actor.permissions.includes(PERMISSIONS.SALES_READ)
        ? this.costs.sale(animalId)
        : Promise.resolve(null),
    ]);

    // Período en la cabaña: desde el nacimiento o el ingreso hasta la salida o hoy.
    const since =
      animal.entryOrigin === 'BORN_ON_FARM'
        ? animal.birthDate
        : (animal.entryDate ?? animal.birthDate);
    const until =
      animal.status === 'ALIVE'
        ? todayInBolivia()
        : (animal.statusDate ?? todayInBolivia());
    const days = since && until >= since ? daysBetween(since, until) : null;

    const feedLines = feed.map((f) => ({
      ...f,
      points: Math.round(f.points * 1000) / 1000,
      cost: roundMoney(f.share * f.totalCost),
    }));
    const feedTotal = roundMoney(feedLines.reduce((s, f) => s + f.cost, 0));
    const byMonth = new Map<string, { cost: number; days: number }>();
    for (const f of feedLines) {
      const month = f.date.slice(0, 7);
      const acc = byMonth.get(month) ?? { cost: 0, days: 0 };
      acc.cost += f.cost;
      acc.days += f.days;
      byMonth.set(month, acc);
    }
    const feedDays = feedLines.reduce((s, f) => s + f.days, 0);

    const healthWithCost = health.filter((h) => h.cost !== null);
    const healthTotal = roundMoney(
      healthWithCost.reduce((s, h) => s + (h.cost ?? 0), 0),
    );
    const purchase = animal.purchaseCost;
    const total = roundMoney((purchase ?? 0) + healthTotal + feedTotal);

    return {
      animal: {
        id: animal.id,
        earTag: animal.earTag,
        name: animal.name,
        status: animal.status,
        entryOrigin: animal.entryOrigin,
      },
      since,
      until,
      days,
      purchase: {
        cost: purchase,
        /** Solo los animales que entraron de afuera tienen costo de compra. */
        applies: !animal.isExternal && animal.entryOrigin !== 'BORN_ON_FARM',
      },
      health: {
        cost: healthTotal,
        records: health.length,
        withoutCost: health.length - healthWithCost.length,
        lines: healthWithCost,
      },
      feed: {
        cost: feedTotal,
        days: feedDays,
        costPerDay: feedDays > 0 ? roundMoney(feedTotal / feedDays) : null,
        byMonth: [...byMonth.entries()]
          .sort(([a], [b]) => b.localeCompare(a))
          .map(([month, v]) => ({
            month,
            cost: roundMoney(v.cost),
            days: v.days,
          })),
        lines: feedLines,
      },
      total,
      costPerDay: days ? roundMoney(total / days) : null,
      sale: sale ? { ...sale, margin: roundMoney(sale.price - total) } : null,
    };
  }

  async setPurchaseCost(
    actor: AuthenticatedUser,
    animalId: string,
    cost: number | null,
  ) {
    const animal = await this.requireAnimal(animalId);
    if (animal.isExternal) {
      throw new DomainError('Los animales externos no tienen costo de compra');
    }
    if (cost !== null && animal.entryOrigin === 'BORN_ON_FARM') {
      throw new DomainError(
        'El animal nació en la cabaña: no tiene costo de compra',
      );
    }
    await this.costs.setPurchaseCost(animalId, cost, actor.id);
    return this.get(actor, animalId);
  }
}
