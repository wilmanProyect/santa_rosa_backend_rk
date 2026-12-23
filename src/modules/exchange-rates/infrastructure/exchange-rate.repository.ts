import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type { ExchangeRateView } from '../application/exchange-rates.service';
import { ExchangeRateSource } from '../domain/official-rate';

const SELECT = `
  SELECT r.date::text AS date, r.rate::float8 AS rate, r.source, r.updated_at AS "updatedAt",
         CASE WHEN u.id IS NOT NULL THEN json_build_object('id', u.id,
           'name', concat_ws(' ', u.first_name, u.paternal_last_name)) END AS "updatedBy"
    FROM exchange_rates r LEFT JOIN users u ON u.id = r.updated_by`;

@Injectable()
export class ExchangeRateRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async findPaginated(
    { from, to }: { from?: string; to?: string },
    { page, limit }: PaginationParams,
  ): Promise<Paginated<ExchangeRateView>> {
    const where = `WHERE r.date >= COALESCE($1::date, '-infinity') AND r.date <= COALESCE($2::date, 'infinity')`;
    const params = [from ?? null, to ?? null];
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM exchange_rates r ${where}`,
      params,
    );
    const items = await this.db.query<ExchangeRateView[]>(
      `${SELECT} ${where} ORDER BY r.date DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    return { items, total, page, limit };
  }

  async findByDate(date: string): Promise<ExchangeRateView | null> {
    const rows = await this.db.query<ExchangeRateView[]>(
      `${SELECT} WHERE r.date = $1`,
      [date],
    );
    return rows[0] ?? null;
  }

  /** El más reciente que no sea posterior a la fecha. */
  async findLatest(date: string): Promise<ExchangeRateView | null> {
    const rows = await this.db.query<ExchangeRateView[]>(
      `${SELECT} WHERE r.date <= $1 ORDER BY r.date DESC LIMIT 1`,
      [date],
    );
    return rows[0] ?? null;
  }

  async save(
    date: string,
    rate: number,
    actorId: string | null,
    source: ExchangeRateSource = ExchangeRateSource.MANUAL,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO exchange_rates (id, date, rate, source, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (date) DO UPDATE
          SET rate = EXCLUDED.rate, source = EXCLUDED.source,
              updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [new UUID().getValue(), date, rate, source, actorId],
    );
  }

  async remove(date: string): Promise<boolean> {
    const rows = await this.db.query<{ n: number }[]>(
      `WITH gone AS (DELETE FROM exchange_rates WHERE date = $1 RETURNING 1)
       SELECT COUNT(*)::int AS n FROM gone`,
      [date],
    );
    return rows[0].n > 0;
  }
}
