import * as XLSX from 'xlsx'

/** Una línea de despacho tal como la entrega GET /despachos/exportar. */
export interface LineaDespacho {
  idDespacho: number
  lote: number
  fechaHora: string
  idVisita: number | null
  recibidoEn: string | null
  serial: string
  tipoMaquina: string
  idCliente: number | null
  cliente: string | null
  idOperador: number
  operador: string
  usuario: string | null
  espiral: string | null
  idProducto: number
  producto: string
  pedido: number
  cantidad: number
  precio: number | null
  valor: number
  costo: number
  esAnulacion: boolean
  fueAnulado: boolean
  observaciones: string | null
}

export interface FiltrosDespachos {
  clientes: string[]
  operadores: string[]
  texto: string
  incluirAnulados: boolean
  incluirNoDespachados: boolean
  conCosto: boolean
}

type Formato = 'texto' | 'entero' | 'pesos' | 'porcentaje'
const FORMATOS: Partial<Record<Formato, string>> = { entero: '#,##0', pesos: '"$" #,##0', porcentaje: '0.0%' }

const quitarTildes = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** "2026-12-18 13:15" en hora de Bogotá. */
export const fechaBogota = (iso: string | null | undefined) =>
  (iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16) : '')
const diaBogota = (iso: string) => fechaBogota(iso).slice(0, 10)
const ddmmaaaa = (d: string) => d.split('-').reverse().join('/')
const fechaLarga = (iso: string | null | undefined) => (iso ? `${ddmmaaaa(fechaBogota(iso).slice(0, 10))} ${fechaBogota(iso).slice(11)}` : '')

/** Aplica los filtros del usuario. Sin "anulados" quedan fuera los despachos anulados y sus filas de anulación. */
export function filtrarLineas(lineas: LineaDespacho[], f: FiltrosDespachos): LineaDespacho[] {
  const t = quitarTildes(f.texto.trim())
  return lineas.filter((l) => {
    if (!f.incluirAnulados && (l.esAnulacion || l.fueAnulado)) return false
    if (!f.incluirNoDespachados && l.cantidad === 0 && !l.esAnulacion) return false
    if (f.clientes.length && !f.clientes.includes(l.cliente ?? 'Sin cliente')) return false
    if (f.operadores.length && !f.operadores.includes(l.operador)) return false
    if (t && !quitarTildes(`${l.serial} ${l.cliente ?? ''} ${l.operador} ${l.producto} ${l.espiral ?? ''} ${l.lote}`).includes(t)) return false
    return true
  })
}

const estadoLinea = (l: LineaDespacho) =>
  l.esAnulacion ? 'Anulación' : l.fueAnulado ? 'Anulado' : l.cantidad === 0 ? 'No despachado (sin stock)' : 'Despachado'

interface Agrupado { unidades: number; valor: number; costo: number; despachos: Set<number> }
const nuevoAgrupado = (): Agrupado => ({ unidades: 0, valor: 0, costo: 0, despachos: new Set() })
const sumar = (a: Agrupado, l: LineaDespacho) => {
  a.unidades += l.cantidad; a.valor += l.valor; a.costo += l.cantidad * l.costo; a.despachos.add(l.lote)
}
const margen = (a: Agrupado) => (a.valor > 0 ? (a.valor - a.costo) / a.valor : 0)

function hoja(encabezados: string[], filas: (string | number)[][], formatos: Formato[], anchos: number[], vacio: string) {
  const ws = XLSX.utils.aoa_to_sheet([encabezados, ...(filas.length ? filas : [[vacio]])])
  filas.forEach((fila, i) => fila.forEach((v, j) => {
    const celda = ws[XLSX.utils.encode_cell({ r: i + 1, c: j })]
    const z = FORMATOS[formatos[j]]
    if (celda && typeof v === 'number' && z) celda.z = z
  }))
  ws['!cols'] = anchos.map((wch) => ({ wch }))
  if (filas.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: filas.length, c: encabezados.length - 1 }) }
  ws['!freeze'] = { xSplit: 0, ySplit: 1 }
  return ws
}

export function descripcionFiltros(f: FiltrosDespachos, periodo: string): string[] {
  const l = [`Período: ${periodo}`]
  if (f.clientes.length) l.push(`Clientes: ${f.clientes.join(', ')}`)
  if (f.operadores.length) l.push(`Operadores: ${f.operadores.join(', ')}`)
  if (f.texto.trim()) l.push(`Texto: "${f.texto.trim()}"`)
  l.push(f.incluirAnulados ? 'Incluye despachos anulados y sus anulaciones (marcados)' : 'Sin despachos anulados')
  l.push(f.incluirNoDespachados ? 'Incluye los productos que no se despacharon por falta de stock' : 'Sin los productos no despachados')
  l.push(f.conCosto ? 'Con costo y utilidad (costo base de compra sin IVA)' : 'Sin costo ni utilidad')
  return l
}

export function construirLibro(opts: { lineas: LineaDespacho[]; filtros: FiltrosDespachos; periodo: string; generado: string }): XLSX.WorkBook {
  const { lineas, filtros, periodo, generado } = opts
  const conCosto = filtros.conCosto
  const libro = XLSX.utils.book_new()

  // ---- Totales y agrupaciones (sobre lo que se exporta) ----
  const total = nuevoAgrupado()
  const porCliente = new Map<string, Agrupado>()
  const porOperador = new Map<string, Agrupado>()
  const porDia = new Map<string, Agrupado>()
  const porLote = new Map<number, { lineas: LineaDespacho[] } & Agrupado>()
  for (const l of lineas) {
    sumar(total, l)
    for (const [mapa, clave] of [[porCliente, l.cliente ?? 'Sin cliente'], [porOperador, l.operador], [porDia, diaBogota(l.fechaHora)]] as [Map<string, Agrupado>, string][]) {
      if (!mapa.has(clave)) mapa.set(clave, nuevoAgrupado())
      sumar(mapa.get(clave)!, l)
    }
    if (!porLote.has(l.lote)) porLote.set(l.lote, { ...nuevoAgrupado(), lineas: [] })
    const g = porLote.get(l.lote)!
    sumar(g, l); g.lineas.push(l)
  }
  const noDespachadas = lineas.filter((l) => l.cantidad === 0 && !l.esAnulacion)

  // ---- Resumen ----
  const encabezadoTabla = (primera: string) => [primera, 'Despachos', 'Unidades', 'Valor', ...(conCosto ? ['Costo', 'Utilidad', 'Margen'] : [])]
  const filaTabla = (clave: string, a: Agrupado) =>
    [clave, a.despachos.size, a.unidades, a.valor, ...(conCosto ? [a.costo, a.valor - a.costo, margen(a)] : [])]
  const formatosTabla: Formato[] = ['texto', 'entero', 'entero', 'pesos', ...(conCosto ? ['pesos', 'pesos', 'porcentaje'] as Formato[] : [])]
  const resumen: (string | number)[][] = [
    ['Despachos de bodega'],
    ['Generado (hora Bogotá)', fechaLarga(new Date().toISOString()) || generado],
    ['Despachos exportados', total.despachos.size],
    ['Unidades despachadas (neto)', total.unidades],
    ['Valor de venta (sin IVA)', total.valor],
    ...(conCosto ? [['Costo (base de compra sin IVA)', total.costo], ['Utilidad', total.valor - total.costo], ['Margen', margen(total)]] as (string | number)[][] : []),
    ['Líneas sin despachar por falta de stock', noDespachadas.length],
    [],
    ['Filtros aplicados'],
    ...descripcionFiltros(filtros, periodo).map((t) => [t]),
  ]
  const marcas: { fila: number; formato: Formato }[] = []
  const filaPesos = (etiqueta: string) => resumen.findIndex((r) => r[0] === etiqueta)
  for (const e of ['Valor de venta (sin IVA)', 'Costo (base de compra sin IVA)', 'Utilidad']) { const i = filaPesos(e); if (i >= 0) marcas.push({ fila: i, formato: 'pesos' }) }
  { const i = filaPesos('Margen'); if (i >= 0) marcas.push({ fila: i, formato: 'porcentaje' }) }
  const bloques: [string, Map<string, Agrupado>, boolean][] = [['Cliente', porCliente, false], ['Operador', porOperador, false], ['Día', porDia, true]]
  const bloqueInicio: { inicio: number; n: number }[] = []
  for (const [titulo, mapa, esDia] of bloques) {
    resumen.push([], [`Por ${titulo.toLowerCase()}`], encabezadoTabla(titulo))
    const filas = [...mapa.entries()].sort((a, b) => (esDia ? a[0].localeCompare(b[0]) : b[1].valor - a[1].valor))
    bloqueInicio.push({ inicio: resumen.length, n: filas.length })
    for (const [k, a] of filas) resumen.push(filaTabla(esDia ? ddmmaaaa(k) : k, a))
  }
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen)
  for (const m of marcas) { const c = wsResumen[XLSX.utils.encode_cell({ r: m.fila, c: 1 })]; if (c && typeof c.v === 'number') c.z = FORMATOS[m.formato] }
  for (const b of bloqueInicio) for (let r = b.inicio; r < b.inicio + b.n; r++) formatosTabla.forEach((fm, c) => {
    const celda = wsResumen[XLSX.utils.encode_cell({ r, c })]
    if (celda && typeof celda.v === 'number' && FORMATOS[fm]) celda.z = FORMATOS[fm]
  })
  wsResumen['!cols'] = [{ wch: 44 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 10 }]
  XLSX.utils.book_append_sheet(libro, wsResumen, 'Resumen')

  // ---- Despachos (una fila por despacho) ----
  const filasLote = [...porLote.entries()].sort((a, b) => b[0] - a[0]).map(([lote, g]) => {
    const primera = g.lineas[0]
    const originales = g.lineas.filter((l) => !l.esAnulacion && l.cantidad > 0)
    const vigentes = originales.filter((l) => !l.fueAnulado)
    const estado = originales.length > 0 && vigentes.length === 0 ? 'ANULADO' : vigentes.length < originales.length ? 'PARCIAL' : 'VIGENTE'
    const recibido = primera.recibidoEn ? fechaLarga(primera.recibidoEn) : 'Pendiente'
    return [
      lote, fechaLarga(g.lineas.reduce((m, l) => (l.fechaHora < m ? l.fechaHora : m), primera.fechaHora)), primera.serial, primera.cliente ?? 'Sin cliente',
      primera.operador, primera.usuario ?? '', vigentes.length, g.unidades, g.valor,
      ...(conCosto ? [g.costo, g.valor - g.costo] : []), estado, recibido,
    ]
  })
  XLSX.utils.book_append_sheet(libro, hoja(
    ['Despacho', 'Fecha y hora', 'Máquina', 'Cliente', 'Operador', 'Despachó', 'Líneas vigentes', 'Unidades', 'Valor', ...(conCosto ? ['Costo', 'Utilidad'] : []), 'Estado', 'Recibido por el operador'],
    filasLote, ['entero', 'texto', 'texto', 'texto', 'texto', 'texto', 'entero', 'entero', 'pesos', ...(conCosto ? ['pesos', 'pesos'] as Formato[] : []), 'texto', 'texto'],
    [10, 18, 14, 36, 20, 20, 14, 10, 14, ...(conCosto ? [14, 14] : []), 12, 22], 'Sin despachos con estos filtros',
  ), 'Despachos')

  // ---- Detalle por producto ----
  const filasDetalle = lineas.filter((l) => !(l.cantidad === 0 && !l.esAnulacion)).sort((a, b) => a.lote - b.lote || a.idDespacho - b.idDespacho).map((l) => [
    l.lote, fechaLarga(l.fechaHora), l.serial, l.cliente ?? 'Sin cliente', l.operador, l.espiral ?? '', l.producto, l.pedido, l.cantidad,
    l.precio ?? 0, l.valor, ...(conCosto ? [l.costo, l.cantidad * l.costo, l.valor - l.cantidad * l.costo] : []), estadoLinea(l),
  ])
  XLSX.utils.book_append_sheet(libro, hoja(
    ['Despacho', 'Fecha y hora', 'Máquina', 'Cliente', 'Operador', 'Espiral', 'Producto', 'Pedido', 'Cantidad', 'Precio unitario', 'Valor', ...(conCosto ? ['Costo unitario', 'Costo total', 'Utilidad'] : []), 'Estado'],
    filasDetalle, ['entero', 'texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'entero', 'entero', 'pesos', 'pesos', ...(conCosto ? ['pesos', 'pesos', 'pesos'] as Formato[] : []), 'texto'],
    [10, 18, 14, 34, 20, 9, 34, 9, 10, 14, 14, ...(conCosto ? [14, 14, 14] : []), 22], 'Sin productos con estos filtros',
  ), 'Detalle por producto')

  // ---- No despachados ----
  if (filtros.incluirNoDespachados) {
    const filas = noDespachadas.sort((a, b) => a.lote - b.lote).map((l) => [
      l.lote, fechaLarga(l.fechaHora), l.serial, l.cliente ?? 'Sin cliente', l.operador, l.espiral ?? '', l.producto, l.pedido, 'Sin stock suficiente en bodega: no se despachó',
    ])
    XLSX.utils.book_append_sheet(libro, hoja(
      ['Despacho', 'Fecha y hora', 'Máquina', 'Cliente', 'Operador', 'Espiral', 'Producto', 'Pedido', 'Motivo'],
      filas, ['entero', 'texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'entero', 'texto'],
      [10, 18, 14, 34, 20, 9, 34, 9, 46], 'Todo lo pedido se despachó',
    ), 'No despachados')
  }
  return libro
}

export const nombreArchivo = (periodo: { desde?: string; hasta?: string }) =>
  periodo.desde && periodo.hasta ? `despachos_${periodo.desde}_a_${periodo.hasta}.xlsx` : `despachos_historico_${fechaBogota(new Date().toISOString()).slice(0, 10)}.xlsx`
