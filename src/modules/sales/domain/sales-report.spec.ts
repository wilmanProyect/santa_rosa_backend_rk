import {
  GeneticCategory,
  Species,
} from '@modules/animals/domain/enums/animal.enums';
import { SaleAmounts, SoldLine, netLines, salesReport } from './sales-report';
import { SaleChannel } from './sales.enums';

const line = (over: Partial<SoldLine>): SoldLine => ({
  saleId: 's1',
  soldOn: '2026-11-10',
  channel: SaleChannel.DIRECT,
  eventName: null,
  customer: { id: 'c1', name: 'Ana' },
  species: Species.SHEEP,
  geneticCategory: GeneticCategory.PO,
  price: 100,
  ...over,
});

const amounts = (over: Partial<SaleAmounts>): SaleAmounts => ({
  saleId: 's1',
  subtotal: 300,
  total: 300,
  paid: 0,
  ...over,
});

describe('netLines', () => {
  it('reparte el descuento sin perder centavos', () => {
    const net = netLines(
      [line({}), line({}), line({})],
      new Map([['s1', amounts({ total: 200 })]]),
    );
    expect(net.map((l) => l.netCents).sort()).toEqual([6666, 6667, 6667]);
  });
});

describe('salesReport', () => {
  const lines = [
    line({ price: 1000 }),
    line({ price: 3000, species: Species.GOAT, geneticCategory: null }),
    line({
      saleId: 's2',
      soldOn: '2026-12-01',
      channel: SaleChannel.FAIR,
      eventName: 'Expocruz',
      customer: { id: 'c2', name: 'Beto' },
      price: 2000,
    }),
  ];
  const sales = [
    amounts({ subtotal: 4000, total: 3600, paid: 1800 }),
    amounts({ saleId: 's2', subtotal: 2000, total: 2000, paid: 2000 }),
  ];

  it('totales, meses, canales y eventos', () => {
    const r = salesReport(lines, sales);
    expect(r.totals).toEqual({
      sales: 2,
      animals: 3,
      amount: 5600,
      averagePrice: 1866.67,
      collected: 3800,
      outstanding: 1800,
    });
    expect(r.byMonth.map((m) => [m.month, m.amount])).toEqual([
      ['2026-11', 3600],
      ['2026-12', 2000],
    ]);
    expect(r.byEvent).toMatchObject([{ eventName: 'Expocruz', animals: 1 }]);
    expect(r.byCustomer[0].customer.name).toBe('Ana');
  });

  it('por especie, el descuento y lo cobrado se reparten con la venta completa', () => {
    const r = salesReport(lines, sales, Species.GOAT);
    expect(r.totals).toMatchObject({
      sales: 1,
      animals: 1,
      amount: 2700,
      collected: 1350,
      outstanding: 1350,
    });
    expect(r.byGeneticCategory).toMatchObject([{ geneticCategory: null }]);
  });

  it('sin ventas', () => {
    expect(salesReport([], []).totals).toMatchObject({
      sales: 0,
      amount: 0,
      averagePrice: 0,
      outstanding: 0,
    });
  });
});
