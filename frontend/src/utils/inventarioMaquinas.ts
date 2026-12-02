import * as XLSX from 'xlsx'

/** Informe de inventario del módulo de Máquinas: filtros, hojas y libro de Excel (solo lectura). */

export type EstadoMaquina = 'OPERANDO' | 'FUERA_SERVICIO' | 'MANTENIMIENTO'

export interface EspiralInventario {
  espiral: string
  productoNombre?: string
  productoCategoria?: string
  capacidad_max: number
  cantidad_actual: number
  porcentajeCliente?: number
  precio_venta_cliente?: number | null
  lecturaInicial?: number
}
export interface BotonInventario {
  boton: string
  productoNombre?: string
  varianteCafe?: string | null
  porcentajeCliente?: number
  precio_venta_cliente?: number | null
  lecturaInicial?: number
}
export interface MaquinaInventario {
  id: number
  serial: string
  marca: string
  tipo: 'SNACK' | 'CAFE'
  tipoNegociacion?: string
  lecturaNrqEspiral?: string
  fechaInicioFacturacion?: string | null
  llevaMezclador?: boolean
  clienteId: number
  clienteNombre: string
  operadorId: number
  operadorNombre: string
  zona: string
  base: number
  estado: EstadoMaquina
  mediosPago?: {
    efectivo?: boolean; veos?: boolean; datafono?: boolean; cupos?: boolean
    serialVeos?: string; serialDatafono?: string; serialCupos?: string
    serialEfectivoMonedero?: string; serialEfectivoBilletero?: string
  }
  espirales?: EspiralInventario[]
  botonesNRQ?: BotonInventario[]
}

export interface FiltrosMaquinas {
  texto: string // serial
  marcas: string[]
  tipos: ('SNACK' | 'CAFE')[]
  clientes: number[]
  operadores: number[] // -1 = sin operador
  zonas: string[]
  baseMin: number | null
  baseMax: number | null
  soloBaseCero: boolean
  estados: EstadoMaquina[]
}

export const filtrosMaquinasBase = (): FiltrosMaquinas => ({
  texto: '', marcas: [], tipos: [], clientes: [], operadores: [], zonas: [], baseMin: null, baseMax: null, soloBaseCero: false, estados: [],
})

const ETIQUETA_TIPO = { SNACK: 'Snacks', CAFE: 'Café' } as const
const ETIQUETA_ESTADO: Record<EstadoMaquina, string> = { OPERANDO: 'Operando', MANTENIMIENTO: 'Mantenimiento', FUERA_SERVICIO: 'Fuera de servicio' }
const ETIQUETA_VARIANTE: Record<string, string> = { GRANO: 'Grano', SOLUBLE: 'Soluble', SIN_CAFE: 'Sin café' }

export function filtrarMaquinas(data: MaquinaInventario[], f: FiltrosMaquinas): MaquinaInventario[] {
  const t = f.texto.trim().toLowerCase()
  return data.filter((m) => {
    if (t && !(m.serial || '').toLowerCase().includes(t.replace(/[^0-9a-z]/g, ''))) return false
    if (f.marcas.length && !f.marcas.includes(m.marca || '')) return false
    if (f.tipos.length && !f.tipos.includes(m.tipo)) return false
    if (f.clientes.length && !f.clientes.includes(Number(m.clienteId))) return false
    if (f.operadores.length && !f.operadores.includes(m.operadorId ? Number(m.operadorId) : -1)) return false
    if (f.zonas.length && !f.zonas.includes(m.zona || '')) return false
    if (f.estados.length && !f.estados.includes(m.estado)) return false
    const base = Number(m.base || 0)
    if (f.soloBaseCero && base !== 0) return false
    if (f.baseMin != null && base < f.baseMin) return false
    if (f.baseMax != null && base > f.baseMax) return false
    return true
  })
}

type Formato = 'texto' | 'entero' | 'pesos' | 'porcentaje'
interface Columna { clave: string; titulo: string; formato: Formato; ancho: number; valor: (m: MaquinaInventario) => string | number }

const medios = (m: MaquinaInventario) => {
  const mp = m.mediosPago ?? {}
  return ['Efectivo', mp.veos && 'Veos', mp.datafono && 'Datáfono', mp.cupos && 'Cupos'].filter(Boolean).join(', ')
}

export const COLUMNAS_MAQUINAS: Columna[] = [
  { clave: 'serial', titulo: 'Serial', formato: 'texto', ancho: 16, valor: (m) => m.serial },
  { clave: 'marca', titulo: 'Marca', formato: 'texto', ancho: 16, valor: (m) => m.marca || '' },
  { clave: 'tipo', titulo: 'Tipo', formato: 'texto', ancho: 10, valor: (m) => ETIQUETA_TIPO[m.tipo] ?? m.tipo },
  { clave: 'cliente', titulo: 'Cliente', formato: 'texto', ancho: 38, valor: (m) => m.clienteNombre || '' },
  { clave: 'operador', titulo: 'Operador', formato: 'texto', ancho: 24, valor: (m) => m.operadorNombre || 'Sin operador' },
  { clave: 'zona', titulo: 'Zona', formato: 'texto', ancho: 22, valor: (m) => m.zona || '' },
  { clave: 'base', titulo: 'Base ($)', formato: 'pesos', ancho: 14, valor: (m) => Number(m.base || 0) },
  { clave: 'estado', titulo: 'Estado', formato: 'texto', ancho: 16, valor: (m) => ETIQUETA_ESTADO[m.estado] ?? m.estado },
  { clave: 'negociacion', titulo: 'Negociación', formato: 'texto', ancho: 14, valor: (m) => (m.tipoNegociacion === 'ESPECIAL' ? 'Especial' : 'Normal') },
  { clave: 'lectura', titulo: 'Lectura de espirales', formato: 'texto', ancho: 18, valor: (m) => (m.lecturaNrqEspiral === 'CADA_VISITA' ? 'Cada visita' : 'Corte de mes') },
  { clave: 'inicioFact', titulo: 'Inicio de facturación', formato: 'texto', ancho: 18, valor: (m) => m.fechaInicioFacturacion || '' },
  { clave: 'mezclador', titulo: 'Lleva mezclador', formato: 'texto', ancho: 15, valor: (m) => (m.tipo === 'CAFE' ? (m.llevaMezclador === false ? 'No' : 'Sí') : '') },
  { clave: 'medios', titulo: 'Medios de pago', formato: 'texto', ancho: 30, valor: medios },
  { clave: 'serialVeos', titulo: 'Serial Veos', formato: 'texto', ancho: 18, valor: (m) => m.mediosPago?.serialVeos || '' },
  { clave: 'serialDatafono', titulo: 'Serial datáfono', formato: 'texto', ancho: 18, valor: (m) => m.mediosPago?.serialDatafono || '' },
  { clave: 'serialCupos', titulo: 'Serial cupos', formato: 'texto', ancho: 18, valor: (m) => m.mediosPago?.serialCupos || '' },
  { clave: 'serialMonedero', titulo: 'Serial monedero', formato: 'texto', ancho: 18, valor: (m) => m.mediosPago?.serialEfectivoMonedero || '' },
  { clave: 'serialBilletero', titulo: 'Serial billetero', formato: 'texto', ancho: 18, valor: (m) => m.mediosPago?.serialEfectivoBilletero || '' },
  { clave: 'nEspirales', titulo: 'Espirales / tolvas', formato: 'entero', ancho: 16, valor: (m) => m.espirales?.length ?? 0 },
  { clave: 'nBotones', titulo: 'Botones', formato: 'entero', ancho: 10, valor: (m) => (m.tipo === 'CAFE' ? m.botonesNRQ?.length ?? 0 : '') },
]

/** Las dos primeras (serial y cliente) siempre van; el resto lo elige el usuario. */
export const COLUMNAS_FIJAS = ['serial']
export const COLUMNAS_OPCIONALES_MAQ = COLUMNAS_MAQUINAS.filter((c) => !COLUMNAS_FIJAS.includes(c.clave))

const FORMATOS: Partial<Record<Formato, string>> = { entero: '#,##0', pesos: '"$" #,##0', porcentaje: '0%' }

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

export interface ContextoMaquinas { nombreCliente: (id: number) => string; nombreOperador: (id: number) => string }

export function descripcionFiltrosMaquinas(f: FiltrosMaquinas, ctx: ContextoMaquinas): string[] {
  const l: string[] = []
  if (f.texto.trim()) l.push(`Serial contiene: "${f.texto.trim()}"`)
  if (f.marcas.length) l.push(`Marca: ${f.marcas.join(', ')}`)
  if (f.tipos.length) l.push(`Tipo: ${f.tipos.map((t) => ETIQUETA_TIPO[t]).join(', ')}`)
  if (f.clientes.length) l.push(`Cliente: ${f.clientes.map(ctx.nombreCliente).join(', ')}`)
  if (f.operadores.length) l.push(`Operador: ${f.operadores.map((i) => (i === -1 ? 'Sin operador' : ctx.nombreOperador(i))).join(', ')}`)
  if (f.zonas.length) l.push(`Zona: ${f.zonas.join(', ')}`)
  if (f.estados.length) l.push(`Estado: ${f.estados.map((e) => ETIQUETA_ESTADO[e]).join(', ')}`)
  if (f.soloBaseCero) l.push('Solo máquinas con base en $0')
  if (f.baseMin != null) l.push(`Base desde: ${f.baseMin}`)
  if (f.baseMax != null) l.push(`Base hasta: ${f.baseMax}`)
  return l.length ? l : ['Sin filtros (todas las máquinas)']
}

export function ahoraBogota(fecha = new Date()): string {
  return fecha.toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16)
}

export function construirLibroMaquinas(opts: {
  maquinas: MaquinaInventario[]
  filtros: FiltrosMaquinas
  columnas: string[]
  conDetalle: boolean
  ctx: ContextoMaquinas
  generado?: string
}): XLSX.WorkBook {
  const { filtros, ctx, conDetalle } = opts
  const maquinas = [...opts.maquinas].sort((a, b) => (a.serial || '').localeCompare(b.serial || '', 'es', { numeric: true }))
  const elegidas = new Set([...opts.columnas, ...COLUMNAS_FIJAS])
  const libro = XLSX.utils.book_new()

  const cuenta = (fn: (m: MaquinaInventario) => boolean) => maquinas.filter(fn).length
  const resumen: (string | number)[][] = [
    ['Inventario de máquinas'],
    ['Generado (hora Bogotá)', opts.generado ?? ahoraBogota()],
    ['Máquinas exportadas', maquinas.length],
    [],
    ['Filtros aplicados'],
    ...descripcionFiltrosMaquinas(filtros, ctx).map((t) => [t]),
    [],
    ['Resumen', 'Máquinas'],
    ['Snacks', cuenta((m) => m.tipo === 'SNACK')],
    ['Café', cuenta((m) => m.tipo === 'CAFE')],
    ['Operando', cuenta((m) => m.estado === 'OPERANDO')],
    ['Mantenimiento', cuenta((m) => m.estado === 'MANTENIMIENTO')],
    ['Fuera de servicio', cuenta((m) => m.estado === 'FUERA_SERVICIO')],
    ['Con base en $0', cuenta((m) => Number(m.base || 0) === 0)],
    ['Sin operador', cuenta((m) => !m.operadorId)],
  ]
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen)
  wsResumen['!cols'] = [{ wch: 36 }, { wch: 22 }]
  XLSX.utils.book_append_sheet(libro, wsResumen, 'Resumen')

  const cols = COLUMNAS_MAQUINAS.filter((c) => elegidas.has(c.clave))
  XLSX.utils.book_append_sheet(
    libro,
    hojaDeTabla(cols.map((c) => c.titulo), maquinas.map((m) => cols.map((c) => c.valor(m))), cols.map((c) => c.formato), cols.map((c) => c.ancho), 'Sin máquinas con estos filtros'),
    'Máquinas',
  )

  if (conDetalle) {
    const filasEsp: (string | number)[][] = []
    const filasBtn: (string | number)[][] = []
    for (const m of maquinas) {
      const etiqueta = m.tipo === 'CAFE' ? 'Tolva' : 'Espiral'
      for (const e of [...(m.espirales ?? [])].sort((a, b) => (a.espiral || '').localeCompare(b.espiral || '', 'es', { numeric: true }))) {
        filasEsp.push([m.serial, m.clienteNombre || '', ETIQUETA_TIPO[m.tipo] ?? m.tipo, etiqueta, e.espiral || '', e.productoNombre || 'Sin producto',
          e.productoCategoria || '', Number(e.capacidad_max || 0), Number(e.cantidad_actual || 0),
          e.precio_venta_cliente == null ? '' : Number(e.precio_venta_cliente), Number(e.porcentajeCliente || 0), Number(e.lecturaInicial || 0)])
      }
      for (const b of [...(m.botonesNRQ ?? [])].sort((a, c) => (a.boton || '').localeCompare(c.boton || '', 'es', { numeric: true }))) {
        filasBtn.push([m.serial, m.clienteNombre || '', b.boton || '', b.productoNombre || 'Sin producto',
          b.varianteCafe ? (ETIQUETA_VARIANTE[b.varianteCafe] ?? b.varianteCafe) : '', m.llevaMezclador === false ? 'No' : 'Sí',
          b.precio_venta_cliente == null ? '' : Number(b.precio_venta_cliente), Number(b.porcentajeCliente || 0), Number(b.lecturaInicial || 0)])
      }
    }
    XLSX.utils.book_append_sheet(
      libro,
      hojaDeTabla(['Serial', 'Cliente', 'Tipo de máquina', 'Posición', 'Código', 'Producto / insumo', 'Categoría de insumo', 'Capacidad máx.', 'Cantidad actual', 'Precio de venta cliente', '% a cargo del cliente', 'Lectura inicial'],
        filasEsp, ['texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'entero', 'entero', 'pesos', 'entero', 'entero'],
        [16, 38, 14, 10, 10, 38, 20, 14, 14, 20, 18, 14], 'Sin espirales ni tolvas con estos filtros'),
      'Espirales y tolvas',
    )
    XLSX.utils.book_append_sheet(
      libro,
      hojaDeTabla(['Serial', 'Cliente', 'Botón', 'Producto terminado', 'Variante de café', 'Lleva mezclador', 'Precio de venta cliente', '% a cargo del cliente', 'Lectura inicial'],
        filasBtn, ['texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'pesos', 'entero', 'entero'],
        [16, 38, 10, 34, 16, 16, 20, 18, 14], 'Sin botones de café con estos filtros'),
      'Botones café',
    )
  }
  return libro
}

export const nombreArchivoMaquinas = (generado = ahoraBogota()) => `inventario_maquinas_${generado.replace(' ', '_').replace(':', '')}.xlsx`
