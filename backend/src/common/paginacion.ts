/**
 * Paginación de los listados. Las pantallas cargan los catálogos completos y filtran en el
 * navegador, así que el tope por defecto es alto: con 50 registros las listas salían cortadas
 * sin avisar (máquinas, precios, panel del operador).
 */
export const TOPE_POR_DEFECTO = 5000;
export const TOPE_MAXIMO = 20000;

export function paginar(query: { skip?: string; take?: string }) {
  const skip = Math.max(0, parseInt(query.skip ?? '', 10) || 0);
  const pedido = parseInt(query.take ?? '', 10);
  const take = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, TOPE_MAXIMO) : TOPE_POR_DEFECTO;
  return { skip, take };
}
