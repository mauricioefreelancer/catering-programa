import { costoConIva, factorIva } from './iva';

describe('IVA de los productos', () => {
  it('entiende el IVA como fracción: 0,19 = 19 %', () => {
    expect(factorIva(0.19).toString()).toBe('1.19');
    expect(costoConIva(1289, 0.19).toString()).toBe('1533.91'); // TRIDENT WHITE del catálogo
    expect(costoConIva(1000, 0.05).toString()).toBe('1050');
  });
  it('sin IVA no cambia el costo', () => {
    expect(costoConIva(500, 0).toString()).toBe('500');
    expect(costoConIva(500, null).toString()).toBe('500');
  });
  it('acepta también el porcentaje entero (19)', () => {
    expect(costoConIva(1000, 19).toString()).toBe('1190');
  });
});
