import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { normalizarSerial } from '../common/serial';
import { hoyColombia } from '../common/corte-pedidos';
import { PrismaService } from '../prisma/prisma.service';
import { esVarianteCafe, VarianteCafe } from '../common/receta-cafe';
import { categoriasMaquina, completarRecetasBotones, reconstruirRecetaBoton, variantesDisponibles } from '../recetas-cafe/receta-boton.db';
import {
  CreateMaquinaDto, UpdateMaquinaDto, QueryMaquinaDto,
} from './dto/maquina.dto';
import { Prisma } from '@prisma/client';
import { baseEspirales, ultimasLecturas } from '../common/ultimas-lecturas';
import { ParametrosService } from '../admin/parametros.service';
import { paginar } from '../common/paginacion';
import { aplicarCapacidadActual } from '../common/capacidad-actual';

function porcentajeValido(valor: unknown): number | undefined {
  if (valor == null) return undefined;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 ||
      valor > 100 || Number(valor.toFixed(2)) !== valor) {
    throw new BadRequestException('El porcentaje del cliente debe estar entre 0 y 100, con hasta dos decimales');
  }
  return valor;
}

function porcentajeEspiral(valor: unknown, precioCero: unknown) {
  const porcentajeCliente = porcentajeValido(valor) ?? (typeof precioCero === 'boolean' ? (precioCero ? 100 : 0) : undefined);
  return porcentajeCliente === undefined ? {} : { porcentajeCliente, precioCero: porcentajeCliente === 100 };
}

function tipoCanonico(tipo?: string): string | undefined {
  if (!tipo) return tipo;
  const t = String(tipo).toUpperCase();
  // Solo hay dos tipos de máquina: SNACKS y CAFE.
  if (t === 'CAFE' || t === 'CAFÉ') return 'CAFE';
  return 'SNACKS';
}

@Injectable()
export class MachinesService {
  constructor(private prisma: PrismaService, private parametros: ParametrosService) {}

  async findAll(query: QueryMaquinaDto, idUsuarioOperador?: number | null) {
    const { skip, take } = paginar(query);
    const where: any = {};
    if (query.search) {
      where.OR = [
        { serial: { contains: query.search, mode: 'insensitive' } },
        ...(normalizarSerial(query.search) && normalizarSerial(query.search) !== query.search
          ? [{ serial: { contains: normalizarSerial(query.search), mode: 'insensitive' as const } }] : []),
        { ubicacionEsp: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.tipo) where.tipo = query.tipo;
    if (idUsuarioOperador) {
      // Panel del operador: el servidor entrega solo sus máquinas (antes se filtraba en el
      // navegador sobre una lista cortada). Un usuario sin ficha de operador ve todas.
      const operador = await this.prisma.operadores.findFirst({ where: { idUsuario: idUsuarioOperador }, select: { idOperador: true } });
      if (operador) {
        where.idOperador = operador.idOperador;
        // Con pedido registrado hoy la máquina no aparece en su panel hasta mañana.
        const { inicio, fin } = hoyColombia();
        where.visitas = { none: { estado: { not: 'ANULADA' }, fechaVisita: { gte: inicio, lt: fin } } };
      }
    }
    const [data, total] = await Promise.all([
      this.prisma.maquinasYTiendas.findMany({
        skip, take, where, orderBy: { fechaCreacion: 'desc' },
        include: {
          cliente: true, operador: true,
          mapaMateriaPrima: { include: { producto: true }, orderBy: { espiralCodigo: 'asc' } },
          mapaCafeNrq: { include: { productoTerminado: true }, orderBy: { opcionBoton: 'asc' } },
        },
      }),
      this.prisma.maquinasYTiendas.count({ where }),
    ]);
    await aplicarCapacidadActual(this.prisma, data as any[]);
    return { data, total, skip, take };
  }

  async findOne(id: number) {
    const m = await this.prisma.maquinasYTiendas.findUnique({
      where: { idMaquina: id },
      include: {
        cliente: true, operador: true,
        mapaMateriaPrima: { include: { producto: true }, orderBy: { espiralCodigo: 'asc' } },
        mapaCafeNrq: { include: { productoTerminado: true }, orderBy: { opcionBoton: 'asc' } },
      },
    });
    if (!m) throw new NotFoundException('Máquina no encontrada');
    await aplicarCapacidadActual(this.prisma, [m] as any[]);
    // Enriquecer cada item del mapa con el precio de venta por cliente y el costo
    // del producto, para que el frontend muestre el precio según el cliente asignado.
    const preciosCliente = m.idCliente
      ? await this.prisma.preciosCliente.findMany({ where: { idCliente: m.idCliente } })
      : [];
    const precioDe = (idProducto: number) => {
      const pc = preciosCliente.find((p) => p.idProducto === idProducto);
      return pc ? Number(pc.precioVenta) : undefined;
    };
    m.mapaMateriaPrima = (m.mapaMateriaPrima as any[]).map((e) => {
      const prod = (e.producto as any);
      return {
        ...e,
        costoTotal: Number(prod?.costoTotal ?? e.costoTotal ?? 0),
        precioVentaCliente: precioDe(e.idProducto),
      };
    }) as any;
    m.mapaCafeNrq = (m.mapaCafeNrq as any[]).map((b) => {
      const prod = (b.productoTerminado as any);
      return {
        ...b,
        costoTotal: Number(prod?.costoTotal ?? b.costoTotal ?? 0),
        precioVentaCliente: precioDe(b.idProdTerm),
      };
    }) as any;
    return m;
  }

  async create(dto: CreateMaquinaDto, userId?: number | null, clientIp?: string | null) {
    const data: any = { ...dto };
    data.serial = normalizarSerial(dto.serial);
    if (!data.serial) throw new BadRequestException('El serial debe tener al menos una letra o un número');
    if (dto.tipo) data.tipo = tipoCanonico(dto.tipo);
    if (dto.fechaInstalacion) data.fechaInstalacion = new Date(dto.fechaInstalacion);
    if (dto.fechaInicioFacturacion !== undefined) {
      data.fechaInicioFacturacion = dto.fechaInicioFacturacion ? new Date(`${dto.fechaInicioFacturacion.slice(0, 10)}T00:00:00.000Z`) : null;
    }
    if (dto.tarifaPromedioOverride !== undefined) data.tarifaPromedioOverride = new Prisma.Decimal(dto.tarifaPromedioOverride);
    if (dto.base !== undefined) data.base = new Prisma.Decimal(dto.base);
    const creada = await this.prisma.$transaction(async (tx) => {
      await this.setContextoAuditoria(tx, userId, clientIp);
      return tx.maquinasYTiendas.create({ data });
    });
    // Registrar medios de pago iniciales en el historial (trazabilidad por fecha)
    if (dto.mediosPago && typeof dto.mediosPago === 'object') {
      await this.registrarHistorialMediosPago(creada.idMaquina, creada.serial, null, dto.mediosPago, userId, 'CREAR');
    }
    return creada;
  }

  async update(id: number, dto: UpdateMaquinaDto, userId?: number | null, clientIp?: string | null) {
    const previa = await this.findOne(id);
    // El valor anterior de medios de pago ANTES de aplicar el cambio
    const antesMP = previa.mediosPago ?? null;
    const data: any = { ...dto };
    if (dto.serial !== undefined) {
      data.serial = normalizarSerial(dto.serial);
      if (!data.serial) throw new BadRequestException('El serial debe tener al menos una letra o un número');
    }
    if (dto.tipo) data.tipo = tipoCanonico(dto.tipo);
    if (data.tipo && data.tipo !== previa.tipo) {
      const [espirales, botones] = await Promise.all([
        this.prisma.mapaMateriaPrima.count({ where: { idMaquina: id } }),
        this.prisma.mapaCafeNrq.count({ where: { idMaquina: id } }),
      ]);
      if (espirales || botones) {
        throw new BadRequestException('No se puede cambiar el tipo de una máquina que ya tiene espirales, insumos o botones: quítalos primero o crea otra máquina');
      }
    }
    if (dto.llevaMezclador === false && previa.llevaMezclador) {
      const conMezclador = await this.prisma.mapaMateriaPrima.count({
        where: { idMaquina: id, producto: { categoriaInsumo: 'MEZCLADOR' } },
      });
      if (conMezclador) {
        throw new BadRequestException('La máquina tiene un insumo de mezclador en sus tolvas: quítalo antes de marcarla como "sin mezclador"');
      }
    }
    if (dto.fechaInstalacion) data.fechaInstalacion = new Date(dto.fechaInstalacion);
    if (dto.fechaInicioFacturacion !== undefined) {
      data.fechaInicioFacturacion = dto.fechaInicioFacturacion ? new Date(`${dto.fechaInicioFacturacion.slice(0, 10)}T00:00:00.000Z`) : null;
    }
    if (dto.tarifaPromedioOverride !== undefined) data.tarifaPromedioOverride = new Prisma.Decimal(dto.tarifaPromedioOverride);
    if (dto.base !== undefined) data.base = new Prisma.Decimal(dto.base);
    const actualizada = await this.prisma.$transaction(async (tx) => {
      await this.setContextoAuditoria(tx, userId, clientIp);
      return tx.maquinasYTiendas.update({ where: { idMaquina: id }, data });
    });
    // Registrar los cambios de medios de pago cuando el frontend los envía
    if (dto.mediosPago && typeof dto.mediosPago === 'object') {
      await this.registrarHistorialMediosPago(id, actualizada.serial, antesMP, dto.mediosPago, userId, 'CAMBIAR');
    }
    return actualizada;
  }

  async remove(id: number) {
    await this.findOne(id);
    return this.prisma.maquinasYTiendas.delete({ where: { idMaquina: id } });
  }

  async getUltimasLecturas(id: number) {
    const tolerancias = await this.parametros.tolerancias();
    return this.prisma.$transaction(async tx => {
      const maquina = await tx.maquinasYTiendas.findUnique({
        where: { idMaquina: id },
        select: { idCliente: true, mapaMateriaPrima: { select: { idProducto: true } }, mapaCafeNrq: { select: { idProdTerm: true } } },
      });
      if (!maquina) throw new NotFoundException('Máquina no encontrada');
      const { visita, ...lecturas } = await ultimasLecturas(tx, id);
      const [espirales, precios] = await Promise.all([
        baseEspirales(tx, visita?.idVisita),
        maquina.idCliente == null ? [] : tx.preciosCliente.findMany({
          where: { idCliente: maquina.idCliente, idProducto: { in: [
            ...maquina.mapaMateriaPrima.map(m => m.idProducto), ...maquina.mapaCafeNrq.map(b => b.idProdTerm),
          ] } },
          select: { idProducto: true, precioVenta: true },
        }),
      ]);
      return {
        ultimaVisitaId: visita?.idVisita ?? 0, ...lecturas, espirales,
        precios: precios.map(p => ({ idProducto: p.idProducto, precio: p.precioVenta.toNumber() })),
        umbralDiferenciaVenta: tolerancias.venta.toNumber(),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  // ============================================================
  // Guardado masivo del Mapa (formato del frontend)
  // POST /maquinas/:id/espirales  body { espirales: [...] }
  // POST /maquinas/:id/botones    body { botones: [...] }
  // Reemplazan el mapa completo con upsert por clave única.
  // ============================================================
  async saveMapaEspirales(id: number, espirales: any[]) {
    const maquina = await this.findOne(id); // valida que la máquina exista
    const categoriasAntes = await categoriasMaquina(this.prisma as any, id);
    if (!Array.isArray(espirales)) throw new BadRequestException('espirales debe ser un arreglo');
    const codigos = espirales.map((e) => String(e.espiral)).filter((c) => !!c);
    if (await this.prisma.mapaMateriaPrima.count({ where: { idMaquina: id, espiralCodigo: { notIn: codigos }, lecturasNrq: { some: {} } } })) {
      throw new ConflictException('No se pueden eliminar espirales con lecturas históricas');
    }
    for (const e of espirales) {
      if (!e?.espiral || e?.espiral === '') continue;
      const idProducto = Number(e.productoId ?? e.idProducto);
      if (!idProducto) throw new BadRequestException('Cada espiral debe tener un producto asignado');
      await this.validarProductoTolva(maquina.tipo, String(e.espiral), idProducto, maquina.llevaMezclador);
      const lecturaInicial = e.lecturaInicial == null ? undefined : Number(e.lecturaInicial);
      if (lecturaInicial != null && (!Number.isSafeInteger(lecturaInicial) || lecturaInicial < 0)) {
        throw new BadRequestException(`Lectura inicial inválida para espiral ${e.espiral}`);
      }
      await this.prisma.mapaMateriaPrima.upsert({
        where: { idMaquina_espiralCodigo: { idMaquina: id, espiralCodigo: String(e.espiral) } },
        update: {
          idProducto,
          capacidadMax: Number(e.capacidad_max ?? e.capacidadMax ?? 0),
          capacidadActual: Number(e.cantidad_actual ?? e.capacidadActual ?? 0),
          lecturaInicial,
          ...porcentajeEspiral(e.porcentajeCliente, e.precioCero),
        },
        create: {
          idMaquina: id,
          idProducto,
          espiralCodigo: String(e.espiral),
          capacidadMax: Number(e.capacidad_max ?? e.capacidadMax ?? 0),
          capacidadActual: Number(e.cantidad_actual ?? e.capacidadActual ?? 0),
          lecturaInicial,
          ...porcentajeEspiral(e.porcentajeCliente, e.precioCero),
        },
      });
    }
    // Eliminar espirales que ya no están en el mapa (quedarían huérfanos)
    await this.prisma.mapaMateriaPrima.deleteMany({
      where: { idMaquina: id, espiralCodigo: { notIn: codigos } },
    });
    await this.completarRecetas(id, categoriasAntes);
    return this.prisma.mapaMateriaPrima.findMany({ where: { idMaquina: id }, include: { producto: true }, orderBy: { espiralCodigo: 'asc' } });
  }

  async saveMapaBotones(id: number, botones: any[]) {
    const maq = await this.findOne(id);
    this.validarMapaCafe(maq.tipo);
    if (!Array.isArray(botones)) throw new BadRequestException('botones debe ser un arreglo');
    const opciones = botones.map((b) => String(b.boton)).filter((c) => !!c);
    if (await this.prisma.mapaCafeNrq.count({ where: { idMaquina: id, opcionBoton: { notIn: opciones }, lecturas: { some: {} } } })) {
      throw new ConflictException('No se pueden eliminar botones con lecturas históricas');
    }
    const previos = new Map((await this.prisma.mapaCafeNrq.findMany({
      where: { idMaquina: id }, include: { receta: { select: { idRecetaBoton: true } } },
    })).map(b => [b.opcionBoton, b]));
    const porArmar: { boton: { idMapaNrq: number; idMaquina: number; idProdTerm: number }; variante: VarianteCafe | null }[] = [];
    for (const b of botones) {
      if (!b?.boton || b?.boton === '') continue;
      const idProdTerm = Number(b.productoId ?? b.idProdTerm);
      const lecturaInicial = b.lecturaInicial == null ? undefined : Number(b.lecturaInicial);
      if (lecturaInicial != null && (!Number.isSafeInteger(lecturaInicial) || lecturaInicial < 0)) {
        throw new BadRequestException(`Lectura inicial inválida para botón ${b.boton}`);
      }
      if (!idProdTerm) throw new BadRequestException('Cada botón debe tener un producto asignado');
      const prodTerm = await this.prisma.productos.findFirst({
        where: { idProducto: idProdTerm },
        select: { idProducto: true, tipoProducto: true },
      });
      if (!prodTerm) throw new BadRequestException(`El producto del botón ${b?.boton} no existe`);
      const tipoProd = String(prodTerm.tipoProducto ?? '').toUpperCase();
      if (!tipoProd.includes('DOSIF')) {
        throw new BadRequestException(`El botón ${b?.boton} debe ser un producto DOSIFICADO (receta café). '${prodTerm.tipoProducto}' no es válido.`);
      }
      const porcentajeCliente = porcentajeValido(b.porcentajeCliente);
      const variante = b.varianteCafe == null || b.varianteCafe === '' ? null : String(b.varianteCafe);
      if (variante != null && !esVarianteCafe(variante)) {
        throw new BadRequestException(`Variante de café inválida en el botón ${b.boton}`);
      }
      if (variante != null && !(await variantesDisponibles(this.prisma as any, idProdTerm)).includes(variante)) {
        throw new BadRequestException(`El producto del botón ${b.boton} no tiene receta en la variante ${variante}`);
      }
      const previo = previos.get(String(b.boton));
      const guardado = await this.prisma.mapaCafeNrq.upsert({
        where: { idMaquina_opcionBoton: { idMaquina: id, opcionBoton: String(b.boton) } },
        update: { idProdTerm, lecturaInicial, porcentajeCliente },
        create: { idMaquina: id, idProdTerm, opcionBoton: String(b.boton), lecturaInicial, porcentajeCliente },
      });
      // Botón nuevo, con otro producto, otra variante o sin receta: se arma desde la estándar.
      if (!previo || previo.idProdTerm !== idProdTerm || (variante && variante !== previo.varianteCafe) || !previo.receta.length) {
        porArmar.push({ boton: guardado, variante: (variante as VarianteCafe | null) });
      }
    }
    // Eliminar botones que ya no están en el mapa
    await this.prisma.mapaCafeNrq.deleteMany({
      where: { idMaquina: id, opcionBoton: { notIn: opciones } },
    });
    if (porArmar.length) {
      await this.prisma.$transaction(async tx => {
        for (const { boton, variante } of porArmar) await reconstruirRecetaBoton(tx, boton, variante);
      });
    }
    return this.prisma.mapaCafeNrq.findMany({ where: { idMaquina: id }, include: { productoTerminado: true }, orderBy: { opcionBoton: 'asc' } });
  }

  /** Los botones reciben, con su dosis estándar, los insumos que la máquina acaba de agregar. */
  private async completarRecetas(id: number, antes: Set<string>) {
    await this.prisma.$transaction(async (tx) => {
      const ahora = await categoriasMaquina(tx, id);
      await completarRecetasBotones(tx, id, new Set([...ahora].filter((c) => !antes.has(c))));
    });
  }

  /** Una cafetera solo lleva materia prima con categoría; una combinada, además, productos estándar. */
  private async validarProductoTolva(tipoMaquina: string, codigo: string, idProducto: number, llevaMezclador = true) {
    const producto = await this.prisma.productos.findUnique({
      where: { idProducto }, select: { tipoProducto: true, categoriaInsumo: true, nombreProducto: true },
    });
    if (!producto) throw new BadRequestException(`El producto de ${codigo} no existe`);
    if (producto.tipoProducto === 'DOSIFICADO') {
      throw new BadRequestException(`${producto.nombreProducto} es un producto terminado: va en un botón, no en una tolva`);
    }
    if (tipoMaquina === 'CAFE' && producto.tipoProducto !== 'MATERIA_PRIMA') {
      throw new BadRequestException(`La cafetera solo se surte con materia prima (insumos); ${producto.nombreProducto} no lo es`);
    }
    if (tipoMaquina !== 'CAFE' && producto.tipoProducto !== 'ESTANDAR') {
      throw new BadRequestException(`Las máquinas de snacks no se surten con materia prima: ${producto.nombreProducto} no es un producto estándar`);
    }
    if (producto.categoriaInsumo === 'MEZCLADOR' && !llevaMezclador) {
      throw new BadRequestException(`${producto.nombreProducto} es un mezclador y la máquina está marcada como "sin mezclador": actívalo en Botones y recetas o no lo agregues`);
    }
    if (producto.tipoProducto === 'MATERIA_PRIMA' && !producto.categoriaInsumo) {
      throw new BadRequestException(`Asigna la categoría de insumo a ${producto.nombreProducto} en Productos antes de usarlo en una tolva`);
    }
  }

  private validarMapaCafe(tipo: string) {
    if (tipo !== 'CAFE') {
      throw new BadRequestException('Los botones solo existen en máquinas de tipo CAFE');
    }
  }

  // ============================================================
  // HISTORIAL DE MEDIOS DE PAGO
  // Registra en HISTORIAL_MEDIOS_PAGO cada cambio de activación o de
  // serial de un dispositivo de cobro de la máquina, con fecha y usuario,
  // para poder trazar POR FECHA cuándo se agregó/cambió/quitó un dispositivo.
  // ============================================================
  private async registrarHistorialMediosPago(
    idMaquina: number,
    serialMaquina: string,
    antes: any,
    nuevo: any,
    userId?: number | null,
    accionBase: 'CREAR' | 'CAMBIAR' = 'CAMBIAR',
  ) {
    const a = antes ?? {};
    const n = nuevo ?? {};

    // Medios observables: [clave estado, {seriales}] -> nombre del medio
    const medios: Array<{ key: string; serialKeys: string[]; nombre: string }> = [
      { key: 'veos', serialKeys: ['serialVeos'], nombre: 'VEOS' },
      { key: 'datafono', serialKeys: ['serialDatafono'], nombre: 'DATAFONO' },
      { key: 'cupos', serialKeys: ['serialCupos'], nombre: 'CUPOS' },
      { key: 'efectivo', serialKeys: ['serialEfectivoMonedero', 'serialEfectivoBilletero'], nombre: 'EFECTIVO' },
    ];

    const registros: any[] = [];

    for (const medio of medios) {
      const activoAntes = !!a[medio.key];
      const activoAhora = !!n[medio.key];

      // 1) Cambio de activación (encendido/apagado del dispositivo)
      if (activoAntes !== activoAhora) {
        registros.push({
          idMaquina,
          serialMaquina,
          tipoMedio: medio.nombre,
          serialDispositivo: null,
          accion: activoAhora ? 'ACTIVAR' : 'INACTIVAR',
          valorAnterior: { [medio.key]: activoAntes, ...this.serialesDe(a, medio.serialKeys) },
          valorNuevo: { [medio.key]: activoAhora, ...this.serialesDe(n, medio.serialKeys) },
        });
      }

      // 2) Cambios de serial de cada dispositivo de ese medio, cuando el medio
      //    está activo (o antes lo estaba). Detecta asignar/cambiar/quitar serial.
      if (activoAntes || activoAhora) {
        for (const sKey of medio.serialKeys) {
          const serialAntes = this.norm(a[sKey]);
          const serialAhora = this.norm(n[sKey]);
          if (serialAntes === serialAhora) continue;
          let accion: string;
          if (!serialAntes && serialAhora) accion = 'ASIGNAR_SERIAL';
          else if (serialAntes && !serialAhora) accion = 'QUITAR_SERIAL';
          else accion = 'CAMBIAR_SERIAL';
          registros.push({
            idMaquina,
            serialMaquina,
            tipoMedio: medio.nombre,
            serialDispositivo: serialAhora || serialAntes || null,
            accion,
            valorAnterior: { [sKey]: serialAntes ?? null },
            valorNuevo: { [sKey]: serialAhora ?? null },
          });
        }
      }
    }

    // Cuando es creación inicial y no hubo cambios de activación/serial (veamos
    // solo composiciones de estados sin seriales), igual se registra la foto inicial
    if (registros.length === 0 && accionBase === 'CREAR') {
      registros.push({
        idMaquina,
        serialMaquina,
        tipoMedio: 'COMPOSICION',
        serialDispositivo: null,
        accion: 'CREAR',
        valorAnterior: null,
        valorNuevo: n,
      });
    }

    for (const r of registros) {
      await this.prisma.historialMediosPago.create({
        data: {
          idMaquina: r.idMaquina,
          serialMaquina: r.serialMaquina,
          tipoMedio: r.tipoMedio,
          serialDispositivo: r.serialDispositivo,
          accion: r.accion,
          valorAnterior: r.valorAnterior,
          valorNuevo: r.valorNuevo,
          idUsuario: userId ?? null,
        },
      });
    }
  }

  private norm(v: any): string {
    if (v === undefined || v === null) return '';
    return String(v).trim();
  }

  // Setea el contexto de auditoría en la MISMA conexión de la transacción para
  // que el trigger fn_audit_trigger_generico registre el ID_Usuario e IP reales.
  // NOTA: con pool de conexiones de Prisma, set_config(TRUE) debe ejecutarse en
  // la misma transacción que la mutación; de lo contrario el trigger ve null.
  private async setContextoAuditoria(tx: Prisma.TransactionClient, userId?: number | null, clientIp?: string | null) {
    const uid = userId ? String(userId) : '';
    await tx.$executeRawUnsafe(`SELECT set_config('app.current_user_id', '${uid}', TRUE)`);
    if (clientIp) {
      await tx.$executeRawUnsafe(`SELECT set_config('app.client_ip', '${clientIp}', TRUE)`);
    }
  }

  private serialesDe(obj: any, keys: string[]): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const k of keys) out[k] = this.norm(obj[k]) || null;
    return out;
  }
}
