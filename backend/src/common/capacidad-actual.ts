import { Prisma } from '@prisma/client';

type Db = { $queryRaw: <T = unknown>(q: Prisma.Sql) => Promise<T> };

/**
 * Capacidad actual de cada espiral/tolva = lo que realmente tiene la máquina: el físico que digitó el operador
 * más lo despachado (neto de anulaciones) del último pedido YA RESUELTO, sin pasar de la capacidad máxima.
 *
 * Un pedido está resuelto cuando bodega ya decidió: despachado (APROBADO, o PARCIAL / REEMPLAZADO con algo
 * entregado) o marcado como no reponer. Mientras el pedido más reciente siga pendiente de despacho se muestra el
 * valor del pedido resuelto anterior; cambia solo cuando se despacha. Si anulan visitas o despachos, vuelve solo
 * al valor anterior. Se calcula al consultar, así que nunca queda desactualizada.
 * Un espiral sin ningún pedido resuelto conserva el valor digitado a mano en la ficha de la máquina.
 */
export async function capacidadActualPorEspiral(db: Db, idsMapa: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(idsMapa)];
  if (!ids.length) return new Map();
  const filas = await db.$queryRaw<{ id: number; valor: number }[]>(Prisma.sql`
    SELECT DISTINCT ON (x.id) x.id, LEAST(x.capmax, GREATEST(0, x.fisico + x.despachado))::int AS valor FROM (
      SELECT p."ID_Mapa_MP" AS id, p."Fecha_Hora" AS fecha, p."ID_Pedido" AS idp, p."Fisico_Digitado" AS fisico, p."Estado"::text AS estado,
             m."Capacidad_Max" AS capmax,
             COALESCE((SELECT SUM(d."Cant_Despachada") FROM "DESPACHOS_BODEGA" d WHERE d."ID_Pedido" = p."ID_Pedido"), 0)::int AS despachado
      FROM "PEDIDOS_OPERADOR" p JOIN "MAPA_MATERIA_PRIMA" m ON m."ID_Mapa_MP" = p."ID_Mapa_MP"
      WHERE p."ID_Mapa_MP" IN (${Prisma.join(ids)})
    ) x
    WHERE x.estado IN ('APROBADO', 'NO_REPONER', 'PARCIAL') OR (x.estado = 'REEMPLAZADO' AND x.despachado > 0)
    ORDER BY x.id, x.fecha DESC, x.idp DESC`);
  return new Map(filas.map(f => [Number(f.id), Number(f.valor)]));
}

/** Reemplaza `capacidadActual` de cada espiral de las máquinas por el valor calculado. */
export async function aplicarCapacidadActual<T extends { mapaMateriaPrima?: { idMapaMp: number; capacidadActual: number }[] }>(db: Db, maquinas: T[]): Promise<void> {
  const ids = maquinas.flatMap(m => (m.mapaMateriaPrima ?? []).map(e => e.idMapaMp));
  const valores = await capacidadActualPorEspiral(db, ids);
  for (const m of maquinas) for (const e of m.mapaMateriaPrima ?? []) {
    const v = valores.get(e.idMapaMp);
    if (v !== undefined) e.capacidadActual = v;
  }
}
