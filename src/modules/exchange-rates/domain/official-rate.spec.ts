import { datesToRegister, parseOfficialRate } from './official-rate';

const body = (tc: Record<string, unknown>) => ({
  tc_oficial: {
    valor: 11.67,
    moneda: 'USD/BOB',
    fecha: '2026-12-23',
    vigencia_desde: '2026-12-23',
    vigencia_hasta: '2026-12-23',
    desactualizado: false,
    ...tc,
  },
});

describe('parseOfficialRate', () => {
  it('lee el valor y los días en que rige', () => {
    expect(parseOfficialRate(body({}))).toEqual({
      rate: 11.67,
      from: '2026-12-23',
      to: '2026-12-23',
    });
  });

  it('una publicación del viernes puede regir hasta el lunes', () => {
    expect(
      parseOfficialRate(
        body({ vigencia_desde: '2026-12-26', vigencia_hasta: '2026-12-28' }),
      ),
    ).toMatchObject({ from: '2026-12-26', to: '2026-12-28' });
  });

  it('sin vigencia usa la fecha', () => {
    expect(
      parseOfficialRate(
        body({ vigencia_desde: undefined, vigencia_hasta: undefined }),
      ),
    ).toMatchObject({ from: '2026-12-23', to: '2026-12-23' });
  });

  it.each([
    ['desactualizado', { desactualizado: true }],
    ['sin valor', { valor: null }],
    ['valor 0', { valor: 0 }],
    ['valor absurdo', { valor: 1167 }],
    ['otra moneda', { moneda: 'EUR/BOB' }],
    ['fecha inválida', { vigencia_desde: '23/12/2026' }],
    ['vigencia al revés', { vigencia_hasta: '2026-12-20' }],
    ['vigencia demasiado larga', { vigencia_hasta: '2027-02-01' }],
  ])('descarta una respuesta rara: %s', (_, tc) => {
    expect(parseOfficialRate(body(tc))).toBeNull();
  });

  it('descarta lo que no es la respuesta esperada', () => {
    expect(parseOfficialRate(null)).toBeNull();
    expect(parseOfficialRate({ error: 'x' })).toBeNull();
  });
});

describe('datesToRegister', () => {
  const official = { rate: 11.67, from: '2026-12-26', to: '2026-12-28' };

  it('todos los días de la vigencia que ya llegaron', () => {
    expect(datesToRegister(official, '2026-12-30')).toEqual([
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
    ]);
    expect(datesToRegister(official, '2026-12-27')).toEqual([
      '2026-12-26',
      '2026-12-27',
    ]);
  });

  it('nada si rige desde mañana (publicado a las 23:30)', () => {
    expect(datesToRegister(official, '2026-12-25')).toEqual([]);
  });
});
