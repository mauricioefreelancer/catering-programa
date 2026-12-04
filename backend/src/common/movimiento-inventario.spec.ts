import { normalizarFactura, TIPOS_MOVIMIENTO } from './movimiento-inventario';

describe('normalizarFactura', () => {
  it('ignora espacios sobrantes y mayúsculas para detectar facturas repetidas', () => {
    expect(normalizarFactura('  fe  1234 ')).toBe('FE 1234');
    expect(normalizarFactura('fe 1234')).toBe(normalizarFactura('FE  1234'));
  });
  it('un valor vacío queda vacío', () => {
    expect(normalizarFactura(undefined)).toBe('');
    expect(normalizarFactura('   ')).toBe('');
  });
});

describe('TIPOS_MOVIMIENTO', () => {
  it('cubre ingresos, despachos, devoluciones, ajustes y cambios manuales', () => {
    for (const t of ['INGRESO', 'ANULACION_INGRESO', 'DESPACHO', 'ANULACION_DESPACHO', 'DEVOLUCION', 'CONTEO', 'MERMA', 'VENCIMIENTO', 'MANUAL', 'INICIAL']) {
      expect(TIPOS_MOVIMIENTO).toContain(t);
    }
  });
});
