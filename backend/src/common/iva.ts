import { Prisma } from '@prisma/client';

/**
 * El IVA de los productos se guarda como fracción (0,19 = 19 %), igual que lo digita el
 * formulario de Productos. El costo total sale de multiplicar el costo base por este factor.
 * Si llega un valor mayor que 1 se entiende como porcentaje (19 = 19 %): ningún IVA llega al 100 %.
 * Antes se dividía siempre entre 100 y un IVA de 0,19 daba ×1,0019 en vez de ×1,19.
 */
export function factorIva(porcentaje: Prisma.Decimal.Value | null | undefined): Prisma.Decimal {
  const iva = new Prisma.Decimal(porcentaje ?? 0);
  return iva.gt(1) ? iva.div(100).plus(1) : iva.plus(1);
}

export function costoConIva(costoBase: Prisma.Decimal.Value, porcentaje: Prisma.Decimal.Value | null | undefined): Prisma.Decimal {
  return new Prisma.Decimal(costoBase).mul(factorIva(porcentaje)).toDecimalPlaces(2);
}
