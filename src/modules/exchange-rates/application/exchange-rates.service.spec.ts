import { ServiceUnavailableException } from '@nestjs/common';
import { todayInBolivia } from '@shared/domain/date-only';
import { ExchangeRateSource } from '../domain/official-rate';
import type { ExchangeRateRepository } from '../infrastructure/exchange-rate.repository';
import type { OfficialRateClient } from '../infrastructure/official-rate.client';
import {
  ExchangeRatesService,
  type ExchangeRateView,
} from './exchange-rates.service';

const today = todayInBolivia();

function setup(
  existing: Partial<ExchangeRateView>[],
  official = { rate: 11.67, from: today, to: today },
) {
  const rows = new Map(existing.map((r) => [r.date!, r as ExchangeRateView]));
  const repository = {
    findByDate: jest.fn((date: string) =>
      Promise.resolve(rows.get(date) ?? null),
    ),
    save: jest.fn(() => Promise.resolve()),
  };
  const client = { fetch: jest.fn(() => Promise.resolve(official)) };
  const service = new ExchangeRatesService(
    repository as unknown as ExchangeRateRepository,
    client as unknown as OfficialRateClient,
  );
  return { service, repository, client };
}

describe('ExchangeRatesService.syncOfficial', () => {
  it('registra el oficial del día', async () => {
    const { service, repository } = setup([]);
    const result = await service.syncOfficial(null);
    expect(result.registered).toEqual([today]);
    expect(repository.save).toHaveBeenCalledWith(
      today,
      11.67,
      null,
      ExchangeRateSource.BCB,
    );
  });

  it('no pisa uno registrado a mano', async () => {
    const { service, repository } = setup([
      { date: today, rate: 11.5, source: ExchangeRateSource.MANUAL },
    ]);
    const result = await service.syncOfficial('u1');
    expect(result.keptManual).toEqual([{ date: today, rate: 11.5 }]);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('actualiza uno traído antes del BCB con otro valor', async () => {
    const { service, repository } = setup([
      { date: today, rate: 11.6, source: ExchangeRateSource.BCB },
    ]);
    expect((await service.syncOfficial('u1')).registered).toEqual([today]);
    expect(repository.save).toHaveBeenCalledWith(
      today,
      11.67,
      'u1',
      ExchangeRateSource.BCB,
    );
  });

  it('no vuelve a guardar el mismo valor', async () => {
    const { service, repository } = setup([
      { date: today, rate: 11.67, source: ExchangeRateSource.MANUAL },
    ]);
    expect((await service.syncOfficial(null)).unchanged).toEqual([today]);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('si la API falla, avisa y no guarda nada', async () => {
    const { service, repository, client } = setup([]);
    client.fetch.mockRejectedValue(new ServiceUnavailableException('caída'));
    await expect(service.syncOfficial(null)).rejects.toThrow('caída');
    expect(repository.save).not.toHaveBeenCalled();
  });
});
