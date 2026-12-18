import * as XLSX from 'xlsx'

/** Informe de inventario del panel de Productos: filtros, hojas por grupo y libro de Excel. */

export type GrupoInventario = 'SNACKS' | 'INSUMOS' | 'TERMINADOS'
export type EstadoStock = 'TODOS' | 'OK' | 'BAJO_MINIMO' | 'SIN_STOCK'
export type EstadoActivo = 'TODOS' | 'ACTIVOS' | 'INACTIVOS'

export interface ProductoInventario {
  id: number
  idProveedor?: number | null
  codigo_barras: string
  nombre: string
  tipo: 'ESTANDAR' | 'MATERIA_PRIMA' | 'DOSIFICADO'
  categoria_insumo?: string | null
  unidad_compra: string
  unidad_consumo: string
  equivalencia: number
  costo_base: number
  iva: number
  costo_total: number
  stock_actual: number
  stock_min: number
  stock_max: number
  activo?: boolean
  variantes?: string[]
  /** Terminados café: costo de la receta sin mezclador y estado del costo con mezclador. */
  costo_sin_mezclador?: number | null
  mezclador?: 'OK' | 'PENDIENTE' | 'NA'
}

const TIPOS_VALIDOS = ['ESTANDAR', 'MATERIA_PRIMA', 'DOSIFICADO'] as const

const normalizarTipo = (t: unknown): ProductoInventario['tipo'] => {
  if (typeof t === 'string') {
    const up = t.trim().toUpperCase()
    if ((TIPOS_VALIDOS as readonly string[]).includes(up)) return up as ProductoInventario['tipo']
    if (up.includes('MATERIA')) return 'MATERIA_PRIMA'
    if (up.includes('DOSIF')) return 'DOSIFICADO'
  }
  return 'ESTANDAR'
}

/** Convierte un producto tal como lo devuelve el servidor al formato que usa la descarga de inventario. */
export const mapearProductoInventario = (p: any): ProductoInventario & { tipo_cafe?: 'SOLUBLE' | 'GRANO' | null } => ({
  id: Number(p.idProducto),
  idProveedor: (p.idProveedor as number | null) ?? null,
  codigo_barras: p.codigoBarras || p.codigo_barras || '',
  nombre: p.nombreProducto || p.nombre_producto || p.nombre || '',
  tipo: normalizarTipo(p.tipoProducto ?? p.Tipo_Producto ?? p.tipo),
  categoria_insumo: (p.categoriaInsumo ?? p.categoria_insumo ?? null) || null,
  tipo_cafe: (p.tipoCafe ?? p.tipo_cafe ?? null) || null,
  unidad_compra: p.unidadCompra || p.unidad_compra || 'Unidad',
  unidad_consumo: p.unidadConsumo || p.unidad_consumo || 'Unidad',
  equivalencia: Number(p.equivalencia || 1),
  costo_base: Number(p.costoBase || p.costo_base || 0),
  iva: Number(p.porcentajeImp || p.IVA || p.iva || 0),
  costo_total: Number(p.costoTotal || p.costo_total || 0),
  stock_actual: Number(p.stockActual || p.stock_actual || 0),
  stock_min: Number(p.stockMin || p.stock_min || 0),
  stock_max: Number(p.stockMax || p.stock_max || 0),
  activo: p.estado !== false,
  variantes: Array.isArray(p.variantesCafe) ? p.variantesCafe : [],
  costo_sin_mezclador: p.costoSinMezclador != null ? Number(p.costoSinMezclador) : null,
  mezclador: p.mezclador === 'OK' || p.mezclador === 'PENDIENTE' || p.mezclador === 'NA' ? p.mezclador : undefined,
})

export interface FiltrosInventario {
  grupos: GrupoInventario[]
  proveedores: number[] // -1 = sin proveedor
  categorias: string[]
  estadoStock: EstadoStock
  estadoActivo: EstadoActivo
  costoMin?: number | null
  costoMax?: number | null
  texto: string
}

export interface RecetaEstandarFila {
  producto: string
  variante: string
  categoria: string
  dosis: number
  unidad: string
}

export const GRUPOS: { clave: GrupoInventario; hoja: string; titulo: string }[] = [
  { clave: 'SNACKS', hoja: 'Snacks', titulo: 'Snacks (estándar)' },
  { clave: 'INSUMOS', hoja: 'Insumos', titulo: 'Insumos (materia prima)' },
  { clave: 'TERMINADOS', hoja: 'Terminados café', titulo: 'Productos terminados café' },
]

export const grupoDe = (p: Pick<ProductoInventario, 'tipo'>): GrupoInventario =>
  p.tipo === 'MATERIA_PRIMA' ? 'INSUMOS' : p.tipo === 'DOSIFICADO' ? 'TERMINADOS' : 'SNACKS'

export const estadoStockDe = (p: ProductoInventario): Exclude<EstadoStock, 'TODOS'> | 'NA' => {
  if (p.tipo === 'DOSIFICADO') return 'NA'
  if (p.stock_actual <= 0) return 'SIN_STOCK'
  if (p.stock_actual <= p.stock_min) return 'BAJO_MINIMO'
  return 'OK'
}
const ETIQUETA_STOCK: Record<string, string> = { OK: 'OK', BAJO_MINIMO: 'Bajo mínimo', SIN_STOCK: 'Sin stock', NA: 'No maneja stock' }

export const valorInventario = (p: ProductoInventario) => (p.tipo === 'DOSIFICADO' ? 0 : p.stock_actual * p.costo_total)

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function filtrarProductos(data: ProductoInventario[], f: FiltrosInventario): ProductoInventario[] {
  const texto = sinTildes(f.texto.trim())
  return data.filter((p) => {
    if (!f.grupos.includes(grupoDe(p))) return false
    if (f.proveedores.length && !f.proveedores.includes(p.idProveedor ? Number(p.idProveedor) : -1)) return false
    if (f.categorias.length && !f.categorias.includes((p.categoria_insumo || '').toUpperCase())) return false
    if (f.estadoStock !== 'TODOS' && estadoStockDe(p) !== f.estadoStock) return false
    const activo = p.activo !== false
    if (f.estadoActivo === 'ACTIVOS' && !activo) return false
    if (f.estadoActivo === 'INACTIVOS' && activo) return false
    if (f.costoMin != null && p.costo_total < f.costoMin) return false
    if (f.costoMax != null && p.costo_total > f.costoMax) return false
    if (texto && !sinTildes(`${p.nombre} ${p.codigo_barras}`).includes(texto)) return false
    return true
  })
}

type Formato = 'texto' | 'entero' | 'decimal' | 'pesos' | 'porcentaje'
interface Columna {
  clave: string
  titulo: string
  grupos: GrupoInventario[]
  formato: Formato
  ancho: number
  valor: (p: ProductoInventario, ctx: ContextoInventario) => string | number
}
interface ContextoInventario {
  proveedor: (id?: number | null) => string
  categoria: (c?: string | null) => string
}

const TODOS: GrupoInventario[] = ['SNACKS', 'INSUMOS', 'TERMINADOS']
const CON_STOCK: GrupoInventario[] = ['SNACKS', 'INSUMOS']

export const COLUMNAS: Columna[] = [
  { clave: 'codigo', titulo: 'Código de barras', grupos: TODOS, formato: 'texto', ancho: 18, valor: (p) => p.codigo_barras || '' },
  { clave: 'nombre', titulo: 'Nombre', grupos: TODOS, formato: 'texto', ancho: 38, valor: (p) => p.nombre },
  { clave: 'proveedor', titulo: 'Proveedor', grupos: CON_STOCK, formato: 'texto', ancho: 28, valor: (p, c) => c.proveedor(p.idProveedor) || 'Sin asignar' },
  { clave: 'categoria', titulo: 'Categoría de insumo', grupos: ['INSUMOS'], formato: 'texto', ancho: 20, valor: (p, c) => c.categoria(p.categoria_insumo) },
  { clave: 'variantes', titulo: 'Variantes con receta', grupos: ['TERMINADOS'], formato: 'texto', ancho: 24, valor: (p) => (p.variantes || []).join(', ') },
  { clave: 'unidades', titulo: 'Unidad de compra', grupos: ['INSUMOS'], formato: 'texto', ancho: 16, valor: (p) => p.unidad_compra },
  { clave: 'unidadConsumo', titulo: 'Unidad de consumo', grupos: ['INSUMOS'], formato: 'texto', ancho: 16, valor: (p) => p.unidad_consumo },
  { clave: 'equivalencia', titulo: 'Equivalencia (gramos o unidades por empaque)', grupos: ['INSUMOS'], formato: 'decimal', ancho: 22, valor: (p) => p.equivalencia },
  { clave: 'costoBase', titulo: 'Costo base', grupos: CON_STOCK, formato: 'pesos', ancho: 14, valor: (p) => p.costo_base },
  { clave: 'costoSinMezclador', titulo: 'Costo base sin mezclador', grupos: ['TERMINADOS'], formato: 'pesos', ancho: 22, valor: (p) => p.costo_sin_mezclador ?? p.costo_base },
  { clave: 'costoConMezclador', titulo: 'Costo base con mezclador', grupos: ['TERMINADOS'], formato: 'pesos', ancho: 24,
    valor: (p) => (p.mezclador === 'PENDIENTE' ? 'Pendiente (sin insumo mezclador)' : p.mezclador === 'NA' ? 'No lleva mezclador' : p.costo_base) },
  { clave: 'iva', titulo: 'IVA', grupos: CON_STOCK, formato: 'porcentaje', ancho: 8, valor: (p) => p.iva },
  { clave: 'costoTotal', titulo: 'Costo total + IVA', grupos: CON_STOCK, formato: 'pesos', ancho: 16, valor: (p) => p.costo_total },
  { clave: 'costoConsumo', titulo: 'Costo por unidad de consumo', grupos: ['INSUMOS'], formato: 'decimal', ancho: 18, valor: (p) => (p.equivalencia > 0 ? p.costo_base / p.equivalencia : 0) },
  { clave: 'stock', titulo: 'Stock actual', grupos: CON_STOCK, formato: 'entero', ancho: 12, valor: (p) => p.stock_actual },
  { clave: 'stockConsumo', titulo: 'Stock en unidad de consumo', grupos: ['INSUMOS'], formato: 'decimal', ancho: 18, valor: (p) => p.stock_actual * p.equivalencia },
  { clave: 'stockMin', titulo: 'Stock mínimo', grupos: CON_STOCK, formato: 'entero', ancho: 12, valor: (p) => p.stock_min },
  { clave: 'stockMax', titulo: 'Stock máximo', grupos: CON_STOCK, formato: 'entero', ancho: 12, valor: (p) => p.stock_max },
  { clave: 'estadoStock', titulo: 'Estado del stock', grupos: CON_STOCK, formato: 'texto', ancho: 16, valor: (p) => ETIQUETA_STOCK[estadoStockDe(p)] },
  { clave: 'valor', titulo: 'Valor en inventario (stock × costo total)', grupos: CON_STOCK, formato: 'pesos', ancho: 22, valor: (p) => valorInventario(p) },
  { clave: 'activo', titulo: 'Activo', grupos: TODOS, formato: 'texto', ancho: 9, valor: (p) => (p.activo === false ? 'No' : 'Sí') },
]

/** Columnas que el usuario puede quitar (el nombre siempre va). */
export const COLUMNAS_OPCIONALES = COLUMNAS.filter((c) => c.clave !== 'nombre')

const FORMATOS: Partial<Record<Formato, string>> = {
  entero: '#,##0', decimal: '#,##0.##', pesos: '"$" #,##0', porcentaje: '0%',
}

function hojaDeTabla(encabezados: string[], filas: (string | number)[][], formatos: Formato[], anchos: number[], vacio: string) {
  const aoa: (string | number)[][] = [encabezados, ...(filas.length ? filas : [[vacio]])]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  filas.forEach((fila, i) => fila.forEach((v, j) => {
    const celda = ws[XLSX.utils.encode_cell({ r: i + 1, c: j })]
    const z = FORMATOS[formatos[j]]
    if (celda && typeof v === 'number' && z) celda.z = z
  }))
  ws['!cols'] = anchos.map((wch) => ({ wch }))
  if (filas.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: filas.length, c: encabezados.length - 1 }) }
  return ws
}

export function descripcionFiltros(f: FiltrosInventario, ctx: ContextoInventario & { nombresProveedores: (ids: number[]) => string }): string[] {
  const l: string[] = []
  l.push(`Grupos: ${GRUPOS.filter((g) => f.grupos.includes(g.clave)).map((g) => g.titulo).join(', ') || 'ninguno'}`)
  if (f.proveedores.length) l.push(`Proveedor: ${ctx.nombresProveedores(f.proveedores)}`)
  if (f.categorias.length) l.push(`Categoría de insumo: ${f.categorias.map((c) => ctx.categoria(c)).join(', ')}`)
  if (f.estadoStock !== 'TODOS') l.push(`Estado del stock: ${ETIQUETA_STOCK[f.estadoStock]}`)
  if (f.estadoActivo !== 'TODOS') l.push(`Productos: ${f.estadoActivo === 'ACTIVOS' ? 'solo activos' : 'solo inactivos'}`)
  if (f.costoMin != null) l.push(`Costo total desde: ${f.costoMin}`)
  if (f.costoMax != null) l.push(`Costo total hasta: ${f.costoMax}`)
  if (f.texto.trim()) l.push(`Texto: "${f.texto.trim()}"`)
  return l
}

/** Fecha y hora de Bogotá como "2026-12-02 15:30". */
export function ahoraBogota(fecha = new Date()): string {
  return fecha.toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16)
}

export function construirLibro(opts: {
  productos: ProductoInventario[]
  filtros: FiltrosInventario
  columnas: string[] // claves elegidas (el nombre se agrega siempre)
  ctx: ContextoInventario & { nombresProveedores: (ids: number[]) => string }
  recetas?: RecetaEstandarFila[] | null
  generado?: string
}): XLSX.WorkBook {
  const { productos, filtros, ctx, recetas } = opts
  const elegidas = new Set([...opts.columnas, 'nombre'])
  const libro = XLSX.utils.book_new()

  const resumen: (string | number)[][] = [
    ['Inventario de productos'],
    ['Generado (hora Bogotá)', opts.generado ?? ahoraBogota()],
    ['Productos exportados', productos.length],
    [],
    ['Filtros aplicados'],
    ...descripcionFiltros(filtros, ctx).map((t) => [t]),
    [],
    ['Grupo', 'Productos', 'Bajo mínimo', 'Sin stock', 'Valor en inventario'],
  ]
  const filasGrupos: (string | number)[][] = []
  for (const g of GRUPOS.filter((x) => filtros.grupos.includes(x.clave))) {
    const delGrupo = productos.filter((p) => grupoDe(p) === g.clave)
    filasGrupos.push([
      g.titulo, delGrupo.length,
      delGrupo.filter((p) => estadoStockDe(p) === 'BAJO_MINIMO').length,
      delGrupo.filter((p) => estadoStockDe(p) === 'SIN_STOCK').length,
      delGrupo.reduce((s, p) => s + valorInventario(p), 0),
    ])
  }
  const total = filasGrupos.reduce((a, f) => a.map((v, i) => (i === 0 ? 'Total' : Number(v) + Number(f[i]))), ['Total', 0, 0, 0, 0] as (string | number)[])
  resumen.push(...filasGrupos, ...(filasGrupos.length > 1 ? [total] : []))
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen)
  const inicioTabla = resumen.length - filasGrupos.length - (filasGrupos.length > 1 ? 1 : 0)
  for (let r = inicioTabla; r < resumen.length; r++) {
    const c = wsResumen[XLSX.utils.encode_cell({ r, c: 4 })]
    if (c && typeof c.v === 'number') c.z = FORMATOS.pesos
  }
  wsResumen['!cols'] = [{ wch: 36 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 22 }]
  XLSX.utils.book_append_sheet(libro, wsResumen, 'Resumen')

  for (const g of GRUPOS.filter((x) => filtros.grupos.includes(x.clave))) {
    const cols = COLUMNAS.filter((c) => c.grupos.includes(g.clave) && elegidas.has(c.clave))
    const filas = productos
      .filter((p) => grupoDe(p) === g.clave)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map((p) => cols.map((c) => c.valor(p, ctx)))
    XLSX.utils.book_append_sheet(
      libro,
      hojaDeTabla(cols.map((c) => c.titulo), filas, cols.map((c) => c.formato), cols.map((c) => c.ancho), 'Sin productos con estos filtros'),
      g.hoja,
    )
  }

  if (recetas) {
    const filas = recetas.map((r) => [r.producto, r.variante, r.categoria, r.dosis, r.unidad])
    XLSX.utils.book_append_sheet(
      libro,
      hojaDeTabla(['Producto terminado', 'Variante', 'Categoría de insumo', 'Dosis por taza', 'Unidad'], filas,
        ['texto', 'texto', 'texto', 'decimal', 'texto'], [26, 14, 22, 16, 10], 'Sin recetas cargadas'),
      'Recetas estándar',
    )
  }
  return libro
}

export const nombreArchivo = (generado = ahoraBogota()) => `inventario_productos_${generado.replace(' ', '_').replace(':', '')}.xlsx`
