import * as XLSX from 'xlsx'

/** Informe de inventario del módulo de Precios por cliente: filtros, hojas y libro de Excel (solo lectura). */

export interface PrecioInventario {
  id: number
  clienteId: number
  clienteNombre: string
  clienteNit?: string
  productoId: number
  productoNombre: string
  codigo?: string
  tipo?: string // ESTANDAR (snacks) | DOSIFICADO (terminados) | MATERIA_PRIMA
  proveedor?: string
  costo_total: number // costo base sin IVA
  precio_venta: number // sin IVA
  ipc?: number
  actualizado?: string | null
}

export type EstadoMargen = 'SALUDABLE' | 'BAJO' | 'CRITICO' | 'SIN_COSTO'
export const UMBRAL_SALUDABLE = 30
export const UMBRAL_CRITICO = 15

export const margenDe = (p: Pick<PrecioInventario, 'precio_venta' | 'costo_total'>) =>
  p.precio_venta > 0 ? ((p.precio_venta - p.costo_total) / p.precio_venta) * 100 : 0

export const estadoMargenDe = (p: PrecioInventario): EstadoMargen => {
  if (!p.costo_total) return 'SIN_COSTO'
  const m = margenDe(p)
  return m < UMBRAL_CRITICO ? 'CRITICO' : m < UMBRAL_SALUDABLE ? 'BAJO' : 'SALUDABLE'
}
const ETIQUETA_MARGEN: Record<EstadoMargen, string> = {
  SALUDABLE: 'Saludable (≥ 30 %)', BAJO: 'Bajo (15 % - 30 %)', CRITICO: 'Crítico (< 15 %)', SIN_COSTO: 'Sin costo registrado',
}
export const OPCIONES_MARGEN = (Object.keys(ETIQUETA_MARGEN) as EstadoMargen[]).map((v) => ({ value: v, label: ETIQUETA_MARGEN[v] }))
const ETIQUETA_TIPO: Record<string, string> = { ESTANDAR: 'Snack', DOSIFICADO: 'Terminado café', MATERIA_PRIMA: 'Insumo' }
const etiquetaTipo = (t?: string) => ETIQUETA_TIPO[t || ''] || t || ''

export interface FiltrosPrecios {
  texto: string // cliente, producto o código
  clientes: number[]
  productos: number[]
  tipos: string[]
  proveedores: string[]
  precioMin: number | null
  precioMax: number | null
  estadosMargen: EstadoMargen[]
}
export const filtrosPreciosBase = (): FiltrosPrecios => ({
  texto: '', clientes: [], productos: [], tipos: [], proveedores: [], precioMin: null, precioMax: null, estadosMargen: [],
})

export function filtrarPrecios(data: PrecioInventario[], f: FiltrosPrecios): PrecioInventario[] {
  const t = f.texto.trim().toLowerCase()
  return data.filter((p) => {
    if (t && ![p.clienteNombre, p.productoNombre, p.codigo, p.clienteNit].some((x) => (x || '').toLowerCase().includes(t))) return false
    if (f.clientes.length && !f.clientes.includes(p.clienteId)) return false
    if (f.productos.length && !f.productos.includes(p.productoId)) return false
    if (f.tipos.length && !f.tipos.includes(p.tipo || '')) return false
    if (f.proveedores.length && !f.proveedores.includes(p.proveedor || '')) return false
    if (f.precioMin != null && p.precio_venta < f.precioMin) return false
    if (f.precioMax != null && p.precio_venta > f.precioMax) return false
    if (f.estadosMargen.length && !f.estadosMargen.includes(estadoMargenDe(p))) return false
    return true
  })
}

type Formato = 'texto' | 'entero' | 'pesos' | 'porcentaje'
interface Columna { clave: string; titulo: string; formato: Formato; ancho: number; valor: (p: PrecioInventario) => string | number }

export const COLUMNAS_PRECIOS: Columna[] = [
  { clave: 'cliente', titulo: 'Cliente', formato: 'texto', ancho: 40, valor: (p) => p.clienteNombre },
  { clave: 'nit', titulo: 'NIT', formato: 'texto', ancho: 14, valor: (p) => p.clienteNit || '' },
  { clave: 'producto', titulo: 'Producto', formato: 'texto', ancho: 40, valor: (p) => p.productoNombre },
  { clave: 'codigo', titulo: 'Código de barras', formato: 'texto', ancho: 18, valor: (p) => p.codigo || '' },
  { clave: 'tipo', titulo: 'Tipo de producto', formato: 'texto', ancho: 16, valor: (p) => etiquetaTipo(p.tipo) },
  { clave: 'proveedor', titulo: 'Proveedor', formato: 'texto', ancho: 28, valor: (p) => p.proveedor || '' },
  { clave: 'costo', titulo: 'Costo base (sin IVA)', formato: 'pesos', ancho: 18, valor: (p) => p.costo_total },
  { clave: 'precio', titulo: 'Precio de venta (sin IVA)', formato: 'pesos', ancho: 22, valor: (p) => p.precio_venta },
  { clave: 'margen', titulo: 'Margen', formato: 'porcentaje', ancho: 10, valor: (p) => (p.costo_total ? margenDe(p) / 100 : '') },
  { clave: 'estadoMargen', titulo: 'Estado del margen', formato: 'texto', ancho: 22, valor: (p) => ETIQUETA_MARGEN[estadoMargenDe(p)] },
  { clave: 'ipc', titulo: 'Último aumento IPC', formato: 'porcentaje', ancho: 18, valor: (p) => (p.ipc ? p.ipc / 100 : '') },
  { clave: 'actualizado', titulo: 'Última actualización', formato: 'texto', ancho: 20, valor: (p) => p.actualizado || '' },
]
export const COLUMNAS_FIJAS_PRECIOS = ['cliente', 'producto', 'precio']
export const COLUMNAS_OPCIONALES_PRECIOS = COLUMNAS_PRECIOS.filter((c) => !COLUMNAS_FIJAS_PRECIOS.includes(c.clave))

const FORMATOS: Partial<Record<Formato, string>> = { entero: '#,##0', pesos: '"$" #,##0', porcentaje: '0.0%' }

function hojaDeTabla(encabezados: string[], filas: (string | number)[][], formatos: Formato[], anchos: number[], vacio: string) {
  const ws = XLSX.utils.aoa_to_sheet([encabezados, ...(filas.length ? filas : [[vacio]])])
  filas.forEach((fila, i) => fila.forEach((v, j) => {
    const celda = ws[XLSX.utils.encode_cell({ r: i + 1, c: j })]
    const z = FORMATOS[formatos[j]]
    if (celda && typeof v === 'number' && z) celda.z = z
  }))
  ws['!cols'] = anchos.map((wch) => ({ wch }))
  if (filas.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: filas.length, c: encabezados.length - 1 }) }
  return ws
}

export interface ContextoPrecios { nombreCliente: (id: number) => string; nombreProducto: (id: number) => string }

export function descripcionFiltrosPrecios(f: FiltrosPrecios, ctx: ContextoPrecios): string[] {
  const l: string[] = []
  if (f.texto.trim()) l.push(`Texto: "${f.texto.trim()}"`)
  if (f.clientes.length) l.push(`Cliente: ${f.clientes.map(ctx.nombreCliente).join(', ')}`)
  if (f.productos.length) l.push(`Producto: ${f.productos.map(ctx.nombreProducto).join(', ')}`)
  if (f.tipos.length) l.push(`Tipo de producto: ${f.tipos.map(etiquetaTipo).join(', ')}`)
  if (f.proveedores.length) l.push(`Proveedor: ${f.proveedores.join(', ')}`)
  if (f.estadosMargen.length) l.push(`Estado del margen: ${f.estadosMargen.map((e) => ETIQUETA_MARGEN[e]).join(', ')}`)
  if (f.precioMin != null) l.push(`Precio desde: ${f.precioMin}`)
  if (f.precioMax != null) l.push(`Precio hasta: ${f.precioMax}`)
  return l.length ? l : ['Sin filtros (todos los precios)']
}

export function ahoraBogota(fecha = new Date()): string {
  return fecha.toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16)
}

export function construirLibroPrecios(opts: {
  precios: PrecioInventario[]
  filtros: FiltrosPrecios
  columnas: string[]
  conMatriz: boolean
  ctx: ContextoPrecios
  generado?: string
}): XLSX.WorkBook {
  const { filtros, ctx } = opts
  const precios = [...opts.precios].sort((a, b) =>
    a.clienteNombre.localeCompare(b.clienteNombre, 'es') || a.productoNombre.localeCompare(b.productoNombre, 'es'))
  const elegidas = new Set([...opts.columnas, ...COLUMNAS_FIJAS_PRECIOS])
  const libro = XLSX.utils.book_new()

  const cuenta = (e: EstadoMargen) => precios.filter((p) => estadoMargenDe(p) === e).length
  const conCosto = precios.filter((p) => p.costo_total > 0)
  const margenProm = conCosto.length ? conCosto.reduce((s, p) => s + margenDe(p), 0) / conCosto.length : 0
  const resumen: (string | number)[][] = [
    ['Inventario de precios por cliente (precios y costos sin IVA)'],
    ['Generado (hora Bogotá)', opts.generado ?? ahoraBogota()],
    ['Precios exportados', precios.length],
    ['Clientes', new Set(precios.map((p) => p.clienteId)).size],
    ['Productos', new Set(precios.map((p) => p.productoId)).size],
    [],
    ['Filtros aplicados'],
    ...descripcionFiltrosPrecios(filtros, ctx).map((t) => [t]),
    [],
    ['Margen', 'Precios'],
    ...(Object.keys(ETIQUETA_MARGEN) as EstadoMargen[]).map((e) => [ETIQUETA_MARGEN[e], cuenta(e)]),
    [],
    ['Margen promedio (solo precios con costo)', conCosto.length ? Number((margenProm / 100).toFixed(4)) : ''],
  ]
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen)
  const celdaProm = wsResumen[XLSX.utils.encode_cell({ r: resumen.length - 1, c: 1 })]
  if (celdaProm && typeof celdaProm.v === 'number') celdaProm.z = '0.0%'
  wsResumen['!cols'] = [{ wch: 46 }, { wch: 22 }]
  XLSX.utils.book_append_sheet(libro, wsResumen, 'Resumen')

  const cols = COLUMNAS_PRECIOS.filter((c) => elegidas.has(c.clave))
  XLSX.utils.book_append_sheet(
    libro,
    hojaDeTabla(cols.map((c) => c.titulo), precios.map((p) => cols.map((c) => c.valor(p))), cols.map((c) => c.formato), cols.map((c) => c.ancho), 'Sin precios con estos filtros'),
    'Precios',
  )

  if (opts.conMatriz) {
    // Una fila por producto y una columna por cliente (vacío = el cliente no maneja ese producto).
    const clientes = [...new Map(precios.map((p) => [p.clienteId, p.clienteNombre])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'))
    const productos = [...new Map(precios.map((p) => [p.productoId, p])).values()].sort((a, b) => a.productoNombre.localeCompare(b.productoNombre, 'es'))
    const porPar = new Map(precios.map((p) => [`${p.clienteId}|${p.productoId}`, p.precio_venta]))
    const filas = productos.map((pr) => [pr.productoNombre, pr.codigo || '', ...clientes.map(([id]) => porPar.get(`${id}|${pr.productoId}`) ?? '')])
    XLSX.utils.book_append_sheet(
      libro,
      hojaDeTabla(['Producto', 'Código de barras', ...clientes.map(([, n]) => n)], filas as (string | number)[][],
        ['texto', 'texto', ...clientes.map(() => 'pesos' as Formato)], [40, 18, ...clientes.map(() => 22)], 'Sin precios con estos filtros'),
      'Matriz cliente x producto',
    )
  }
  return libro
}

export const nombreArchivoPrecios = (generado = ahoraBogota()) => `inventario_precios_${generado.replace(' ', '_').replace(':', '')}.xlsx`
