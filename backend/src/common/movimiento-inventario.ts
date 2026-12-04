import { Prisma } from '@prisma/client';

/** Tipos del historial (kardex) de stock. */
export const TIPOS_MOVIMIENTO = [
  'INGRESO', 'ANULACION_INGRESO', 'DESPACHO', 'ANULACION_DESPACHO', 'DEVOLUCION',
  'CONTEO', 'MERMA', 'VENCIMIENTO', 'MANUAL', 'INICIAL',
] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];

/**
 * Indica al trigger fn_kardex_stock (de la base) quién y por qué mueve el stock en esta transacción.
 * Se debe llamar dentro de la misma transacción que actualiza PRODUCTOS.Stock_Actual.
 */
export async function contextoMovimiento(
  tx: Prisma.TransactionClient,
  o: { usuario?: number | null; tipo?: TipoMovimiento; refTipo?: string; refId?: number | null; motivo?: string | null },
) {
  const v = (x: unknown) => (x == null ? '' : String(x));
  await tx.$executeRaw`SELECT set_config('app.current_user_id', ${v(o.usuario)}, TRUE),
    set_config('app.mov_tipo', ${v(o.tipo)}, TRUE), set_config('app.mov_ref_tipo', ${v(o.refTipo)}, TRUE),
    set_config('app.mov_ref_id', ${v(o.refId)}, TRUE), set_config('app.mov_motivo', ${v(o.motivo)}, TRUE)`;
}

/** Normaliza el número de factura para comparar: sin espacios sobrantes y en mayúsculas. */
export const normalizarFactura = (f: unknown) => String(f ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
