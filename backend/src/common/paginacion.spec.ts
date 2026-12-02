import { paginar, TOPE_MAXIMO, TOPE_POR_DEFECTO } from './paginacion';

describe('Paginación de listados', () => {
  it('sin parámetros devuelve un tope alto, no 50', () => {
    expect(paginar({})).toEqual({ skip: 0, take: TOPE_POR_DEFECTO });
    // 38 clientes × 116 productos ya son más de 4.000 precios
    expect(TOPE_POR_DEFECTO).toBeGreaterThanOrEqual(5000);
  });
  it('respeta skip y take y limita el máximo', () => {
    expect(paginar({ skip: '20', take: '10' })).toEqual({ skip: 20, take: 10 });
    expect(paginar({ take: '99999999' }).take).toBe(TOPE_MAXIMO);
  });
  it('ignora valores inválidos', () => {
    expect(paginar({ skip: '-5', take: 'abc' })).toEqual({ skip: 0, take: TOPE_POR_DEFECTO });
    expect(paginar({ take: '0' }).take).toBe(TOPE_POR_DEFECTO);
  });
});
