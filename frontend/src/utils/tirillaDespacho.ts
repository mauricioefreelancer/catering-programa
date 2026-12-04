import { jsPDF } from 'jspdf'
import { apiService } from '../api/services/api'

/**
 * Tirilla de despacho para la impresora Epson TM-U220D (matriz de puntos, papel de 7,4 cm).
 * Solo texto en mayúsculas y sin tildes: es lo que mejor imprime en esa impresora.
 * Se entrega como archivo de texto (.txt) para imprimirlo con el Bloc de notas (Consolas 11), igual que
 * el formato que ya imprime bien; el PDF se conserva solo como alternativa porque en la matriz de puntos
 * sale con letras rotas.
 */
export const COLUMNAS_TXT = 30
// RTF: Consolas 10 (1,94 mm por letra): 32 columnas = 62 mm, lo que cabe en el área imprimible de la TM-U220 (~63,5 mm).
export const COLUMNAS_RTF = 32
export const COLUMNAS_PDF = 33
let COLUMNAS_TIRILLA = COLUMNAS_PDF
const ANCHO_PAPEL_MM = 74
const MARGEN_X_MM = 5.5
const ALTO_LINEA_MM = 3.7

export interface TirillaDatos {
  lote?: number
  idVisita: number | null
  idDespacho: number | null
  fechaDespacho: string | null
  despachadoPor: string | null
  anulada: boolean
  maquina: { serial: string; tipo: string; ubicacion: string }
  cliente: string
  operador: string
  lineas: { espiral: string; producto: string; cantidad: number; precio: number | null; valor: number; sinPrecio: boolean }[]
  noDespachados: { espiral: string; producto: string; pedida: number; motivo: string }[]
  totalUnidades: number
  valorVenta: number | null
  productosSinPrecio: number
}

const sinTildes = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()

const envolver = (texto: string, ancho: number): string[] => {
  const salida: string[] = []
  let actual = ''
  for (const palabra of texto.split(' ')) {
    if (!palabra) continue
    if (palabra.length > ancho) {
      if (actual) { salida.push(actual); actual = '' }
      for (let i = 0; i < palabra.length; i += ancho) salida.push(palabra.slice(i, i + ancho))
      continue
    }
    if (!actual) actual = palabra
    else if ((actual + ' ' + palabra).length <= ancho) actual += ' ' + palabra
    else { salida.push(actual); actual = palabra }
  }
  if (actual) salida.push(actual)
  return salida.length ? salida : ['']
}

const centrar = (t: string) => t.padStart(Math.floor((COLUMNAS_TIRILLA + t.length) / 2)).slice(0, COLUMNAS_TIRILLA)
const regla = (c = '-') => c.repeat(COLUMNAS_TIRILLA)
const derecha = (izq: string, der: string) => izq + ' '.repeat(Math.max(1, COLUMNAS_TIRILLA - izq.length - der.length)) + der
const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`

const renglon = (espiral: string, nombre: string, cantidad: string, marca = ' ', nota = '') => {
  const ancho = COLUMNAS_TIRILLA - 4 - 1 - 4
  const partes = envolver(sinTildes(nombre), ancho)
  const salida = [`${sinTildes(espiral).padEnd(3).slice(0, 3)}${marca}${partes[0].padEnd(ancho)} ${cantidad.padStart(4)}`]
  for (const p of partes.slice(1)) salida.push('    ' + p)
  if (nota) for (const n of envolver(sinTildes(nota), COLUMNAS_TIRILLA - 4)) salida.push('    ' + n)
  return salida
}

const fechaBogota = (v?: string | Date | null) =>
  (v ? new Date(v) : new Date()).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(', ', ' ')

/** Texto de la tirilla, una línea por renglón (máximo `columnas` caracteres). */
export function construirTirilla(d: TirillaDatos, impreso: Date = new Date(), columnas: number = COLUMNAS_PDF): string[] {
  COLUMNAS_TIRILLA = columnas
  const L: string[] = []
  const esSnack = d.maquina.tipo !== 'CAFE'
  L.push(regla('='), centrar('DESPACHO DE BODEGA'), regla('='))
  if (d.anulada) L.push(centrar('*** DESPACHO ANULADO ***'), regla('-'))
  L.push(derecha('Despacho No.', String(d.lote ?? d.idDespacho ?? '-')), derecha('Visita No.', String(d.idVisita ?? '-')), derecha('Fecha', fechaBogota(d.fechaDespacho)))
  L.push(...envolver(`Despachado por: ${sinTildes(d.despachadoPor || '-')}`, COLUMNAS_TIRILLA))
  L.push(regla('-'))
  L.push(...envolver(`MAQUINA ${sinTildes(d.maquina.serial)} (${esSnack ? 'SNACKS' : 'CAFE'})`, COLUMNAS_TIRILLA))
  L.push(...envolver(sinTildes(d.cliente), COLUMNAS_TIRILLA))
  L.push(...envolver(`Ubic: ${sinTildes(d.maquina.ubicacion)}`, COLUMNAS_TIRILLA))
  L.push(...envolver(`OPERADOR: ${sinTildes(d.operador)}`, COLUMNAS_TIRILLA))
  L.push(regla('='), `${'ESP'} ${'PRODUCTO'.padEnd(COLUMNAS_TIRILLA - 4 - 1 - 4)} ${'CANT'.padStart(4)}`, regla('-'))
  if (!d.lineas.length) L.push('(sin productos despachados)')
  for (const l of d.lineas) L.push(...renglon(l.espiral, l.producto, String(l.cantidad), l.sinPrecio ? '*' : ' '))
  L.push(regla('-'))
  L.push(derecha('Productos:', String(d.lineas.length)), derecha('TOTAL UNIDADES:', String(d.totalUnidades)))
  // Solo snacks: valor a precio de venta del cliente, sin IVA. Las máquinas de café no llevan este dato.
  if (esSnack && d.valorVenta != null) {
    // Si el valor no cabe en la misma línea (papel angosto), va justo debajo alineado a la derecha.
    const etiqueta = 'VALOR VENTA (sin IVA)'
    const valor = pesos(d.valorVenta)
    if (etiqueta.length + 1 + valor.length <= COLUMNAS_TIRILLA) L.push(derecha(etiqueta, valor))
    else L.push(etiqueta, valor.padStart(COLUMNAS_TIRILLA))
    if (d.productosSinPrecio > 0) L.push(`* SIN PRECIO: ${d.productosSinPrecio} PRODUCTO(S)`)
  }
  if (d.noDespachados.length) {
    L.push(regla('='), 'NO SE DESPACHA:')
    for (const n of d.noDespachados) L.push(...renglon(n.espiral, n.producto, String(n.pedida), ' ', n.motivo))
  }
  L.push(regla('='), 'Observaciones:', '', '', regla('.'), '', 'Alisto:  ' + '_'.repeat(COLUMNAS_TIRILLA - 9), '', 'Recibio: ' + '_'.repeat(COLUMNAS_TIRILLA - 9), '')
  L.push(regla('='), centrar(`Impreso ${fechaBogota(impreso)}`), regla('='))
  return L
}

/** PDF del tamaño exacto de la tirilla (74 mm de ancho y alto según el contenido). */
export function pdfTirilla(lineas: string[]): jsPDF {
  const alto = 5 + lineas.length * ALTO_LINEA_MM + 8
  const doc = new jsPDF({ unit: 'mm', format: [ANCHO_PAPEL_MM, alto] })
  doc.setFont('courier', 'normal')
  doc.setFontSize(9)
  lineas.forEach((t, i) => doc.text(t, MARGEN_X_MM, 5 + i * ALTO_LINEA_MM, { baseline: 'top' }))
  return doc
}

const nombreArchivo = (d: TirillaDatos, lote: number, ext: string) =>
  `tirilla_despacho_${lote}_${String(d.maquina.serial).replace(/[^A-Za-z0-9_-]/g, '_')}.${ext}`

/** Texto plano de la tirilla: líneas separadas con CRLF (Windows), solo ASCII. */
export const textoTirilla = (d: TirillaDatos) => construirTirilla(d, new Date(), COLUMNAS_TXT).join('\r\n') + '\r\n'

/** Trae los datos de UN despacho y descarga su tirilla en texto (.txt) lista para imprimir con el Bloc de notas. */
export async function descargarTirilla(lote: number): Promise<TirillaDatos> {
  const datos = await apiService.get<TirillaDatos>(`/despachos/tirilla/${lote}`)
  const blob = new Blob([textoTirilla(datos)], { type: 'text/plain;charset=us-ascii' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombreArchivo(datos, lote, 'txt')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return datos
}

/** Alternativa en PDF (74 mm de ancho). */
export async function descargarTirillaPdf(lote: number): Promise<TirillaDatos> {
  const datos = await apiService.get<TirillaDatos>(`/despachos/tirilla/${lote}`)
  pdfTirilla(construirTirilla(datos, new Date(), COLUMNAS_PDF)).save(nombreArchivo(datos, lote, 'pdf'))
  return datos
}

/**
 * Versión en RTF (se abre con WordPad o Word): trae dentro el papel de 74 mm, los márgenes casi en cero y la
 * fuente Consolas 11, así no hay que configurar la página. Alternativa cuando el .txt sale cortado en el ancho.
 */
export const rtfTirilla = (d: TirillaDatos) => {
  const lineas = construirTirilla(d, new Date(), COLUMNAS_RTF)
  const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}')
  const margen = 57 // 1 mm (arriba, abajo y derecha)
  // La impresora no alcanza a imprimir los primeros ~6 mm del lado izquierdo (se comía el espiral): se corre el texto a la derecha.
  const margenIzq = 440 // 7,8 mm
  const alto = Math.max(3000, lineas.length * 250 + 2 * margen + 400)
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fmodern\\fcharset0 Consolas;}}\\paperw4195\\paperh${alto}\\margl${margenIzq}\\margr${margen}\\margt${margen}\\margb${margen}\\f0\\fs20\n${lineas.map(l => esc(l) + '\\line').join('\n')}\n}`
}

export async function descargarTirillaRtf(lote: number): Promise<TirillaDatos> {
  const datos = await apiService.get<TirillaDatos>(`/despachos/tirilla/${lote}`)
  const blob = new Blob([rtfTirilla(datos)], { type: 'application/rtf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombreArchivo(datos, lote, 'rtf')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return datos
}
