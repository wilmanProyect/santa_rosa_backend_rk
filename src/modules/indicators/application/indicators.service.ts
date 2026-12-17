import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Sex, Species } from '@modules/animals/domain/enums/animal.enums';
import { farmNow } from '@modules/notifications/application/farm-clock';
import {
  growthReport,
  herdComposition,
  inventoryFlow,
  monthRange,
  mortalityReport,
  presentDuring,
} from '../domain/herd-indicators';
import type {
  GrowthReport,
  HealthCostReport,
  HerdComposition,
  InventoryFlow,
  MortalityReport,
} from '../domain/indicators.types';
import { IndicatorsTypeormRepository } from '../infrastructure/indicators.typeorm.repository';

export const INDICATORS_TIME_ZONE = Symbol('INDICATORS_TIME_ZONE');

/** Máximo de meses en la evolución del inventario. */
export const MAX_FLOW_MONTHS = 60;

/** La misma fecha `years` años antes o después (29/02 → 28/02). */
export function shiftYears(date: string, years: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const year = y + years;
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${String(m).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/** El mes YYYY-MM `months` meses antes o después. */
export function shiftMonths(month: string, months: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function assertOrder(
  from: string,
  to: string,
  fromName: string,
  toName: string,
) {
  if (from > to) {
    throw new BadRequestException(
      `"${fromName}" no puede ser posterior a "${toName}"`,
    );
  }
}

/**
 * Indicadores productivos calculados con los datos ya registrados: no guarda
 * nada. "Hoy" es la fecha en la zona horaria de la cabaña.
 */
@Injectable()
export class IndicatorsService {
  constructor(
    private readonly repository: IndicatorsTypeormRepository,
    @Inject(INDICATORS_TIME_ZONE) private readonly timeZone: string,
  ) {}

  private today(): string {
    return farmNow(this.timeZone).date;
  }

  async herd(species?: Species): Promise<HerdComposition> {
    const animals = await this.repository.herdAnimals(species);
    return herdComposition(animals, this.today());
  }

  async inventoryFlow(query: {
    species?: Species;
    from?: string;
    to?: string;
  }): Promise<InventoryFlow> {
    const to = query.to ?? this.today().slice(0, 7);
    const from = query.from ?? shiftMonths(to, -11);
    assertOrder(from, to, 'from', 'to');
    if (monthRange(from, to).length > MAX_FLOW_MONTHS) {
      throw new BadRequestException(
        `El período no puede superar los ${MAX_FLOW_MONTHS} meses`,
      );
    }
    const animals = await this.repository.herdAnimals(query.species);
    return inventoryFlow(animals, from, to);
  }

  async mortality(query: {
    species?: Species;
    from?: string;
    to?: string;
  }): Promise<MortalityReport> {
    const { from, to } = this.period(query);
    const [animals, atBirth] = await Promise.all([
      this.repository.herdAnimals(query.species),
      this.repository.birthOutcomes(from, to, query.species),
    ]);
    return mortalityReport({ animals, from, to, today: this.today(), atBirth });
  }

  async growth(query: {
    species: Species;
    sex?: Sex;
    bornFrom?: string;
    bornTo?: string;
  }): Promise<GrowthReport> {
    const bornTo = query.bornTo ?? this.today();
    const bornFrom = query.bornFrom ?? shiftYears(bornTo, -2);
    assertOrder(bornFrom, bornTo, 'bornFrom', 'bornTo');
    const animals = await this.repository.growthAnimals({
      species: query.species,
      sex: query.sex,
      bornFrom,
      bornTo,
    });
    return growthReport({
      species: query.species,
      bornFrom,
      bornTo,
      animals,
    });
  }

  async healthCosts(query: {
    species?: Species;
    from?: string;
    to?: string;
  }): Promise<HealthCostReport> {
    const { from, to } = this.period(query);
    const [costs, animals] = await Promise.all([
      this.repository.healthCosts(from, to, query.species),
      this.repository.herdAnimals(query.species),
    ]);
    const exposed = animals.filter((a) => presentDuring(a, from, to)).length;
    const animalCost = costs.totalCost - costs.generalEventsCost;
    return {
      from,
      to,
      ...costs,
      costPerAnimal:
        exposed > 0 ? Math.round((animalCost / exposed) * 100) / 100 : null,
    };
  }

  /** Período por defecto: el último año hasta hoy. */
  private period(query: { from?: string; to?: string }) {
    const to = query.to ?? this.today();
    const from = query.from ?? shiftYears(to, -1);
    assertOrder(from, to, 'from', 'to');
    return { from, to };
  }
}
