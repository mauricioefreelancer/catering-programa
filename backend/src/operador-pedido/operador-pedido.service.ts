import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePedidoOperadorDto } from './dto/operador-pedido.dto';
import { EstadoPedido, PEDIDOS_ABIERTOS, pendientePedido, sugeridoPorEspiral } from '../common/reposicion';
import { diferenciaContador, vendidasPorEspiral } from '../common/contadores';
import { calcularConsumoCategoria, nombreCategoria, unidadCategoria } from '../common/receta-cafe';
import { evaluarTolerancia, ParametrosService } from '../admin/parametros.service';
import { baseEspirales, ultimasLecturas } from '../common/ultimas-lecturas';
import { calcularVentaTeorica, LineaVenta } from '../common/venta-teorica';
import { paginar } from '../common/paginacion';
import { rangoColombia } from '../common/fecha-colombia';
import { hoyColombia } from '../common/corte-pedidos';

@Injectable()
export class OperadorPedidoService {
  constructor(private prisma: PrismaService, private parametros: ParametrosService) {}

  async findAll(params?: { idOperador?: number; idMaquina?: number; estado?: string; fechaDesde?: string; fechaHasta?: string; skip?: string; take?: string }) {
    const where: any = {};
    if (params?.idOperador) where.idOperador = Number(params.idOperador);
    if (params?.idMaquina) where.idMaquina = Number(params.idMaquina);
    if (params?.estado) where.estado = params.estado;
    const { desde, hasta } = rangoColombia(params?.fechaDesde, params?.fechaHasta);
    if (desde || hasta) where.fechaHora = { gte: desde, lt: hasta };
    const { skip, take } = paginar(params ?? {});
    const [data, total] = await Promise.all([
      this.prisma.pedidosOperador.findMany({
        where, skip, take,
        include: {
          maquina: { include: { cliente: true } },
          operador: true,
          visita: { select: { estado: true } },
          producto: true,
          mapaMp: true,
          despachosBodega: { orderBy: { fechaHora: 'desc' } },
        },
        orderBy: [{ fechaHora: 'desc' }, { idPedido: 'desc' }],
      }),
      this.prisma.pedidosOperador.count({ where }),
    ]);
    return { data, total, skip, take };
  }

  /**
   * Anula una visita mal digitada. Solo la última visita vigente de la máquina, sin despachos
   * vigentes, sin recaudo, sin saldos digitales ni facturación NRQ ya generada. Sus pedidos quedan
   * ANULADOS, los pedidos que esa visita había reemplazado vuelven a quedar abiertos y la
   * máquina vuelve a las lecturas de la visita anterior. El registro se conserva con su motivo.
   */
  async anularVisita(idVisita: number, motivo: string, userId: number) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_user_id', ${String(userId)}, TRUE)`;
        const base = await tx.visitas.findUnique({ where: { idVisita }, select: { idMaquina: true } });
        if (!base) throw new NotFoundException('Visita no encontrada');
        // Mismo orden de bloqueos que al registrar una visita: máquina, visita y pedidos.
        await tx.$queryRaw`SELECT "ID_Maquina" FROM "MAQUINAS_Y_TIENDAS" WHERE "ID_Maquina" = ${base.idMaquina} FOR UPDATE`;
        await tx.$queryRaw`SELECT "ID_Visita" FROM "VISITAS" WHERE "ID_Visita" = ${idVisita} FOR UPDATE`;
        const visita = await tx.visitas.findUnique({
          where: { idVisita },
          include: { recaudo: { select: { idRecaudo: true } }, pedidos: { include: { despachosBodega: { select: { cantDespachada: true } } } } },
        });
        if (!visita) throw new NotFoundException('Visita no encontrada');
        if (visita.estado === 'ANULADA') throw new BadRequestException('Esta visita ya está anulada');
        if (visita.recaudo || visita.estado === 'RECAUDADA') {
          throw new BadRequestException('La visita ya tiene un recaudo de tesorería: no se puede anular.');
        }
        const ultima = await tx.visitas.findFirst({
          where: { idMaquina: visita.idMaquina, estado: { not: 'ANULADA' } },
          orderBy: [{ fechaVisita: 'desc' }, { idVisita: 'desc' }],
          select: { idVisita: true },
        });
        if (ultima && ultima.idVisita !== idVisita) {
          throw new BadRequestException(`Solo se puede anular la última visita de la máquina: la visita #${ultima.idVisita} es posterior. Anule primero esa.`);
        }
        const idsPedidos = visita.pedidos.map(p => p.idPedido).sort((a, b) => a - b);
        if (idsPedidos.length) {
          await tx.$queryRaw`SELECT "ID_Pedido" FROM "PEDIDOS_OPERADOR" WHERE "ID_Pedido" IN (${Prisma.join(idsPedidos)}) ORDER BY "ID_Pedido" FOR UPDATE`;
        }
        const conDespacho = visita.pedidos.filter(p => p.despachosBodega.reduce((t, d) => t + d.cantDespachada, 0) !== 0);
        if (conDespacho.length) {
          throw new BadRequestException(`La visita tiene ${conDespacho.length} pedido(s) con producto despachado. Anule esos despachos primero (Despachos → Historial y anulaciones).`);
        }
        if (await tx.saldosDigitales.count({ where: { idVisita } })) {
          throw new BadRequestException('La visita tiene saldos digitales asociados: elimínelos o muévalos primero.');
        }
        const facturada = await tx.lecturasNrq.count({ where: { idVisita, porcentajeCliente: { gt: 0 } } })
          ? await tx.tesoreriaFacturacionNrq.count({ where: { idMaquina: visita.idMaquina, fechaFin: { gte: visita.fechaVisita } } })
          : 0;
        if (facturada) throw new BadRequestException('La visita ya está dentro de un período con facturación NRQ generada: no se puede anular.');

        // Pedidos que esta visita había dejado como REEMPLAZADOS vuelven a estar abiertos.
        let restaurados = 0;
        for (const pedido of visita.pedidos) {
          if (pedido.idPedidoReemplazado == null) continue;
          const previo = await tx.pedidosOperador.findUnique({
            where: { idPedido: pedido.idPedidoReemplazado }, include: { despachosBodega: { select: { cantDespachada: true } } },
          });
          if (!previo || previo.estado !== EstadoPedido.REEMPLAZADO) continue;
          const despachado = previo.despachosBodega.reduce((t, d) => t + d.cantDespachada, 0);
          await tx.pedidosOperador.update({
            where: { idPedido: previo.idPedido },
            data: { estado: despachado > 0 ? EstadoPedido.PARCIAL : EstadoPedido.PENDIENTE, pendienteCongelado: null },
          });
          restaurados++;
        }
        await tx.pedidosOperador.updateMany({ where: { idGrupo: idVisita }, data: { estado: EstadoPedido.ANULADO, pendienteCongelado: null } });
        await tx.visitas.update({
          where: { idVisita },
          data: { estado: 'ANULADA', motivoAnulacion: motivo, fechaAnulacion: new Date(), idUsuarioAnula: userId },
        });
        // La máquina vuelve a las lecturas de la visita anterior.
        const anterior = await tx.visitas.findFirst({
          where: { idMaquina: visita.idMaquina, estado: { not: 'ANULADA' } },
          orderBy: [{ fechaVisita: 'desc' }, { idVisita: 'desc' }],
          select: { fechaVisita: true, nrEfectivoActual: true },
        });
        await tx.maquinasYTiendas.update({
          where: { idMaquina: visita.idMaquina },
          data: { fechaUltimaVisita: anterior?.fechaVisita ?? null, ultimoContadorNR: anterior?.nrEfectivoActual ?? null },
        });
        return { idVisita, anulada: true, pedidosAnulados: idsPedidos.length, pedidosRestaurados: restaurados };
      },
      { timeout: 60000, maxWait: 30000 },
    );
  }

  /**
   * "Eliminar pedido" desde Despachos. Si la visita no tiene nada despachado se anula completa (la máquina
   * vuelve a quedar disponible para el operador). Si ya salió parte (p. ej. un despacho anterior que quedó por
   * partes), NO se toca lo despachado: solo se cancelan las líneas que siguen pendientes sin ninguna unidad entregada.
   */
  async eliminarPedidoPendiente(idVisita: number, motivo: string, userId: number) {
    const visita = await this.prisma.visitas.findUnique({
      where: { idVisita }, include: { pedidos: { include: { despachosBodega: { select: { cantDespachada: true } } } } },
    });
    if (!visita) throw new NotFoundException('Visita no encontrada');
    if (visita.estado === 'ANULADA') throw new BadRequestException('Esta visita ya está anulada');
    const neto = (p: { despachosBodega: { cantDespachada: number }[] }) => p.despachosBodega.reduce((t, d) => t + d.cantDespachada, 0);
    if (!visita.pedidos.some(p => neto(p) !== 0)) {
      return { ...(await this.anularVisita(idVisita, motivo, userId)), parcial: false };
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_user_id', ${String(userId)}, TRUE)`;
      await tx.$queryRaw`SELECT "ID_Visita" FROM "VISITAS" WHERE "ID_Visita" = ${idVisita} FOR UPDATE`;
      const pedidos = await tx.pedidosOperador.findMany({
        where: { idGrupo: idVisita }, orderBy: { idPedido: 'asc' }, include: { despachosBodega: { select: { cantDespachada: true } } },
      });
      const aEliminar = pedidos.filter(p => p.estado === EstadoPedido.PENDIENTE && neto(p) === 0);
      if (!aEliminar.length) throw new BadRequestException('No hay líneas pendientes sin despachar en este pedido.');
      await tx.pedidosOperador.updateMany({
        where: { idPedido: { in: aEliminar.map(p => p.idPedido) } },
        data: { estado: EstadoPedido.ANULADO, pendienteCongelado: null },
      });
      const quedanAbiertos = pedidos.some(p => !aEliminar.includes(p) && (p.estado === EstadoPedido.PENDIENTE || p.estado === EstadoPedido.PARCIAL));
      if (!quedanAbiertos) await tx.visitas.updateMany({ where: { idVisita, estado: 'REGISTRADA' }, data: { estado: 'DESPACHADA' } });
      return { idVisita, parcial: true, lineasEliminadas: aEliminar.length, lineasConservadas: pedidos.length - aEliminar.length };
    }, { timeout: 60000, maxWait: 30000 });
  }

  /** Despachos de snacks que el operador aún no confirma como cargados en la máquina (con lo despachado vigente > 0). */
  private porRecibirSql(db: Prisma.TransactionClient | PrismaService, filtro: Prisma.Sql) {
    return db.$queryRaw<{ idVisita: number; idMaquina: number; serial: string; ubicacion: string | null; cliente: string | null; fechaDespacho: Date; lotes: number[]; unidades: number }[]>`
      SELECT v."ID_Visita" AS "idVisita", m."ID_Maquina" AS "idMaquina", m."Serial" AS serial, m."Ubicacion_Esp" AS ubicacion,
             c."Razon_Social" AS cliente, max(d."Fecha_Hora") AS "fechaDespacho",
             array_agg(DISTINCT d."Lote") FILTER (WHERE d."Lote" IS NOT NULL) AS lotes, sum(d."Cant_Despachada")::int AS unidades
      FROM "VISITAS" v
      JOIN "MAQUINAS_Y_TIENDAS" m ON m."ID_Maquina" = v."ID_Maquina"
      LEFT JOIN "CLIENTES" c ON c."ID_Cliente" = m."ID_Cliente"
      JOIN "PEDIDOS_OPERADOR" p ON p."ID_Grupo" = v."ID_Visita"
      JOIN "DESPACHOS_BODEGA" d ON d."ID_Pedido" = p."ID_Pedido"
      WHERE v."Estado" <> 'ANULADA' AND v."Despacho_Recibido_En" IS NULL AND m."Tipo" <> 'CAFE' ${filtro}
      GROUP BY v."ID_Visita", m."ID_Maquina", m."Serial", m."Ubicacion_Esp", c."Razon_Social"
      HAVING sum(d."Cant_Despachada") > 0
      ORDER BY max(d."Fecha_Hora")`;
  }

  /** Despachos por recibir: los del operador de la sesión; administradores (sin perfil de operador) ven todos. */
  async porRecibir(userId: number | null) {
    const operador = userId ? await this.prisma.operadores.findFirst({ where: { idUsuario: userId }, select: { idOperador: true } }) : null;
    const filtro = operador ? Prisma.sql`AND m."ID_Operador" = ${operador.idOperador}` : Prisma.empty;
    return this.porRecibirSql(this.prisma, filtro);
  }

  /**
   * El operador confirma que ya cargó la máquina con lo despachado. Hasta entonces no puede enviar un pedido nuevo
   * de esa máquina. Quien puede eliminar pedidos (Administrador / Engenitix) puede marcarlo por cualquier operador.
   */
  async confirmarRecibido(idVisita: number, userId: number, esAdmin: boolean) {
    const visita = await this.prisma.visitas.findUnique({ where: { idVisita }, include: { maquina: { select: { idOperador: true, serial: true } } } });
    if (!visita || visita.estado === 'ANULADA') throw new NotFoundException('Pedido no encontrado');
    if (visita.despachoRecibidoEn) return { idVisita, yaRecibido: true };
    if (!esAdmin) {
      const operador = await this.prisma.operadores.findFirst({ where: { idUsuario: userId }, select: { idOperador: true } });
      if (!operador || (operador.idOperador !== visita.maquina.idOperador && operador.idOperador !== visita.idOperador)) {
        throw new ForbiddenException('Este despacho no es de una de tus máquinas');
      }
    }
    const pendientes = await this.porRecibirSql(this.prisma, Prisma.sql`AND v."ID_Visita" = ${idVisita}`);
    if (!pendientes.length) throw new BadRequestException('Este pedido no tiene un despacho por recibir');
    await this.prisma.visitas.update({ where: { idVisita }, data: { despachoRecibidoEn: new Date(), idUsuarioRecibe: userId } });
    return { idVisita, recibido: true, serial: visita.maquina.serial };
  }

  /** `opts.fecha`: registro histórico (solo Administrador): el pedido queda con esa fecha, que debe ser posterior a la última visita de la máquina. */
  async create(dto: CreatePedidoOperadorDto, userId?: number | null, opts?: { fecha?: Date }) {
    const tolerancias = await this.parametros.tolerancias();
    return this.prisma.$transaction(
      async (tx) => {
    await tx.$queryRaw`SELECT "ID_Maquina" FROM "MAQUINAS_Y_TIENDAS" WHERE "ID_Maquina" = ${dto.idMaquina} FOR UPDATE`;
    const anterior = await tx.visitas.findUnique({
      where: { idEnvio: dto.idEnvio }, include: { pedidos: true },
    });
    if (anterior) {
      if (anterior.idMaquina !== dto.idMaquina || anterior.idOperador !== dto.idOperador) {
        throw new ConflictException('El identificador de envío pertenece a otra visita');
      }
      return { idGrupo: anterior.idVisita, visita: anterior, totalCreados: anterior.pedidos.length, pedidos: anterior.pedidos };
    }
    // Un pedido por máquina al día (día de Bogotá): si ya hay uno vigente hoy, no se registra otro hasta mañana.
    const { inicio: inicioHoy, fin: finHoy } = hoyColombia(opts?.fecha);
    const deHoy = await tx.visitas.findFirst({
      where: { idMaquina: dto.idMaquina, estado: { not: 'ANULADA' }, fechaVisita: { gte: inicioHoy, lt: finHoy } },
      select: { idVisita: true },
    });
    if (deHoy) {
      throw new ConflictException(`Esta máquina ya tiene un pedido registrado hoy (visita #${deHoy.idVisita}). Podrá registrar otro mañana.`);
    }
    const maquina = await tx.maquinasYTiendas.findUnique({
      where: { idMaquina: dto.idMaquina },
      include: {
        mapaMateriaPrima: { include: { producto: true } },
        mapaCafeNrq: { include: { productoTerminado: true, receta: true } },
      },
    });
    if (!maquina) throw new NotFoundException('Máquina no encontrada');
    const operador = await tx.operadores.findUnique({ where: { idOperador: dto.idOperador } });
    if (!operador) throw new NotFoundException('Operador no encontrado');
    // No se acepta un pedido nuevo mientras haya un despacho de esta máquina que el operador no ha confirmado como cargado.
    if (maquina.tipo !== 'CAFE') {
      const sinRecibir = await this.porRecibirSql(tx, Prisma.sql`AND m."ID_Maquina" = ${dto.idMaquina}`);
      if (sinRecibir.length) {
        const lotes = sinRecibir.flatMap(x => x.lotes ?? []).join(', #');
        throw new ConflictException(`Antes de enviar un pedido nuevo de la máquina ${maquina.serial}, confirma que ya cargaste el despacho${lotes ? ` #${lotes}` : ''} (opción "Despachos por recibir" de tu panel).`);
      }
    }

        // Contexto de auditoría dentro de la MISMA transacción (triggers PEDIDOS/MAQUINAS).
        const auditUid = userId ? String(userId) : '';
        await tx.$queryRaw`SELECT set_config('app.current_user_id', ${auditUid}, TRUE)`;

        // Marcar la máquina: última fecha de visita y guardar el nuevo contador NR (lectura acumulada)
        const lecturas = await ultimasLecturas(tx, dto.idMaquina);
        if (dto.ultimaVisitaId != null && dto.ultimaVisitaId !== (lecturas.visita?.idVisita ?? 0)) {
          throw new ConflictException('Ya hay otra visita registrada. Recarga las lecturas antes de confirmar.');
        }
        if (opts?.fecha && lecturas.visita && lecturas.visita.fechaVisita.getTime() >= opts.fecha.getTime()) {
          throw new BadRequestException(`La máquina ya tiene una visita posterior a esa fecha (visita #${lecturas.visita.idVisita}): no se puede registrar un pedido anterior.`);
        }
        const fechaVisita = opts?.fecha ?? new Date(Math.max(Date.now(), (lecturas.visita?.fechaVisita.getTime() ?? 0) + 1));
        const calcular = (nombre: string, anterior: bigint, actual: bigint) => {
          try {
            return diferenciaContador(anterior, actual, dto.reinicioContador === true);
          } catch (error) {
            if (error instanceof RangeError) throw new BadRequestException(`${nombre}: ${error.message}`);
            throw error;
          }
        };
        const nrActual = BigInt(dto.nrEfectivoActual);
        const ventaNr = calcular('NR efectivo', lecturas.nrEfectivo, nrActual);
        const visita = await tx.visitas.create({
          data: {
            idMaquina: dto.idMaquina, idOperador: dto.idOperador, idCliente: maquina.idCliente,
            fechaVisita, idEnvio: dto.idEnvio, idUsuarioRegistro: userId ?? null,
            nrEfectivoAnterior: lecturas.nrEfectivo, nrEfectivoActual: nrActual,
            ventaNr, reinicioContador: dto.reinicioContador ?? false, esCorteMes: dto.esCorteMes ?? false,
          },
        });
        const idGrupo = visita.idVisita;
        await tx.maquinasYTiendas.update({
          where: { idMaquina: dto.idMaquina },
          data: { fechaUltimaVisita: fechaVisita, ultimoContadorNR: nrActual },
        });

        const mapaMpById = new Map(maquina.mapaMateriaPrima.map((m) => [m.idMapaMp, m]));
        const mapaNrqById = new Map(maquina.mapaCafeNrq.map((m) => [m.idMapaNrq, m]));
        const pedidosCreados: Awaited<ReturnType<typeof tx.pedidosOperador.create>>[] = [];
        const espiralesRegistrados = new Set<number>();
        // Orden comun con bodega, incluso si la visita procesa los espirales en otro orden.
        await tx.$queryRaw`
          SELECT "ID_Pedido" FROM "PEDIDOS_OPERADOR" WHERE "ID_Maquina" = ${dto.idMaquina}
            AND "Estado" IN ('PENDIENTE', 'PARCIAL') ORDER BY "ID_Pedido" FOR UPDATE
        `;
        const precios = await tx.preciosCliente.findMany({
          where: { idCliente: maquina.idCliente ?? 0, idProducto: { in: [
            ...maquina.mapaMateriaPrima.map(m => m.idProducto), ...maquina.mapaCafeNrq.map(b => b.idProdTerm),
          ] } },
          select: { idProducto: true, precioVenta: true },
        });
        const precioPorProducto = new Map(precios.map(p => [p.idProducto, p.precioVenta]));
        const pedidosAnteriores = await baseEspirales(tx, lecturas.visita?.idVisita, fechaVisita);
        const anteriorPorEspiral = new Map(pedidosAnteriores.map(p => [p.idMapaMp, p]));
        const detalleControles: Prisma.InputJsonObject[] = [];
        const lineasVenta: LineaVenta[] = [];
        const crearPedido = async (data: Pick<Prisma.PedidosOperadorUncheckedCreateInput,
          'idProducto' | 'fisicoDigitado' | 'cantSugerida' | 'nrActualMedido' | 'nrqActualLectura'> & { idMapaMp: number }) => {
          if (espiralesRegistrados.has(data.idMapaMp)) throw new BadRequestException(`Espiral repetido: ${data.idMapaMp}`);
          espiralesRegistrados.add(data.idMapaMp);
          const anteriores = await tx.pedidosOperador.findMany({
            where: { idMaquina: dto.idMaquina, idMapaMp: data.idMapaMp, estado: { in: PEDIDOS_ABIERTOS } },
            include: { despachosBodega: { select: { cantDespachada: true } } },
            orderBy: [{ fechaHora: 'desc' }, { idPedido: 'desc' }],
          });
          let fechaFaltante: Date | null = null;
          let idPedidoReemplazado: number | null = null;
          for (const anterior of anteriores) {
            const despachado = anterior.despachosBodega.reduce((total, d) => total + d.cantDespachada, 0);
            const pendiente = pendientePedido(anterior.cantSugerida, despachado);
            if (anterior.idProducto === data.idProducto && pendiente > 0) {
              const origen = anterior.fechaFaltanteOriginal ?? anterior.fechaHora;
              if (!fechaFaltante || origen < fechaFaltante) fechaFaltante = origen;
            }
            idPedidoReemplazado ??= anterior.idPedido;
            await tx.pedidosOperador.update({
              where: { idPedido: anterior.idPedido },
              data: { estado: EstadoPedido.REEMPLAZADO, pendienteCongelado: pendiente },
            });
          }
          const pedido = await tx.pedidosOperador.create({
            data: {
              ...data, idGrupo, idMaquina: dto.idMaquina, idOperador: dto.idOperador, fechaHora: fechaVisita,
              estado: data.cantSugerida ? EstadoPedido.PENDIENTE : EstadoPedido.APROBADO,
              idPedidoReemplazado,
              fechaFaltanteOriginal: data.cantSugerida ? fechaFaltante ?? fechaVisita : null,
            },
          });
          pedidosCreados.push(pedido);
        };

        for (const item of dto.items) {
          const candidatos = maquina.mapaMateriaPrima.filter(m => m.idProducto === item.idProducto);
          const mapa = item.idMapaMP != null
            ? mapaMpById.get(item.idMapaMP)
            : candidatos.length === 1 ? candidatos[0] : null;
          if (!mapa || mapa.idProducto !== item.idProducto) {
            throw new BadRequestException(`Indica un espiral válido para el producto ${item.idProducto}`);
          }
          let cantSugerida: number;
          try {
            cantSugerida = sugeridoPorEspiral(mapa.capacidadMax, item.fisicoDigitado);
          } catch (error) {
            if (error instanceof RangeError) throw new BadRequestException(error.message);
            throw error;
          }
          await crearPedido({
              idProducto: item.idProducto,
              idMapaMp: mapa.idMapaMp,
              fisicoDigitado: item.fisicoDigitado,
              cantSugerida,
              nrActualMedido: nrActual,
          });
          if (mapa.producto.tipoProducto !== 'ESTANDAR') continue;
          const anterior = anteriorPorEspiral.get(mapa.idMapaMp);
          const comparable = anterior?.idProducto === item.idProducto;
          const precio = precioPorProducto.get(item.idProducto);
          const vendidas = comparable
            ? vendidasPorEspiral(anterior.fisicoDigitado, anterior.despachado, item.fisicoDigitado)
            : null;
          lineasVenta.push({ unidades: vendidas, precio: precio ?? null, porcentajeCliente: mapa.porcentajeCliente });
          detalleControles.push({ idMapaMp: mapa.idMapaMp, espiral: mapa.espiralCodigo,
            idProducto: item.idProducto, fisico: item.fisicoDigitado, vendidas,
            precio: precio?.toString() ?? null, porcentajeCliente: mapa.porcentajeCliente.toString() });
        }

        const tolvas = maquina.mapaMateriaPrima.filter(m => m.producto.tipoProducto === 'MATERIA_PRIMA');
        if (mapaNrqById.size && tolvas.some(t => !espiralesRegistrados.has(t.idMapaMp))) {
          throw new BadRequestException('Registra el físico de todas las tolvas configuradas');
        }
        const anteriorNrq = new Map(lecturas.botones.map(b => [b.idMapaNrq, b.lectura]));
        const nrqEntradas = dto.nrqLecturas?.map(b => ({ idMapaNRQ: b.idMapaNRQ, idMapaMP: b.idMapaMP, lectura: BigInt(b.lecturaActual) })) ?? [];
        const exigeEspirales = maquina.tipoNegociacion === 'ESPECIAL'
          && (maquina.lecturaNrqEspiral === 'CADA_VISITA' || dto.esCorteMes === true);
        const previosEspiral = new Map(lecturas.nrqEspirales.map(l => [l.idMapaMp, l]));
        const nrqPorEspiral = new Map<number, bigint | null>();
        const botonesProcesados = new Set<number>();
        const unidadesCafe = new Map<number, bigint>();
        const unidadesPorBoton = new Map<number, bigint>();

        for (const nrqItem of nrqEntradas) {
          if ((nrqItem.idMapaNRQ == null) === (nrqItem.idMapaMP == null)) {
            throw new BadRequestException('Cada lectura NRQ debe indicar exactamente un botón o un espiral');
          }
          if (nrqItem.idMapaMP != null) {
            if (!exigeEspirales) {
              throw new BadRequestException('La visita no admite NRQ por espiral con la negociación y frecuencia configuradas');
            }
            const mapa = mapaMpById.get(nrqItem.idMapaMP);
            if (!mapa || mapa.producto.tipoProducto !== 'ESTANDAR' || !espiralesRegistrados.has(mapa.idMapaMp)) {
              throw new BadRequestException('Registra el físico del espiral estándar de la máquina antes de enviar su lectura NRQ');
            }
            if (nrqPorEspiral.has(mapa.idMapaMp)) throw new BadRequestException('Hay una lectura NRQ por espiral repetida');
            const previo = previosEspiral.get(mapa.idMapaMp);
            const anterior = previo?.lectura ?? mapa.lecturaInicial;
            const unidades = calcular(`Espiral ${mapa.espiralCodigo}`, anterior, nrqItem.lectura);
            const precio = precioPorProducto.get(mapa.idProducto);
            nrqPorEspiral.set(mapa.idMapaMp,
              previo?.idVisita != null && previo.idVisita === lecturas.visita?.idVisita &&
              previo.idProductoAnterior === mapa.idProducto ? unidades : null);
            await tx.lecturasNrq.create({ data: {
              idVisita: idGrupo, idMapaMp: mapa.idMapaMp, idProdTerm: mapa.idProducto, opcionBoton: mapa.espiralCodigo,
              lecturaAnterior: anterior, lecturaActual: nrqItem.lectura, unidades, precioUnitario: precio,
              subtotal: precio?.mul(unidades.toString()), porcentajeCliente: mapa.porcentajeCliente,
            } });
            continue;
          }
          const nrq = mapaNrqById.get(nrqItem.idMapaNRQ!);
          if (!nrq || nrq.idMaquina !== dto.idMaquina) {
            throw new BadRequestException(`Mapa NRQ ${nrqItem.idMapaNRQ} no pertenece a la máquina`);
          }
          if (botonesProcesados.has(nrq.idMapaNrq)) throw new BadRequestException('Hay una lectura NRQ repetida');
          botonesProcesados.add(nrq.idMapaNrq);
          const anterior = anteriorNrq.get(nrq.idMapaNrq) ?? nrq.lecturaInicial;
          const unidades = calcular(`Botón ${nrq.opcionBoton}`, anterior, nrqItem.lectura);
          const idProdTerm = nrq.idProdTerm;
          unidadesCafe.set(idProdTerm, (unidadesCafe.get(idProdTerm) ?? 0n) + unidades);
          unidadesPorBoton.set(nrq.idMapaNrq, unidades);
          const precio = precioPorProducto.get(idProdTerm);
          lineasVenta.push({ unidades, precio: precio ?? null, porcentajeCliente: nrq.porcentajeCliente });
          detalleControles.push({ idMapaNrq: nrq.idMapaNrq, boton: nrq.opcionBoton,
            idProducto: idProdTerm, vendidas: unidades.toString(),
            precio: precio?.toString() ?? null, porcentajeCliente: nrq.porcentajeCliente.toString() });
          await tx.lecturasNrq.create({ data: {
            idVisita: idGrupo, idMapaNrq: nrq.idMapaNrq, idProdTerm, opcionBoton: nrq.opcionBoton,
            lecturaAnterior: anterior, lecturaActual: nrqItem.lectura, unidades,
            precioUnitario: precio, subtotal: precio?.mul(unidades.toString()), porcentajeCliente: nrq.porcentajeCliente,
          } });
        }

        if (botonesProcesados.size !== mapaNrqById.size) {
          throw new BadRequestException('Registra la lectura de cada botón configurado');
        }
        if (exigeEspirales && nrqPorEspiral.size !== previosEspiral.size) {
          throw new BadRequestException('Registra el NRQ de cada espiral estándar configurado');
        }
const controlesMP: Prisma.InputJsonObject[] = [];
        let diferenciaMpValor: Prisma.Decimal | null = null;
        if (mapaNrqById.size) {
          // Control por categoría de insumo: teórico con la receta de cada botón (la dosis
          // usada queda guardada en la visita) contra lo consumido de las tolvas.
          const nrqCompleto = botonesProcesados.size === mapaNrqById.size;
          const fisicosActuales = new Map(pedidosCreados.map(p => [p.idMapaMp, p.fisicoDigitado]));
          const categorias = new Set<string>([
            ...tolvas.map(t => t.producto.categoriaInsumo).filter((c): c is string => !!c),
            ...maquina.mapaCafeNrq.flatMap(b => b.receta.map(r => r.categoriaInsumo)),
          ]);
          let total = new Prisma.Decimal(0);
          let completo = categorias.size > 0 && nrqCompleto;
          for (const categoria of [...categorias].sort()) {
            const tolvasCategoria = tolvas.filter(t => t.producto.categoriaInsumo === categoria).map(t => {
              const anterior = anteriorPorEspiral.get(t.idMapaMp);
              const mismo = anterior?.idProducto === t.idProducto;
              return {
                idMapaMp: t.idMapaMp, idProducto: t.idProducto, producto: t.producto.nombreProducto,
                fisicoAnterior: mismo ? anterior!.fisicoDigitado : null, despachado: mismo ? anterior!.despachado : 0,
                fisicoActual: fisicosActuales.get(t.idMapaMp)!, equivalencia: t.producto.equivalencia, costoBase: t.producto.costoBase,
              };
            });
            const dosis = maquina.mapaCafeNrq.flatMap(b => b.receta.filter(r => r.categoriaInsumo === categoria).map(r => ({
              idMapaNrq: b.idMapaNrq, boton: b.opcionBoton,
              unidades: nrqCompleto ? unidadesPorBoton.get(b.idMapaNrq) ?? null : null, cantidadDosis: r.cantidadDosis,
            })));
            const control = calcularConsumoCategoria(dosis, tolvasCategoria);
            if (control.valorDiferencia == null) completo = false;
            else total = total.plus(control.valorDiferencia);
            controlesMP.push({
              categoria, nombre: nombreCategoria(categoria), unidad: unidadCategoria(categoria),
              dosis: dosis.map(d => ({ idMapaNrq: d.idMapaNrq, boton: d.boton, unidades: d.unidades?.toString() ?? null,
                dosis: d.cantidadDosis.toString() })),
              tolvas: tolvasCategoria.map(t => ({ ...t, equivalencia: t.equivalencia.toString(), costoBase: t.costoBase.toString() })),
              costoUnitario: control.costoUnitario?.toString() ?? null,
              consumoTeorico: control.consumoTeorico?.toString() ?? null, consumoReal: control.consumoReal?.toString() ?? null,
              diferencia: control.diferencia?.toString() ?? null, valorDiferencia: control.valorDiferencia?.toString() ?? null,
              inconsistencia: control.inconsistencia,
            });
          }
          if (completo) diferenciaMpValor = total.toDecimalPlaces(2);
        }

        // Persistir los totales de la visita (VENTAS_POR_VISITA) para que queden como
        // histórico inmutable. El total despachado = Σ cantidad sugerida x precio del
        // cliente; un producto sin precio para el cliente no se estima con el costo: suma 0
        // y queda marcado. El total vendido = diferencia NR acumulada.
        const idClienteVisita = maquina.idCliente ?? null;
        const productosIds = [...new Set(pedidosCreados.map((p) => p.idProducto))];
        const preciosClienteMap = new Map<number, number>();
        if (idClienteVisita != null && productosIds.length) {
          const pc = await tx.preciosCliente.findMany({ where: { idCliente: idClienteVisita, idProducto: { in: productosIds } } });
          for (const item of pc) preciosClienteMap.set(item.idProducto, Number(item.precioVenta));
        }
        let totalDespachadoVisita = 0;
        let unidadesSugeridasVisita = 0;
        const detalleVisita: any[] = [];
        for (const p of pedidosCreados) {
          const precioCliente = preciosClienteMap.get(p.idProducto);
          const precio = precioCliente ?? 0;
          const cantidad = Number(p.cantSugerida) || 0;
          totalDespachadoVisita += cantidad * precio;
          unidadesSugeridasVisita += cantidad;
          detalleVisita.push({ idProducto: p.idProducto, cantidad, precio, sinPrecio: precioCliente === undefined, subtotal: cantidad * precio });
        }
        for (const mapa of maquina.mapaMateriaPrima) {
          if (mapa.producto.tipoProducto !== 'ESTANDAR' || espiralesRegistrados.has(mapa.idMapaMp)) continue;
          lineasVenta.push({ unidades: null, precio: precioPorProducto.get(mapa.idProducto) ?? null, porcentajeCliente: mapa.porcentajeCliente });
          detalleControles.push({ idMapaMp: mapa.idMapaMp, espiral: mapa.espiralCodigo, idProducto: mapa.idProducto,
            porcentajeCliente: mapa.porcentajeCliente.toString() });
        }
        for (const boton of maquina.mapaCafeNrq) {
          if (botonesProcesados.has(boton.idMapaNrq)) continue;
          lineasVenta.push({ unidades: null, precio: precioPorProducto.get(boton.idProdTerm) ?? null, porcentajeCliente: boton.porcentajeCliente });
          detalleControles.push({ idMapaNrq: boton.idMapaNrq, boton: boton.opcionBoton, idProducto: boton.idProdTerm,
            porcentajeCliente: boton.porcentajeCliente.toString() });
        }
        const { ventaTeorica, valorFacturarCliente, diferenciaVenta, controles } = calcularVentaTeorica(ventaNr, lineasVenta);
        const diferenciasEspiral = detalleControles.map(c => {
          const lectura = typeof c.idMapaMp === 'number' ? nrqPorEspiral.get(c.idMapaMp) : null;
          return lectura == null || typeof c.vendidas !== 'number' ? null : lectura - BigInt(c.vendidas);
        });
        const comparablesEspiral = diferenciasEspiral.filter((d): d is bigint => d != null);
        const diferenciaUnidades = comparablesEspiral.length && comparablesEspiral.length === nrqPorEspiral.size
          ? comparablesEspiral.reduce((total, d) => total + d, 0n) : null;

        await tx.ventasPorVisita.upsert({
          where: { idGrupo: idGrupo ?? 0 },
          create: {
            idGrupo,
            idMaquina: dto.idMaquina,
            idCliente: idClienteVisita,
            idOperador: dto.idOperador,
            fechaVisita,
            nrAnterior: lecturas.nrEfectivo,
            nrActual,
            totalVendido: new Prisma.Decimal(ventaNr.toString()),
            totalDespachado: new Prisma.Decimal(totalDespachadoVisita),
            totalVendidoProductos: ventaTeorica,
            ventaTeoricaProductos: detalleControles.length ? ventaTeorica : null,
            diferenciaVenta,
            diferenciaUnidades,
            diferenciaMpValor,
            toleranciaAplicada: tolerancias.venta,
            toleranciaMpAplicada: tolerancias.mp,
            alertaDiferencia: evaluarTolerancia(diferenciaVenta?.toDecimalPlaces(2) ?? null, tolerancias.venta),
            alertaMp: evaluarTolerancia(diferenciaMpValor, tolerancias.mp),
            valorFacturarCliente: detalleControles.length ? valorFacturarCliente : null,
            unidadesSugeridas: unidadesSugeridasVisita,
            detalle: { reposicion: detalleVisita, controlesMP, controles: detalleControles.map((linea, i) => ({
              ...linea, inconsistencia: controles[i].inconsistencia, subtotal: controles[i].subtotal?.toString() ?? null,
              cobrado: controles[i].cobrado?.toString() ?? null, facturable: controles[i].facturable?.toString() ?? null,
              diferenciaUnidades: diferenciasEspiral[i]?.toString() ?? null,
            })) },
            firmaOrigen: 'CONTADORES',
            firmaUsuario: userId ?? null,
          },
          update: {},
        });

        return {
          idGrupo,
          visita,
          totalCreados: pedidosCreados.length,
          pedidos: pedidosCreados,
          lecturasNrqProcesadas: botonesProcesados.size + nrqPorEspiral.size,
        };
      },
      { timeout: 60000, maxWait: 30000 },
    );
  }
}
