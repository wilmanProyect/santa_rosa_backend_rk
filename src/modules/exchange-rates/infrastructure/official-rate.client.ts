import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { OfficialRate, parseOfficialRate } from '../domain/official-rate';

/** API pública con el tipo de cambio oficial del BCB (no la publica el BCB). */
export const DEFAULT_OFFICIAL_RATE_URL =
  'https://apibcb.cucu.bo/api/v1/tc/oficial';
const TIMEOUT_MS = 10_000;

/** Consulta el tipo de cambio oficial vigente. */
@Injectable()
export class OfficialRateClient {
  private readonly url =
    process.env.EXCHANGE_RATE_API_URL || DEFAULT_OFFICIAL_RATE_URL;

  async fetch(): Promise<OfficialRate> {
    let body: unknown;
    try {
      const response = await fetch(this.url, {
        headers: { Accept: 'application/json', 'User-Agent': 'santa-rosa-api' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`respondió ${response.status}`);
      body = await response.json();
    } catch (error) {
      throw new ServiceUnavailableException(
        `No se pudo consultar el tipo de cambio oficial (${(error as Error).message}). Regístrelo a mano.`,
      );
    }
    const official = parseOfficialRate(body);
    if (!official) {
      throw new ServiceUnavailableException(
        'El tipo de cambio oficial no está disponible o está desactualizado. Regístrelo a mano.',
      );
    }
    return official;
  }
}
