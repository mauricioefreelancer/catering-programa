import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePrecioClienteDto, UpdatePrecioClienteDto, AumentoIpcDto, QueryPrecioDto } from './dto/precios-cliente.dto';
import { Prisma } from '@prisma/client';
import { paginar } from '../common/paginacion';

@Injectable()
export class PreciosClienteService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryPrecioDto) {
    const { skip, take } = paginar(query);
    const where: any = {};
    if (query.idCliente) where.idCliente = parseInt(query.idCliente);
    if (query.idProducto) where.idProducto = parseInt(query.idProducto);
    const [data, total] = await Promise.all([
      this.prisma.preciosCliente.findMany({ skip, take, where, include: { cliente: true, producto: true }, orderBy: { fechaCreacion: 'desc' } }),
      this.prisma.preciosCliente.count({ where }),
    ]);
    return { data, total, skip, take };
  }

  async findOne(id: number) {
    const p = await this.prisma.preciosCliente.findUnique({ where: { idPrecio: id }, include: { cliente: true, producto: true } });
    if (!p) throw new NotFoundException('Precio no encontrado');
    return p;
  }

  async alertasMargen() {
    return this.prisma.preciosCliente.findMany({
      where: { alertaMargen: true },
      include: { cliente: true, producto: true },
      orderBy: { margenActual: 'asc' },
    });
  }

  async create(dto: CreatePrecioClienteDto) {
    const producto = await this.prisma.productos.findUnique({ where: { idProducto: dto.idProducto } });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    // Un producto solo puede tener UN precio por cliente.
    const existente = await this.prisma.preciosCliente.findFirst({
      where: { idCliente: dto.idCliente, idProducto: dto.idProducto },
      select: { precioVenta: true },
    });
    if (existente) {
      throw new BadRequestException(
        `El producto "${producto.nombreProducto}" ya tiene un valor asignado a este cliente ($ ${Number(existente.precioVenta).toLocaleString('es-CO')}). Edite el precio existente en lugar de crear otro.`,
      );
    }
    const margen = dto.precioVenta > 0
      ? ((dto.precioVenta - Number(producto.costoBase)) / dto.precioVenta) * 100
      : 0;
    const umbral = Number(process.env.UMBRAL_MARGEN || 30);
    let creado;
    try {
      creado = await this.prisma.preciosCliente.create({
        data: {
          idCliente: dto.idCliente,
          idProducto: dto.idProducto,
          precioVenta: new Prisma.Decimal(Number(dto.precioVenta)),
          margenActual: new Prisma.Decimal(Number(margen)),
          alertaMargen: dto.precioVenta > 0 && margen < umbral, // precio 0 = sin precio de venta (p. ej. Cliente Catering): no genera alerta
        },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new BadRequestException(`El producto "${producto.nombreProducto}" ya tiene un valor asignado a este cliente. Edite el precio existente en lugar de crear otro.`);
      }
      throw new BadRequestException(`Error al crear precio: ${e?.message || 'ver log'} (meta: ${JSON.stringify(e?.meta || {})})`);
    }
    // Devolver datos planos evitando Decimal/objetos que puedan romper la
    // serializacion global del JSON de NestJS.
    return {
      idPrecio: creado.idPrecio,
      idCliente: creado.idCliente,
      idProducto: creado.idProducto,
      precioVenta: Number(creado.precioVenta),
      margenActual: Number(creado.margenActual),
      alertaMargen: creado.alertaMargen,
      fechaCreacion: creado.fechaCreacion,
    };
  }

  async update(id: number, dto: UpdatePrecioClienteDto) {
    const actual = await this.findOne(id);
    const precioVenta = dto.precioVenta ?? Number(actual.precioVenta);
    const costoBase = Number((actual.producto as any).costoBase || 0);
    const margen = precioVenta > 0 ? ((precioVenta - costoBase) / precioVenta) * 100 : 0;
    const umbral = Number(process.env.UMBRAL_MARGEN || 30);
    const data: any = { ...dto };
    if (dto.precioVenta !== undefined) {
      data.precioVenta = new Prisma.Decimal(dto.precioVenta);
      data.margenActual = new Prisma.Decimal(margen);
      data.alertaMargen = precioVenta > 0 && margen < umbral;
      data.fechaUltimaActualizacion = new Date();
    }
    return this.prisma.preciosCliente.update({ where: { idPrecio: id }, data });
  }

  async remove(id: number) {
    await this.findOne(id);
    return this.prisma.preciosCliente.delete({ where: { idPrecio: id } });
  }

  // Actualizacion masiva de precios recibida desde la UI (PATCH /bulk).
  // `cambios` es un arreglo de { id, precio_venta }.
  async bulkUpdate(cambios: { id: number; precio_venta?: number }[]) {
    if (!Array.isArray(cambios)) throw new BadRequestException('cambios debe ser un arreglo');
    const umbral = Number(process.env.UMBRAL_MARGEN || 30);
    const actualizados: number[] = [];
    const errores: { id: number; mensaje: string }[] = [];

    for (const c of cambios) {
      try {
        const id = Number(c.id);
        if (!id) continue;
        const actual = await this.findOne(id);
        const precioVenta = c.precio_venta !== undefined ? Number(c.precio_venta) : Number(actual.precioVenta);
        const costoBase = Number((actual.producto as any)?.costoBase || 0);
        const margen = precioVenta > 0 ? ((precioVenta - costoBase) / precioVenta) * 100 : 0;
        await this.prisma.preciosCliente.update({
          where: { idPrecio: id },
          data: {
            precioVenta: new Prisma.Decimal(precioVenta),
            margenActual: new Prisma.Decimal(margen),
            alertaMargen: precioVenta > 0 && margen < umbral, // precio 0 = sin precio de venta (p. ej. Cliente Catering): no genera alerta
            fechaUltimaActualizacion: new Date(),
          },
        });
        actualizados.push(id);
      } catch (e: any) {
        errores.push({ id: Number(c.id), mensaje: e?.message || 'Error al actualizar' });
      }
    }

    return { actualizados: actualizados.length, ids: actualizados, errores };
  }

  async aumentoIpc(dto: AumentoIpcDto) {
    const factor = 1 + dto.porcentaje / 100;
    const where: any = {};
    if (dto.modo === 'PRODUCTO_CLIENTE') {
      if (!dto.idCliente || !dto.idProducto) throw new BadRequestException('idCliente e idProducto requeridos');
      where.idCliente = dto.idCliente;
      where.idProducto = dto.idProducto;
    } else if (dto.modo === 'PRODUCTO_GLOBAL') {
      if (!dto.idProducto) throw new BadRequestException('idProducto requerido');
      where.idProducto = dto.idProducto;
    }
    const precios = await this.prisma.preciosCliente.findMany({ where, include: { producto: true } });
    const umbral = Number(process.env.UMBRAL_MARGEN || 30);
    const actualizados: number[] = [];
    for (const p of precios) {
      const nuevoPrecio = Number(p.precioVenta) * factor;
      const costoBase = Number((p.producto as any).costoBase || 0);
      const margen = nuevoPrecio > 0 ? ((nuevoPrecio - costoBase) / nuevoPrecio) * 100 : 0;
      await this.prisma.preciosCliente.update({
        where: { idPrecio: p.idPrecio },
        data: {
          precioVenta: new Prisma.Decimal(nuevoPrecio),
          aumentoIpc: new Prisma.Decimal(dto.porcentaje),
          margenActual: new Prisma.Decimal(margen),
          alertaMargen: nuevoPrecio > 0 && margen < umbral, // precio 0 = sin precio de venta (p. ej. Cliente Catering): no genera alerta
          fechaUltimaActualizacion: new Date(),
        },
      });
      actualizados.push(p.idPrecio);
    }
    return { actualizados: actualizados.length, ids: actualizados };
  }
}
