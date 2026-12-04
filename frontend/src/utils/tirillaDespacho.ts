import { jsPDF } from 'jspdf'
import { apiService } from '../api/services/api'

/**
 * Tirilla de despacho para la impresora Epson TM-U220D (matriz de puntos, papel de 7,4 cm).
 * Solo texto en mayúsculas y sin tildes, 33 columnas: es lo que mejor imprime en esa impresora.
 */
export const COLUMNAS_TIRILLA = 33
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

/** Texto de la tirilla, una línea por renglón (máximo 33 caracteres). */
export function construirTirilla(d: TirillaDatos, impreso: Date = new Date()): string[] {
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
    L.push(derecha('VALOR VENTA (sin IVA)', pesos(d.valorVenta)))
    if (d.productosSinPrecio > 0) L.push(`* SIN PRECIO: ${d.productosSinPrecio} PRODUCTO(S)`)
  }
  if (d.noDespachados.length) {
    L.push(regla('='), 'NO SE DESPACHA:')
    for (const n of d.noDespachados) L.push(...renglon(n.espiral, n.producto, String(n.pedida), ' ', n.motivo))
  }
  L.push(regla('='), 'Observaciones:', '', '', regla('.'), '', 'Alisto:  ______________________', '', 'Recibio: ______________________', '')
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

/** Trae los datos de UN despacho y descarga su tirilla en PDF lista para imprimir. */
export async function descargarTirilla(lote: number): Promise<TirillaDatos> {
  const datos = await apiService.get<TirillaDatos>(`/despachos/tirilla/${lote}`)
  const doc = pdfTirilla(construirTirilla(datos))
  doc.save(`tirilla_despacho_${lote}_${String(datos.maquina.serial).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`)
  return datos
}
