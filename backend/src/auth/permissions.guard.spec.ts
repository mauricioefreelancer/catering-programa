import { permisoConcedido } from './permissions.guard';

describe('permisoConcedido', () => {
  const bodega = {
    inventario: { ver: true, crear: true },
    despachos: { ver: true, crear: true, editar: true },
    pedidosOperador: { ver: true },
  };

  it('concede el permiso propio del módulo', () => {
    expect(permisoConcedido(bodega, { modulo: 'inventario', accion: 'ver' })).toBe(true);
    expect(permisoConcedido(bodega, { modulo: 'despachos', accion: 'crear' })).toBe(true);
  });

  it('niega lo que el rol no tiene', () => {
    expect(permisoConcedido(bodega, { modulo: 'productos', accion: 'ver' })).toBe(false);
    expect(permisoConcedido(bodega, { modulo: 'inventario', accion: 'eliminar' })).toBe(false);
    expect(permisoConcedido(undefined, { modulo: 'inventario', accion: 'ver' })).toBe(false);
  });

  it('"ver" se concede a quien puede crear, editar o eliminar', () => {
    expect(permisoConcedido({ clientes: { ver: false, crear: true } }, { modulo: 'clientes', accion: 'ver' })).toBe(true);
    expect(permisoConcedido({ clientes: { ver: false, crear: true } }, { modulo: 'clientes', accion: 'editar' })).toBe(false);
  });

  it('acepta un permiso alternativo sin dar acceso al módulo completo', () => {
    const lectura = { modulo: 'productos', accion: 'ver', alternativas: [['inventario', 'ver'] as [string, string]] };
    expect(permisoConcedido(bodega, lectura)).toBe(true);
    // la escritura de productos sigue negada
    expect(permisoConcedido(bodega, { modulo: 'productos', accion: 'crear' })).toBe(false);
    expect(permisoConcedido({ pedidosOperador: { ver: true } }, lectura)).toBe(false);
  });
});
