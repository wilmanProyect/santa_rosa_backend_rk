import type {
  GeneticCategory,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import { fromCents, toCents } from './sale-rules';
import type { SaleChannel } from './sales.enums';

/** Un animal vendido, con los datos de su venta (sin las anuladas). */
export interface SoldLine {
  saleId: string;
  soldOn: string;
  channel: SaleChannel;
  eventName: string | null;
  customer: { id: string; name: string };
  species: Species;
  geneticCategory: GeneticCategory | null;
  /** En la moneda de la venta, igual que `SaleAmounts.subtotal`. */
  price: number;
}

export interface SaleAmounts {
  saleId: string;
  /** En la moneda de la venta: solo sirve para repartir el total. */
  subtotal: number;
  /** En Bs. */
  total: number;
  paid: number;
}

export interface ReportGroup {
  sales: number;
  animals: number;
  /** Ingreso neto: con el descuento de cada venta repartido entre sus animales. */
  amount: number;
  /** Ingreso neto por animal. */
  averagePrice: number;
}

export interface SalesReport {
  totals: ReportGroup & { collected: number; outstanding: number };
  byMonth: (ReportGroup & { month: string })[];
  byChannel: (ReportGroup & { channel: SaleChannel })[];
  byEvent: (ReportGroup & { channel: SaleChannel; eventName: string })[];
  byCustomer: (ReportGroup & { customer: { id: string; name: string } })[];
  bySpecies: (ReportGroup & { species: Species })[];
  byGeneticCategory: (ReportGroup & {
    geneticCategory: GeneticCategory | null;
  })[];
}

export interface NetLine extends SoldLine {
  netCents: number;
}

/** Agrupa conservando el orden de aparición. */
function partition<T>(
  items: T[],
  keyOf: (item: T) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const own = groups.get(key);
    if (own) own.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * Reparte el total de cada venta entre sus animales en proporción al precio.
 * Los centavos que sobran del redondeo van a los restos más grandes, así que
 * la suma de los animales es siempre el total exacto de la venta.
 */
export function netLines(
  lines: SoldLine[],
  amounts: Map<string, SaleAmounts>,
): NetLine[] {
  const result: NetLine[] = [];
  for (const [saleId, own] of partition(lines, (l) => l.saleId)) {
    const sale = amounts.get(saleId)!;
    const total = toCents(sale.total);
    const subtotal = toCents(sale.subtotal);
    const shares = own.map((line) => {
      const exact = (toCents(line.price) * total) / subtotal;
      return { line, cents: Math.floor(exact), rest: exact % 1 };
    });
    let left = total - shares.reduce((sum, s) => sum + s.cents, 0);
    for (const share of [...shares].sort((a, b) => b.rest - a.rest)) {
      if (left <= 0) break;
      share.cents++;
      left--;
    }
    result.push(...shares.map((s) => ({ ...s.line, netCents: s.cents })));
  }
  return result;
}

function summarize(lines: NetLine[]): ReportGroup {
  const cents = lines.reduce((sum, l) => sum + l.netCents, 0);
  return {
    sales: new Set(lines.map((l) => l.saleId)).size,
    animals: lines.length,
    amount: fromCents(cents),
    averagePrice: lines.length
      ? fromCents(Math.round(cents / lines.length))
      : 0,
  };
}

/** Un grupo por clave, de mayor a menor ingreso. */
function groupBy<K>(
  lines: NetLine[],
  keyOf: (line: NetLine) => string,
  describe: (line: NetLine) => K,
): (ReportGroup & K)[] {
  return [...partition(lines, keyOf).values()]
    .map((own) => ({ ...describe(own[0]), ...summarize(own) }))
    .sort((a, b) => b.amount - a.amount);
}

/**
 * Resumen de ventas, en Bs. `lines` debe traer todos los animales de cada venta: el
 * filtro por especie se aplica después de repartir el descuento.
 */
export function salesReport(
  lines: SoldLine[],
  sales: SaleAmounts[],
  species?: Species,
): SalesReport {
  const amounts = new Map(sales.map((s) => [s.saleId, s]));
  const net = netLines(lines, amounts).filter(
    (l) => !species || l.species === species,
  );
  // Lo cobrado es de la venta entera: con filtro por especie se reparte igual.
  let collected = 0;
  for (const [saleId, own] of partition(net, (l) => l.saleId)) {
    const sale = amounts.get(saleId)!;
    const cents = own.reduce((sum, l) => sum + l.netCents, 0);
    collected += Math.round((toCents(sale.paid) * cents) / toCents(sale.total));
  }
  const totals = summarize(net);
  return {
    totals: {
      ...totals,
      collected: fromCents(collected),
      outstanding: fromCents(toCents(totals.amount) - collected),
    },
    byMonth: groupBy(
      net,
      (l) => l.soldOn.slice(0, 7),
      (l) => ({ month: l.soldOn.slice(0, 7) }),
    ).sort((a, b) => a.month.localeCompare(b.month)),
    byChannel: groupBy(
      net,
      (l) => l.channel,
      (l) => ({ channel: l.channel }),
    ),
    byEvent: groupBy(
      net.filter((l) => l.eventName),
      (l) => `${l.channel}:${l.eventName!.toLowerCase()}`,
      (l) => ({ channel: l.channel, eventName: l.eventName! }),
    ),
    byCustomer: groupBy(
      net,
      (l) => l.customer.id,
      (l) => ({ customer: l.customer }),
    ),
    bySpecies: groupBy(
      net,
      (l) => l.species,
      (l) => ({ species: l.species }),
    ),
    byGeneticCategory: groupBy(
      net,
      (l) => l.geneticCategory ?? '',
      (l) => ({ geneticCategory: l.geneticCategory }),
    ),
  };
}
