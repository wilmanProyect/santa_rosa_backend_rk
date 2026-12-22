import { ConfigService } from '@nestjs/config';
import type { CertificateFarm } from '../ports/animal-certificate-renderer.interface';

/** Datos de la cabaña para los documentos impresos (variables FARM_*). */
export function farmProfile(config: ConfigService): CertificateFarm {
  const text = (key: string, fallback: string) =>
    config.get<string>(key, fallback).trim() || null;
  return {
    name: text('FARM_NAME', 'Cabaña Santa Rosa') ?? 'Cabaña Santa Rosa',
    code: text('FARM_CODE', '28-A'),
    // Separados por coma; firman en ese orden.
    breeders: (
      text('FARM_BREEDERS', 'Ricardo Limpias Mateff, Katlyn Los') ?? ''
    )
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    locality: text('FARM_LOCALITY', 'Portachuelo'),
    phone: text('FARM_PHONE', '69405387'),
    region: text('FARM_REGION', 'Santa Cruz - Bolivia'),
  };
}
