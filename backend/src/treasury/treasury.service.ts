import { paginar } from '../common/paginacion';
import { Injectable, NotFoundException, MethodNotAllowedException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEfectivoNrDto, CompletarEfectivoNrDto, CreateSaldoDigitalDto, UpdateSaldoDigitalDto, QueryFacturacionNrqDto } from './dto/treasury.dto';
import { Prisma } from '@prisma/client';
import { mesColombia, rangoColombia } from '../common/fecha-colombia';
import { agruparFacturacionCliente } from '../common/facturacion-cliente';
import {
  claveFactura, inicioDiaColombia, inicioFacturable, lecturasNoFacturadas, periodoFacturacion, sumarDias, ultimasFechasFacturadas,
} from '../common/periodo-facturacion';

const conAlerta = (query: any): Prisma.VisitasWhereInput => query?.soloConAlerta === 'true' || query?.soloConAlerta === true
  ? { ventas: { is: { OR: [{ alertaDiferencia: true }, { alertaMp: true }] } } } : {};

@Injectable()
export class TreasuryService {
  constructor(private prisma: PrismaService) {}

  async createEfectivoNr(dto: CreateEfectivoNrDto, userId: number) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "ID_Visita" FROM "VISITAS" WHERE "ID_Visita" = ${dto.idGrupo} FOR UPDATE`;
    const visita = await tx.visitas.findUnique({ where: { idVisita: dto.idGrupo }, include: { recaudo: true } });
    if (!visita) throw new NotFoundException('Visita no encontrada');
    if (visita.recaudo) throw new BadRequestException(`La visita ${dto.idGrupo} ya tiene un recaudo (#${visita.recaudo.idRecaudo})`);
    if (visita.idMaquina !== dto.idMaquina || visita.idOperador !== dto.idOperador ||
        visita.estado === 'ANULADA' || visita.nrEfectivoActual == null || visita.ventaNr == null) {
      throw new BadRequestException('La visita no coincide con la máquina y el operador o no tiene una venta válida');
    }
    const totalVendido = new Prisma.Decimal(visita.ventaNr.toString());
    const veos = Number(dto.veosRecog ?? 0);
    const datafono = Number(dto.datafonoRecog ?? 0);
    const cupos = Number(dto.cuposRecog ?? 0);
    const nequi = dto.nequiRecog ?? 0;
    const mediosNoEfectivo = new Prisma.Decimal(veos).plus(datafono).plus(cupos).plus(nequi);
    // Si lo cobrado por medios electrónicos supera lo vendido, el efectivo esperado queda en 0 pero se avisa.
    const efectivoEsperado = Prisma.Decimal.max(0, totalVendido.minus(mediosNoEfectivo));
    const advertencias: string[] = [];
    if (mediosNoEfectivo.gt(totalVendido)) {
      advertencias.push(`Los pagos por medios electrónicos ($${mediosNoEfectivo.toString()}) superan lo vendido según el contador ($${totalVendido.toString()}): revise las lecturas y los valores digitados.`);
    }
    // Si se digitó el efectivo que trae el operador, el recaudo queda cerrado;
    // de lo contrario queda PENDIENTE hasta completarse.
    const tieneEfectivo = dto.efectivoRecog !== undefined && dto.efectivoRecog !== null;
    const efectivoRecog = tieneEfectivo ? Number(dto.efectivoRecog) : 0;

    // El efectivo recogido se desglosa en BILLETES y MONEDAS (el operador entrega por
    // separado). Su suma debe coincidir con el efectivo total recogido.
    const tieneSplit =
      (dto.efectivoBilletes !== undefined && dto.efectivoBilletes !== null) ||
      (dto.efectivoMonedas !== undefined && dto.efectivoMonedas !== null);
    let efectivoBilletes = 0;
    let efectivoMonedas = 0;
    if (tieneSplit) {
      efectivoBilletes = Number(dto.efectivoBilletes ?? 0);
      efectivoMonedas = Number(dto.efectivoMonedas ?? 0);
      const sumaSplit = efectivoBilletes + efectivoMonedas;
      if (tieneEfectivo && Math.abs(sumaSplit - efectivoRecog) > 0.001) {
        throw new BadRequestException(
          `La suma de Billetes + Monedas (${sumaSplit.toFixed(2)}) debe coincidir con el Efectivo Recogido (${efectivoRecog.toFixed(2)})`,
        );
      }
    } else if (tieneEfectivo) {
      // Recaudos existentes / compatibilidad: si solo se conoce el efectivo total, se asume en billetes.
      efectivoBilletes = efectivoRecog;
    }
    const estado = tieneEfectivo ? 'CERRADO' : 'PENDIENTE';
    const diferenciaRec = new Prisma.Decimal(efectivoRecog).minus(efectivoEsperado);

    const recaudo = await tx.tesoreriaEfectivoNr.create({
      data: {
        idGrupo: dto.idGrupo ?? null,
        idMaquina: dto.idMaquina,
        idOperador: dto.idOperador,
        idUsuario: userId,
        fechaHora: dto.fechaHora ? new Date(dto.fechaHora) : new Date(),
        nrAnterior: visita.nrEfectivoAnterior ?? 0n,
        nrActual: visita.nrEfectivoActual,
        diferenciaNr: visita.ventaNr,
        efectivoTeorico: totalVendido,
        totalVendido,
        veosRecog: new Prisma.Decimal(veos),
        datafonoRecog: new Prisma.Decimal(datafono),
        nequiRecog: new Prisma.Decimal(nequi),
        cuposRecog: new Prisma.Decimal(cupos),
        mediosNoEfectivo: new Prisma.Decimal(mediosNoEfectivo),
        efectivoEsperado: new Prisma.Decimal(efectivoEsperado),
        efectivoRecog: new Prisma.Decimal(efectivoRecog),
        efectivoBilletes: new Prisma.Decimal(efectivoBilletes),
        efectivoMonedas: new Prisma.Decimal(efectivoMonedas),
        diferenciaRec: new Prisma.Decimal(diferenciaRec),
        estado,
      },
    });
    if (estado === 'CERRADO') {
      await tx.visitas.update({ where: { idVisita: visita.idVisita }, data: { estado: 'RECAUDADA' } });
    }
    return { ...recaudo, advertencias };
    });
  }

  // Lista las visitas/pedidos (grupos) del operador con su NR, para cerrar el recaudo por visita
  async listarVisitasRecaudo(query: any) {
    const idOperador = query?.idOperador ? Number(query.idOperador) : undefined;
    const idMaquina = query?.idMaquina ? Number(query.idMaquina) : undefined;
    const soloPendientes = query?.soloPendientes === 'true' || query?.soloPendientes === true;

    const pagina = Number(query?.pagina ?? 1);
    const limite = Number(query?.limite ?? 25);
    if (!Number.isSafeInteger(pagina) || pagina < 1 || pagina > 100000 ||
        !Number.isInteger(limite) || limite < 1 || limite > 100) {
      throw new BadRequestException('Paginación inválida');
    }
    const { desde, hasta } = rangoColombia(query?.fechaInicio, query?.fechaFin);
    const where: Prisma.VisitasWhereInput = {
      idOperador, idMaquina, estado: { not: 'ANULADA' }, ventaNr: { not: null },
      fechaVisita: { gte: desde, lt: hasta },
      ...conAlerta(query),
      ...(soloPendientes ? { OR: [{ recaudo: null }, { recaudo: { estado: 'PENDIENTE' } }] } : {}),
    };
    const [total, cabeceras] = await this.prisma.$transaction([
      this.prisma.visitas.count({ where }),
      this.prisma.visitas.findMany({
        where, include: { recaudo: true, ventas: { select: { alertaDiferencia: true, alertaMp: true } } }, orderBy: [{ fechaVisita: 'desc' }, { idVisita: 'desc' }],
        skip: (pagina - 1) * limite, take: limite,
      }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const visitas = cabeceras.map(v => ({
      ...v, idGrupo: v.idVisita, nrActual: Number(v.nrEfectivoActual ?? 0n),
      nrAnterior: Number(v.nrEfectivoAnterior ?? 0n),
    }));

    // 5) Adjuntar máquina y operador
    const idsMaq = [...new Set(visitas.map((v) => v.idMaquina))];
    const idsOp = [...new Set(visitas.map((v) => v.idOperador))];
    const [maqs, ops] = await Promise.all([
      this.prisma.maquinasYTiendas.findMany({ where: { idMaquina: { in: idsMaq } }, select: { idMaquina: true, serial: true, ubicacionEsp: true, mediosPago: true, tarifaPromedioOverride: true, idCliente: true } }),
      this.prisma.operadores.findMany({ where: { idOperador: { in: idsOp } }, select: { idOperador: true, nombreCompleto: true, zonaAsignada: true } }),
    ]);
    const maqMap = new Map(maqs.map((m) => [m.idMaquina, m]));
    const opMap = new Map(ops.map((o) => [o.idOperador, o]));

    // 6) Total Despachado por visita (= Σ cantidad sugerida de cada producto de la
    // visita x precio de venta asignado al cliente). Si el cliente no tiene precio
    // configurado para el producto no se estima con el costo: ese producto suma 0.
    const visitasIds = visitas.map((v) => v.idGrupo);
    const pedidosVisita = visitasIds.length
      ? await this.prisma.pedidosOperador.findMany({
          where: { idGrupo: { in: visitasIds } },
          select: { idGrupo: true, idProducto: true, cantSugerida: true },
        })
      : [];
    // Cliente al que pertenece cada máquina de las visitas
    const clientesDeVisita = new Map<number, number | null>();
    for (const v of visitas) clientesDeVisita.set(v.idGrupo, v.idCliente);
    // Precios por (cliente, producto) que abarquen todos los clientes/productos de las visitas
    const productosVisita = [...new Set(pedidosVisita.map((p) => p.idProducto))];
    const clientesVisita = [...new Set([...clientesDeVisita.values()].filter((c): c is number => c != null))];
    const preciosPorClienteProducto = new Map<string, number>();
    if (productosVisita.length && clientesVisita.length) {
      const precios = await this.prisma.preciosCliente.findMany({
        where: { idProducto: { in: productosVisita }, idCliente: { in: clientesVisita } },
        select: { idCliente: true, idProducto: true, precioVenta: true },
      });
      for (const pr of precios) preciosPorClienteProducto.set(`${pr.idCliente}_${pr.idProducto}`, Number(pr.precioVenta));
    }
    // Acumula el total despachado por idGrupo
    const totalDespachadoPorVisita = new Map<number, number>();
    for (const p of pedidosVisita) {
      if (p.idGrupo == null) continue;
      const idCliente = clientesDeVisita.get(p.idGrupo) ?? null;
      const precio = (idCliente != null ? preciosPorClienteProducto.get(`${idCliente}_${p.idProducto}`) : undefined) ?? 0;
      const cantidad = Number(p.cantSugerida) || 0;
      totalDespachadoPorVisita.set(p.idGrupo, (totalDespachadoPorVisita.get(p.idGrupo) ?? 0) + cantidad * precio);
    }

    // La tarifa queda obsoleta: el NR ya es venta en dinero acumulada.
    // (Se mantiene la consulta de máquinas sin tarifa para no romper la respuesta.)

    const lista = visitas
      .map((v) => {
        const recaudo = v.recaudo;
        const diferenciaNR = Number(v.ventaNr);
        const est = { ...recaudo, mediosPago: maqMap.get(v.idMaquina)?.mediosPago ?? null };
        return {
          idGrupo: v.idGrupo,
          idMaquina: v.idMaquina,
          idOperador: v.idOperador,
          fechaVisita: v.fechaVisita,
          nrAnterior: v.nrAnterior,
          nrActual: v.nrActual,
          diferenciaNR,
          totalVendido: diferenciaNR, // NR acumulado de valor en $: la diferencia ya es venta en dinero
          totalDespachado: totalDespachadoPorVisita.get(v.idGrupo) ?? 0,
          maquina: maqMap.get(v.idMaquina) ?? null,
          operador: opMap.get(v.idOperador) ?? null,
          estado: est?.estado ?? 'PENDIENTE',
          estadoVisita: v.estado,
          alerta: v.ventas?.alertaDiferencia === true || v.ventas?.alertaMp === true,
          idRecaudo: est?.idRecaudo ?? null,
          recaudoGuardado: est?.idRecaudo
            ? {
                idRecaudo: est.idRecaudo,
                estado: est.estado,
                efectivoEsperado: Number(est.efectivoEsperado || 0),
                efectivoRecog: Number(est.efectivoRecog || 0),
                efectivoBilletes: Number(est.efectivoBilletes || 0),
                efectivoMonedas: Number(est.efectivoMonedas || 0),
                veosRecog: Number(est.veosRecog || 0),
                datafonoRecog: Number(est.datafonoRecog || 0),
                nequiRecog: Number(est.nequiRecog || 0),
                cuposRecog: Number(est.cuposRecog || 0),
              }
            : null,
        };
      });

    return { total, pagina, limite, visitas: lista };
  }

  // "Vendido por Visita": mapea las ventas de cada máquina en cada visita del operador,
  // mostrando el total despachado (= Σ cantidad sugerida x precio del cliente) junto al
  // total vendido (diferencia NR). FiltrA por fecha, máquina y/o cliente.
  async vendidoPorVisita(query: any) {
    const { desde, hasta } = rangoColombia(query?.fechaInicio, query?.fechaFin);
    const idMaquina = query?.idMaquina ? Number(query.idMaquina) : undefined;
    const idCliente = query?.idCliente ? Number(query.idCliente) : undefined;

    // La cabecera existe incluso cuando la visita no genera reposición.
    const cabeceras = await this.prisma.visitas.findMany({
      where: {
        idMaquina,
        idCliente,
        nrEfectivoActual: { not: null },
        estado: { not: 'ANULADA' },
        fechaVisita: { gte: desde, lt: hasta },
        ...conAlerta(query),
      },
      orderBy: [{ fechaVisita: 'asc' }, { idVisita: 'asc' }],
    });
    const visitasFiltradas = cabeceras.map(v => ({
      idGrupo: v.idVisita, idMaquina: v.idMaquina, idOperador: v.idOperador,
      idCliente: v.idCliente, fechaVisita: v.fechaVisita, estadoVisita: v.estado,
      nrActual: Number(v.nrEfectivoActual ?? 0n), nrAnterior: Number(v.nrEfectivoAnterior ?? 0n),
      ventaNr: Number(v.ventaNr ?? 0n),
    }));

    const idsMaq = [...new Set(visitasFiltradas.map((v) => v.idMaquina))];
    const idsOp = [...new Set(visitasFiltradas.map((v) => v.idOperador))];
    const [maqs, ops] = await Promise.all([
      this.prisma.maquinasYTiendas.findMany({ where: { idMaquina: { in: idsMaq } }, select: { idMaquina: true, serial: true, ubicacionEsp: true, idCliente: true } }),
      this.prisma.operadores.findMany({ where: { idOperador: { in: idsOp } }, select: { idOperador: true, nombreCompleto: true, zonaAsignada: true } }),
    ]);
    const maqMap = new Map(maqs.map((m) => [m.idMaquina, m]));
    const opMap = new Map(ops.map((o) => [o.idOperador, o]));

    const visitasIds = visitasFiltradas.map((v) => v.idGrupo);

    // 6) Detalle de productos por visita + precios + costo base para el total despachado.
    // El "total despachado" del informe se calcula con lo EFECTIVAMENTE despachado desde
    // DESPACHOS_BODEGA (no el faltante teórico), porque bodega puede no tener suficiente
    // stock para todas las máquinas. Así cuadra con lo que bodega realmente envió.
    const pedidosVisita = visitasIds.length
      ? await this.prisma.pedidosOperador.findMany({
          where: { idGrupo: { in: visitasIds } },
          select: {
            idGrupo: true,
            idProducto: true,
            cantSugerida: true,
            estado: true,
            despachosBodega: { select: { cantDespachada: true } },
          },
        })
      : [];
    const totalDespachadoPorVisita = new Map<number, number>();
    const totalSugeridoPorVisita = new Map<number, number>();
    const totalPendientePorVisita = new Map<number, number>();
    const totalVendidoProductosPorVisita = new Map<number, number>();
    const totalCantidadPorVisita = new Map<number, number>();
    const pendientePorProductoVisita = new Map<number, Map<number, number>>();
    const despachadoPorProductoVisita = new Map<number, Map<number, number>>();
    const vendidoPorProductoVisita = new Map<number, Record<number, number>>();
    const clientesDeVisita = new Map<number, number | null>();
    for (const v of visitasFiltradas) clientesDeVisita.set(v.idGrupo, v.idCliente);

    const productosVisita = [...new Set(pedidosVisita.map((p) => p.idProducto))];
    const clientesVisita = [...new Set([...clientesDeVisita.values()].filter((c): c is number => c != null))];
    const preciosPorClienteProducto = new Map<string, number>();
    if (productosVisita.length && clientesVisita.length) {
      const precios = await this.prisma.preciosCliente.findMany({
        where: { idProducto: { in: productosVisita }, idCliente: { in: clientesVisita } },
        select: { idCliente: true, idProducto: true, precioVenta: true },
      });
      for (const pr of precios) preciosPorClienteProducto.set(`${pr.idCliente}_${pr.idProducto}`, Number(pr.precioVenta));
    }
    // Un producto sin precio para el cliente NO se estima con su costo: suma 0 y se avisa.
    const sinPrecioPorVisita = new Map<number, Set<number>>();
    const precioDelCliente = (idCliente: number | null, idProducto: number) =>
      idCliente != null ? preciosPorClienteProducto.get(`${idCliente}_${idProducto}`) : undefined;
    for (const p of pedidosVisita) {
      if (p.idGrupo == null) continue;
      const idClienteActual = clientesDeVisita.get(p.idGrupo) ?? null;
      const precioCliente = precioDelCliente(idClienteActual, p.idProducto);
      if (precioCliente === undefined) {
        const faltan = sinPrecioPorVisita.get(p.idGrupo) ?? new Set<number>();
        faltan.add(p.idProducto);
        sinPrecioPorVisita.set(p.idGrupo, faltan);
      }
      const precio = precioCliente ?? 0;
      const sugerido = Number(p.cantSugerida) || 0;
      const despachadoReal = p.despachosBodega.reduce((acc: number, d) => acc + d.cantDespachada, 0);
      const pendiente = p.estado === 'PENDIENTE' || p.estado === 'PARCIAL'
        ? Math.max(0, sugerido - despachadoReal) : 0;

      totalSugeridoPorVisita.set(p.idGrupo, (totalSugeridoPorVisita.get(p.idGrupo) ?? 0) + sugerido * precio);
      totalDespachadoPorVisita.set(p.idGrupo, (totalDespachadoPorVisita.get(p.idGrupo) ?? 0) + despachadoReal * precio);
      totalPendientePorVisita.set(p.idGrupo, (totalPendientePorVisita.get(p.idGrupo) ?? 0) + pendiente * precio);
      // Total vendido por productos = lo efectivamente cubierto (sugerido - pendiente),
      // es decir lo que sí se considera vendido porque se repuso. El pendiente NO es venta.
      const cubierto = Math.min(sugerido, despachadoReal);
      totalVendidoProductosPorVisita.set(p.idGrupo, (totalVendidoProductosPorVisita.get(p.idGrupo) ?? 0) + cubierto * precio);
      totalCantidadPorVisita.set(p.idGrupo, (totalCantidadPorVisita.get(p.idGrupo) ?? 0) + sugerido);

      // Desglose por producto: despachado real y pendiente por reponer.
      const despMap = despachadoPorProductoVisita.get(p.idGrupo) ?? new Map<number, number>();
      despMap.set(p.idProducto, (despMap.get(p.idProducto) ?? 0) + despachadoReal);
      despachadoPorProductoVisita.set(p.idGrupo, despMap);
      const pendMap = pendientePorProductoVisita.get(p.idGrupo) ?? new Map<number, number>();
      pendMap.set(p.idProducto, (pendMap.get(p.idProducto) ?? 0) + pendiente);
      pendientePorProductoVisita.set(p.idGrupo, pendMap);

      // Valor legado del informe; calcular sobre despachos y no sobre el pendiente operativo.
      const vendMap = vendidoPorProductoVisita.get(p.idGrupo) ?? {};
      vendMap[p.idProducto] = (vendMap[p.idProducto] ?? 0) + cubierto * precio;
      vendidoPorProductoVisita.set(p.idGrupo, vendMap);
    }

    // 7) Ensamblar respuesta con desglose por producto
    const detallePorVisita = new Map<number, any[]>();
    for (const p of pedidosVisita) {
      if (p.idGrupo == null) continue;
      const idClienteActual = clientesDeVisita.get(p.idGrupo) ?? null;
      const precioCliente = precioDelCliente(idClienteActual, p.idProducto);
      const precio = precioCliente ?? 0;
      const sugerido = Number(p.cantSugerida) || 0;
      const despachadoReal = p.despachosBodega.reduce((acc: number, d) => acc + d.cantDespachada, 0);
      const pendiente = p.estado === 'PENDIENTE' || p.estado === 'PARCIAL'
        ? Math.max(0, sugerido - despachadoReal) : 0;
      const arr = detallePorVisita.get(p.idGrupo) ?? [];
      arr.push({
        idProducto: p.idProducto,
        cantidadSugerida: sugerido,
        despachado: despachadoReal,
        pendiente,
        precio,
        sinPrecio: precioCliente === undefined,
        subtotal: despachadoReal * precio,
        subtotalVendido: Math.min(sugerido, despachadoReal) * precio,
      });
      detallePorVisita.set(p.idGrupo, arr);
    }

    // El informe no modifica los registros históricos.
    const persistedMap = new Map<number, any>();
    const persisted = await this.prisma.ventasPorVisita.findMany({ where: { idGrupo: { in: visitasIds } } });
    for (const p of persisted) if (p.idGrupo != null) persistedMap.set(p.idGrupo, p);

    const idClienteNombreMap = new Map<number, string>();
    if (clientesVisita.length) {
      const cli = await this.prisma.clientes.findMany({ where: { idCliente: { in: clientesVisita } }, select: { idCliente: true, razonSocial: true } });
      for (const c of cli) idClienteNombreMap.set(c.idCliente, c.razonSocial);
    }

    const lista = visitasFiltradas
      .map((v) => {
        const reg = persistedMap.get(v.idGrupo);
        const maquina = maqMap.get(v.idMaquina) ?? null;
        const clienteId = v.idCliente;
        return {
          idGrupo: v.idGrupo,
          idMaquina: v.idMaquina,
          serial: maquina?.serial ?? null,
          ubicacionEsp: maquina?.ubicacionEsp ?? null,
          idCliente: clienteId,
          cliente: clienteId != null ? idClienteNombreMap.get(clienteId) ?? null : null,
          idOperador: v.idOperador,
          operador: opMap.get(v.idOperador)?.nombreCompleto ?? `Op #${v.idOperador}`,
          zona: opMap.get(v.idOperador)?.zonaAsignada ?? null,
          fechaVisita: reg?.fechaVisita ?? v.fechaVisita,
          nrAnterior: reg ? Number(reg.nrAnterior) : v.nrAnterior,
          nrActual: reg ? Number(reg.nrActual) : v.nrActual,
          totalVendido: reg ? Number(reg.totalVendido) : v.ventaNr,
          // El "total despachado" del informe es lo EFECTIVAMENTE despachado (desde
          // DESPACHOS_BODEGA), no el faltante teórico guardado en VENTAS_POR_VISITA. Si la visita tiene el
          // valor guardado al despachar (snacks) se usa ese: no cambia cuando después cambian los precios.
          totalDespachado: reg && Number(reg.valorDespachado) !== 0 ? Number(reg.valorDespachado) : totalDespachadoPorVisita.get(v.idGrupo) ?? 0,
          // "Total vendido productos" = Σ (sugerido − pendiente) × precio. Solo cuenta lo
          // repuesto realmente; el pendiente (deuda con la máquina) NO es venta.
          totalVendidoProductos: reg?.firmaOrigen === 'CONTADORES' ? Number(reg.totalVendidoProductos) : totalVendidoProductosPorVisita.get(v.idGrupo) ?? 0,
          ventaTeoricaProductos: reg?.ventaTeoricaProductos == null ? null : Number(reg.ventaTeoricaProductos),
          diferenciaVenta: reg?.diferenciaVenta == null ? null : Number(reg.diferenciaVenta),
          alertaVenta: reg?.alertaDiferencia ?? null,
          diferenciaMpValor: reg?.diferenciaMpValor == null ? null : Number(reg.diferenciaMpValor),
          alertaMp: reg?.alertaMp ?? null,
          estadoVisita: v.estadoVisita,
          toleranciaAplicada: reg?.toleranciaAplicada == null ? null : Number(reg.toleranciaAplicada),
          toleranciaMpAplicada: reg?.toleranciaMpAplicada == null ? null : Number(reg.toleranciaMpAplicada),
          diferenciaUnidades: reg?.diferenciaUnidades == null ? null : Number(reg.diferenciaUnidades),
          unidadesNrProducto: reg?.unidadesNrProducto == null ? null : Number(reg.unidadesNrProducto),
          valorFacturarCliente: reg?.valorFacturarCliente == null ? null : Number(reg.valorFacturarCliente),
          controlesEspiral: reg?.detalle?.controles ?? [],
          totalSugerido: totalSugeridoPorVisita.get(v.idGrupo) ?? 0,
          totalPendiente: totalPendientePorVisita.get(v.idGrupo) ?? 0,
          unidadesSugeridas: totalCantidadPorVisita.get(v.idGrupo) ?? 0,
          detalle: detallePorVisita.get(v.idGrupo) ?? [],
          productosSinPrecio: sinPrecioPorVisita.get(v.idGrupo)?.size ?? 0,
          subtotalVendidoPorProducto: vendidoPorProductoVisita.get(v.idGrupo) ?? {},
        };
      })
      .sort((a, b) => b.fechaVisita.getTime() - a.fechaVisita.getTime());

    return {
      total: lista.length,
      totalDespachado: lista.reduce((s, r) => s + r.totalDespachado, 0),
      totalSugerido: lista.reduce((s, r) => s + r.totalSugerido, 0),
      totalPendiente: lista.reduce((s, r) => s + r.totalPendiente, 0),
      totalVendido: lista.reduce((s, r) => s + r.totalVendido, 0),
      totalVendidoProductos: lista.reduce((s, r) => s + (r.totalVendidoProductos ?? 0), 0),
      // Visitas con productos sin precio para el cliente: sus totales no incluyen esos productos.
      visitasSinPrecio: lista.filter((r) => r.productosSinPrecio > 0).length,
      visitas: lista,
    };
  }

  async checkClosedForMutation(id: number, metodo: string) {
    const r = await this.prisma.tesoreriaEfectivoNr.findUnique({ where: { idRecaudo: id } });
    if (!r) throw new NotFoundException('Registro no encontrado');
    if (r.estado === 'CERRADO') {
      throw new MethodNotAllowedException('No se permite modificar registros CERRADOS');
    }
  }

  async updateEfectivoNr(id: number, dto: CompletarEfectivoNrDto) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "ID_Recaudo" FROM "TESORERIA_EFECTIVO_NR" WHERE "ID_Recaudo" = ${id} FOR UPDATE`;
    const r = await tx.tesoreriaEfectivoNr.findUnique({ where: { idRecaudo: id } });
    if (!r) throw new NotFoundException('Registro no encontrado');
    if (r.estado === 'CERRADO') {
      throw new MethodNotAllowedException('No se permite modificar registros CERRADOS');
    }
    // Solo se permite completar (cerrar) un recaudo pendiente digitando el efectivo.
    if (dto.efectivoRecog === undefined || dto.efectivoRecog === null) {
      throw new BadRequestException('Debe digitar el efectivo recogido para cerrar el recaudo');
    }
    const efectivoRecog = Number(dto.efectivoRecog);
    // Desglose en billetes/monedas. Si no se envían, se asume todo en billetes.
    const tieneSplit =
      (dto.efectivoBilletes !== undefined && dto.efectivoBilletes !== null) ||
      (dto.efectivoMonedas !== undefined && dto.efectivoMonedas !== null);
    let efectivoBilletes = r.efectivoBilletes ? Number(r.efectivoBilletes) : 0;
    let efectivoMonedas = r.efectivoMonedas ? Number(r.efectivoMonedas) : 0;
    if (tieneSplit) {
      efectivoBilletes = Number(dto.efectivoBilletes ?? 0);
      efectivoMonedas = Number(dto.efectivoMonedas ?? 0);
      const sumaSplit = efectivoBilletes + efectivoMonedas;
      if (Math.abs(sumaSplit - efectivoRecog) > 0.001) {
        throw new BadRequestException(
          `La suma de Billetes + Monedas (${sumaSplit.toFixed(2)}) debe coincidir con el Efectivo Recogido (${efectivoRecog.toFixed(2)})`,
        );
      }
    } else {
      efectivoBilletes = efectivoRecog;
      efectivoMonedas = 0;
    }
    const diferenciaRec = new Prisma.Decimal(efectivoRecog).minus(r.efectivoEsperado);
    const recaudo = await tx.tesoreriaEfectivoNr.update({
      where: { idRecaudo: id },
      data: {
        efectivoRecog: new Prisma.Decimal(efectivoRecog),
        efectivoBilletes: new Prisma.Decimal(efectivoBilletes),
        efectivoMonedas: new Prisma.Decimal(efectivoMonedas),
        diferenciaRec: new Prisma.Decimal(diferenciaRec),
        estado: 'CERRADO',
      },
    });
    if (r.idGrupo != null) {
      await tx.visitas.update({ where: { idVisita: r.idGrupo }, data: { estado: 'RECAUDADA' } });
    }
    return recaudo;
    });
  }

  async removeEfectivoNr(_id: number) {
    throw new MethodNotAllowedException('DELETE no permitido para registros de tesorería cerrados');
  }

  async findAllSaldos(query: { skip?: string; take?: string; fechaInicio?: string; fechaFin?: string } = {}) {
    const { skip, take } = paginar(query);
    const { desde, hasta } = rangoColombia(query.fechaInicio, query.fechaFin);
    const where = { fechaTransaccion: { gte: desde, lt: hasta } };
    const [data, total] = await Promise.all([
      this.prisma.saldosDigitales.findMany({
        skip, take, where,
        include: {
          maquina: { select: { serial: true, ubicacionEsp: true } },
          usuario: { select: { idUsuario: true } },
          visita: { select: { idVisita: true, fechaVisita: true, recaudo: { select: { idRecaudo: true, estado: true } } } },
        },
        orderBy: { fechaTransaccion: 'desc' },
      }),
      this.prisma.saldosDigitales.count({ where }),
    ]);
    return { data, total, skip, take };
  }

  async createSaldo(dto: CreateSaldoDigitalDto, userId: number) {
    return this.prisma.$transaction(async tx => {
    await this.validarVisitaSaldo(tx, dto.idMaquina, dto.idVisita);
    return tx.saldosDigitales.create({
      data: {
        idMaquina: dto.idMaquina,
        plataforma: dto.plataforma,
        montoTransaccion: new Prisma.Decimal(dto.montoTransaccion),
        fechaTransaccion: dto.fechaTransaccion ? new Date(dto.fechaTransaccion) : new Date(),
        referencia: dto.referencia ?? null,
        idUsuario: userId,
        idVisita: dto.idVisita,
      },
    });
    });
  }

  async updateSaldo(id: number, dto: UpdateSaldoDigitalDto) {
    return this.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "ID_Saldo" FROM "SALDOS_DIGITALES" WHERE "ID_Saldo" = ${id} FOR UPDATE`;
    const s = await tx.saldosDigitales.findUnique({ where: { idSaldo: id } });
    if (!s) throw new NotFoundException('Saldo no encontrado');
    await this.validarVisitaSaldo(tx, dto.idMaquina ?? s.idMaquina, dto.idVisita === undefined ? s.idVisita : dto.idVisita);
    const data: Prisma.SaldosDigitalesUncheckedUpdateInput = { ...dto };
    if (dto.montoTransaccion !== undefined) data.montoTransaccion = new Prisma.Decimal(dto.montoTransaccion);
    return tx.saldosDigitales.update({ where: { idSaldo: id }, data });
    });
  }

  private async validarVisitaSaldo(tx: Prisma.TransactionClient, idMaquina: number, idVisita?: number | null) {
    if (idVisita == null) return;
    const visita = await tx.visitas.findFirst({ where: { idVisita, idMaquina, estado: { not: 'ANULADA' } } });
    if (!visita) throw new BadRequestException('La visita debe estar vigente y pertenecer a la máquina del saldo');
  }

  async removeSaldo(id: number) {
    const s = await this.prisma.saldosDigitales.findUnique({ where: { idSaldo: id } });
    if (!s) throw new NotFoundException('Saldo no encontrado');
    return this.prisma.saldosDigitales.delete({ where: { idSaldo: id } });
  }

  async facturacionNrq(query: QueryFacturacionNrqDto) {
    const result = await this.lecturasFacturables(this.prisma, query);
    return {
      registros: result.registros,
      avisos: result.avisos,
      totalDiferenciaNrq: result.registros.reduce((acc, r) => acc + r.NRQ_Diferencia, 0n),
      totalFacturarEstimado: result.registros.reduce((acc, r) => acc.plus(r.total), new Prisma.Decimal(0)),
    };
  }

  private async lecturasFacturables(tx: Prisma.TransactionClient, query: QueryFacturacionNrqDto) {
    const { desde, hasta } = rangoColombia(query.fechaInicio, query.fechaFin);
    if (!desde || !hasta) throw new BadRequestException('Indica el período de facturación');
    const mesInicio = mesColombia(desde).inicio;
    if (hasta.getTime() > mesColombia(desde).fin.getTime()) {
      throw new BadRequestException('Consulta un solo mes de facturación a la vez');
    }
    const maquinas = await tx.maquinasYTiendas.findMany({
      where: { AND: [
        ...(query.idCliente == null ? [] : [{ OR: [
          { idCliente: query.idCliente },
          { visitas: { some: { idCliente: query.idCliente, fechaVisita: { gte: mesInicio, lt: hasta } } } },
        ] }]),
        { OR: [
        { tipoNegociacion: 'ESPECIAL' }, { mapaCafeNrq: { some: { porcentajeCliente: { gt: 0 } } } },
        // El período puede empezar en meses anteriores (primer mes o meses sin corte).
        { visitas: { some: { fechaVisita: { lt: hasta }, lecturasNrq: { some: { porcentajeCliente: { gt: 0 } } } } } },
        ] },
      ] },
      select: { idMaquina: true, serial: true, fechaInicioFacturacion: true },
    });
    const avisos: { idMaquina: number; serial: string; motivo: string; fechaInicio?: Date }[] = [];
    const registros: (ReturnType<typeof agruparFacturacionCliente>[number] & { Fecha_Inicio: Date; Fecha_Fin: Date })[] = [];
    for (const { fechaInicioFacturacion, ...maquina } of maquinas) {
      const buscarCorte = (fechaVisita: Prisma.DateTimeFilter) => tx.visitas.findFirst({
        where: { idMaquina: maquina.idMaquina, esCorteMes: true, estado: { not: 'ANULADA' }, fechaVisita },
        orderBy: [{ fechaVisita: 'desc' }, { idVisita: 'desc' }],
        select: { fechaVisita: true, idVisita: true },
      });
      // Corte anterior = último corte antes del inicio del mes consultado, sin importar el mes.
      const [anterior, actual] = await Promise.all([
        buscarCorte({ lt: mesInicio }),
        buscarCorte({ gte: desde, lt: hasta }),
      ]);
      const { periodo, aviso } = periodoFacturacion({
        inicioMes: mesInicio,
        corteActual: actual?.fechaVisita ?? null,
        corteAnterior: anterior?.fechaVisita ?? null,
        fechaInicioFacturacion,
      });
      if (aviso) avisos.push({ ...maquina, ...aviso });
      if (!periodo) continue;
      const [lecturas, facturas] = await Promise.all([
        tx.lecturasNrq.findMany({
          where: { idProdTerm: query.idProducto, porcentajeCliente: { gt: 0 }, unidades: { gt: 0n },
            visita: { idMaquina: maquina.idMaquina, estado: { not: 'ANULADA' },
              fechaVisita: { gte: inicioDiaColombia(periodo.fechaInicio), lt: inicioDiaColombia(sumarDias(periodo.fechaFin, 1)) } } },
          include: { visita: { select: { idCliente: true, fechaVisita: true, cliente: { select: { razonSocial: true } } } },
            producto: { select: { nombreProducto: true } } },
          orderBy: [{ visita: { fechaVisita: 'asc' } }, { idVisita: 'asc' }, { idLectura: 'asc' }],
        }),
        tx.tesoreriaFacturacionNrq.findMany({
          where: { idMaquina: maquina.idMaquina, idProdTerm: query.idProducto, fechaFin: { gte: periodo.fechaInicio } },
          select: { idProdTerm: true, tipo: true, porcentajeCliente: true, fechaFin: true },
        }),
      ]);
      // El período de cada producto y tipo empieza después de su última factura: una
      // lectura nunca se factura dos veces.
      const ultimas = ultimasFechasFacturadas(facturas);
      const filas = agruparFacturacionCliente(maquina.idMaquina, maquina.serial,
        lecturasNoFacturadas(lecturas, periodo.fechaInicio, ultimas));
      registros.push(...filas
        .filter(f => query.idCliente == null || query.idCliente === f.ID_Cliente)
        .map(f => ({ ...f,
          Fecha_Inicio: inicioFacturable(periodo.fechaInicio, ultimas.get(claveFactura(f.ID_Producto, f.tipo))),
          Fecha_Fin: periodo.fechaFin })));
    }
    return { registros, avisos };
  }

  async generarFacturacionNrq(query: QueryFacturacionNrqDto, idUsuario: number) {
    return this.prisma.$transaction(async tx => {
      // Los generadores concurrentes verifican solapamientos de forma serializada.
      await tx.$executeRaw`LOCK TABLE "TESORERIA_FACTURACION_NRQ" IN SHARE ROW EXCLUSIVE MODE`;
      const { registros: filas, avisos } = await this.lecturasFacturables(tx, query);
      if (!filas.length) throw new BadRequestException('No hay unidades NRQ facturables en este período');
      if (filas.some(f => f.incompleta)) throw new BadRequestException('Hay lecturas sin cliente o sin precio guardado');
      const pares = filas.map(f => ({ idMaquina: f.ID_Maquina, idProdTerm: f.ID_Producto, tipo: f.tipo }));
      if (new Set(pares.map(p => `${p.idMaquina}:${p.idProdTerm}:${p.tipo}`)).size !== pares.length) {
        throw new BadRequestException('Una máquina cambió de cliente durante el período. Divide el rango antes de facturar.');
      }
      const existente = await tx.tesoreriaFacturacionNrq.findFirst({
        where: { OR: filas.map(f => ({
          idMaquina: f.ID_Maquina, idProdTerm: f.ID_Producto,
          fechaInicio: { lte: f.Fecha_Fin }, fechaFin: { gte: f.Fecha_Inicio },
          OR: [{ tipo: f.tipo }, { porcentajeCliente: null }],
        })) },
      });
      if (existente) throw new BadRequestException('Ya existe una factura NRQ para un período que se cruza con el solicitado');
      const resultado = await tx.tesoreriaFacturacionNrq.createMany({
        data: filas.map(f => ({
          idMaquina: f.ID_Maquina, idProdTerm: f.ID_Producto, idCliente: f.ID_Cliente!,
          fechaInicio: f.Fecha_Inicio, fechaFin: f.Fecha_Fin, idUsuario, nrqInicial: f.NRQ_Inicial, nrqFinal: f.NRQ_Final,
          nrqDiferencia: f.NRQ_Diferencia, precioUnitarioVenta: f.Precio_Promedio, totalFacturar: f.total,
          tipo: f.tipo, idMapaMp: f.idMapaMp, porcentajeCliente: f.porcentajeCliente, valorVentaTotal: f.valorVentaTotal,
        })),
      });
      return { ...resultado, avisos };
    });
  }
}
