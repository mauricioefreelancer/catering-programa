import { Prisma } from '@prisma/client';
import { quitarCamposPrivados } from './sin-contrasenas.interceptor';

describe('Respuestas sin contraseñas', () => {
  it('quita el hash a cualquier profundidad y en listas', () => {
    const r = quitarCamposPrivados({
      data: [{ idUsuario: 1, passwordHash: 'x', rol: { nombre: 'A' } }],
      operador: { usuario: { idUsuario: 2, passwordHash: 'y' } },
      fila: { ID_Usuario: 3, Password_Hash: 'z' },
    });
    expect(JSON.stringify(r)).not.toMatch(/Hash|hash|"x"|"y"|"z"/);
    expect(r.data[0]).toEqual({ idUsuario: 1, rol: { nombre: 'A' } });
    expect(r.fila).toEqual({ ID_Usuario: 3 });
  });
  it('conserva fechas, decimales, nulos y números', () => {
    const fecha = new Date('2026-01-02T00:00:00Z');
    const r = quitarCamposPrivados({ f: fecha, d: new Prisma.Decimal('12.50'), n: null, k: 5, t: 'ok' });
    expect(r.f).toBe(fecha);
    expect(r.d.toString()).toBe('12.5');
    expect(r).toMatchObject({ n: null, k: 5, t: 'ok' });
  });
});
