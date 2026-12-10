import { useState, useEffect, useMemo } from 'react'
import {
  Collapse,
  Card,
  Button,
  Input,
  Space,
  message,
  Table,
  InputNumber,
  Tag,
  Row,
  Col,
  Statistic,
  Select,
  DatePicker,
  Modal,
  Badge,
  Typography,
  Spin,
  Popconfirm,
  Tooltip,
  Tabs,
} from 'antd'
import {
  SendOutlined,
  InboxOutlined,
  FileTextOutlined,
  SearchOutlined,
  SettingOutlined,
  ReloadOutlined,
  WarningOutlined,
  CheckCircleOutlined,
  MinusCircleOutlined,
  DeleteOutlined,
} from '@ant-design/icons'
import { usePermissions } from '../../hooks/usePermissions'
import { Devoluciones, HistorialDespachos } from './DespachosTabs'
import { descargarTirilla, descargarTirillaRtf } from '../../utils/tirillaDespacho'
import { useAuth } from '../../hooks/useAuth'
import { apiService } from '../../api/services/api'

const { Title } = Typography
const { Panel } = Collapse as any
const { Option } = Select

type EstadoPedido = 'PENDIENTE' | 'PARCIAL' | 'APROBADO' | 'RECHAZADO'

type PendienteAgrupado = {
  idMaquina: number; serial: string; idProducto: number; producto: string;
  idOperador: number; operador: string; pendiente: number; diasAntiguedad: number;
}

interface FilaPedido {
  idPedido: number
  idMaquina: number
  idOperador: number
  idProducto: number
  idMapaMp?: number | null
  fechaHora: string
  fisicoDigitado: number
  cantSugerida: number
  nrActualMedido?: string | null
  estado: EstadoPedido
  observaciones?: string | null
  serial?: string | null
  ubicacionEsp?: string | null
  nombreCompletoOperador?: string | null
  nombreProducto?: string | null
  totalDespachado?: number
  capacidadMax?: number | null
  fisicoEspiral?: number | null
  tipoMaquina?: string | null
  clienteNombre?: string | null
  espiralCodigo?: string | null
  idGrupo?: number | null
}

interface ItemDespachoEdit {
  idPedido: number
  idProducto: number
  nombreProducto: string
  fisicoDigitado: number
  cantSugerida: number
  cantDespachada: number
  totalDespachadoPrevio: number
  stockActualProducto?: number
  espiralCodigo?: string | null
  capacidadMax?: number | null
  noReponer?: boolean
  // Snacks: el pedido sale completo o no sale. `completo` es la cantidad que se despacha; `sinStock` si no alcanza.
  completo?: number
  sinStock?: boolean
}

interface PedidoAgrupado {
  /** Identifica la tarjeta: en snacks es la visita (pedido); en café, la máquina (valor negativo). */
  clave: number
  idMaquina: number
  serial: string
  ubicacionEsp: string
  clienteNombre?: string
  operadorNombre: string
  idOperador: number
  fechaPrimerPedido: string
  items: ItemDespachoEdit[]
  estado: 'PENDIENTE' | 'PARCIAL'
  collapsed?: boolean
  esSnack: boolean
  idGrupo?: number | null
}

const estadoColor: Record<EstadoPedido, string> = {
  PENDIENTE: 'orange',
  PARCIAL: 'blue',
  APROBADO: 'green',
  RECHAZADO: 'red',
}

const parseToIsoSafe = (v: any): string => {
  if (!v) return new Date(0).toISOString()
  const d = new Date(v)
  if (!isNaN(d.getTime())) return d.toISOString()
  if (typeof v === 'string') {
    const d2 = new Date(v.replace(' ', 'T'))
    if (!isNaN(d2.getTime())) return d2.toISOString()
  }
  return new Date(0).toISOString()
}

const fmtFechaSafe = (v: any, opts?: Intl.DateTimeFormatOptions): string => {
  if (!v) return 'Sin fecha'
  const d = new Date(v)
  if (isNaN(d.getTime())) {
    if (typeof v === 'string') {
      const d2 = new Date(v.replace(' ', 'T'))
      if (!isNaN(d2.getTime())) return d2.toLocaleString('es-CO', opts ?? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    }
    return typeof v === 'string' ? v : 'Fecha inválida'
  }
  return d.toLocaleString('es-CO', opts ?? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const normalizarFila = (raw: any): FilaPedido => {
  return {
    idPedido: raw.idPedido ?? raw.id_pedido ?? raw.ID_Pedido ?? raw['ID_Pedido'] ?? -1,
    idMaquina: raw.idMaquina ?? raw.id_maquina ?? raw.ID_Maquina ?? raw['ID_Maquina'] ?? -1,
    idOperador: raw.idOperador ?? raw.id_operador ?? raw.ID_Operador ?? raw['ID_Operador'] ?? -1,
    idProducto: raw.idProducto ?? raw.id_producto ?? raw.ID_Producto ?? raw['ID_Producto'] ?? -1,
    idMapaMp: raw.idMapaMp ?? raw.id_mapa_mp ?? raw.ID_Mapa_MP ?? raw['ID_Mapa_MP'] ?? null,
    fechaHora: parseToIsoSafe(
      raw.fechaHora ?? raw.fecha_hora ?? raw.Fecha_Hora ?? raw['Fecha_Hora'] ?? null,
    ),
    fisicoDigitado: Number(
      raw.fisicoDigitado ?? raw.fisico_digitado ?? raw.Fisico_Digitado ?? raw['Fisico_Digitado'] ?? 0,
    ),
    cantSugerida: Number(
      raw.cantSugerida ?? raw.cant_sugerida ?? raw.Cant_Sugerida ?? raw['Cant_Sugerida'] ?? 0,
    ),
    nrActualMedido:
      raw.nrActualMedido ??
      raw.nr_actual_medido ??
      raw.NR_Actual_Medido ??
      raw['NR_Actual_Medido'] ??
      null,
    estado: (raw.estado ?? raw.Estado ?? 'PENDIENTE') as EstadoPedido,
    observaciones:
      raw.observaciones ?? raw.Observaciones ?? raw['Observaciones'] ?? null,
    serial:
      raw.serial ?? raw.Serial ?? raw['Serial'] ?? raw['Ubicacion_Fisica'] ?? `Máq #${raw.idMaquina ?? raw['ID_Maquina'] ?? '?'}`,
    ubicacionEsp:
      raw.ubicacionEsp ?? raw.ubicacion_esp ?? raw.Ubicacion_Esp ?? raw['Ubicacion_Esp'] ?? 'Sin ubicación',
    nombreCompletoOperador:
      raw.nombreCompletoOperador ?? raw.operadorNombre ?? raw.Nombre_Completo ?? raw['Nombre_Completo'] ?? 'Operador sin asignar',
    nombreProducto:
      raw.nombreProducto ?? raw.Nombre_Producto ?? raw['Nombre_Producto'] ?? `Producto #${raw.idProducto ?? raw['ID_Producto']}`,
    totalDespachado: Number(
      raw.totalDespachado ?? raw.total_despachado ?? raw.totalDespachada ?? raw.total_despachada ?? 0,
    ),
    capacidadMax:
      raw.capacidadMax ?? raw.capacidad_max ?? raw.Capacidad_Max ?? raw['Capacidad_Max'] ?? null,
    fisicoEspiral:
      raw.fisicoEspiral ?? raw.fisico_espiral ?? raw['Fisico_Espiral'] ?? raw.fisicoDigitado ?? null,
    tipoMaquina: raw.tipoMaquina ?? null,
    clienteNombre: raw.clienteNombre ?? null,
    espiralCodigo: raw.espiralCodigo ?? null,
    idGrupo: raw.idGrupo ?? raw['ID_Grupo'] ?? null,
  }
}

// Snacks: una tarjeta por pedido (visita); así el 2.º pedido de una máquina no se mezcla con el anterior.
// Café: una tarjeta por máquina, porque su pendiente puede arrastrarse entre visitas.
const claveGrupo = (f: FilaPedido): number =>
  (f.tipoMaquina ?? 'SNACKS') !== 'CAFE' && f.idGrupo != null ? Number(f.idGrupo) : -Number(f.idMaquina)

const agruparPorMaquina = (filas: FilaPedido[], productosStockMap: Record<number, number>): PedidoAgrupado[] => {
  const map = new Map<number, PedidoAgrupado>()
  for (const f of filas) {
    const stock = productosStockMap[f.idProducto] ?? 0
    // Tope por física real del espiral: no se puede despachar más de lo que cabe.
    // cupoRestante = capacidadMax − (físico digitado + ya despachado en este pedido).
    const capacidadMax = f.capacidadMax ?? 0
    const cupoRestante = capacidadMax > 0
      ? Math.max(0, capacidadMax - ((f as any).fisicoEspiral ?? f.fisicoDigitado) - (f.totalDespachado ?? 0))
      : Number.MAX_SAFE_INTEGER
    let cantDespachada = Math.max(0, f.cantSugerida - (f.totalDespachado ?? 0))
    const esSnack = (f.tipoMaquina ?? 'SNACKS') !== 'CAFE'
    const completo = Math.max(0, Math.min(cantDespachada, cupoRestante))
    // Snacks: todo o nada. Si no hay stock para el pedido completo de ese producto, no se despacha (y no queda pendiente).
    const sinStock = esSnack && completo > 0 && stock < completo
    if (esSnack) {
      cantDespachada = sinStock ? 0 : completo
    } else {
      if (cantDespachada > stock) cantDespachada = stock
      if (cantDespachada > cupoRestante) cantDespachada = cupoRestante
      if (cantDespachada < 0) cantDespachada = 0
    }

    const item: ItemDespachoEdit = {
      idPedido: f.idPedido,
      idProducto: f.idProducto,
      nombreProducto: f.nombreProducto ?? `Producto ${f.idProducto}`,
      fisicoDigitado: f.fisicoDigitado,
      cantSugerida: f.cantSugerida,
      totalDespachadoPrevio: f.totalDespachado ?? 0,
      cantDespachada,
      stockActualProducto: stock,
      capacidadMax: capacidadMax > 0 ? capacidadMax : null,
      noReponer: sinStock,
      espiralCodigo: f.espiralCodigo ?? null,
      completo,
      sinStock,
    }

    const clave = claveGrupo(f)
    if (!map.has(clave)) {
      map.set(clave, {
        clave,
        idMaquina: f.idMaquina,
        serial: f.serial ?? `Máq #${f.idMaquina}`,
        ubicacionEsp: f.ubicacionEsp ?? '',
        operadorNombre: f.nombreCompletoOperador ?? '',
        idOperador: f.idOperador,
        fechaPrimerPedido: f.fechaHora,
        items: [],
        estado: 'PENDIENTE',
        esSnack,
        idGrupo: f.idGrupo ?? null,
        clienteNombre: f.clienteNombre ?? undefined,
      })
    }
    const grupo = map.get(clave)!
    grupo.items.push(item)
    if (item.totalDespachadoPrevio > 0) grupo.estado = 'PARCIAL'
    if (f.fechaHora < grupo.fechaPrimerPedido) grupo.fechaPrimerPedido = f.fechaHora
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.fechaPrimerPedido).getTime() - new Date(b.fechaPrimerPedido).getTime(),
  )
}

const DespachosPendientes = () => {
  const { usuario } = useAuth()
  const perm = usePermissions('despachos')
  // Eliminar el pedido de una máquina: solo quien puede eliminar pedidos (Engenitix y Administrador).
  const permPedidos = usePermissions('pedidosOperador')
  const [eliminando, setEliminando] = useState<PedidoAgrupado | null>(null)
  const [motivoEliminar, setMotivoEliminar] = useState('')
  const [enviandoEliminar, setEnviandoEliminar] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [filasRaw, setFilasRaw] = useState<FilaPedido[]>([])
  const [grupos, setGrupos] = useState<PedidoAgrupado[]>([])
  const [procesandoMaq, setProcesandoMaq] = useState<Record<number, boolean>>({}) // por clave de tarjeta
  const [openReport, setOpenReport] = useState(false)
  const [pendientesAgrupados, setPendientesAgrupados] = useState<PendienteAgrupado[]>([])
  const [filtroBuscar, setFiltroBuscar] = useState('')
  const [filtroOperador, setFiltroOperador] = useState<number | undefined>()
  const [paraManana, setParaManana] = useState<any[]>([])
  const [adelantando, setAdelantando] = useState<number | null>(null)
  const [tirillas, setTirillas] = useState<{ lote: number; serial: string }[] | null>(null)
  const [bajandoTirilla, setBajandoTirilla] = useState<number | null>(null)

  const eliminarPedido = async () => {
    if (!eliminando) return
    if (motivoEliminar.trim().length < 3) { message.warning('Escribe el motivo'); return }
    const visitas = eliminando.clave > 0
      ? [eliminando.clave]
      : Array.from(new Set(filasRaw.filter((f) => f.idMaquina === eliminando.idMaquina && f.idGrupo != null).map((f) => Number(f.idGrupo)))).sort((a, b) => b - a)
    if (!visitas.length) { message.error('No se encontró el pedido de esta máquina'); return }
    setEnviandoEliminar(true)
    try {
      // La más reciente primero: el sistema solo permite eliminar la última visita de la máquina.
      let parcial = false
      for (const id of visitas) {
        const r: any = await apiService.post(`/pedidos-operador/visitas/${id}/eliminar-pendiente`, { motivo: motivoEliminar.trim() })
        if (r?.parcial) parcial = true
      }
      if (parcial) message.success(`Se eliminó lo que estaba pendiente de la máquina ${eliminando.serial}. Lo ya despachado no se tocó (para deshacerlo use Historial y anulaciones).`, 8)
      else message.success(`Pedido de la máquina ${eliminando.serial} eliminado: el operador puede volver a hacerlo`)
      setEliminando(null); setMotivoEliminar('')
    } catch (e: any) {
      message.error(`No se pudo eliminar el pedido: ${e?.response?.data?.message ?? e?.message ?? 'error'}`, 8)
    } finally {
      setEnviandoEliminar(false)
      await cargar(true)
    }
  }

  const despacharHoy = async (idVisita: number) => {
    setAdelantando(idVisita)
    try {
      await apiService.post(`/despachos/adelantar/${idVisita}`)
      message.success('Listo: el pedido pasó a los despachos de hoy')
      await cargar(true)
    } catch (e: any) {
      message.error(`No se pudo adelantar el despacho: ${e?.response?.data?.message ?? e?.message ?? 'error'}`)
    } finally {
      setAdelantando(null)
    }
  }

  const bajarTirillaRtf = async (lote: number) => {
    setBajandoTirilla(lote)
    try {
      await descargarTirillaRtf(lote)
    } catch (e: any) {
      message.error(`No se pudo generar la tirilla: ${e?.response?.data?.message ?? e?.message ?? 'error'}`)
    } finally {
      setBajandoTirilla(null)
    }
  }

  const bajarTirilla = async (lote: number) => {
    setBajandoTirilla(lote)
    try {
      await descargarTirilla(lote)
    } catch (e: any) {
      message.error(`No se pudo generar la tirilla: ${e?.response?.data?.message ?? e?.message ?? 'error'}`)
    } finally {
      setBajandoTirilla(null)
    }
  }

  const cargar = async (silent = false) => {
    try {
      if (!silent) setCargando(true)
      const [pendientesRes, productosRes, agrupados, manana] = await Promise.all([
        apiService.get<any[]>('/despachos/pendientes'),
        apiService.getAll('/productos').catch(() => [] as any[]),
        apiService.get<PendienteAgrupado[]>('/despachos/pendientes-por-despachar'),
        apiService.get<any[]>('/despachos/para-manana').catch(() => [] as any[]),
      ])
      setPendientesAgrupados(agrupados)
      setParaManana(Array.isArray(manana) ? manana : [])
      const normalizadas = Array.isArray(pendientesRes)
        ? pendientesRes.map(normalizarFila).filter((p) => p.idPedido > 0)
        : []
      const stockMap: Record<number, number> = {}
      const productosList = Array.isArray(productosRes)
        ? productosRes
        : Array.isArray(productosRes?.data)
          ? productosRes.data
          : []
      productosList.forEach((p: any) => {
        const id = p.idProducto ?? p.id_producto ?? p.ID_Producto ?? p['ID_Producto']
        const stock = Number(
          p.stockActual ?? p.stock_actual ?? p.Stock_Actual ?? p['Stock_Actual'] ?? 0,
        )
        if (id) stockMap[id] = stock
      })
      setFilasRaw(normalizadas)
      setGrupos(agruparPorMaquina(normalizadas, stockMap))
    } catch (e: any) {
      console.error('[Despachos] error cargar:', e)
      message.error(
        `Error al cargar despachos pendientes: ${e?.response?.data?.message ?? e?.message ?? 'desconocido'}`,
      )
    } finally {
      setCargando(false)
    }
  }

  useEffect(() => {
    cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const gruposFiltrados = useMemo(() => {
    let arr = grupos
    if (filtroBuscar.trim()) {
      const q = filtroBuscar.trim().toLowerCase()
      arr = arr.filter(
        (g) =>
          g.serial.toLowerCase().includes(q) ||
          g.ubicacionEsp.toLowerCase().includes(q) ||
          g.operadorNombre.toLowerCase().includes(q) ||
          g.items.some((i) => i.nombreProducto.toLowerCase().includes(q)),
      )
    }
    if (filtroOperador != null) {
      arr = arr.filter((g) => g.idOperador === filtroOperador)
    }
    return arr
  }, [grupos, filtroBuscar, filtroOperador])

  const totalMaquinasPendientes = new Set(gruposFiltrados.map((g) => g.idMaquina)).size
  const totalUnidSugeridas = gruposFiltrados.reduce(
    (s, g) => s + g.items.reduce((a, it) => a + it.cantSugerida, 0),
    0,
  )
  const totalUnidPendientes = gruposFiltrados.reduce(
    (s, g) => s + g.items.reduce((a, it) => a + Math.max(0, it.cantSugerida - it.totalDespachadoPrevio), 0),
    0,
  )

  const actualizarCant = (clave: number, idPedido: number, qty: number) => {
    setGrupos((prev) =>
      prev.map((g) =>
        g.clave === clave
          ? {
              ...g,
              items: g.items.map((it) =>
                it.idPedido === idPedido
                  ? {
                      ...it,
                      cantDespachada: Math.max(0, Number(qty) || 0),
                      noReponer: false,
                    }
                  : it,
              ),
            }
          : g,
      ),
    )
  }

  // "No reponer": marca la fila para que al confirmar NO se envíe producto a este espiral.
  // Con ello este espiral no cuenta como venta y no vuelve a pedirse en la siguiente visita.
  const toggleNoReponer = (clave: number, idPedido: number) => {
    setGrupos((prev) =>
      prev.map((g) =>
        g.clave === clave
          ? {
              ...g,
              items: g.items.map((it) =>
                it.idPedido === idPedido
                  ? it.sinStock
                    ? it // sin stock no se puede despachar
                    : { ...it, noReponer: !it.noReponer, cantDespachada: it.noReponer ? (g.esSnack ? it.completo ?? it.cantDespachada : it.cantDespachada) : 0 }
                  : it,
              ),
            }
          : g,
      ),
    )
  }

  const ajustarASugerido = (clave: number) => {
    setGrupos((prev) =>
      prev.map((g) =>
        g.clave === clave
          ? {
              ...g,
              items: g.items.map((it) => {
                // Tope por física real del espiral en el auto-sugerido.
                const cupoRest = it.capacidadMax
                  ? Math.max(0, it.capacidadMax - it.fisicoDigitado - it.totalDespachadoPrevio)
                  : Number.MAX_SAFE_INTEGER
                const faltante = Math.max(0, it.cantSugerida - it.totalDespachadoPrevio)
                const desp = Math.min(faltante, it.stockActualProducto ?? Number.MAX_SAFE_INTEGER, cupoRest)
                return { ...it, cantDespachada: desp, noReponer: false }
              }),
            }
          : g,
      ),
    )
  }

  const marcarACero = (clave: number) => {
    setGrupos((prev) =>
      prev.map((g) =>
        g.clave === clave
          ? {
              ...g,
              items: g.items.map((it) => ({
                ...it,
                cantDespachada: 0,
                noReponer: false,
              })),
            }
          : g,
      ),
    )
  }

  const confirmar = async (grupo: PedidoAgrupado) => {
    if (!usuario?.idUsuario) {
      message.error('No hay sesión de usuario (idUsuario). Re-inicia sesión.')
      return
    }
    const aDespachar = grupo.items.filter((i) => i.cantDespachada > 0)
    if (grupo.items.length === 0) {
      message.warning('No hay líneas de producto para procesar en esta máquina.')
      return
    }
    for (const it of aDespachar) {
      if (it.cantDespachada > (it.stockActualProducto ?? Number.MAX_SAFE_INTEGER)) {
        message.error(
          `${it.nombreProducto}: Cantidad despachada ${it.cantDespachada} supera el stock actual (${it.stockActualProducto}).`,
        )
        return
      }
    }
    try {
      setProcesandoMaq((p) => ({ ...p, [grupo.clave]: true }))
      const body = {
        items: grupo.items.map((i) => ({
          idPedido: i.idPedido,
          // Sin stock: se manda el pedido completo y el servidor lo deja como no despachado (con el motivo "sin stock").
          cantDespachada: i.sinStock ? i.completo ?? 0 : i.noReponer ? 0 : i.cantDespachada,
          noReponer: i.sinStock ? undefined : i.noReponer ?? undefined,
          observaciones: i.sinStock ? undefined : `Despacho ${grupo.serial} - ${i.nombreProducto}`,
        })),
      }
      const res = await apiService.post<{ despachos: { cantDespachada: number }[]; visitas?: number[]; lotes?: { lote: number; idVisita: number | null; serial: string }[]; noDespachados?: any[] }>('/despachos', body)
      const unidades = res.despachos.reduce((total, d) => total + d.cantDespachada, 0)
      const noRepuestos = grupo.items.filter((i) => i.noReponer).length
      message.success(`${unidades} unidades despachadas; ${noRepuestos} pedidos cerrados como No reponer.`)
      if (res.lotes?.length) setTirillas(res.lotes.map((l) => ({ lote: l.lote, serial: l.serial || grupo.serial })))
      await cargar(true)
    } catch (e: any) {
      console.error('[Despachos] confirmar error:', e)
      message.error(
        `Error al confirmar despacho: ${e?.response?.data?.message ?? e?.message ?? 'desconocido'}`,
      )
    } finally {
      setProcesandoMaq((p) => ({ ...p, [grupo.clave]: false }))
    }
  }

  const operadoresUnicos = useMemo(() => {
    const set = new Map<number, string>()
    grupos.forEach((g) => set.set(g.idOperador, g.operadorNombre))
    return Array.from(set.entries()).map(([id, n]) => ({ id, nombre: n }))
  }, [grupos])

  const reportData = gruposFiltrados.flatMap((g) =>
    g.items.map((it, idx) => ({
      key: `${g.idMaquina}-${it.idPedido}-${idx}`,
      pedidoId: it.idPedido,
      idMaquina: g.idMaquina,
      maquina: g.serial,
      zona: g.ubicacionEsp,
      operador: g.operadorNombre,
      producto: it.nombreProducto,
      fisico: it.fisicoDigitado,
      sugerida: it.cantSugerida,
      prevDesp: it.totalDespachadoPrevio,
      despachar: it.cantDespachada,
      stockActual: it.stockActualProducto ?? 0,
      estadoGrupo: g.estado,
      fecha: g.fechaPrimerPedido,
    })),
  )

  const genColumns = (grupo: PedidoAgrupado) => [
    {
      title: 'Producto',
      dataIndex: 'nombreProducto',
      key: 'p',
      render: (v: string, r: ItemDespachoEdit) => (
        <Space direction="vertical" size={0}>
          <strong>{v}</strong>
          <span style={{ color: '#888', fontSize: 12 }}>Pedido #{r.idPedido}</span>
        </Space>
      ),
    },
    {
      title: 'Físico Digitado',
      dataIndex: 'fisicoDigitado',
      width: 120,
      align: 'center' as const,
      render: (v: number) => <Tag color="purple">{v}</Tag>,
    },
    {
      title: 'Cant Sugerida',
      dataIndex: 'cantSugerida',
      width: 120,
      align: 'center' as const,
      render: (v: number) => <Tag color="blue">{v}</Tag>,
    },
    {
      title: 'Previ. Despachado',
      dataIndex: 'totalDespachadoPrevio',
      width: 140,
      align: 'center' as const,
      render: (v: number) =>
        v > 0 ? (
          <Tag color="geekblue">
            <CheckCircleOutlined /> {v}
          </Tag>
        ) : (
          <Tag color="default">— 0 —</Tag>
        ),
    },
    {
      title: 'Stock Actual (Bodega)',
      dataIndex: 'stockActualProducto',
      width: 160,
      align: 'center' as const,
      render: (v: number | undefined, r: ItemDespachoEdit) => {
        const stock = v ?? 0
        const porDespachar = Math.max(0, r.cantSugerida - r.totalDespachadoPrevio)
        const ok = stock >= porDespachar
        return (
          <Tooltip
            title={
              ok
                ? `Stock suficiente: faltan ${porDespachar}, hay ${stock}`
                : `⚠️ Stock INSUFICIENTE: faltan ${porDespachar}, solo hay ${stock}`
            }
          >
            <Tag color={ok ? 'green' : 'red'}>
              {ok ? <CheckCircleOutlined /> : <WarningOutlined />} {stock}
            </Tag>
          </Tooltip>
        )
      },
    },
    {
      title: 'Cant Despachada Ahora',
      dataIndex: 'cantDespachada',
      width: 220,
      render: (_: any, r: ItemDespachoEdit) =>
        grupo.esSnack ? (
          <Space direction="vertical" size={2}>
            <Tag color={r.noReponer ? 'default' : 'green'} style={{ fontSize: 16, padding: '2px 10px' }}>
              {r.noReponer ? 0 : r.completo ?? r.cantDespachada}
            </Tag>
            {r.sinStock ? (
              <Tag color="red" icon={<WarningOutlined />}>Sin stock: no se despacha</Tag>
            ) : perm.editar ? (
              <Button size="small" danger type={r.noReponer ? 'primary' : 'dashed'} icon={<MinusCircleOutlined />} onClick={() => toggleNoReponer(grupo.clave, r.idPedido)}>
                {r.noReponer ? 'No se despachará' : 'No despachar'}
              </Button>
            ) : null}
          </Space>
        ) : perm.editar ? (
          <Space direction="vertical" size={2} style={{ width: '100%' }}>
            <InputNumber
              size="large"
              min={0}
              max={r.stockActualProducto ?? 99999}
              value={r.cantDespachada}
              disabled={!!r.noReponer}
              style={{ width: '100%' }}
              onChange={(v: any) => actualizarCant(grupo.clave, r.idPedido, Number(v))}
            />
            <Button
              size="small"
              danger
              type={r.noReponer ? 'primary' : 'dashed'}
              icon={<MinusCircleOutlined />}
              onClick={() => toggleNoReponer(grupo.clave, r.idPedido)}
            >
              {r.noReponer ? 'No se enviará nada' : 'No reponer'}
            </Button>
          </Space>
        ) : (
          <strong style={{ fontSize: 15 }}>{r.cantDespachada}</strong>
        ),
    },
  ]

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <Title level={4} style={{ margin: 0 }}>
          <InboxOutlined /> Despachos a Operadores
          <Tag color="orange" style={{ marginLeft: 8 }}>
            {totalMaquinasPendientes} máq · {totalUnidPendientes} unid pendientes
          </Tag>
        </Title>
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Buscar máquina, ubicación, operador, producto..."
            style={{ width: 340 }}
            value={filtroBuscar}
            onChange={(e) => setFiltroBuscar(e.target.value)}
          />
          <Select
            allowClear
            placeholder="Filtrar por Operador"
            style={{ width: 240 }}
            suffixIcon={<SettingOutlined />}
            value={filtroOperador}
            onChange={(v) => setFiltroOperador(v)}
          >
            {operadoresUnicos.map((op) => (
              <Option key={op.id} value={op.id}>
                {op.nombre}
              </Option>
            ))}
          </Select>
          <Button icon={<ReloadOutlined />} onClick={() => cargar()}>
            Recargar
          </Button>
          <Button type="default" icon={<FileTextOutlined />} onClick={() => setOpenReport(true)}>
            📄 Reporte Pendientes
          </Button>
        </Space>
      </div>

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={12} md={6}>
          <Card size="small">
            <Statistic title="Máquinas pendientes de despacho" value={totalMaquinasPendientes} />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small">
            <Statistic
              title="Unidades sugeridas totales"
              value={totalUnidSugeridas}
              valueStyle={{ color: '#1890ff' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small">
            <Statistic
              title="Unidades FALTANTES (sugeridas - ya despachadas)"
              value={totalUnidPendientes}
              valueStyle={{ color: '#faad14' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small">
            <Statistic
              title="Total líneas producto"
              value={gruposFiltrados.reduce((s, g) => s + g.items.length, 0)}
              valueStyle={{ color: '#52c41a' }}
            />
          </Card>
        </Col>
      </Row>

      {cargando ? (
        <Card style={{ textAlign: 'center', padding: 40 }}>
          <Spin size="large" tip="Cargando despachos pendientes desde la base de datos..." />
        </Card>
      ) : gruposFiltrados.length === 0 ? (
        <Card style={{ textAlign: 'center', padding: 40 }}>
          <Badge
            status="success"
            text={
              <Title level={4} style={{ margin: 0 }}>
                🎉 Todos los despachos están cerrados.
              </Title>
            }
          />
          <div style={{ marginTop: 12, color: '#888' }}>
            {filasRaw.length === 0
              ? 'No hay pedidos creados por operadores. Pide a un operador que cree un pedido desde el 📱 Móvil Operador.'
              : 'No hay resultados con los filtros seleccionados.'}
          </div>
        </Card>
      ) : (
        <Collapse
          defaultActiveKey={[String(gruposFiltrados[0].clave)]}
          accordion={false}
          size="large"
        >
          {gruposFiltrados.map((g) => {
            const totalSugerido = g.items.reduce((s, i) => s + i.cantSugerida, 0)
            const totalPrevio = g.items.reduce((s, i) => s + i.totalDespachadoPrevio, 0)
            const totalAhora = g.items.reduce((s, i) => s + i.cantDespachada, 0)
            const sinStock = g.items.filter((i) => {
              const pend = Math.max(0, i.cantSugerida - i.totalDespachadoPrevio)
              return pend > 0 && (i.stockActualProducto ?? 0) < pend
            })
            const fechaFmt = fmtFechaSafe(g.fechaPrimerPedido)
            // Varias tarjetas de una misma máquina: se identifica cuál es cada pedido.
            const delaMaquina = grupos
              .filter((x) => x.idMaquina === g.idMaquina && x.esSnack)
              .sort((a, b) => new Date(a.fechaPrimerPedido).getTime() - new Date(b.fechaPrimerPedido).getTime())
            const posicion = delaMaquina.findIndex((x) => x.clave === g.clave) + 1
            const dia = (v: string) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
            const deDiaAnterior = g.esSnack && dia(g.fechaPrimerPedido) < dia(new Date().toISOString())
            return (
              <Panel
                key={g.clave}
                header={
                  <Space wrap size={[8, 4]} style={{ padding: '4px 0' }}>
                    <Tag
                      color={
                        g.estado === 'PENDIENTE'
                          ? 'orange'
                          : g.estado === 'PARCIAL'
                            ? 'blue'
                            : g.estado === 'APROBADO'
                              ? 'green'
                              : 'red'
                      }
                      style={{ fontSize: 14 }}
                    >
                      {g.estado}
                    </Tag>
                    <strong style={{ fontSize: 16 }}>
                      {g.serial} — {g.ubicacionEsp || 'Ubicación no registrada'}
                    </strong>
                    <span style={{ color: '#888' }}>|</span>
                    <span>
                      👤 <strong>{g.operadorNombre}</strong>
                    </span>
                    <span style={{ color: '#888' }}>|</span>
                    <span>🕓 {fechaFmt}</span>
                    {delaMaquina.length > 1 && (
                      <Tag color="purple">Pedido {posicion} de {delaMaquina.length} de esta máquina</Tag>
                    )}
                    {deDiaAnterior && <Tag color="gold">Pedido de un día anterior</Tag>}
                    <Tag color="blue">{totalSugerido} unid. sugeridas</Tag>
                    {totalPrevio > 0 && (
                      <Tag color="geekblue">
                        <CheckCircleOutlined /> {totalPrevio} ya entregadas
                      </Tag>
                    )}
                    {totalAhora > 0 && (
                      <Tag color="green">{totalAhora} a despachar AHORA</Tag>
                    )}
                    {sinStock.length > 0 && (
                      <Tooltip
                        title={`⚠️ ${sinStock.length} producto(s) NO tienen stock suficiente para cubrir lo sugerido.`}
                      >
                        <Tag color="red" icon={<WarningOutlined />}>
                          {sinStock.length} SIN STOCK
                        </Tag>
                      </Tooltip>
                    )}
                  </Space>
                }
                extra={
                  <Space onClick={(e) => e.stopPropagation()}>
                    {permPedidos.eliminar && (
                      <Tooltip title="Elimina el pedido del operador (quedó mal digitado). La máquina vuelve a estar disponible para que lo haga de nuevo.">
                        <Button danger icon={<DeleteOutlined />} onClick={() => { setMotivoEliminar(''); setEliminando(g) }}>Eliminar pedido</Button>
                      </Tooltip>
                    )}
                    {perm.editar && (
                      <>
                        {g.esSnack ? (
                          <Tooltip title="En máquinas de snacks el pedido sale completo o no sale: no hay despachos por partes ni pendientes acumulados.">
                            <Tag color="blue">Todo o nada</Tag>
                          </Tooltip>
                        ) : (
                          <>
                            <Tooltip title="Rellenar con lo que falta para completar la sugerencia (respeta stock)">
                              <Button size="small" onClick={() => ajustarASugerido(g.clave)} icon={<CheckCircleOutlined />}>
                                Auto-sugerido
                              </Button>
                            </Tooltip>
                            <Tooltip title="Poner todas las cantidades a 0 (enviar nada a esta máquina)">
                              <Button size="small" onClick={() => marcarACero(g.clave)} icon={<MinusCircleOutlined />} danger>
                                Todo a 0
                              </Button>
                            </Tooltip>
                          </>
                        )}
                        <Popconfirm
                          title={`Confirmar despacho a máquina ${g.serial}?`}
                          description={
                            totalAhora === 0
                              ? 'Se cerrarán los pedidos de esta máquina SIN despachar unidades ni descontar stock (0 uds).'
                              : `Se descontarán ${totalAhora} unidades del stock de bodega en ${g.items.filter((i) => i.cantDespachada > 0).length} producto(s).`
                          }
                          okText="Sí, confirmar"
                          cancelText="Cancelar"
                          onConfirm={() => confirmar(g)}
                        >
                          <Button
                            type="primary"
                            icon={<SendOutlined />}
                            loading={!!procesandoMaq[g.clave]}
                          >
                            ✅ Confirmar Despacho
                          </Button>
                        </Popconfirm>
                      </>
                    )}
                  </Space>
                }
              >
                <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small">
                      <Statistic title="Unid. Sugeridas (pedido original)" value={totalSugerido} />
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small">
                      <Statistic
                        title="Unid. Ya Entregadas en Despachos Anteriores"
                        value={totalPrevio}
                        valueStyle={{ color: '#2f54eb' }}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small">
                      <Statistic
                        title="Unid. A Despachar Ahora"
                        value={totalAhora}
                        valueStyle={{ color: totalAhora > 0 ? '#52c41a' : '#8c8c8c' }}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small">
                      <Statistic title="Total Items Producto en esta Máquina" value={g.items.length} prefix="#" />
                    </Card>
                  </Col>
                </Row>
                <Spin spinning={!!procesandoMaq[g.clave]} tip="Confirmando despacho...">
                  <Table
                    rowKey="idPedido"
                    dataSource={g.items}
                    columns={genColumns(g)}
                    pagination={false}
                    size="small"
                    scroll={{ x: 'max-content' }}
                    rowClassName={(r) => {
                      if (r.noReponer) return 'ant-table-row-disabled'
                      const pend = Math.max(0, r.cantSugerida - r.totalDespachadoPrevio)
                      if (pend === 0) return 'ant-table-row-ok'
                      if ((r.stockActualProducto ?? 0) < pend) return 'ant-table-row-danger'
                      return ''
                    }}
                  />
                </Spin>
              </Panel>
            )
          })}
        </Collapse>
      )}

      {paraManana.length > 0 && (
        <Card
          style={{ marginTop: 24 }}
          title={<span>🕒 Pedidos hechos después de las 3:00 p. m. — quedaron para el siguiente día de despacho <Tag color="orange">{paraManana.length}</Tag></span>}
        >
          <p style={{ color: '#888', marginTop: 0 }}>
            Los pedidos que los operadores hacen después de las 3:00 p. m. se despachan al día siguiente. Si alguno debe salir hoy, use "Despachar hoy" y pasará a la lista de arriba.
          </p>
          <Table
            rowKey="idVisita"
            size="small"
            pagination={false}
            dataSource={paraManana}
            scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Máquina', dataIndex: 'serial' },
              { title: 'Ubicación', dataIndex: 'ubicacion' },
              { title: 'Cliente', dataIndex: 'cliente' },
              { title: 'Operador', dataIndex: 'operador' },
              { title: 'Pedido hecho', dataIndex: 'fechaHora', render: (v: string) => fmtFechaSafe(v) },
              { title: 'Productos', dataIndex: 'lineas', align: 'right' as const },
              { title: 'Unidades', dataIndex: 'unidades', align: 'right' as const },
              { title: 'Se despacha', dataIndex: 'diaDespacho', render: (v: string) => <Tag color="blue">{v ? new Date(v + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: '2-digit', month: 'short' }) : ''}</Tag> },
              {
                title: '', key: 'a', render: (_: any, r: any) => perm.crear ? (
                  <Popconfirm
                    title={`¿Despachar hoy la máquina ${r.serial}?`}
                    description="El pedido pasará a la lista de despachos de hoy aunque se hizo después de las 3:00 p. m."
                    okText="Sí, despachar hoy"
                    cancelText="Cancelar"
                    onConfirm={() => despacharHoy(r.idVisita)}
                  >
                    <Button type="primary" ghost loading={adelantando === r.idVisita} icon={<SendOutlined />}>Despachar hoy</Button>
                  </Popconfirm>
                ) : null,
              },
            ]}
          />
        </Card>
      )}

      <Modal
        open={!!eliminando}
        title={`Eliminar el pedido de la máquina ${eliminando?.serial ?? ''}`}
        okText="Eliminar pedido"
        okButtonProps={{ danger: true, loading: enviandoEliminar }}
        cancelText="Cancelar"
        onCancel={() => setEliminando(null)}
        onOk={eliminarPedido}
      >
        <p>El pedido de {eliminando?.operadorNombre} se elimina y no se despacha: la máquina vuelve a aparecer en el panel del operador para que registre el pedido correcto. Si de ese pedido ya salió algo en un despacho, eso no se toca: solo se eliminan las líneas que siguen pendientes. El registro queda guardado con el motivo.</p>
        <Input.TextArea rows={3} placeholder="Motivo (obligatorio)" value={motivoEliminar} onChange={(e) => setMotivoEliminar(e.target.value)} />
      </Modal>

      <Modal
        title="Despacho registrado"
        open={!!tirillas}
        onCancel={() => setTirillas(null)}
        footer={<Button onClick={() => setTirillas(null)}>Cerrar</Button>}
      >
        <p>El despacho quedó registrado. Descarga la tirilla para imprimirla y ponerla en la canastilla de alistamiento.</p>
        <Space direction="vertical">
          {(tirillas ?? []).map((t) => (
            <Button key={t.lote} type="primary" icon={<FileTextOutlined />} loading={bajandoTirilla === t.lote} onClick={() => bajarTirillaRtf(t.lote)}>
              Descargar tirilla · despacho {t.lote} · máquina {t.serial}
            </Button>
          ))}
        </Space>
        <div style={{ marginTop: 12, fontSize: 12, color: '#8c8c8c' }}>
          Se descarga un archivo .rtf: ábrelo con WordPad (o Word) e imprime. Ya trae el papel de 7,4 cm, los márgenes casi en cero y 32 columnas (fuente Consolas 10): las cantidades salen al lado del producto y no hay que configurar nada.
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: '#8c8c8c' }}>
          Alternativa para el Bloc de notas (.txt): su margen por defecto es de 20 mm a cada lado y por eso parte las líneas; hay que cambiarlo en Archivo → Configurar página (izquierdo y derecho en 2 mm).
          {' '}{(tirillas ?? []).map((t) => (
            <Button key={t.lote} size="small" type="link" loading={bajandoTirilla === t.lote} onClick={() => bajarTirilla(t.lote)}>Bloc de notas · despacho {t.lote}</Button>
          ))}
        </div>
      </Modal>

      <Modal
        title="📄 Reporte Consolidado de Despachos Pendientes"
        open={openReport}
        onCancel={() => setOpenReport(false)}
        footer={null}
        width={1200}
      >
        <Table
          rowKey={(r: PendienteAgrupado) => `${r.idMaquina}-${r.idProducto}-${r.idOperador}`}
          dataSource={pendientesAgrupados.filter((r) =>
            (!filtroOperador || r.idOperador === filtroOperador) &&
            `${r.serial} ${r.producto} ${r.operador}`.toLowerCase().includes(filtroBuscar.trim().toLowerCase())
          )}
          size="small"
          pagination={{ pageSize: 10 }}
          columns={[
            { title: 'Máquina', dataIndex: 'serial' },
            { title: 'Producto', dataIndex: 'producto' },
            { title: 'Operador', dataIndex: 'operador' },
            { title: 'Unidades pendientes', dataIndex: 'pendiente' },
            { title: 'Antigüedad (días)', dataIndex: 'diasAntiguedad' },
          ]}
        />
        <Space wrap style={{ marginBottom: 12 }}>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Buscar producto, máquina..."
            style={{ width: 280 }}
            value={filtroBuscar}
            onChange={(e) => setFiltroBuscar(e.target.value)}
          />
          <Select
            allowClear
            placeholder="Filtrar Operador"
            style={{ width: 240 }}
            suffixIcon={<SettingOutlined />}
            value={filtroOperador}
            onChange={(v) => setFiltroOperador(v)}
          >
            {operadoresUnicos.map((op) => (
              <Option key={op.id} value={op.id}>
                {op.nombre}
              </Option>
            ))}
          </Select>
          <DatePicker.RangePicker />
        </Space>
        <Table
          rowKey="key"
          dataSource={reportData}
          size="small"
          columns={[
            { title: 'Pedido', dataIndex: 'pedidoId', render: (v: any) => `#${v}`, width: 80 },
            { title: 'Máquina', dataIndex: 'maquina' },
            { title: 'Zona / Ubicación', dataIndex: 'zona' },
            { title: 'Operador', dataIndex: 'operador' },
            { title: 'Producto', dataIndex: 'producto' },
            { title: 'Físico', dataIndex: 'fisico', align: 'center' as const, width: 80 },
            {
              title: 'Sugerida',
              dataIndex: 'sugerida',
              align: 'center' as const,
              width: 90,
              render: (v: any) => <Tag color="blue">{v}</Tag>,
            },
            {
              title: 'Prev. Desp.',
              dataIndex: 'prevDesp',
              align: 'center' as const,
              width: 90,
              render: (v: any) => (v > 0 ? <Tag color="geekblue">{v}</Tag> : '—'),
            },
            {
              title: 'Stock Bodega',
              dataIndex: 'stockActual',
              align: 'center' as const,
              width: 110,
              render: (v: any, r: any) => {
                const falt = Math.max(0, r.sugerida - r.prevDesp)
                return (
                  <Tag color={v >= falt ? 'green' : 'red'}>
                    {v >= falt ? '✅' : '⚠️'} {v}
                  </Tag>
                )
              },
            },
            {
              title: 'A Despachar',
              dataIndex: 'despachar',
              align: 'center' as const,
              width: 110,
              render: (v: any) => (
                <strong style={{ color: v > 0 ? '#389e0d' : '#8c8c8c', fontSize: 14 }}>
                  {v}
                </strong>
              ),
            },
            {
              title: 'Estado Grupo',
              dataIndex: 'estadoGrupo',
              render: (v: any) => <Tag color={estadoColor[v as EstadoPedido] || 'default'}>{v}</Tag>,
            },
            {
              title: 'Fecha Pedido',
              dataIndex: 'fecha',
              render: (v: any) => fmtFechaSafe(v),
            },
          ]}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }}
          scroll={{ x: 1100 }}
        />
      </Modal>
    </div>
  )
}

const Despachos = () => (
  <Tabs
    destroyInactiveTabPane
    items={[
      { key: 'pendientes', label: 'Despachos pendientes', children: <DespachosPendientes /> },
      { key: 'historial', label: 'Historial y anulaciones', children: <HistorialDespachos /> },
      { key: 'devoluciones', label: 'Devoluciones de operadores', children: <Devoluciones /> },
    ]}
  />
)

export default Despachos