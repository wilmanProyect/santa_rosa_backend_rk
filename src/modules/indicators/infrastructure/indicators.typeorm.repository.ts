import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  AnimalStatus,
  DeathCause,
  EntryOrigin,
  GeneticCategory,
  Sex,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import type {
  GrowthAnimal,
  HealthCostReport,
  HerdAnimal,
} from '../domain/indicators.types';

/**
 * Consultas de solo lectura para los indicadores. Siempre sobre los animales
 * de la cabaña (no externos) y sin los registros borrados.
 */
@Injectable()
export class IndicatorsTypeormRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Todos los animales de la cabaña (vivos y dados de baja). */
  async herdAnimals(species?: Species): Promise<HerdAnimal[]> {
    const rows: {
      id: string;
      species: Species;
      sex: Sex;
      birth_date: string | null;
      genetic_category: GeneticCategory | null;
      entry_origin: EntryOrigin;
      entry_date: string | null;
      status: AnimalStatus;
      status_date: string | null;
      death_cause: DeathCause | null;
    }[] = await this.db.query(
      `SELECT id, species, sex, birth_date::text, genetic_category, entry_origin,
              entry_date::text, status, status_date::text, death_cause
         FROM animals
        WHERE deleted_at IS NULL AND NOT is_external
          AND ($1::text IS NULL OR species = $1)`,
      [species ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      species: r.species,
      sex: r.sex,
      birthDate: r.birth_date,
      geneticCategory: r.genetic_category,
      entryOrigin: r.entry_origin,
      entryDate: r.entry_date,
      status: r.status,
      statusDate: r.status_date,
      deathCause: r.death_cause,
    }));
  }

  /** Partos del período y crías nacidas vivas y muertas. */
  async birthOutcomes(
    from: string,
    to: string,
    species?: Species,
  ): Promise<{ births: number; offspring: number; stillborn: number }> {
    const rows: { births: string; offspring: string; stillborn: string }[] =
      await this.db.query(
        `SELECT COUNT(DISTINCT b.id) AS births,
                COUNT(o.id) AS offspring,
                COUNT(o.id) FILTER (WHERE NOT o.born_alive) AS stillborn
           FROM births b
           LEFT JOIN birth_offspring o ON o.birth_id = b.id
          WHERE b.deleted_at IS NULL
            AND b.birth_date BETWEEN $1 AND $2
            AND ($3::text IS NULL OR b.species = $3)`,
        [from, to, species ?? null],
      );
    return {
      births: Number(rows[0].births),
      offspring: Number(rows[0].offspring),
      stillborn: Number(rows[0].stillborn),
    };
  }

  /**
   * Animales de la especie nacidos entre las fechas, con el padre, el tamaño
   * de la camada y sus pesajes con balanza.
   */
  async growthAnimals(params: {
    species: Species;
    bornFrom: string;
    bornTo: string;
    sex?: Sex;
  }): Promise<GrowthAnimal[]> {
    const animals: {
      id: string;
      ear_tag: string | null;
      name: string | null;
      sex: Sex;
      status: AnimalStatus;
      birth_date: string;
      litter_size: string | null;
      sire_id: string | null;
      sire_ear_tag: string | null;
      sire_name: string | null;
    }[] = await this.db.query(
      `SELECT a.id, a.ear_tag, a.name, a.sex, a.status, a.birth_date::text,
              litter.size AS litter_size,
              s.id AS sire_id, s.ear_tag AS sire_ear_tag, s.name AS sire_name
         FROM animals a
         LEFT JOIN animals s ON s.id = a.sire_id
         LEFT JOIN LATERAL (
           SELECT (SELECT COUNT(*) FROM birth_offspring all_o
                    WHERE all_o.birth_id = o.birth_id) AS size
             FROM birth_offspring o
             JOIN births b ON b.id = o.birth_id AND b.deleted_at IS NULL
            WHERE o.animal_id = a.id
            LIMIT 1) litter ON true
        WHERE a.deleted_at IS NULL AND NOT a.is_external
          AND a.species = $1
          AND a.birth_date BETWEEN $2 AND $3
          AND ($4::text IS NULL OR a.sex = $4)
        ORDER BY a.birth_date, a.ear_tag NULLS LAST`,
      [params.species, params.bornFrom, params.bornTo, params.sex ?? null],
    );
    if (animals.length === 0) return [];

    const weighings: {
      animal_id: string;
      weighed_at: string;
      weight_kg: string;
      type: string;
      is_estimated: boolean;
    }[] = await this.db.query(
      `SELECT animal_id, weighed_at::text, weight_kg, type, is_estimated
         FROM animal_weighings
        WHERE deleted_at IS NULL AND animal_id = ANY($1::uuid[])
        ORDER BY weighed_at`,
      [animals.map((a) => a.id)],
    );
    const byAnimal = new Map<string, typeof weighings>();
    for (const w of weighings) {
      byAnimal.set(w.animal_id, [...(byAnimal.get(w.animal_id) ?? []), w]);
    }

    return animals.map((a) => {
      const own = byAnimal.get(a.id) ?? [];
      const birth = own.find((w) => w.type === 'BIRTH');
      return {
        id: a.id,
        earTag: a.ear_tag,
        name: a.name,
        sex: a.sex,
        status: a.status,
        birthDate: a.birth_date,
        litterSize: a.litter_size === null ? null : Number(a.litter_size),
        sire: a.sire_id
          ? { id: a.sire_id, earTag: a.sire_ear_tag, name: a.sire_name }
          : null,
        birthWeightKg: birth ? Number(birth.weight_kg) : null,
        weighings: own
          .filter((w) => !w.is_estimated)
          .map((w) => ({
            weighedAt: w.weighed_at,
            weightKg: Number(w.weight_kg),
          })),
      };
    });
  }

  /**
   * Costos del registro sanitario en el período. Con especie, solo los de
   * animales de esa especie (sin los eventos generales de instalaciones).
   */
  async healthCosts(
    from: string,
    to: string,
    species?: Species,
  ): Promise<Omit<HealthCostReport, 'from' | 'to' | 'costPerAnimal'>> {
    const params = [from, to, species ?? null];
    /** Registros del período (sin los de animales eliminados). */
    const scope = (extraJoin = '') => `FROM health_records h
         LEFT JOIN animals a ON a.id = h.animal_id
         ${extraJoin}
        WHERE h.deleted_at IS NULL
          AND (h.animal_id IS NULL OR a.deleted_at IS NULL)
          AND h.applied_at BETWEEN $1 AND $2
          AND ($3::text IS NULL OR a.species = $3)`;

    const [totals]: {
      total_cost: string;
      general_cost: string;
      records: string;
      without_cost: string;
    }[] = await this.db.query(
      `SELECT COALESCE(SUM(h.cost), 0) AS total_cost,
              COALESCE(SUM(h.cost) FILTER (WHERE h.animal_id IS NULL), 0) AS general_cost,
              COUNT(*) AS records,
              COUNT(*) FILTER (WHERE h.cost IS NULL) AS without_cost
         ${scope()}`,
      params,
    );
    const byType: { type: string; records: string; cost: string }[] =
      await this.db.query(
        `SELECT h.type, COUNT(*) AS records, COALESCE(SUM(h.cost), 0) AS cost
           ${scope()}
          GROUP BY h.type
          ORDER BY cost DESC, records DESC`,
        params,
      );
    const byMonth: { month: string; cost: string }[] = await this.db.query(
      `SELECT to_char(h.applied_at, 'YYYY-MM') AS month,
              COALESCE(SUM(h.cost), 0) AS cost
         ${scope()}
        GROUP BY 1
        ORDER BY 1`,
      params,
    );
    const topProducts: {
      product_id: string;
      name: string;
      records: string;
      cost: string;
    }[] = await this.db.query(
      `SELECT p.id AS product_id, p.name, COUNT(*) AS records,
              COALESCE(SUM(h.cost), 0) AS cost
         ${scope('JOIN veterinary_products p ON p.id = h.product_id')}
        GROUP BY p.id, p.name
        HAVING SUM(h.cost) > 0
        ORDER BY cost DESC
        LIMIT 10`,
      params,
    );

    return {
      totalCost: Number(totals.total_cost),
      generalEventsCost: Number(totals.general_cost),
      records: Number(totals.records),
      recordsWithoutCost: Number(totals.without_cost),
      byType: byType.map((r) => ({
        type: r.type,
        records: Number(r.records),
        cost: Number(r.cost),
      })),
      byMonth: byMonth.map((r) => ({ month: r.month, cost: Number(r.cost) })),
      topProducts: topProducts.map((r) => ({
        productId: r.product_id,
        name: r.name,
        records: Number(r.records),
        cost: Number(r.cost),
      })),
    };
  }
}
