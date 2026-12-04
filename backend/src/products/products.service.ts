import { contextoMovimiento } from '../common/movimiento-inventario';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductoDto, UpdateProductoDto, QueryProductoDto } from './dto/producto.dto';
import { Prisma } from '@prisma/client';
import { bloquearCostos, costosPorCategoria, recalcularPorMateriasPrimas, recalcularReceta } from '../common/costo-receta';
import { costoRecetaEstandar, esCategoriaInsumo, nombreCategoria, tipoCafeDeCategoria, unidadCategoria } from '../common/receta-cafe';
import { paginar } from '../common/paginacion';
import { costoConIva } from '../common/iva';

const SIN_EMPAQUE = { categoriaInsumo: null, tipoCafe: null, unidadCompra: 'Unidad', unidadConsumo: 'Unidad', equivalencia: 1 };

const TIPOS_VALIDOS = ['ESTANDAR', 'MATERIA_PRIMA', 'DOSIFICADO'] as const;

const firstNonEmpty = (...vals: any[]): any => {
  for (const v of vals) if (v !== undefined && v !== null && v !== '') return v;
  return undefined;
};

function normalizeProductoInput(dto: CreateProductoDto | UpdateProductoDto) {
  const nombre = firstNonEmpty(dto.nombreProducto, dto.nombre, dto.nombre_producto);
  const codigoBarras = firstNonEmpty(dto.codigoBarras, dto.codigo_barras, dto.sku);
  const tipoProductoRaw = firstNonEmpty(dto.tipoProducto, dto.Tipo_Producto, dto.tipo, dto.categoria);
  let tipoProducto: string | undefined = undefined;
  if (typeof tipoProductoRaw === 'string') {
    const up = tipoProductoRaw.trim().toUpperCase().replace(/ /g, '_');
    if ((TIPOS_VALIDOS as readonly string[]).includes(up)) tipoProducto = up;
    else {
      if (up.includes('MATERIA') || up === 'MP') tipoProducto = 'MATERIA_PRIMA';
      else if (up.includes('DOSIF')) tipoProducto = 'DOSIFICADO';
      else tipoProducto = 'ESTANDAR';
    }
  }
  const result: any = {};
  if (nombre !== undefined) result.nombreProducto = String(nombre).slice(0, 250);
  if (codigoBarras !== undefined) result.codigoBarras = String(codigoBarras).slice(0, 100);
  if (tipoProducto !== undefined) result.tipoProducto = tipoProducto;
  // Categoría de insumo (café, vaso, mezclador...): campo independiente del tipo técnico
  if (dto.categoriaInsumo === null || dto.categoria_insumo === null) result.categoriaInsumo = null;
  const categoriaInsumo = firstNonEmpty(dto.categoriaInsumo, dto.categoria_insumo);
  if (categoriaInsumo !== undefined) {
    const clave = String(categoriaInsumo).trim().toUpperCase();
    if (!esCategoriaInsumo(clave)) throw new BadRequestException(`Categoría de insumo inválida: ${categoriaInsumo}`);
    result.categoriaInsumo = clave;
  }
  const uc = firstNonEmpty(dto.unidadCompra, dto.unidad_compra, dto.unidad_medida);
  if (uc !== undefined) result.unidadCompra = String(uc).slice(0, 50);
  const ucons = firstNonEmpty(dto.unidadConsumo, dto.unidad_consumo, dto.unidad_medida);
  if (ucons !== undefined) result.unidadConsumo = String(ucons).slice(0, 50);
  // El tipo de café sale de la categoría de insumo; no se digita aparte.
  if (result.categoriaInsumo !== undefined) result.tipoCafe = tipoCafeDeCategoria(result.categoriaInsumo);
  const equiv = firstNonEmpty(dto.equivalencia);
  if (equiv !== undefined && !isNaN(Number(equiv))) result.equivalencia = Number(equiv);
  const costoBase = firstNonEmpty(dto.costoBase, dto.costo_base, dto.costo_unitario);
  if (costoBase !== undefined && !isNaN(Number(costoBase))) result.costoBase = Number(costoBase);
  const porcImp = firstNonEmpty(dto.porcentajeImp, dto.IVA, dto.iva);
  if (porcImp !== undefined && !isNaN(Number(porcImp))) result.porcentajeImp = Number(porcImp);
  const costoTotal = firstNonEmpty(dto.costoTotal, dto.costo_total, dto.precio_publico);
  if (costoTotal !== undefined && !isNaN(Number(costoTotal))) result.costoTotal = Number(costoTotal);
  const sMin = firstNonEmpty(dto.stockMin, dto.stock_minimo);
  if (sMin !== undefined && !isNaN(Number(sMin))) result.stockMin = Number(sMin);
  const sMax = firstNonEmpty(dto.stockMax, dto.stock_maximo);
  if (sMax !== undefined && !isNaN(Number(sMax))) result.stockMax = Number(sMax);
  const sAct = firstNonEmpty(dto.stockActual, dto.stock_actual);
  if (sAct !== undefined && !isNaN(Number(sAct))) result.stockActual = Number(sAct);
  if (typeof dto.idProveedor === 'number' || (typeof dto.idProveedor === 'string' && /^\d+$/.test(dto.idProveedor))) {
    result.idProveedor = Number(dto.idProveedor);
  }
  if (typeof dto.estado === 'boolean') result.estado = dto.estado;
  return result;
}

@Injectable()
export class ProductsService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryProductoDto) {
    const { skip, take } = paginar(query);
    const where: any = {};
    if (query.search) {
      where.OR = [
        { nombreProducto: { contains: query.search, mode: 'insensitive' } },
        { codigoBarras: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.tipo) where.tipoProducto = query.tipo;
    const [data, total] = await Promise.all([
      this.prisma.productos.findMany({
        skip,
        take,
        where,
        orderBy: { fechaCreacion: 'desc' },
        include: { proveedor: { select: { idProveedor: true, razonSocial: true } } },
      }),
      this.prisma.productos.count({ where }),
    ]);
    // Variantes de café de cada producto terminado (solo los nombres: la receta es de Recetas café).
    const ids = data.filter(p => p.tipoProducto === 'DOSIFICADO').map(p => p.idProducto);
    const lineas = ids.length ? await this.prisma.recetasEstandar.findMany({
      where: { idProdTerm: { in: ids } }, select: { idProdTerm: true, varianteCafe: true, categoriaInsumo: true, cantidadDosis: true },
    }) : [];
    // Costo del terminado sin mezclador y con él. Con mezclador queda PENDIENTE mientras no haya un insumo
    // de mezclador registrado (activo y con equivalencia) que permita valorarlo.
    const costos = ids.length ? await costosPorCategoria(this.prisma as any) : new Map();
    const conVariantes = data.map(p => {
      if (p.tipoProducto !== 'DOSIFICADO') return p;
      const propias = lineas.filter(l => l.idProdTerm === p.idProducto)
        .map(l => ({ variante: l.varianteCafe, categoria: l.categoriaInsumo, cantidad: l.cantidadDosis }));
      const variante = ['GRANO', 'SOLUBLE', 'SIN_CAFE'].find(v => propias.some(l => l.variante === v));
      const llevaMezclador = propias.some(l => l.variante === variante && l.categoria === 'MEZCLADOR');
      return {
        ...p,
        variantesCafe: [...new Set(propias.map(l => l.variante))].sort(),
        costoSinMezclador: Number(costoRecetaEstandar(propias.filter(l => l.categoria !== 'MEZCLADOR'), costos) ?? 0),
        mezclador: !llevaMezclador ? 'NA' : costos.has('MEZCLADOR') ? 'OK' : 'PENDIENTE',
      };
    });
    return { data: conVariantes, total, skip, take };
  }

  async findOne(id: number) {
    // Las recetas de café se consultan solo desde /recetas-cafe (permiso propio).
    const p = await this.prisma.productos.findUnique({ where: { idProducto: id } });
    if (!p) throw new NotFoundException('Producto no encontrado');
    return p;
  }

  async create(dto: CreateProductoDto, userId?: number) {
    const data = normalizeProductoInput(dto);
    data.tipoProducto = data.tipoProducto ?? 'ESTANDAR';
    if (data.tipoProducto === 'DOSIFICADO') {
      throw new BadRequestException('Los productos terminados de café son un catálogo fijo con su receta: se agregan por código, no desde esta pantalla');
    }
    if (data.tipoProducto === 'DOSIFICADO' && [data.costoBase, data.costoTotal, data.stockActual].some(v => v != null && Number(v) !== 0)) {
      throw new BadRequestException('El dosificado no maneja stock y su costo se calcula desde la receta');
    }
    if (!data.nombreProducto) throw new BadRequestException('El nombre del producto es obligatorio (nombre / nombreProducto)');
    if (!data.codigoBarras) data.codigoBarras = `SKU-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    data.estado = data.estado ?? true;
    data.equivalencia = data.equivalencia ?? 1;
    data.costoBase = data.costoBase ?? 0;
    data.porcentajeImp = data.porcentajeImp ?? 0;
    data.costoTotal = data.costoTotal ?? (data.costoBase ? Number(costoConIva(data.costoBase, data.porcentajeImp)) : 0);
    data.stockMin = data.stockMin ?? 0;
    data.stockMax = data.stockMax ?? 0;
    data.stockActual = data.stockActual ?? 0;
    // Empaque, fracción y equivalencia solo aplican a la materia prima; el resto se maneja por unidades.
    if (data.tipoProducto !== 'MATERIA_PRIMA') Object.assign(data, SIN_EMPAQUE);
    validarMateriaPrima(data.tipoProducto, data.categoriaInsumo, data.equivalencia);
    if (data.tipoProducto === 'MATERIA_PRIMA') ajustarUnidadesMateriaPrima(data, data.categoriaInsumo);
    return this.prisma.$transaction(async tx => {
      await bloquearCostos(tx);
      // El stock con el que nace el producto queda en el historial como INICIAL.
      await contextoMovimiento(tx, { usuario: userId, tipo: 'INICIAL', refTipo: 'PRODUCTO', motivo: dto.motivoStock?.trim() || 'Stock inicial al crear el producto' });
      const creado = await tx.productos.create({ data });
      if (creado.tipoProducto === 'MATERIA_PRIMA') await recalcularPorMateriasPrimas(tx, [creado.idProducto]);
      return creado;
    });
  }

  async update(id: number, dto: UpdateProductoDto, userId?: number) {
    const data = normalizeProductoInput(dto);
    return this.prisma.$transaction(async tx => {
      await bloquearCostos(tx);
      // Cambiar el stock desde el formulario de producto queda en el historial como MANUAL.
      await contextoMovimiento(tx, { usuario: userId, tipo: 'MANUAL', refTipo: 'PRODUCTO', refId: id, motivo: dto.motivoStock?.trim() || 'Cambio manual en el formulario de producto' });
      const previo = await tx.productos.findUnique({ where: { idProducto: id } });
      if (!previo) throw new NotFoundException('Producto no encontrado');
      const tipo = data.tipoProducto ?? previo.tipoProducto;
      if (tipo !== previo.tipoProducto && (tipo === 'DOSIFICADO' || previo.tipoProducto === 'DOSIFICADO')) {
        throw new BadRequestException('No se puede convertir un dosificado ni convertir otro producto en dosificado');
      }
      if (tipo === 'DOSIFICADO' && (data.costoBase != null || data.costoTotal != null || data.stockActual != null)) {
        throw new BadRequestException('El dosificado no maneja stock y su costo se calcula desde la receta');
      }
      if (previo.tipoProducto === 'MATERIA_PRIMA' && tipo !== 'MATERIA_PRIMA' &&
          await tx.recetasDosificados.count({ where: { idMatPrima: id } })) {
        throw new BadRequestException('El ingrediente pertenece a una receta activa');
      }
      if (tipo !== 'MATERIA_PRIMA') Object.assign(data, SIN_EMPAQUE);
      validarMateriaPrima(tipo, data.categoriaInsumo !== undefined ? data.categoriaInsumo : previo.categoriaInsumo,
        Number(data.equivalencia ?? previo.equivalencia));
      if (tipo === 'MATERIA_PRIMA') {
        ajustarUnidadesMateriaPrima(data, data.categoriaInsumo !== undefined ? data.categoriaInsumo : previo.categoriaInsumo);
      }
      if (previo.tipoProducto === 'MATERIA_PRIMA' && previo.categoriaInsumo && data.categoriaInsumo !== undefined &&
          data.categoriaInsumo !== previo.categoriaInsumo &&
          await tx.mapaMateriaPrima.count({ where: { idProducto: id, maquina: { tipo: 'CAFE' } } })) {
        throw new BadRequestException('El insumo está asignado a tolvas de cafeteras: quítelo de ellas antes de cambiar su categoría');
      }
      if (tipo !== previo.tipoProducto) {
        // El producto no puede cambiar de clase mientras esté asignado a una máquina de otro tipo.
        const enMaquinas = await tx.mapaMateriaPrima.count({
          where: { idProducto: id, maquina: tipo === 'MATERIA_PRIMA' ? { tipo: { not: 'CAFE' } } : { tipo: 'CAFE' } },
        });
        if (enMaquinas) {
          throw new BadRequestException(tipo === 'MATERIA_PRIMA'
            ? 'El producto está en espirales de máquinas de snacks, que no se surten con materia prima: quítalo de ellas primero'
            : 'El producto está como insumo en cafeteras: quítalo de ellas antes de cambiar su clase');
        }
      }
      const actualizado = await tx.productos.update({ where: { idProducto: id }, data });
      if (previo.tipoProducto === 'MATERIA_PRIMA' || tipo === 'MATERIA_PRIMA') {
        await recalcularPorMateriasPrimas(tx, [id], previo.categoriaInsumo ? [previo.categoriaInsumo] : []);
      }
      if (tipo === 'DOSIFICADO' && data.porcentajeImp != null) {
        await recalcularReceta(tx, id);
        return tx.productos.findUniqueOrThrow({ where: { idProducto: id } });
      }
      return actualizado;
    });
  }

  async remove(id: number) {
    const p = await this.findOne(id);
    if (p.tipoProducto === 'DOSIFICADO') {
      throw new BadRequestException('No se puede eliminar un producto DOSIFICADO: son productos fijos parametrizados con fórmulas internas (recetas) del sistema.');
    }
    return this.prisma.$transaction(async tx => {
      await bloquearCostos(tx);
      const eliminado = await tx.productos.delete({ where: { idProducto: id } });
      // Sin este recálculo, los terminados conservaban el costo del insumo borrado.
      if (eliminado.tipoProducto === 'MATERIA_PRIMA' && eliminado.categoriaInsumo) {
        await recalcularPorMateriasPrimas(tx, [], [eliminado.categoriaInsumo]);
      }
      return eliminado;
    });
  }
}

/**
 * Materia prima: bolsa se consume en gramos y paquete por unidades; la categoría
 * define cuál corresponde (la receta la mide en esa unidad). No se manejan líquidos.
 */
function unidadesMateriaPrima(categoria: string) {
  return unidadCategoria(categoria) === 'und'
    ? { unidadCompra: 'Paquete', unidadConsumo: 'Unidad' }
    : { unidadCompra: 'Bolsa', unidadConsumo: 'Gramo' };
}

/** Fija la unidad de compra y de consumo según la categoría; rechaza una unidad de compra que no corresponda. */
function ajustarUnidadesMateriaPrima(data: any, categoria: string | null | undefined) {
  if (!categoria) return;
  const esperadas = unidadesMateriaPrima(categoria);
  if (data.unidadCompra !== undefined && data.unidadCompra !== esperadas.unidadCompra) {
    throw new BadRequestException(`${nombreCategoria(categoria)} se compra en ${esperadas.unidadCompra.toLowerCase()} ` +
      `(se consume en ${esperadas.unidadConsumo === 'Gramo' ? 'gramos' : 'unidades'}). No se manejan líquidos.`);
  }
  Object.assign(data, esperadas);
}

function validarMateriaPrima(tipo: string, categoria: string | null | undefined, equivalencia: number) {
  if (tipo !== 'MATERIA_PRIMA') return;
  if (!categoria) throw new BadRequestException('La materia prima debe tener una categoría de insumo (café grano, leche, vaso...)');
  if (!(equivalencia > 0)) {
    throw new BadRequestException(`La equivalencia de ${nombreCategoria(categoria)} debe ser mayor que 0 (gramos o unidades por empaque)`);
  }
}

