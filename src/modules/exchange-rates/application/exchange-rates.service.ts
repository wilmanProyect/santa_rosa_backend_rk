import { Injectable, NotFoundException } from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { Paginated } from '@shared/domain/paginated';
import { datesToRegister, ExchangeRateSource } from '../domain/official-rate';
import { ExchangeRateRepository } from '../infrastructure/exchange-rate.repository';
import { OfficialRateClient } from '../infrastructure/official-rate.client';
import type { ListExchangeRatesQueryDto } from './exchange-rate.dto';

export interface ExchangeRateView {
  date: string;
  /** Bs por 1 dólar. */
  rate: number;
  /** MANUAL: lo registró una persona. BCB: se trajo solo del tipo de cambio oficial. */
  source: ExchangeRateSource;
  updatedAt: Date;
  /** Quien lo registró o lo corrigió por última vez. */
  updatedBy: { id: string; name: string } | null;
}

export interface OfficialSyncResult {
  /** Tipo de cambio oficial publicado. */
  rate: number;
  /** Días en que rige. */
  from: string;
  to: string;
  /** Días que se registraron o actualizaron con el oficial. */
  registered: string[];
  /** Días que ya tenían ese mismo valor. */
  unchanged: string[];
  /** Días registrados a mano con otro valor: no se tocan. */
  keptManual: { date: string; rate: number }[];
}

/**
 * Tipo de cambio del dólar de cada día. Se trae solo del tipo de cambio
 * oficial del BCB y el personal autorizado lo puede registrar o corregir a
 * mano; lo registrado a mano nunca se pisa.
 */
@Injectable()
export class ExchangeRatesService {
  constructor(
    private readonly repository: ExchangeRateRepository,
    private readonly official: OfficialRateClient,
  ) {}

  list(query: ListExchangeRatesQueryDto): Promise<Paginated<ExchangeRateView>> {
    return this.repository.findPaginated(query, query);
  }

  /** El de hoy (nulo si falta registrarlo) y el último conocido. */
  async current(): Promise<{
    date: string;
    today: ExchangeRateView | null;
    latest: ExchangeRateView | null;
  }> {
    const date = todayInBolivia();
    const latest = await this.repository.findLatest(date);
    return { date, today: latest?.date === date ? latest : null, latest };
  }

  /** Último tipo de cambio hasta hoy: sirve para mostrar, no para cobrar. */
  latest(): Promise<ExchangeRateView | null> {
    return this.repository.findLatest(todayInBolivia());
  }

  /** Registra o corrige el de una fecha. No cambia lo ya vendido o cobrado. */
  async set(
    actorId: string,
    date: string,
    rate: number,
  ): Promise<ExchangeRateView> {
    if (date > todayInBolivia()) {
      throw new DomainError(
        'No se puede registrar el tipo de cambio de una fecha futura',
      );
    }
    await this.repository.save(date, rate, actorId);
    return (await this.repository.findByDate(date))!;
  }

  /**
   * Trae el tipo de cambio oficial y lo registra en los días en que rige,
   * hasta hoy. Un día ya registrado a mano no se toca.
   */
  async syncOfficial(actorId: string | null): Promise<OfficialSyncResult> {
    const official = await this.official.fetch();
    const result: OfficialSyncResult = {
      ...official,
      registered: [],
      unchanged: [],
      keptManual: [],
    };
    for (const date of datesToRegister(official, todayInBolivia())) {
      const existing = await this.repository.findByDate(date);
      if (existing?.rate === official.rate) {
        result.unchanged.push(date);
      } else if (existing?.source === ExchangeRateSource.MANUAL) {
        result.keptManual.push({ date, rate: existing.rate });
      } else {
        await this.repository.save(
          date,
          official.rate,
          actorId,
          ExchangeRateSource.BCB,
        );
        result.registered.push(date);
      }
    }
    return result;
  }

  async remove(date: string): Promise<void> {
    if (!(await this.repository.remove(date))) {
      throw new NotFoundException(
        `No hay tipo de cambio registrado para el ${formatDate(date)}`,
      );
    }
  }

  /** El de esa fecha exacta; si nadie lo registró, no se puede operar. */
  async required(date: string): Promise<number> {
    const latest = await this.repository.findLatest(date);
    if (latest?.date === date) return latest.rate;
    throw new DomainError(
      `Falta registrar el tipo de cambio del ${formatDate(date)}${
        latest
          ? ` (el último es del ${formatDate(latest.date)}: Bs ${String(latest.rate).replace('.', ',')})`
          : ''
      }`,
    );
  }
}

const formatDate = (date: string) => date.split('-').reverse().join('/');
