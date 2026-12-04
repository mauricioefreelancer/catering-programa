import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDespachoDto } from './dto/despacho.dto';
import { DespachosBodega, Prisma } from '@prisma/client';
import { calcularDespacho, EstadoPedido, PEDIDOS_ABIERTOS, pendienteDespachable } from '../common/reposicion';
import { contextoMovimiento } from '../common/movimiento-inventario';
import { paginar } from '../common/paginacion';
import { rangoColombia } from '../common/fecha-colombia';
import { DevolucionDto } from './dto/despacho.dto';

@Injectable()
export class DespachosService {
  constructor(private prisma: PrismaService) {}

  async pendientes() {
    const raw: any = await this.prisma.$queryRaw`
      SELECT p.*, m."Serial", m."Ubicacion_Esp", m."Tipo" AS "tipoMaquina", c."Razon_Social" AS "clienteNombre",
             o."Nombre_Completo", pr."Nombre_Producto", mp."Espiral_Codigo" AS "espiralCodigo",
             mp."Capacidad_Max" as "capacidadMax",
             COALESCE(SUM(d."Cant_Despachada"), 0) as total_despachado
      FROM public."PEDIDOS_OPERADOR" p
      LEFT JOIN public."MAQUINAS_Y_TIENDAS" m ON p."ID_Maquina" = m."ID_Maquina"
      LEFT JOIN public."CLIENTES" c ON m."ID_Cliente" = c."ID_Cliente"
      LEFT JOIN public."OPERADORES" o ON p."ID_Operador" = o."ID_Operador"
      LEFT JOIN public."PRODUCTOS" pr ON p."ID_Producto" = pr."ID_Producto"
      LEFT JOIN public."MAPA_MATERIA_PRIMA" mp ON p."ID_Mapa_MP" = mp."ID_Mapa_MP"
      LEFT JOIN public."DESPACHOS_BODEGA" d ON p."ID_Pedido" = d."ID_Pedido"
      WHERE p."Estado" IN ('PENDIENTE', 'PARCIAL')
      GROUP BY p."ID_Pedido", m."Serial", m."Ubicacion_Esp", m."Tipo", c."Razon_Social", o."Nombre_Completo", pr."Nombre_Producto", mp."Espiral_Codigo", mp."Capacidad_Max"
      ORDER BY p."Fecha_Hora" ASC
    `;
    return Array.isArray(raw) ? raw : (raw?.value ?? []);
  }

  pendientesPorDespachar() {
    return this.prisma.$queryRaw`
      WITH pedidos AS (
        SELECT p."ID_Maquina", p."ID_Producto", p."ID_Operador",
               coalesce(p."Fecha_Faltante_Original", p."Fecha_Hora") AS origen,
               p."Cant_Sugerida" - coalesce(d.total, 0) AS pendiente
        FROM "PEDIDOS_OPERADOR" p
        LEFT JOIN LATERAL (
          SELECT sum("Cant_Despachada") AS total FROM "DESPACHOS_BODEGA"
          WHERE "ID_Pedido" = p."ID_Pedido"
        ) d ON true
        WHERE p."Estado" IN ('PENDIENTE', 'PARCIAL')
      )
      SELECT p."ID_Maquina" AS "idMaquina", m."Serial" AS serial,
             p."ID_Producto" AS "idProducto", pr."Nombre_Producto" AS producto,
             p."ID_Operador" AS "idOperador", o."Nombre_Completo" AS operador,
             sum(p.pendiente)::int AS pendiente, min(p.origen) AS "fechaOriginal",
             greatest(0, floor(extract(epoch FROM ((now() AT TIME ZONE 'UTC') - min(p.origen))) / 86400))::int AS "diasAntiguedad"
      FROM pedidos p
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = p."ID_Maquina"
      JOIN "PRODUCTOS" pr ON pr."ID_Producto" = p."ID_Producto"
      JOIN "OPERADORES" o ON o."ID_Operador" = p."ID_Operador"
      WHERE p.pendiente > 0
      GROUP BY p."ID_Maquina", m."Serial", p."ID_Producto", pr."Nombre_Producto", p."ID_Operador", o."Nombre_Completo"
      ORDER BY min(p.origen)
    `;
  }

  async create(dto: CreateDespachoDto, userId: number) {
    return this.prisma.$transaction(
      async (tx) => {
        // Contexto de auditoría dentro de la transacción: el usuario es el de la sesión.
        await contextoMovimiento(tx, { usuario: userId });

        const ids = [...new Set(dto.items.map(item => item.idPedido))];
        if (!ids.length) return { despachos: [], total: 0 };
        if (ids.length !== dto.items.length) throw new BadRequestException('No repita un pedido en el despacho');
        // Serializa cierres de pedidos distintos de una misma visita antes de tomar los demás locks.
        const visitas = await tx.$queryRaw<{ idVisita: number }[]>`
          SELECT "ID_Visita" AS "idVisita" FROM "VISITAS"
          WHERE "ID_Visita" IN (SELECT "ID_Grupo" FROM "PEDIDOS_OPERADOR" WHERE "ID_Pedido" IN (${Prisma.join(ids)}))
          ORDER BY "ID_Visita" FOR UPDATE
        `;
        await tx.$queryRaw`
          SELECT "ID_Pedido" FROM "PEDIDOS_OPERADOR"
          WHERE "ID_Pedido" IN (${Prisma.join(ids)}) ORDER BY "ID_Pedido" FOR UPDATE
        `;
        await tx.$queryRaw`
          SELECT "ID_Producto" FROM "PRODUCTOS"
          WHERE "ID_Producto" IN (
            SELECT "ID_Producto" FROM "PEDIDOS_OPERADOR" WHERE "ID_Pedido" IN (${Prisma.join(ids)})
          ) ORDER BY "ID_Producto" FOR UPDATE
        `;
        const result: DespachosBodega[] = [];
        const noDespachados: { idPedido: number; producto: string; motivo: string }[] = [];
        // Snacks: el pedido de una máquina sale COMPLETO o no sale (sin partes ni pendientes que se acumulen).
        const cargados = await tx.pedidosOperador.findMany({
          where: { idPedido: { in: ids } },
          include: { maquina: { select: { tipo: true, idCliente: true, serial: true } } },
        });
        const esSnackPedido = (p: { maquina: { tipo: string } }) => p.maquina.tipo !== 'CAFE';
        const visitasSnack = [...new Set(cargados.filter(esSnackPedido).map(p => p.idGrupo).filter((g): g is number => g != null))];
        for (const gid of visitasSnack) {
          const abiertos = await tx.pedidosOperador.findMany({ where: { idGrupo: gid, estado: { in: [...PEDIDOS_ABIERTOS] } }, select: { idPedido: true } });
          const faltan = abiertos.filter(a => !ids.includes(a.idPedido));
          if (faltan.length) {
            const serial = cargados.find(p => p.idGrupo === gid)?.maquina.serial;
            throw new BadRequestException(`El pedido de la máquina ${serial} debe despacharse completo: faltan ${faltan.length} línea(s) por incluir.`);
          }
        }
        const idsClientes = [...new Set(cargados.filter(esSnackPedido).map(p => p.maquina.idCliente).filter((c): c is number => c != null))];
        const idsProductos = [...new Set(cargados.filter(esSnackPedido).map(p => p.idProducto))];
        const preciosLista = idsClientes.length && idsProductos.length
          ? await tx.preciosCliente.findMany({ where: { idCliente: { in: idsClientes }, idProducto: { in: idsProductos } }, select: { idCliente: true, idProducto: true, precioVenta: true } })
          : [];
        const precioDe = (idCliente: number | null, idProducto: number) =>
          idCliente == null ? undefined : preciosLista.find(x => x.idCliente === idCliente && x.idProducto === idProducto)?.precioVenta;
        for (const item of dto.items) {
          const pedido = await tx.pedidosOperador.findUnique({
            where: { idPedido: item.idPedido },
            include: { producto: true, mapaMp: true, maquina: { select: { tipo: true, idCliente: true } } },
          });
          if (!pedido) throw new NotFoundException(`Pedido ${item.idPedido} no encontrado`);
          if (!PEDIDOS_ABIERTOS.some(estado => estado === pedido.estado)) {
            throw new BadRequestException(`Pedido ${item.idPedido} ya está ${pedido.estado}`);
          }
          const noReponer = item.noReponer === true;
          if (!noReponer && (!pedido.mapaMp || pedido.mapaMp.idMaquina !== pedido.idMaquina ||
              pedido.mapaMp.idProducto !== pedido.idProducto)) {
            throw new BadRequestException(`El pedido ${item.idPedido} no tiene un espiral vigente para ese producto`);
          }
          const { _sum } = await tx.despachosBodega.aggregate({
            where: { idPedido: pedido.idPedido }, _sum: { cantDespachada: true },
          });
          const stock = pedido.producto.stockActual;
          const esSnack = pedido.maquina.tipo !== 'CAFE';
          let cantidad: number; let pendiente: number; let estado: EstadoPedido;
          let sinStock = false;
          let motivoSinStock: string | null = null;
          if (esSnack) {
            // Todo o nada: se despacha la cantidad completa o no se despacha (y no queda pendiente).
            const completo = pendienteDespachable({
              sugerido: pedido.cantSugerida, acumulado: _sum.cantDespachada ?? 0,
              capacidad: pedido.mapaMp?.capacidadMax ?? 0, fisico: pedido.fisicoDigitado,
            });
            const pedido_ = item.cantDespachada ?? completo;
            if (!noReponer && pedido_ !== 0 && pedido_ !== completo) {
              throw new BadRequestException(`${pedido.producto.nombreProducto}: el pedido no puede salir por partes (pide ${completo}, se indicó ${pedido_}). Despáchelo completo o márquelo como no despachar.`);
            }
            if (noReponer || pedido_ === 0) { cantidad = 0; estado = completo === 0 && !noReponer ? EstadoPedido.APROBADO : EstadoPedido.NO_REPONER; }
            else if (stock < completo) { cantidad = 0; estado = EstadoPedido.NO_REPONER; sinStock = true; motivoSinStock = `Sin stock suficiente (hay ${stock}, pedía ${completo})`; }
            else { cantidad = completo; estado = EstadoPedido.APROBADO; }
            pendiente = 0;
            if (sinStock) noDespachados.push({ idPedido: pedido.idPedido, producto: pedido.producto.nombreProducto, motivo: motivoSinStock! });
            else if (cantidad === 0 && estado === EstadoPedido.NO_REPONER) noDespachados.push({ idPedido: pedido.idPedido, producto: pedido.producto.nombreProducto, motivo: 'No se despacha' });
          } else {
            ({ cantidad, pendiente, estado } = calcularDespacho({
              sugerido: pedido.cantSugerida,
              acumulado: _sum.cantDespachada ?? 0,
              capacidad: pedido.mapaMp?.capacidadMax ?? 0,
              fisico: pedido.fisicoDigitado,
              stock,
              solicitado: item.cantDespachada,
              noReponer,
            }));
          }
          const noReponerEf = noReponer || sinStock || (esSnack && cantidad === 0 && estado === EstadoPedido.NO_REPONER);
          let stockDespues = stock;
          if (cantidad > 0) {
            await contextoMovimiento(tx, { usuario: userId, tipo: 'DESPACHO', refTipo: 'PEDIDO', refId: pedido.idPedido, motivo: null });
            const [actualizado] = await tx.$queryRaw<{ stock: number }[]>`
              UPDATE "PRODUCTOS" SET "Stock_Actual" = "Stock_Actual" - ${cantidad}
              WHERE "ID_Producto" = ${pedido.idProducto} AND "Stock_Actual" >= ${cantidad}
              RETURNING "Stock_Actual" AS stock
            `;
            if (!actualizado) throw new BadRequestException('El stock cambió; vuelve a cargar los pedidos');
            stockDespues = actualizado.stock;
          }
          await tx.pedidosOperador.update({
            where: { idPedido: pedido.idPedido },
            data: { estado },
          });
          if (cantidad === 0 && pendiente === 0 && !noReponerEf) continue;
          // Valor a precio de venta del cliente (sin IVA) guardado al despachar; sin precio vale 0 y no se estima con el costo.
          const precio = esSnack && pedido.producto.tipoProducto === 'ESTANDAR' ? precioDe(pedido.maquina.idCliente, pedido.idProducto) : undefined;

          const desp = await tx.despachosBodega.create({
            data: {
              idPedido: pedido.idPedido,
              idUsuario: userId,
              cantDespachada: cantidad,
              pendienteDesp: pendiente,
              precioUnitario: precio ?? null,
              valor: precio == null ? new Prisma.Decimal(0) : new Prisma.Decimal(precio).mul(cantidad),
              observaciones: sinStock ? motivoSinStock : item.observaciones ?? (noReponer ? 'No reponer' : stock === 0 ? 'Sin stock' : null),
              idMapaMp: pedido.idMapaMp ?? null,
              stockAntes: stockDespues + cantidad,
              stockDespues,
            },
          });
          result.push(desp);
        }
        if (visitas.length) {
          await tx.visitas.updateMany({
            where: {
              idVisita: { in: visitas.map(v => v.idVisita) }, estado: 'REGISTRADA',
              pedidos: { every: { estado: { in: ['APROBADO', 'NO_REPONER', 'REEMPLAZADO'] } } },
            },
            data: { estado: 'DESPACHADA' },
          });
        }
        for (const v of visitas) await this.guardarValorVisita(tx, v.idVisita);
        return { despachos: result, total: result.length, visitas: visitas.map(v => v.idVisita), noDespachados };
      },
      // Aumenta los timeouts de la transacción interactiva:
      // - `timeout`: duración máxima de la transacción (default 5000 ms) → 60 s
      // - `maxWait`: espera a que la transacción esté disponible ante presión del pool (default 2000 ms) → 30 s
      { timeout: 60000, maxWait: 30000 },
    );
  }
  /** Guarda en la visita el valor realmente despachado (suma neta de sus despachos, con anulaciones). */
  private async guardarValorVisita(tx: Prisma.TransactionClient, idVisita: number) {
    const { _sum } = await tx.despachosBodega.aggregate({ where: { pedido: { idGrupo: idVisita } }, _sum: { valor: true } });
    await tx.ventasPorVisita.updateMany({ where: { idGrupo: idVisita }, data: { valorDespachado: _sum.valor ?? new Prisma.Decimal(0) } });
  }

  /** Datos de la tirilla de despacho de una visita (máquina): lo que salió de bodega y lo que no. */
  async tirilla(idVisita: number) {
    const visita = await this.prisma.visitas.findUnique({
      where: { idVisita },
      include: {
        maquina: { select: { serial: true, tipo: true, ubicacionEsp: true } },
        cliente: { select: { razonSocial: true } },
        operador: { select: { nombreCompleto: true } },
        pedidos: {
          include: {
            producto: { select: { nombreProducto: true, tipoProducto: true } },
            mapaMp: { select: { espiralCodigo: true } },
            despachosBodega: { orderBy: { idDespacho: 'asc' }, include: { usuario: { select: { nombreCompleto: true } } } },
          },
          orderBy: { idPedido: 'asc' },
        },
      },
    });
    if (!visita) throw new NotFoundException('Visita no encontrada');
    const esSnack = visita.maquina.tipo !== 'CAFE';
    const lineas: { espiral: string; producto: string; cantidad: number; precio: number | null; valor: number; sinPrecio: boolean }[] = [];
    const noDespachados: { espiral: string; producto: string; pedida: number; motivo: string }[] = [];
    let primerDespacho: { idDespacho: number; fechaHora: Date; usuario: string } | null = null;
    for (const p of visita.pedidos) {
      const filas = p.despachosBodega;
      const neto = filas.reduce((t, d) => t + d.cantDespachada, 0);
      const valor = filas.reduce((t, d) => t + Number(d.valor), 0);
      const espiral = p.mapaMp?.espiralCodigo ?? '';
      const original = filas.find(d => d.cantDespachada > 0 && d.idDespachoAnulado == null);
      if (original && !primerDespacho) primerDespacho = { idDespacho: original.idDespacho, fechaHora: original.fechaHora, usuario: original.usuario?.nombreCompleto ?? '' };
      if (neto > 0) {
        const precio = filas.find(d => d.precioUnitario != null)?.precioUnitario;
        lineas.push({ espiral, producto: p.producto.nombreProducto, cantidad: neto, precio: precio == null ? null : Number(precio), valor,
          sinPrecio: esSnack && p.producto.tipoProducto === 'ESTANDAR' && precio == null });
      } else if (p.estado === 'NO_REPONER' || p.estado === 'PENDIENTE' || p.estado === 'PARCIAL') {
        const motivo = filas.find(d => d.observaciones)?.observaciones ?? (p.estado === 'NO_REPONER' ? 'No se despacha' : 'Pendiente de despachar');
        noDespachados.push({ espiral, producto: p.producto.nombreProducto, pedida: p.cantSugerida, motivo });
      }
    }
    const orden = (a: { espiral: string }, b: { espiral: string }) => a.espiral.localeCompare(b.espiral, 'es', { numeric: true });
    lineas.sort(orden); noDespachados.sort(orden);
    const totalUnidades = lineas.reduce((t, l) => t + l.cantidad, 0);
    return {
      idVisita, idDespacho: primerDespacho?.idDespacho ?? null,
      fechaDespacho: primerDespacho?.fechaHora ?? null, despachadoPor: primerDespacho?.usuario ?? null,
      estadoVisita: visita.estado, anulada: visita.estado === 'ANULADA',
      maquina: { serial: visita.maquina.serial, tipo: visita.maquina.tipo, ubicacion: visita.maquina.ubicacionEsp ?? '' },
      cliente: visita.cliente?.razonSocial ?? '', operador: visita.operador?.nombreCompleto ?? '',
      lineas, noDespachados, totalUnidades,
      // Solo snacks: valor a precio de venta del cliente (sin IVA). Café no lleva este dato.
      valorVenta: esSnack ? lineas.reduce((t, l) => t + l.valor, 0) : null,
      productosSinPrecio: esSnack ? lineas.filter(l => l.sinPrecio).length : 0,
    };
  }

  /** Últimos despachos (incluye las anulaciones, que son filas con cantidad negativa). */
  async historial(q: { skip?: string; take?: string; fechaDesde?: string; fechaHasta?: string; idProducto?: string }) {
    const { skip, take } = paginar(q);
    const { desde, hasta } = rangoColombia(q.fechaDesde, q.fechaHasta);
    const idProducto = q.idProducto ? parseInt(q.idProducto, 10) : null;
    const filtro = idProducto ? Prisma.sql`AND p."ID_Producto" = ${idProducto}` : Prisma.empty;
    const filtroDesde = desde ? Prisma.sql`AND d."Fecha_Hora" >= ${desde}` : Prisma.empty;
    const filtroHasta = hasta ? Prisma.sql`AND d."Fecha_Hora" < ${hasta}` : Prisma.empty;
    const data = await this.prisma.$queryRaw<any[]>`
      SELECT d."ID_Despacho" AS "idDespacho", d."Fecha_Hora" AS "fechaHora", d."Cant_Despachada" AS cantidad,
             d."Pendiente_Desp" AS pendiente, d."Observaciones" AS observaciones, d."Stock_Antes" AS "stockAntes",
             d."Stock_Despues" AS "stockDespues", d."ID_Despacho_Anulado" AS "anulaA",
             p."ID_Pedido" AS "idPedido", p."ID_Grupo" AS "idVisita", p."Estado" AS "estadoPedido", p."ID_Producto" AS "idProducto",
             m."Tipo" AS "tipoMaquina", d."Valor" AS valor,
             pr."Nombre_Producto" AS producto, m."Serial" AS serial, o."Nombre_Completo" AS operador,
             u."Nombre_Completo" AS usuario,
             EXISTS (SELECT 1 FROM "DESPACHOS_BODEGA" a WHERE a."ID_Despacho_Anulado" = d."ID_Despacho") AS anulado
      FROM "DESPACHOS_BODEGA" d
      JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
      JOIN "PRODUCTOS" pr ON pr."ID_Producto" = p."ID_Producto"
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = p."ID_Maquina"
      JOIN "OPERADORES" o ON o."ID_Operador" = p."ID_Operador"
      LEFT JOIN "USUARIOS_SISTEMA" u ON u."ID_Usuario" = d."ID_Usuario"
      WHERE (d."Cant_Despachada" <> 0 OR d."ID_Despacho_Anulado" IS NOT NULL)
        ${filtro} ${filtroDesde} ${filtroHasta}
      ORDER BY d."Fecha_Hora" DESC, d."ID_Despacho" DESC
      LIMIT ${take} OFFSET ${skip}`;
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total
      FROM "DESPACHOS_BODEGA" d JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
      WHERE (d."Cant_Despachada" <> 0 OR d."ID_Despacho_Anulado" IS NOT NULL) ${filtro} ${filtroDesde} ${filtroHasta}`;
    return { data, total, skip, take };
  }

  /**
   * Anula un despacho: devuelve el stock a bodega y reabre lo pendiente del pedido.
   * El despacho original se conserva; se agrega una fila con la cantidad en negativo.
   */
  async anular(idDespacho: number, motivo: string, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      await contextoMovimiento(tx, { usuario: userId });
      await tx.$queryRaw`SELECT "ID_Despacho" FROM "DESPACHOS_BODEGA" WHERE "ID_Despacho" = ${idDespacho} FOR UPDATE`;
      const original = await tx.despachosBodega.findUnique({ where: { idDespacho } });
      if (!original) throw new NotFoundException('Despacho no encontrado');
      if (original.cantDespachada <= 0) throw new BadRequestException('Solo se pueden anular despachos con cantidad despachada');
      if (original.idDespachoAnulado != null) throw new BadRequestException('Esta fila ya es una anulación');
      if (await tx.despachosBodega.findUnique({ where: { idDespachoAnulado: idDespacho } })) {
        throw new BadRequestException('Este despacho ya fue anulado');
      }
      const visitas = await tx.$queryRaw<{ idVisita: number }[]>`
        SELECT "ID_Visita" AS "idVisita" FROM "VISITAS"
        WHERE "ID_Visita" IN (SELECT "ID_Grupo" FROM "PEDIDOS_OPERADOR" WHERE "ID_Pedido" = ${original.idPedido}) FOR UPDATE`;
      await tx.$queryRaw`SELECT "ID_Pedido" FROM "PEDIDOS_OPERADOR" WHERE "ID_Pedido" = ${original.idPedido} FOR UPDATE`;
      const pedido = await tx.pedidosOperador.findUnique({ where: { idPedido: original.idPedido } });
      if (!pedido) throw new NotFoundException('Pedido no encontrado');
      // Si la máquina ya tuvo otra visita para ese espiral, reabrir este pedido duplicaría lo pendiente.
      const posterior = pedido.idMapaMp == null ? 0 : await tx.pedidosOperador.count({
        where: { idMaquina: pedido.idMaquina, idMapaMp: pedido.idMapaMp, idPedido: { gt: pedido.idPedido } },
      });
      if (pedido.estado === EstadoPedido.REEMPLAZADO || posterior > 0) {
        throw new BadRequestException('Una visita posterior de esta máquina ya reemplazó este pedido: no se puede anular el despacho. Registre una devolución del operador.');
      }
      await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" = ${pedido.idProducto} FOR UPDATE`;
      await contextoMovimiento(tx, { usuario: userId, tipo: 'ANULACION_DESPACHO', refTipo: 'DESPACHO', refId: idDespacho, motivo });
      const [actualizado] = await tx.$queryRaw<{ stock: number }[]>`
        UPDATE "PRODUCTOS" SET "Stock_Actual" = "Stock_Actual" + ${original.cantDespachada}
        WHERE "ID_Producto" = ${pedido.idProducto} RETURNING "Stock_Actual" AS stock`;
      const { _sum } = await tx.despachosBodega.aggregate({ where: { idPedido: pedido.idPedido }, _sum: { cantDespachada: true } });
      const neto = (_sum.cantDespachada ?? 0) - original.cantDespachada;
      const pendiente = Math.max(0, pedido.cantSugerida - neto);
      const estado = pendiente === 0 ? EstadoPedido.APROBADO : neto <= 0 ? EstadoPedido.PENDIENTE : EstadoPedido.PARCIAL;
      const anulacion = await tx.despachosBodega.create({
        data: {
          idPedido: pedido.idPedido, idUsuario: userId, cantDespachada: -original.cantDespachada, pendienteDesp: pendiente,
          precioUnitario: original.precioUnitario, valor: original.valor.neg(),
          observaciones: `ANULA despacho #${idDespacho}: ${motivo}`, idMapaMp: pedido.idMapaMp ?? null,
          stockAntes: actualizado.stock - original.cantDespachada, stockDespues: actualizado.stock, idDespachoAnulado: idDespacho,
        },
      });
      await tx.pedidosOperador.update({ where: { idPedido: pedido.idPedido }, data: { estado } });
      if (visitas.length && estado !== EstadoPedido.APROBADO) {
        await tx.visitas.updateMany({ where: { idVisita: { in: visitas.map(v => v.idVisita) }, estado: 'DESPACHADA' }, data: { estado: 'REGISTRADA' } });
      }
      for (const v of visitas) await this.guardarValorVisita(tx, v.idVisita);
      return { idDespacho: anulacion.idDespacho, anulaA: idDespacho, estadoPedido: estado, pendiente, stockActual: actualizado.stock };
    }, { timeout: 60000, maxWait: 30000 });
  }

  /** Producto que un operador devuelve a bodega: vuelve al stock y queda registrado. */
  async devolver(dto: DevolucionDto, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" = ${dto.idProducto} FOR UPDATE`;
      const producto = await tx.productos.findUnique({ where: { idProducto: dto.idProducto } });
      if (!producto) throw new NotFoundException('Producto no encontrado');
      if (producto.tipoProducto === 'DOSIFICADO') throw new BadRequestException('Los dosificados no manejan existencias');
      if (!(await tx.operadores.findUnique({ where: { idOperador: dto.idOperador } }))) throw new NotFoundException('Operador no encontrado');
      if (dto.idMaquina != null && !(await tx.maquinasYTiendas.findUnique({ where: { idMaquina: dto.idMaquina } }))) {
        throw new NotFoundException('Máquina no encontrada');
      }
      const dev = await tx.devolucionesOperador.create({
        data: { idOperador: dto.idOperador, idProducto: dto.idProducto, idMaquina: dto.idMaquina ?? null, cantidad: dto.cantidad, motivo: dto.motivo, idUsuario: userId },
      });
      await contextoMovimiento(tx, { usuario: userId, tipo: 'DEVOLUCION', refTipo: 'DEVOLUCION', refId: dev.idDevolucion, motivo: dto.motivo });
      const actualizado = await tx.productos.update({ where: { idProducto: dto.idProducto }, data: { stockActual: { increment: dto.cantidad } } });
      return { ...dev, stockActual: actualizado.stockActual };
    });
  }

  async devoluciones(q: { skip?: string; take?: string; fechaDesde?: string; fechaHasta?: string }) {
    const { skip, take } = paginar(q);
    const { desde, hasta } = rangoColombia(q.fechaDesde, q.fechaHasta);
    const where = { fechaHora: { gte: desde, lt: hasta } };
    const [data, total] = await Promise.all([
      this.prisma.devolucionesOperador.findMany({
        skip, take, where, orderBy: { fechaHora: 'desc' },
        include: {
          operador: { select: { nombreCompleto: true } }, producto: { select: { nombreProducto: true } },
          maquina: { select: { serial: true } }, usuario: { select: { nombreCompleto: true } },
        },
      }),
      this.prisma.devolucionesOperador.count({ where }),
    ]);
    return { data, total, skip, take };
  }
}
