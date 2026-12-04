export enum EstadoPedido {
  PENDIENTE = 'PENDIENTE',
  PARCIAL = 'PARCIAL',
  APROBADO = 'APROBADO',
  RECHAZADO = 'RECHAZADO',
  REEMPLAZADO = 'REEMPLAZADO',
  NO_REPONER = 'NO_REPONER',
  /** El pedido pertenece a una visita anulada por mal digitada. */
  ANULADO = 'ANULADO',
}

export const PEDIDOS_ABIERTOS = [EstadoPedido.PENDIENTE, EstadoPedido.PARCIAL];

export function sugeridoPorEspiral(capacidad: number, fisico: number): number {
  if (!Number.isInteger(fisico) || fisico < 0 || fisico > capacidad) {
    throw new RangeError(`El físico debe estar entre 0 y ${capacidad}`);
  }
  return capacidad - fisico;
}

export function pendientePedido(sugerido: number, despachado: number): number {
  return Math.max(0, sugerido - despachado);
}

/** Lo que falta por despachar de un pedido: lo sugerido menos lo ya enviado, sin pasar de lo que cabe en el espiral. */
export function pendienteDespachable(p: { sugerido: number; acumulado: number; capacidad: number; fisico: number }) {
  const cupo = Math.max(0, p.capacidad - p.fisico - p.acumulado);
  return Math.min(pendientePedido(p.sugerido, p.acumulado), cupo);
}

export function calcularDespacho(p: {
  sugerido: number;
  acumulado: number;
  capacidad: number;
  fisico: number;
  stock: number;
  solicitado?: number;
  noReponer?: boolean;
}) {
  const cupo = Math.max(0, p.capacidad - p.fisico - p.acumulado);
  // El faltante nunca supera lo que cabe en el espiral: si la capacidad se redujo
  // después del pedido, lo que ya no cabe deja de estar pendiente y el pedido se cierra.
  const pendienteAntes = Math.min(pendientePedido(p.sugerido, p.acumulado), cupo);
  const cantidad = p.noReponer
    ? 0
    : Math.max(0, Math.min(p.solicitado ?? pendienteAntes, pendienteAntes, p.stock));
  const pendiente = pendienteAntes - cantidad;
  const estado = p.noReponer
    ? EstadoPedido.NO_REPONER
    : pendiente === 0 ? EstadoPedido.APROBADO : EstadoPedido.PARCIAL;
  return { cantidad, pendiente, estado };
}
