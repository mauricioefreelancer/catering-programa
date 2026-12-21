import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDespachoDto } from './dto/despacho.dto';
import { DespachosBodega, Prisma } from '@prisma/client';
import { calcularDespacho, EstadoPedido, PEDIDOS_ABIERTOS, pendienteDespachable } from '../common/reposicion';
import { contextoMovimiento } from '../common/movimiento-inventario';
import { paginar } from '../common/paginacion';
import { rangoColombia } from '../common/fecha-colombia';
import { DevolucionDto, RegistroHistoricoDto } from './dto/despacho.dto';
import { randomUUID } from 'crypto';
import { OperadorPedidoService } from '../operador-pedido/operador-pedido.service';
import { SQL_PEDIDO_VENCIDO, pedidoVencido, diaDeDespacho, HORA_CORTE_PEDIDOS } from '../common/corte-pedidos';

@Injectable()
export class DespachosService {
  constructor(private prisma: PrismaService, private pedidos: OperadorPedidoService) {}

  /** El perfil Bodega despacha a cualquier hora: no le aplica el corte de las 3 p. m. */
  private async sinCorte(userId?: number | null): Promise<boolean> {
    if (!userId) return false;
    const u = await this.prisma.usuariosSistema.findUnique({ where: { idUsuario: userId }, select: { rol: { select: { nombreRol: true } } } });
    return u?.rol?.nombreRol?.trim().toLowerCase() === 'bodega';
  }

  async pendientes(userId?: number | null) {
    const condicion = (await this.sinCorte(userId)) ? Prisma.sql`TRUE` : SQL_PEDIDO_VENCIDO;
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
      LEFT JOIN public."VISITAS" v ON v."ID_Visita" = p."ID_Grupo"
      WHERE p."Estado" IN ('PENDIENTE', 'PARCIAL') AND ${condicion}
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

  async create(dto: CreateDespachoDto, userId: number, opts?: { fecha?: Date }) {
    const sinCorte = await this.sinCorte(userId);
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
        // Un despacho (lote) por máquina/visita en esta confirmación.
        const lotes = new Map<string, number>();
        const loteDe = async (clave: string) => {
          if (!lotes.has(clave)) {
            const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT nextval('"DESPACHO_LOTE_SEQ"')::int AS n`;
            lotes.set(clave, n);
          }
          return lotes.get(clave)!;
        };
        // Snacks: el pedido de una máquina sale COMPLETO o no sale (sin partes ni pendientes que se acumulen).
        const cargados = await tx.pedidosOperador.findMany({
          where: { idPedido: { in: ids } },
          include: { maquina: { select: { tipo: true, idCliente: true, serial: true } }, visita: { select: { despachoAdelantadoEn: true } } },
        });
        // Los pedidos hechos después de las 3 p. m. quedan para el día siguiente, salvo que bodega los adelante.
        const noVencidos = cargados.filter(p => !pedidoVencido(p.fechaHora, new Date(), !!p.visita?.despachoAdelantadoEn));
        if (!sinCorte && noVencidos.length) {
          const serial = noVencidos[0].maquina.serial;
          throw new BadRequestException(`El pedido de la máquina ${serial} se hizo después de las ${HORA_CORTE_PEDIDOS % 12 || 12} p. m. y queda para el siguiente día de despacho. Si necesita despacharlo hoy, use "Despachar hoy".`);
        }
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
              ...(opts?.fecha ? { fechaHora: opts.fecha } : {}),
              lote: await loteDe(pedido.idGrupo != null ? `v${pedido.idGrupo}` : `m${pedido.idMaquina}`),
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
        const resumenLotes = [...lotes.values()].map(l => ({ lote: l, idVisita: result.find(r => r.lote === l) ? cargados.find(p => p.idPedido === result.find(r => r.lote === l)!.idPedido)?.idGrupo ?? null : null, serial: cargados.find(p => p.idPedido === result.find(r => r.lote === l)!.idPedido)?.maquina.serial ?? '' }));
        return { despachos: result, total: result.length, visitas: visitas.map(v => v.idVisita), lotes: resumenLotes, noDespachados };
      },
      // Aumenta los timeouts de la transacción interactiva:
      // - `timeout`: duración máxima de la transacción (default 5000 ms) → 60 s
      // - `maxWait`: espera a que la transacción esté disponible ante presión del pool (default 2000 ms) → 30 s
      { timeout: 60000, maxWait: 30000 },
    );
  }
  /**
   * Registro histórico (solo Administrador / Engenitix): crea el pedido de una máquina con una fecha pasada y lo
   * despacha completo con esa misma fecha, descontando el stock. Para mercancía que salió y no se registró a tiempo.
   * Solo si la máquina no tiene visitas posteriores a esa fecha.
   */
  async registrarHistorico(dto: RegistroHistoricoDto, userId: number) {
    const fecha = new Date(dto.fecha);
    if (isNaN(fecha.getTime()) || fecha.getTime() >= Date.now()) throw new BadRequestException('La fecha debe ser una fecha pasada');
    const maquina = await this.prisma.maquinasYTiendas.findUnique({ where: { idMaquina: dto.idMaquina }, select: { tipo: true, serial: true, ultimoContadorNR: true } });
    if (!maquina) throw new NotFoundException('Máquina no encontrada');
    if (maquina.tipo === 'CAFE') throw new BadRequestException('El registro histórico es solo para máquinas de snacks');
    const visita: any = await this.pedidos.create(
      { idMaquina: dto.idMaquina, idOperador: dto.idOperador, nrEfectivoActual: Number(maquina.ultimoContadorNR ?? 0), idEnvio: randomUUID(), items: dto.items },
      userId, { fecha },
    );
    const lineas = (visita.pedidos as { idPedido: number; cantSugerida: number }[])
      .filter(p => p.cantSugerida > 0)
      .map(p => ({ idPedido: p.idPedido, cantDespachada: p.cantSugerida, observaciones: `Registro histórico ${fecha.toISOString().slice(0, 10)}: ${dto.motivo}` }));
    try {
      const desp = await this.create({ items: lineas }, userId, { fecha });
      await this.pedidos.confirmarRecibido(visita.idGrupo, userId, true);
      return { idVisita: visita.idGrupo, serial: maquina.serial, lineas: lineas.length, unidades: desp.despachos.reduce((t, d) => t + d.cantDespachada, 0), noDespachados: desp.noDespachados?.length ?? 0, lotes: desp.lotes };
    } catch (e) {
      // No dejar un pedido a medias con fecha pasada.
      await this.pedidos.anularVisita(visita.idGrupo, 'Registro histórico fallido: se revierte', userId).catch(() => undefined);
      throw e;
    }
  }

  /** Pedidos hechos después del corte (3 p. m.): quedan para el siguiente día de despacho, por máquina. */
  async paraManana(userId?: number | null) {
    if (await this.sinCorte(userId)) return [];
    const filas = await this.prisma.$queryRaw<any[]>`
      SELECT v."ID_Visita" AS "idVisita", m."ID_Maquina" AS "idMaquina", m."Serial" AS serial, m."Tipo" AS "tipoMaquina",
             m."Ubicacion_Esp" AS ubicacion, c."Razon_Social" AS cliente, o."Nombre_Completo" AS operador,
             min(p."Fecha_Hora") AS "fechaHora", count(*)::int AS lineas, COALESCE(sum(p."Cant_Sugerida"), 0)::int AS unidades
      FROM "PEDIDOS_OPERADOR" p
      JOIN "VISITAS" v ON v."ID_Visita" = p."ID_Grupo"
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = p."ID_Maquina"
      LEFT JOIN "CLIENTES" c ON c."ID_Cliente" = m."ID_Cliente"
      JOIN "OPERADORES" o ON o."ID_Operador" = p."ID_Operador"
      WHERE p."Estado" IN ('PENDIENTE', 'PARCIAL') AND NOT ${SQL_PEDIDO_VENCIDO}
      GROUP BY v."ID_Visita", m."ID_Maquina", m."Serial", m."Tipo", m."Ubicacion_Esp", c."Razon_Social", o."Nombre_Completo"
      ORDER BY min(p."Fecha_Hora")`;
    return filas.map(f => ({ ...f, diaDespacho: diaDeDespacho(new Date(f.fechaHora)).toISOString().slice(0, 10) }));
  }

  /** Bodega pide despachar hoy un pedido hecho después del corte. */
  async adelantar(idVisita: number, userId: number) {
    const visita = await this.prisma.visitas.findUnique({ where: { idVisita }, select: { idVisita: true, estado: true, despachoAdelantadoEn: true } });
    if (!visita) throw new NotFoundException('Visita no encontrada');
    if (visita.estado === 'ANULADA') throw new BadRequestException('La visita está anulada');
    if (visita.despachoAdelantadoEn) return { idVisita, yaAdelantado: true };
    await this.prisma.visitas.update({ where: { idVisita }, data: { despachoAdelantadoEn: new Date(), idUsuarioAdelanta: userId } });
    return { idVisita, adelantado: true };
  }

  /** Guarda en la visita el valor realmente despachado (suma neta de sus despachos, con anulaciones). */
  private async guardarValorVisita(tx: Prisma.TransactionClient, idVisita: number) {
    const { _sum } = await tx.despachosBodega.aggregate({ where: { pedido: { idGrupo: idVisita } }, _sum: { valor: true } });
    await tx.ventasPorVisita.updateMany({ where: { idGrupo: idVisita }, data: { valorDespachado: _sum.valor ?? new Prisma.Decimal(0) } });
  }

  /** Datos de la tirilla de UN despacho (lote): lo que salió de bodega en esa confirmación y lo que no. */
  async tirilla(lote: number) {
    const filas = await this.prisma.despachosBodega.findMany({
      where: { lote },
      orderBy: { idDespacho: 'asc' },
      include: {
        usuario: { select: { nombreCompleto: true } },
        pedido: {
          include: {
            producto: { select: { nombreProducto: true, tipoProducto: true } },
            mapaMp: { select: { espiralCodigo: true } },
            maquina: { select: { serial: true, tipo: true, ubicacionEsp: true, cliente: { select: { razonSocial: true } } } },
            operador: { select: { nombreCompleto: true } },
          },
        },
      },
    });
    if (!filas.length) throw new NotFoundException('Despacho no encontrado');
    const primera = filas[0].pedido;
    const esSnack = primera.maquina.tipo !== 'CAFE';
    const anulados = new Set(filas.filter(f => f.idDespachoAnulado != null).map(f => f.idDespachoAnulado as number));
    const porPedido = new Map<number, typeof filas>();
    for (const f of filas) porPedido.set(f.idPedido, [...(porPedido.get(f.idPedido) ?? []), f]);
    const lineas: { espiral: string; producto: string; cantidad: number; precio: number | null; valor: number; sinPrecio: boolean }[] = [];
    const noDespachados: { espiral: string; producto: string; pedida: number; motivo: string }[] = [];
    for (const [, grupo] of porPedido) {
      const p = grupo[0].pedido;
      const neto = grupo.reduce((t, d) => t + d.cantDespachada, 0);
      const valor = grupo.reduce((t, d) => t + Number(d.valor), 0);
      const espiral = p.mapaMp?.espiralCodigo ?? '';
      const original = grupo.find(d => d.cantDespachada > 0 && d.idDespachoAnulado == null);
      if (original && anulados.has(original.idDespacho)) continue; // esa línea se anuló: ya no es parte de lo despachado
      if (original) {
        const precio = original.precioUnitario;
        lineas.push({ espiral, producto: p.producto.nombreProducto, cantidad: original.cantDespachada, precio: precio == null ? null : Number(precio),
          valor: Number(original.valor), sinPrecio: esSnack && p.producto.tipoProducto === 'ESTANDAR' && precio == null });
        void neto; void valor;
      } else if (grupo.every(d => d.cantDespachada === 0)) {
        noDespachados.push({ espiral, producto: p.producto.nombreProducto, pedida: p.cantSugerida, motivo: grupo.find(d => d.observaciones)?.observaciones ?? 'No se despacha' });
      }
    }
    const orden = (a: { espiral: string }, b: { espiral: string }) => a.espiral.localeCompare(b.espiral, 'es', { numeric: true });
    lineas.sort(orden); noDespachados.sort(orden);
    const anuladas = filas.filter(f => f.idDespachoAnulado != null).length;
    const originales = filas.filter(f => f.cantDespachada > 0 && f.idDespachoAnulado == null).length;
    const anulado = originales > 0 && anuladas >= originales;
    const totalUnidades = lineas.reduce((t, l) => t + l.cantidad, 0);
    return {
      lote, idVisita: primera.idGrupo, idDespacho: lote,
      fechaDespacho: filas[0].fechaHora, despachadoPor: filas[0].usuario?.nombreCompleto ?? null,
      anulada: anulado,
      maquina: { serial: primera.maquina.serial, tipo: primera.maquina.tipo, ubicacion: primera.maquina.ubicacionEsp ?? '' },
      cliente: primera.maquina.cliente?.razonSocial ?? '', operador: primera.operador?.nombreCompleto ?? '',
      lineas, noDespachados, totalUnidades,
      // Solo snacks: valor a precio de venta del cliente (sin IVA). Café no lleva este dato.
      valorVenta: esSnack ? lineas.reduce((t, l) => t + l.valor, 0) : null,
      productosSinPrecio: esSnack ? lineas.filter(l => l.sinPrecio).length : 0,
    };
  }

  /** Despachos (uno por máquina y confirmación), del más reciente al más antiguo, con su resumen. */
  async historial(q: { skip?: string; take?: string; fechaDesde?: string; fechaHasta?: string; buscar?: string }) {
    const { skip, take } = paginar(q);
    const { desde, hasta } = rangoColombia(q.fechaDesde, q.fechaHasta);
    const fDesde = desde ? Prisma.sql`AND d."Fecha_Hora" >= ${desde}` : Prisma.empty;
    const fHasta = hasta ? Prisma.sql`AND d."Fecha_Hora" < ${hasta}` : Prisma.empty;
    const texto = q.buscar?.trim() ? `%${q.buscar.trim()}%` : null;
    const fBuscar = texto ? Prisma.sql`AND (m."Serial" ILIKE ${texto} OR c."Razon_Social" ILIKE ${texto} OR o."Nombre_Completo" ILIKE ${texto})` : Prisma.empty;
    const base = Prisma.sql`
      FROM "DESPACHOS_BODEGA" d
      JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = p."ID_Maquina"
      LEFT JOIN "CLIENTES" c ON c."ID_Cliente" = m."ID_Cliente"
      JOIN "OPERADORES" o ON o."ID_Operador" = p."ID_Operador"
      LEFT JOIN "USUARIOS_SISTEMA" u ON u."ID_Usuario" = d."ID_Usuario"
      LEFT JOIN "VISITAS" v ON v."ID_Visita" = p."ID_Grupo"
      WHERE d."Lote" IS NOT NULL ${fDesde} ${fHasta} ${fBuscar}`;
    const data = await this.prisma.$queryRaw<any[]>`
      SELECT d."Lote" AS lote, min(d."Fecha_Hora") AS "fechaHora", max(p."ID_Grupo") AS "idVisita", max(v."Despacho_Recibido_En") AS "recibidoEn",
             max(m."Serial") AS serial, max(m."Tipo") AS "tipoMaquina", max(c."Razon_Social") AS cliente,
             max(o."Nombre_Completo") AS operador, (array_agg(u."Nombre_Completo" ORDER BY d."ID_Despacho"))[1] AS usuario,
             count(*) FILTER (WHERE d."Cant_Despachada" > 0 AND d."ID_Despacho_Anulado" IS NULL
               AND NOT EXISTS (SELECT 1 FROM "DESPACHOS_BODEGA" x WHERE x."ID_Despacho_Anulado" = d."ID_Despacho"))::int AS lineas,
             count(*) FILTER (WHERE d."Cant_Despachada" > 0 AND d."ID_Despacho_Anulado" IS NULL)::int AS originales,
             count(*) FILTER (WHERE d."Cant_Despachada" = 0 AND d."ID_Despacho_Anulado" IS NULL)::int AS "noDespachadas",
             count(*) FILTER (WHERE d."ID_Despacho_Anulado" IS NOT NULL)::int AS anuladas,
             COALESCE(sum(d."Cant_Despachada"), 0)::int AS unidades, COALESCE(sum(d."Valor"), 0)::float AS valor
      ${base}
      GROUP BY d."Lote"
      ORDER BY min(d."Fecha_Hora") DESC, d."Lote" DESC
      LIMIT ${take} OFFSET ${skip}`;
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`SELECT count(DISTINCT d."Lote")::int AS total ${base}`;
    return {
      data: data.map(d => ({ ...d, estado: d.originales > 0 && d.lineas === 0 ? 'ANULADO' : d.lineas < d.originales ? 'PARCIAL' : 'VIGENTE' })),
      total, skip, take,
    };
  }

  /**
   * Datos para descargar los despachos en Excel: una fila por línea de despacho del período (o de todo el historial
   * si no se indican fechas), incluidas las anulaciones y las líneas que no salieron por falta de stock.
   * Solo lectura. Los filtros finos (cliente, operador, anulados) los aplica la pantalla.
   */
  async exportar(q: { fechaDesde?: string; fechaHasta?: string }, userId: number) {
    // El rol Operador tiene permiso de ver despachos (para su propia operación), pero la exportación no es para operadores.
    const u = await this.prisma.usuariosSistema.findUnique({ where: { idUsuario: userId }, select: { idRol: true, rol: { select: { nombreRol: true } } } });
    if (u?.idRol === 4 || String(u?.rol?.nombreRol ?? '').toUpperCase().includes('OPERADOR')) {
      throw new ForbiddenException('La descarga de despachos no está disponible para operadores');
    }
    const { desde, hasta } = rangoColombia(q.fechaDesde, q.fechaHasta);
    const fDesde = desde ? Prisma.sql`AND d."Fecha_Hora" >= ${desde}` : Prisma.empty;
    const fHasta = hasta ? Prisma.sql`AND d."Fecha_Hora" < ${hasta}` : Prisma.empty;
    const lineas = await this.prisma.$queryRaw<any[]>`
      SELECT d."ID_Despacho" AS "idDespacho", d."Lote" AS lote, d."Fecha_Hora" AS "fechaHora", p."ID_Grupo" AS "idVisita",
             v."Despacho_Recibido_En" AS "recibidoEn", m."Serial" AS serial, m."Tipo" AS "tipoMaquina",
             c."ID_Cliente" AS "idCliente", c."Razon_Social" AS cliente, o."ID_Operador" AS "idOperador", o."Nombre_Completo" AS operador,
             u."Nombre_Completo" AS usuario, mp."Espiral_Codigo" AS espiral, pr."ID_Producto" AS "idProducto", pr."Nombre_Producto" AS producto,
             p."Cant_Sugerida" AS pedido, d."Cant_Despachada" AS cantidad, d."Precio_Unitario"::float AS precio, d."Valor"::float AS valor,
             pr."Costo_Base"::float AS costo, (d."ID_Despacho_Anulado" IS NOT NULL) AS "esAnulacion",
             EXISTS (SELECT 1 FROM "DESPACHOS_BODEGA" x WHERE x."ID_Despacho_Anulado" = d."ID_Despacho") AS "fueAnulado",
             d."Observaciones" AS observaciones
      FROM "DESPACHOS_BODEGA" d
      JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = p."ID_Maquina"
      LEFT JOIN "CLIENTES" c ON c."ID_Cliente" = m."ID_Cliente"
      JOIN "OPERADORES" o ON o."ID_Operador" = p."ID_Operador"
      JOIN "PRODUCTOS" pr ON pr."ID_Producto" = p."ID_Producto"
      LEFT JOIN "MAPA_MATERIA_PRIMA" mp ON mp."ID_Mapa_MP" = COALESCE(d."ID_Mapa_MP", p."ID_Mapa_MP")
      LEFT JOIN "USUARIOS_SISTEMA" u ON u."ID_Usuario" = d."ID_Usuario"
      LEFT JOIN "VISITAS" v ON v."ID_Visita" = p."ID_Grupo"
      WHERE d."Lote" IS NOT NULL ${fDesde} ${fHasta}
      ORDER BY d."Fecha_Hora", d."ID_Despacho"
      LIMIT 100000`;
    return { lineas, total: lineas.length };
  }

  /** Productos de un despacho: lo despachado (con su precio y valor) y lo que no se despachó. */
  async detalleLote(lote: number) {
    const filas = await this.prisma.despachosBodega.findMany({
      where: { lote, idDespachoAnulado: null },
      orderBy: { idDespacho: 'asc' },
      include: {
        pedido: { include: { producto: { select: { nombreProducto: true } }, mapaMp: { select: { espiralCodigo: true } } } },
        anulacion: { select: { idDespacho: true, observaciones: true } },
      },
    });
    if (!filas.length) throw new NotFoundException('Despacho no encontrado');
    return filas.map(f => ({
      idDespacho: f.idDespacho, idPedido: f.idPedido, espiral: f.pedido.mapaMp?.espiralCodigo ?? '', producto: f.pedido.producto.nombreProducto,
      cantidad: f.cantDespachada, precio: f.precioUnitario == null ? null : Number(f.precioUnitario), valor: Number(f.valor),
      observaciones: f.observaciones, anulado: !!f.anulacion, despachado: f.cantDespachada > 0,
    })).sort((a, b) => a.espiral.localeCompare(b.espiral, 'es', { numeric: true }));
  }

  /**
   * Anula un despacho: devuelve el stock a bodega y reabre lo pendiente del pedido.
   * El despacho original se conserva; se agrega una fila con la cantidad en negativo.
   */
  async anular(idDespacho: number, motivo: string, userId: number) {
    return this.prisma.$transaction(async (tx) => this.anularLinea(tx, idDespacho, motivo, userId), { timeout: 60000, maxWait: 30000 });
  }

  /**
   * Anula todas las líneas vigentes de un despacho (lote) en una sola operación: si una falla, no se anula ninguna.
   * Además elimina el pedido (la visita) del operador: no queda nada pendiente por despachar y la máquina
   * vuelve a habilitarse para que el operador registre el pedido correcto.
   * Si el pedido ya no se puede eliminar (p. ej. ya tiene recaudo o hay una visita posterior), el despacho
   * queda anulado y se avisa en la respuesta.
   */
  async anularLote(lote: number, motivo: string, userId: number) {
    const resumen = await this.prisma.$transaction(async (tx) => {
      const filas = await tx.despachosBodega.findMany({
        where: { lote, cantDespachada: { gt: 0 }, idDespachoAnulado: null }, orderBy: { idDespacho: 'asc' }, select: { idDespacho: true },
      });
      if (!filas.length) throw new NotFoundException('Despacho no encontrado o sin productos despachados');
      const yaAnuladas = await tx.despachosBodega.count({ where: { idDespachoAnulado: { in: filas.map(f => f.idDespacho) } } });
      if (yaAnuladas === filas.length) throw new BadRequestException('Este despacho ya está anulado');
      const resultados: unknown[] = [];
      for (const f of filas) {
        if (await tx.despachosBodega.findUnique({ where: { idDespachoAnulado: f.idDespacho } })) continue;
        resultados.push(await this.anularLinea(tx, f.idDespacho, motivo, userId));
      }
      const visitas = await tx.$queryRaw<{ idVisita: number }[]>`
        SELECT DISTINCT p."ID_Grupo" AS "idVisita" FROM "DESPACHOS_BODEGA" d
        JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
        WHERE d."Lote" = ${lote} AND p."ID_Grupo" IS NOT NULL`;
      return { lote, lineasAnuladas: resultados.length, visitas: visitas.map(v => v.idVisita) };
    }, { timeout: 120000, maxWait: 30000 });

    const visitasEliminadas: number[] = [];
    const avisos: string[] = [];
    for (const idVisita of resumen.visitas) {
      try {
        await this.pedidos.anularVisita(idVisita, `Despacho #${lote} anulado: ${motivo}`, userId);
        visitasEliminadas.push(idVisita);
      } catch (e: any) {
        avisos.push(`El pedido (visita #${idVisita}) no se pudo eliminar: ${e?.response?.message ?? e?.message ?? 'error'}`);
      }
    }
    return { lote, lineasAnuladas: resumen.lineasAnuladas, pedidoEliminado: avisos.length === 0 && visitasEliminadas.length > 0, visitasEliminadas, avisos };
  }

  /**
   * Corrección de un despacho mal hecho que ya se arregló con devoluciones del operador: anula el despacho
   * (el stock vuelve a bodega), revierte esas devoluciones (el stock sale de nuevo, para no contarlo dos veces)
   * y elimina el pedido. El stock final es el mismo que había con las devoluciones registradas.
   * Todo ocurre en una sola transacción: si algo falla, no se cambia nada del inventario.
   */
  async anularLoteRevirtiendoDevoluciones(lote: number, motivo: string, idsDevoluciones: number[], userId: number) {
    const ids = [...new Set(idsDevoluciones)];
    const resumen = await this.prisma.$transaction(async (tx) => {
      const filas = await tx.despachosBodega.findMany({
        where: { lote, cantDespachada: { gt: 0 }, idDespachoAnulado: null }, orderBy: { idDespacho: 'asc' },
        select: { idDespacho: true, cantDespachada: true, pedido: { select: { idProducto: true } } },
      });
      if (!filas.length) throw new NotFoundException('Despacho no encontrado o sin productos despachados');
      const yaAnuladas = await tx.despachosBodega.count({ where: { idDespachoAnulado: { in: filas.map(f => f.idDespacho) } } });
      if (yaAnuladas === filas.length) throw new BadRequestException('Este despacho ya está anulado');

      // Las devoluciones deben existir y no pueden superar, por producto, lo despachado en este lote.
      const devs = await tx.devolucionesOperador.findMany({ where: { idDevolucion: { in: ids } }, orderBy: { idDevolucion: 'asc' } });
      if (devs.length !== ids.length) throw new NotFoundException('Alguna de las devoluciones indicadas no existe o ya fue revertida');
      const despachado = new Map<number, number>();
      for (const f of filas) despachado.set(f.pedido.idProducto, (despachado.get(f.pedido.idProducto) ?? 0) + f.cantDespachada);
      const devuelto = new Map<number, number>();
      for (const d of devs) devuelto.set(d.idProducto, (devuelto.get(d.idProducto) ?? 0) + d.cantidad);
      for (const [idProducto, cant] of devuelto) {
        if (cant > (despachado.get(idProducto) ?? 0)) {
          throw new BadRequestException(`Las devoluciones del producto #${idProducto} (${cant}) superan lo despachado en este despacho (${despachado.get(idProducto) ?? 0}).`);
        }
      }

      // 1) Anular las líneas del despacho: el stock vuelve a bodega.
      let lineasAnuladas = 0;
      for (const f of filas) {
        if (await tx.despachosBodega.findUnique({ where: { idDespachoAnulado: f.idDespacho } })) continue;
        await this.anularLinea(tx, f.idDespacho, motivo, userId);
        lineasAnuladas++;
      }
      // 2) Revertir las devoluciones (después de anular, así el stock nunca queda negativo en el proceso).
      for (const d of devs) {
        await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" = ${d.idProducto} FOR UPDATE`;
        const [p] = await tx.$queryRaw<{ stock: number }[]>`SELECT "Stock_Actual" AS stock FROM "PRODUCTOS" WHERE "ID_Producto" = ${d.idProducto}`;
        if (p.stock < d.cantidad) throw new BadRequestException(`No hay stock suficiente para revertir la devolución #${d.idDevolucion}.`);
        await contextoMovimiento(tx, { usuario: userId, tipo: 'DEVOLUCION', refTipo: 'DEVOLUCION', refId: d.idDevolucion, motivo: `Devolución #${d.idDevolucion} revertida: ${motivo}` });
        await tx.productos.update({ where: { idProducto: d.idProducto }, data: { stockActual: { decrement: d.cantidad } } });
        await tx.devolucionesOperador.delete({ where: { idDevolucion: d.idDevolucion } });
      }
      const visitas = await tx.$queryRaw<{ idVisita: number }[]>`
        SELECT DISTINCT p."ID_Grupo" AS "idVisita" FROM "DESPACHOS_BODEGA" d
        JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
        WHERE d."Lote" = ${lote} AND p."ID_Grupo" IS NOT NULL`;
      return { lote, lineasAnuladas, devolucionesRevertidas: devs.length, unidadesRevertidas: devs.reduce((t, d) => t + d.cantidad, 0), visitas: visitas.map(v => v.idVisita) };
    }, { timeout: 120000, maxWait: 30000 });

    const visitasEliminadas: number[] = [];
    const avisos: string[] = [];
    for (const idVisita of resumen.visitas) {
      try {
        await this.pedidos.anularVisita(idVisita, `Despacho #${lote} anulado: ${motivo}`, userId);
        visitasEliminadas.push(idVisita);
      } catch (e: any) {
        avisos.push(`El pedido (visita #${idVisita}) no se pudo eliminar: ${e?.response?.message ?? e?.message ?? 'error'}`);
      }
    }
    const { visitas: _v, ...resto } = resumen;
    return { ...resto, pedidoEliminado: avisos.length === 0 && visitasEliminadas.length > 0, visitasEliminadas, avisos };
  }

  private async anularLinea(tx: Prisma.TransactionClient, idDespacho: number, motivo: string, userId: number) {
    {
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
          lote: original.lote,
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
    }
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
