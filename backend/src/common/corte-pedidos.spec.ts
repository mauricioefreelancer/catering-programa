import { diaDeDespacho, horaColombia, hoyColombia, pedidoVencido } from './corte-pedidos';

const iso = (d: Date) => d.toISOString().slice(0, 10);
// Bogotá es UTC-5 todo el año.
describe('corte de pedidos (3 p. m. hora de Bogotá)', () => {
  it('la hora de Bogotá es UTC-5', () => {
    expect(horaColombia(new Date('2026-12-04T19:00:00Z'))).toBe(14);
    expect(horaColombia(new Date('2026-12-05T01:30:00Z'))).toBe(20);
  });

  it('un pedido hecho antes de las 3 p. m. se despacha el mismo día', () => {
    expect(iso(diaDeDespacho(new Date('2026-12-04T19:59:00Z')))).toBe('2026-12-04'); // 2:59 p. m.
    expect(iso(diaDeDespacho(new Date('2026-12-04T11:00:00Z')))).toBe('2026-12-04'); // 6:00 a. m.
    expect(iso(diaDeDespacho(new Date('2026-12-04T08:00:00Z')))).toBe('2026-12-04'); // 3:00 a. m. (antes de las 6)
  });

  it('un pedido hecho desde las 3 p. m. queda para el día siguiente', () => {
    expect(iso(diaDeDespacho(new Date('2026-12-04T20:00:00Z')))).toBe('2026-12-05'); // 3:00 p. m.
    expect(iso(diaDeDespacho(new Date('2026-12-05T04:59:00Z')))).toBe('2026-12-05'); // 11:59 p. m. del 4
    expect(iso(diaDeDespacho(new Date('2026-12-31T22:00:00Z')))).toBe('2027-01-01'); // cambio de año
  });

  it('un pedido hecho después del corte aún no toca hoy, pero sí mañana o si bodega lo adelanta', () => {
    const hecho = new Date('2026-12-04T21:00:00Z'); // 4:00 p. m. del 4
    expect(pedidoVencido(hecho, new Date('2026-12-04T22:00:00Z'))).toBe(false);
    expect(pedidoVencido(hecho, new Date('2026-12-05T13:00:00Z'))).toBe(true); // 8:00 a. m. del 5
    expect(pedidoVencido(hecho, new Date('2026-12-04T22:00:00Z'), true)).toBe(true); // adelantado
  });

  it('un pedido hecho antes del corte ya toca hoy y los de días anteriores también', () => {
    expect(pedidoVencido(new Date('2026-12-04T15:00:00Z'), new Date('2026-12-04T16:00:00Z'))).toBe(true);
    expect(pedidoVencido(new Date('2026-12-02T21:00:00Z'), new Date('2026-12-04T16:00:00Z'))).toBe(true);
  });

  it('hoy en Bogotá empieza a las 5:00 a. m. UTC', () => {
    const { inicio, fin } = hoyColombia(new Date('2026-12-04T03:00:00Z')); // 10:00 p. m. del 3
    expect(inicio.toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(fin.toISOString()).toBe('2026-12-04T05:00:00.000Z');
  });
});
