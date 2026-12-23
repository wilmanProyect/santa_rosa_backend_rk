import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ExchangeRatesService } from '../application/exchange-rates.service';

const CHECK_EVERY_MS = 30 * 60_000;
const FIRST_CHECK_MS = 60_000;

/**
 * Mientras falte el tipo de cambio de hoy, intenta traer el oficial cada 30
 * minutos. El BCB lo publica cada día hábil a las 23:30 y rige al día
 * siguiente; los fines de semana y feriados la publicación del viernes rige
 * varios días. Si la API no responde, se sigue pudiendo registrar a mano.
 *
 * Solo lo arranca main.ts (la API). `EXCHANGE_RATE_SYNC=false` lo apaga.
 */
@Injectable()
export class ExchangeRateScheduler implements OnApplicationShutdown {
  private readonly logger = new Logger(ExchangeRateScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private running = false;
  /** Para no repetir el mismo error en el log cada 30 minutos. */
  private lastError: string | null = null;

  constructor(private readonly service: ExchangeRatesService) {}

  start(): void {
    if (this.timer || process.env.EXCHANGE_RATE_SYNC === 'false') return;
    this.first = setTimeout(() => void this.tick(), FIRST_CHECK_MS);
    this.timer = setInterval(() => void this.tick(), CHECK_EVERY_MS);
    this.timer.unref();
    this.first.unref();
    this.logger.log('Tipo de cambio oficial: se trae solo cada día');
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
    this.timer = this.first = null;
  }

  /** true si registró algún día. */
  async tick(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      if ((await this.service.current()).today) return false;
      const result = await this.service.syncOfficial(null);
      this.lastError = null;
      if (result.registered.length) {
        this.logger.log(
          `Tipo de cambio oficial ${result.rate} registrado: ${result.registered.join(', ')}`,
        );
      }
      return result.registered.length > 0;
    } catch (error) {
      const message = (error as Error).message;
      if (message !== this.lastError) {
        this.logger.warn(
          `No se pudo traer el tipo de cambio oficial: ${message}`,
        );
        this.lastError = message;
      }
      return false;
    } finally {
      this.running = false;
    }
  }
}
