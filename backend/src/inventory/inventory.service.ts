import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AjusteInventarioDto, CreateIngresoDto, QueryIngresoDto, QueryMovimientosDto } from './dto/inventory.dto';
import { Prisma } from '@prisma/client';
import { bloquearCostos, recalcularPorMateriasPrimas } from '../common/costo-receta';
import { rangoColombia } from '../common/fecha-colombia';
import { paginar } from '../common/paginacion';
import { costoConIva } from '../common/iva';
import { contextoMovimiento, normalizarFactura, TIPOS_MOVIMIENTO } from '../common/movimiento-inventario';

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryIngresoDto) {
    const { skip, take } = paginar(query);
    const where: any = {};
    if (query.idProveedor) where.idProveedor = parseInt(query.idProveedor);
    const { desde, hasta } = rangoColombia(query.fechaDesde, query.fechaHasta);
    where.fechaHora = { gte: desde, lt: hasta };
    const [data, total] = await Promise.all([
      this.prisma.ingresosBodega.findMany({
        skip, take, where,
        include: { proveedor: true, usuario: { select: { idUsuario: true, nombreCompleto: true } }, detalleIngresos: { include: { producto: true } } },
        orderBy: { fechaHora: 'desc' },
      }),
      this.prisma.ingresosBodega.count({ where }),
    ]);
    return { data, total, skip, take };
  }

  async findOne(id: number) {
    const ing = await this.prisma.ingresosBodega.findUnique({
      where: { idIngreso: id },
      include: { proveedor: true, usuario: { select: { idUsuario: true, nombreCompleto: true } }, detalleIngresos: { include: { producto: true } } },
    });
    if (!ing) throw new NotFoundException('Ingreso no encontrado');
    return ing;
  }

  /** Inventario general de bodega: solo existencias (sin costos ni precios), para consulta. */
  async general(query: { skip?: string; take?: string }) {
    const { skip, take } = paginar(query);
    const where: Prisma.ProductosWhereInput = { tipoProducto: { not: 'DOSIFICADO' } };
    const [data, total] = await Promise.all([
      this.prisma.productos.findMany({
        where, skip, take, orderBy: [{ tipoProducto: 'asc' }, { nombreProducto: 'asc' }],
        select: {
          idProducto: true, codigoBarras: true, nombreProducto: true, tipoProducto: true, categoriaInsumo: true,
          unidadCompra: true, stockActual: true, stockMin: true, stockMax: true, estado: true,
          proveedor: { select: { razonSocial: true } },
        },
      }),
      this.prisma.productos.count({ where }),
    ]);
    return { data, total, skip, take };
  }

  /** Último costo de compra vigente (ignora ingresos anulados). */
  private ultimaCompra(tx: Prisma.TransactionClient, idProducto: number) {
    return tx.detalleIngresos.findFirst({
      where: { idProducto, ingreso: { anulado: false } },
      orderBy: [{ ingreso: { fechaHora: 'desc' } }, { idIngreso: 'desc' }, { idDetIngreso: 'desc' }],
    });
  }

  /** Ingreso vigente (no anulado) que ya usa ese número de factura, sin importar el proveedor. */
  private async facturaRegistrada(db: Prisma.TransactionClient | PrismaService, facturaNormalizada: string) {
    const f = await db.$queryRaw<{ idIngreso: number; proveedor: string; fecha: Date }[]>`
      SELECT i."ID_Ingreso" AS "idIngreso", p."Razon_Social" AS proveedor, i."Fecha_Hora" AS fecha
      FROM "INGRESOS_BODEGA" i JOIN "PROVEEDORES" p ON p."ID_Proveedor" = i."ID_Proveedor"
      WHERE NOT i."Anulado" AND upper(btrim(regexp_replace(i."Factura_Num", '\s+', ' ', 'g'))) = ${facturaNormalizada}
      ORDER BY i."ID_Ingreso" LIMIT 1`;
    return f[0] ?? null;
  }

  /** Para avisar en el formulario, antes de guardar, si el número de factura ya fue ingresado. */
  async facturaExiste(factura: string) {
    const n = normalizarFactura(factura);
    if (!n) return { existe: false };
    const f = await this.facturaRegistrada(this.prisma, n);
    return f ? { existe: true, idIngreso: f.idIngreso, proveedor: f.proveedor, fecha: f.fecha } : { existe: false };
  }

  async create(dto: CreateIngresoDto, userId: number) {
    const prov = await this.prisma.proveedores.findUnique({ where: { idProveedor: dto.idProveedor } });
    if (!prov) throw new NotFoundException('Proveedor no encontrado');
    const factura = normalizarFactura(dto.facturaNum);
    if (!factura) throw new BadRequestException('El número de factura es obligatorio');

    try {
      return await this.prisma.$transaction(async (tx) => {
        await bloquearCostos(tx);
        // El número de factura es único en todo el sistema: se serializa para que no se registre dos veces.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(771432, hashtext(${factura}))`;
        const repetido = await this.facturaRegistrada(tx, factura);
        if (repetido) {
          throw new BadRequestException(`La factura ${factura} ya existe en el sistema (ingreso #${repetido.idIngreso} de ${repetido.proveedor}). Si es un error, anule ese ingreso primero.`);
        }
        const ids = [...new Set(dto.detalle.map(d => d.idProducto))].sort((a, b) => a - b);
        // Bloquea los productos: dos ingresos o despachos simultáneos no pisan el stock del otro.
        await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" IN (${Prisma.join(ids)}) ORDER BY "ID_Producto" FOR UPDATE`;
        const productos = await tx.productos.findMany({ where: { idProducto: { in: ids } } });
        const porId = new Map(productos.map(p => [p.idProducto, p]));
        for (const id of ids) {
          const producto = porId.get(id);
          if (!producto) throw new BadRequestException(`Producto ${id} no existe`);
          if (producto.tipoProducto === 'DOSIFICADO') throw new BadRequestException('Los dosificados no se compran ni manejan existencias');
        }
        await contextoMovimiento(tx, { usuario: userId });

        const ingreso = await tx.ingresosBodega.create({
          data: {
            idProveedor: dto.idProveedor,
            fechaHora: dto.fechaHora ? new Date(dto.fechaHora) : new Date(),
            facturaNum: dto.facturaNum.trim(),
            observaciones: dto.observaciones,
            idUsuario: userId,
          },
        });

        const cantidades = new Map<number, number>();
        for (const d of dto.detalle) {
          await tx.detalleIngresos.create({
            data: {
              idIngreso: ingreso.idIngreso,
              idProducto: d.idProducto,
              cantidadRecib: d.cantidadRecib,
              costoUnitarioCompra: new Prisma.Decimal(d.costoUnitarioCompra),
              fechaVenc: d.fechaVenc ? new Date(d.fechaVenc) : null,
            },
          });
          cantidades.set(d.idProducto, (cantidades.get(d.idProducto) ?? 0) + d.cantidadRecib);
        }
        await contextoMovimiento(tx, { usuario: userId, tipo: 'INGRESO', refTipo: 'INGRESO', refId: ingreso.idIngreso, motivo: `Factura ${factura}` });
        const cambiosCosto: { idProducto: number; nombreProducto: string; anterior: string; nuevo: string }[] = [];
        const materiasPrimas: number[] = [];
        for (const id of ids) {
          const producto = porId.get(id)!;
          const ultima = (await this.ultimaCompra(tx, id))!;
          const costo = ultima.costoUnitarioCompra;
          if (!producto.costoBase.eq(costo)) {
            cambiosCosto.push({ idProducto: id, nombreProducto: producto.nombreProducto, anterior: producto.costoBase.toString(), nuevo: costo.toString() });
            if (producto.tipoProducto === 'MATERIA_PRIMA') materiasPrimas.push(id);
          }
          await tx.productos.update({
            where: { idProducto: id },
            data: {
              stockActual: { increment: cantidades.get(id)! },
              costoBase: costo,
              costoTotal: costoConIva(costo, producto.porcentajeImp),
            },
          });
        }

        await recalcularPorMateriasPrimas(tx, materiasPrimas);
        return { ...ingreso, cambiosCosto };
      });
    } catch (e: any) {
      if (e?.code === 'P2002' || /uq_ingreso_factura_proveedor/.test(String(e?.message))) {
        throw new BadRequestException(`La factura ${factura} de este proveedor ya fue registrada.`);
      }
      throw e;
    }
  }

  /** Anula un ingreso: devuelve el stock que sumó y recalcula el costo con la compra anterior. */
  async anular(idIngreso: number, motivo: string, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      await bloquearCostos(tx);
      await tx.$queryRaw`SELECT "ID_Ingreso" FROM "INGRESOS_BODEGA" WHERE "ID_Ingreso" = ${idIngreso} FOR UPDATE`;
      const ingreso = await tx.ingresosBodega.findUnique({ where: { idIngreso }, include: { detalleIngresos: true } });
      if (!ingreso) throw new NotFoundException('Ingreso no encontrado');
      if (ingreso.anulado) throw new BadRequestException('Este ingreso ya está anulado');
      const cantidades = new Map<number, number>();
      for (const d of ingreso.detalleIngresos) cantidades.set(d.idProducto, (cantidades.get(d.idProducto) ?? 0) + d.cantidadRecib);
      const ids = [...cantidades.keys()].sort((a, b) => a - b);
      await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" IN (${Prisma.join(ids)}) ORDER BY "ID_Producto" FOR UPDATE`;
      const productos = await tx.productos.findMany({ where: { idProducto: { in: ids } } });
      const faltan = productos.filter(p => p.stockActual < cantidades.get(p.idProducto)!)
        .map(p => `${p.nombreProducto} (stock ${p.stockActual}, el ingreso sumó ${cantidades.get(p.idProducto)})`);
      if (faltan.length) {
        throw new BadRequestException(`No se puede anular: ya salió parte de lo que entró. Registre un ajuste en su lugar. ${faltan.join('; ')}`);
      }
      await contextoMovimiento(tx, { usuario: userId, tipo: 'ANULACION_INGRESO', refTipo: 'INGRESO', refId: idIngreso, motivo });
      await tx.ingresosBodega.update({
        where: { idIngreso },
        data: { anulado: true, motivoAnulacion: motivo, fechaAnulacion: new Date(), idUsuarioAnula: userId },
      });
      const materiasPrimas: number[] = [];
      for (const p of productos) {
        const ultima = await this.ultimaCompra(tx, p.idProducto);
        const nuevoCosto = ultima?.costoUnitarioCompra ?? p.costoBase;
        if (!p.costoBase.eq(nuevoCosto) && p.tipoProducto === 'MATERIA_PRIMA') materiasPrimas.push(p.idProducto);
        await tx.productos.update({
          where: { idProducto: p.idProducto },
          data: { stockActual: { decrement: cantidades.get(p.idProducto)! }, costoBase: nuevoCosto, costoTotal: costoConIva(nuevoCosto, p.porcentajeImp) },
        });
      }
      await recalcularPorMateriasPrimas(tx, materiasPrimas);
      return { idIngreso, anulado: true };
    });
  }

  /** Conteo físico, merma o vencimiento. Deja el movimiento en el historial con su motivo. */
  async ajustar(dto: AjusteInventarioDto, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "ID_Producto" FROM "PRODUCTOS" WHERE "ID_Producto" = ${dto.idProducto} FOR UPDATE`;
      const producto = await tx.productos.findUnique({ where: { idProducto: dto.idProducto } });
      if (!producto) throw new NotFoundException('Producto no encontrado');
      if (producto.tipoProducto === 'DOSIFICADO') throw new BadRequestException('Los dosificados no manejan existencias');
      const nuevo = dto.tipo === 'CONTEO' ? dto.cantidad : producto.stockActual - dto.cantidad;
      if (nuevo < 0) throw new BadRequestException(`No se puede descartar ${dto.cantidad}: el stock actual es ${producto.stockActual}`);
      if (nuevo === producto.stockActual) return { idProducto: dto.idProducto, sinCambio: true, stockActual: producto.stockActual };
      await contextoMovimiento(tx, { usuario: userId, tipo: dto.tipo, refTipo: 'AJUSTE', motivo: dto.motivo });
      const actualizado = await tx.productos.update({ where: { idProducto: dto.idProducto }, data: { stockActual: nuevo } });
      return { idProducto: dto.idProducto, sinCambio: false, stockAnterior: producto.stockActual, stockActual: actualizado.stockActual };
    });
  }

  async movimientos(query: QueryMovimientosDto) {
    const { skip, take } = paginar(query);
    const where: Prisma.MovimientosInventarioWhereInput = {};
    if (query.idProducto) where.idProducto = parseInt(query.idProducto, 10);
    if (query.tipo) {
      if (!(TIPOS_MOVIMIENTO as readonly string[]).includes(query.tipo)) throw new BadRequestException('Tipo de movimiento inválido');
      where.tipo = query.tipo;
    }
    const { desde, hasta } = rangoColombia(query.fechaDesde, query.fechaHasta);
    where.fechaHora = { gte: desde, lt: hasta };
    const [filas, total] = await Promise.all([
      this.prisma.movimientosInventario.findMany({
        skip, take, where, orderBy: [{ fechaHora: 'desc' }, { idMovimiento: 'desc' }],
        include: { producto: { select: { nombreProducto: true, codigoBarras: true } } },
      }),
      this.prisma.movimientosInventario.count({ where }),
    ]);
    const ids = [...new Set(filas.map(f => f.idUsuario).filter((x): x is number => x != null))];
    const usuarios = ids.length ? await this.prisma.usuariosSistema.findMany({ where: { idUsuario: { in: ids } }, select: { idUsuario: true, nombreCompleto: true } }) : [];
    const nombres = new Map(usuarios.map(u => [u.idUsuario, u.nombreCompleto]));
    return {
      data: filas.map(f => ({ ...f, usuario: f.idUsuario != null ? nombres.get(f.idUsuario) ?? null : null })),
      total, skip, take,
    };
  }

  /**
   * Cuadre de stock: para cada producto compara el stock con el historial y el historial con los
   * documentos (ingresos, despachos, devoluciones). Las diferencias deben ser 0.
   */
  async cuadre() {
    const filas = await this.prisma.$queryRaw<any[]>`
      WITH mov AS (
        SELECT "ID_Producto" AS id,
               SUM("Cantidad")::int AS total,
               COALESCE(SUM("Cantidad") FILTER (WHERE "Tipo" IN ('INGRESO','ANULACION_INGRESO')), 0)::int AS ingresos,
               COALESCE(SUM("Cantidad") FILTER (WHERE "Tipo" IN ('DESPACHO','ANULACION_DESPACHO')), 0)::int AS despachos,
               COALESCE(SUM("Cantidad") FILTER (WHERE "Tipo" = 'DEVOLUCION'), 0)::int AS devoluciones,
               COALESCE(SUM("Cantidad") FILTER (WHERE "Tipo" IN ('CONTEO','MERMA','VENCIMIENTO')), 0)::int AS ajustes,
               COALESCE(SUM("Cantidad") FILTER (WHERE "Tipo" IN ('MANUAL','INICIAL')), 0)::int AS manuales
        FROM "MOVIMIENTOS_INVENTARIO" GROUP BY "ID_Producto"),
      ing AS (
        SELECT d."ID_Producto" AS id, SUM(d."Cantidad_Recib")::int AS total
        FROM "DETALLE_INGRESOS" d JOIN "INGRESOS_BODEGA" i ON i."ID_Ingreso" = d."ID_Ingreso" WHERE NOT i."Anulado" GROUP BY d."ID_Producto"),
      des AS (
        SELECT p."ID_Producto" AS id, SUM(d."Cant_Despachada")::int AS total
        FROM "DESPACHOS_BODEGA" d JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido" GROUP BY p."ID_Producto"),
      dev AS (SELECT "ID_Producto" AS id, SUM("Cantidad")::int AS total FROM "DEVOLUCIONES_OPERADOR" GROUP BY "ID_Producto")
      SELECT p."ID_Producto" AS "idProducto", p."Nombre_Producto" AS nombre, p."Codigo_Barras" AS codigo, p."Tipo_Producto" AS tipo,
             p."Stock_Actual" AS stock, COALESCE(m.total, 0) AS "sumaMovimientos",
             COALESCE(m.ingresos, 0) AS ingresos, COALESCE(m.despachos, 0) AS despachos, COALESCE(m.devoluciones, 0) AS devoluciones,
             COALESCE(m.ajustes, 0) AS ajustes, COALESCE(m.manuales, 0) AS manuales,
             p."Stock_Actual" - COALESCE(m.total, 0) AS "difHistorial",
             (COALESCE(m.ingresos, 0) - COALESCE(ing.total, 0)) + (COALESCE(m.despachos, 0) + COALESCE(des.total, 0))
               + (COALESCE(m.devoluciones, 0) - COALESCE(dev.total, 0)) AS "difDocumentos"
      FROM "PRODUCTOS" p
      LEFT JOIN mov m ON m.id = p."ID_Producto" LEFT JOIN ing ON ing.id = p."ID_Producto"
      LEFT JOIN des ON des.id = p."ID_Producto" LEFT JOIN dev ON dev.id = p."ID_Producto"
      WHERE p."Tipo_Producto" <> 'DOSIFICADO'
      ORDER BY p."Nombre_Producto"`;
    const data = filas.map(f => ({ ...f, cuadra: Number(f.difHistorial) === 0 && Number(f.difDocumentos) === 0 }));
    return { data, total: data.length, descuadrados: data.filter(f => !f.cuadra).length };
  }
}
