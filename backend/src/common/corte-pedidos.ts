import { Prisma } from '@prisma/client';
import { diaColombia, inicioDiaColombia, sumarDias } from './periodo-facturacion';

/**
 * Los pedidos que los operadores hacen hasta las 3:00 p. m. (hora de Bogotá) se despachan ese mismo día;
 * los de después de esa hora quedan para el día siguiente (salvo que bodega pida despacharlos el mismo día).
 */
export const HORA_CORTE_PEDIDOS = 15;

const DIA_MS = 86_400_000;
const CINCO_HORAS_MS = 5 * 60 * 60 * 1000;

/** Hora (0-23) en Bogotá de un instante. */
export const horaColombia = (instante: Date) => new Date(instante.getTime() - CINCO_HORAS_MS).getUTCHours();

/** Día (fecha calendario) en que corresponde despachar un pedido hecho en `instante`. */
export function diaDeDespacho(instante: Date): Date {
  const dia = diaColombia(instante);
  return horaColombia(instante) >= HORA_CORTE_PEDIDOS ? sumarDias(dia, 1) : dia;
}

/** ¿Ya le toca despacho a un pedido hecho en `hecho` si hoy es `ahora`? (o bodega lo adelantó) */
export function pedidoVencido(hecho: Date, ahora = new Date(), adelantado = false): boolean {
  return adelantado || diaDeDespacho(hecho).getTime() <= diaColombia(ahora).getTime();
}

/** Límites [inicio, fin) del día de hoy en Bogotá. */
export function hoyColombia(ahora = new Date()) {
  const inicio = inicioDiaColombia(diaColombia(ahora));
  return { inicio, fin: new Date(inicio.getTime() + DIA_MS) };
}

/** Misma regla que `pedidoVencido`, en SQL, sobre la columna Fecha_Hora de PEDIDOS_OPERADOR (alias p). */
export const SQL_PEDIDO_VENCIDO = Prisma.sql`(
  ((p."Fecha_Hora" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Bogota')
    + CASE WHEN extract(hour FROM (p."Fecha_Hora" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Bogota')) >= ${HORA_CORTE_PEDIDOS}
           THEN interval '1 day' ELSE interval '0' END)::date <= (now() AT TIME ZONE 'America/Bogota')::date
  OR v."Despacho_Adelantado_En" IS NOT NULL)`;
