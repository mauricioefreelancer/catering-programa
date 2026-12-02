import { Prisma } from '@prisma/client';
import { esVarianteCafe, recetaParaBoton, VarianteCafe, varianteSugerida } from '../common/receta-cafe';

type Tx = Prisma.TransactionClient;

/** Categorías de insumo de la máquina: las de sus tolvas, sin mezclador si la máquina no lo lleva. */
export async function categoriasMaquina(tx: Tx, idMaquina: number) {
  const maquina = await tx.maquinasYTiendas.findUnique({ where: { idMaquina }, select: { llevaMezclador: true } });
  const tolvas = await tx.mapaMateriaPrima.findMany({
    where: { idMaquina, producto: { tipoProducto: 'MATERIA_PRIMA', categoriaInsumo: { not: null } } },
    select: { producto: { select: { categoriaInsumo: true } } },
  });
  const categorias = new Set(tolvas.map(t => t.producto.categoriaInsumo!));
  if (maquina && !maquina.llevaMezclador) categorias.delete('MEZCLADOR');
  return categorias;
}

export async function variantesDisponibles(tx: Tx, idProdTerm: number) {
  const filas = await tx.recetasEstandar.findMany({
    where: { idProdTerm }, select: { varianteCafe: true }, distinct: ['varianteCafe'],
  });
  return filas.map(f => f.varianteCafe).filter(esVarianteCafe);
}

/**
 * Arma la receta del botón desde la estándar de su producto y variante, con solo los
 * insumos que la máquina tiene. Reemplaza la receta anterior del botón.
 */
export async function reconstruirRecetaBoton(
  tx: Tx, boton: { idMapaNrq: number; idMaquina: number; idProdTerm: number }, variante?: VarianteCafe | null,
) {
  const categorias = await categoriasMaquina(tx, boton.idMaquina);
  const elegida = variante ?? varianteSugerida(await variantesDisponibles(tx, boton.idProdTerm), categorias);
  const estandar = elegida ? await tx.recetasEstandar.findMany({
    where: { idProdTerm: boton.idProdTerm, varianteCafe: elegida },
  }) : [];
  const { lineas, omitidas } = recetaParaBoton(
    estandar.map(e => ({ categoria: e.categoriaInsumo, cantidad: e.cantidadDosis })), categorias);
  await tx.recetaBoton.deleteMany({ where: { idMapaNrq: boton.idMapaNrq } });
  if (lineas.length) {
    await tx.recetaBoton.createMany({ data: lineas.map(l => ({
      idMapaNrq: boton.idMapaNrq, categoriaInsumo: l.categoria, cantidadDosis: l.cantidad, personalizada: false,
    })) });
  }
  await tx.mapaCafeNrq.update({ where: { idMapaNrq: boton.idMapaNrq }, data: { varianteCafe: elegida } });
  return { variante: elegida, lineas: lineas.length, omitidas };
}

/**
 * Cuando se agrega un insumo a la máquina, los botones cuya receta estándar lo lleva (y aún
 * no lo tienen) lo reciben con la dosis estándar. Solo se completan los insumos NUEVOS:
 * las líneas que el usuario quitó o ajustó a propósito no se tocan.
 */
export async function completarRecetasBotones(tx: Tx, idMaquina: number, nuevas: Set<string>) {
  if (!nuevas.size) return;
  const botones = await tx.mapaCafeNrq.findMany({
    where: { idMaquina, varianteCafe: { not: null } }, include: { receta: true },
  });
  for (const b of botones) {
    const estandar = await tx.recetasEstandar.findMany({
      where: { idProdTerm: b.idProdTerm, varianteCafe: b.varianteCafe!, categoriaInsumo: { in: [...nuevas] } },
    });
    const tiene = new Set(b.receta.map(r => r.categoriaInsumo));
    const faltan = estandar.filter(e => !tiene.has(e.categoriaInsumo));
    if (faltan.length) {
      await tx.recetaBoton.createMany({ data: faltan.map(e => ({
        idMapaNrq: b.idMapaNrq, categoriaInsumo: e.categoriaInsumo, cantidadDosis: e.cantidadDosis, personalizada: false,
      })) });
    }
  }
}

/** Contexto de auditoría para los triggers dentro de la transacción. */
export async function contextoAuditoria(tx: Tx, idUsuario?: number | null) {
  await tx.$queryRaw`SELECT set_config('app.current_user_id', ${idUsuario ? String(idUsuario) : ''}, TRUE)`;
}
