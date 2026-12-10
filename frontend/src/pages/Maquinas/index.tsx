import { useState, useMemo, useEffect, useCallback, type ReactNode } from 'react'
import {
  Table,
  Button,
  Input,
  Space,
  Popconfirm,
  message,
  Tag,
  Typography,
  Form,
  Select,
  Tabs,
  InputNumber,
  Card,
  Badge,
  Drawer,
  Spin,
  Checkbox,
  Switch,
  Modal,
  Alert,
} from 'antd'
import { PlusOutlined, SearchOutlined, EditOutlined, DeleteOutlined, DesktopOutlined, ReloadOutlined, DownloadOutlined } from '@ant-design/icons'
import ModalDrawer from '../../components/common/ModalDrawer'
import CafeteraRecetas from './CafeteraRecetas'
import DescargarInventarioMaquinas from './DescargarInventarioMaquinas'
import { usePermissions } from '../../hooks/usePermissions'
import { apiService } from '../../api/services/api'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

const { Title } = Typography
const { Option } = Select

interface Espiral {
  id: number
  espiral: string
  capacidad_max: number
  cantidad_actual: number
  porcentajeCliente?: number
  productoId?: number
  productoNombre?: string
  productoCategoria?: string
  precio_venta_cliente?: number
  lecturaInicial?: number
}
interface BotonNRQ {
  id: number
  boton: string
  productoId?: number
  productoNombre?: string
  precio_venta_cliente?: number
  lecturaInicial?: number
  porcentajeCliente?: number
  varianteCafe?: string | null
}

const CAFES = [
  { value: 'GRANO', label: '☕ Café en grano', categoria: 'CAFE_GRANO' },
  { value: 'SOLUBLE', label: '☕ Café soluble', categoria: 'CAFE_SOLUBLE' },
]

interface MediosPago {
  efectivo: boolean
  veos: boolean
  datafono: boolean
  cupos: boolean
  // Seriales alfanuméricos por medio de pago
  serialVeos?: string
  serialDatafono?: string
  serialCupos?: string
  serialEfectivoMonedero?: string
  serialEfectivoBilletero?: string
}

interface Maquina {
  id: number
  serial: string
  marca: string
  tipo: 'SNACK' | 'CAFE'
  tipoNegociacion: 'NORMAL' | 'ESPECIAL'
  lecturaNrqEspiral: 'CORTE_MES' | 'CADA_VISITA'
  fechaInicioFacturacion?: string | null
  llevaMezclador?: boolean
  clienteId: number
  clienteNombre: string
  operadorId: number
  operadorNombre: string
  zona: string
  base: number
  estado: 'OPERANDO' | 'FUERA_SERVICIO' | 'MANTENIMIENTO'
  mediosPago?: MediosPago
  espirales?: Espiral[]
  botonesNRQ?: BotonNRQ[]
}

const genEspiralesVacio = (): Espiral[] => []
const genBotonesVacio = (): BotonNRQ[] => []

function PorcentajeCliente({ value = 0, onChange }: { value?: number | null; onChange?: (value: number | null) => void }) {
  return <Space>
    <Switch checked={value === 100} onChange={(checked: boolean) => onChange?.(checked ? 100 : 0)} aria-label="Precio 0" />
    <span>Precio 0</span>
    <InputNumber value={value} onChange={onChange} min={0} max={100} precision={2} addonAfter="%" aria-label="Porcentaje a cargo del cliente" />
  </Space>
}

// Solo hay dos tipos de máquina: snacks y café.
// Búsqueda al escribir en las listas de cliente y operador: sin mayúsculas ni tildes, en cualquier parte del nombre.
const sinTildes = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const filtrarPorNombre = (texto: string, opcion?: { label?: unknown }) => sinTildes(opcion?.label).includes(sinTildes(texto).trim())

const normalizarTipo = (t: any): 'SNACK' | 'CAFE' => {
  const s = String(t || '').toUpperCase()
  return s === 'CAFE' || s === 'CAFÉ' ? 'CAFE' : 'SNACK'
}

const normalizarEstado = (e: any): 'OPERANDO' | 'FUERA_SERVICIO' | 'MANTENIMIENTO' => {
  const s = String(e || '').toUpperCase()
  if (s === 'OPERANDO' || s === 'FUERA_SERVICIO' || s === 'FUERA SERVICIO' || s === 'MANTENIMIENTO') {
    if (s === 'FUERA SERVICIO') return 'FUERA_SERVICIO'
    return s as any
  }
  return 'OPERANDO'
}

// Todas las máquinas reciben efectivo (fijo). Los medios digitales (veos/datafono/cupos)
// se leen del JSON si ya están configurados; si no, quedan desactivados.
// Adicionalmente se leen los seriales alfanuméricos de cada dispositivo de cobro.
const normalizarMedios = (mp: any): MediosPago => {
  const m = mp ?? {}
  return {
    efectivo: true,
    veos: !!m.veos || !!m.nequi || !!m.daviplata,
    datafono: !!m.datafono || !!m.tarjeta,
    cupos: !!m.cupos,
    serialVeos: m.serialVeos ?? undefined,
    serialDatafono: m.serialDatafono ?? undefined,
    serialCupos: m.serialCupos ?? undefined,
    serialEfectivoMonedero: m.serialEfectivoMonedero ?? undefined,
    serialEfectivoBilletero: m.serialEfectivoBilletero ?? undefined,
  }
}

// Componente de serial de un dispositivo de cobro.
// Se muestra SOLO cuando el medio de pago está activo (ya sea por `activo`
// directo, o bien observando el checkbox `dependeDe`).
// El serial es OPCIONAL por ahora (migración de máquinas existentes sin serial),
// pero se persiste en la BD para no perderlo.
const SerialMedioPago = ({ name, label, placeholder, activo, dependeDe }: { name: string; label: string; placeholder: string; activo?: boolean; dependeDe?: string }) => {
  const form = Form.useFormInstance()
  const watchValor = Form.useWatch(['mediosPago', dependeDe ?? ''], form)
  const verificar = dependeDe ? (watchValor || false) : (activo ?? false)
  if (!verificar) return null
  return (
    <Form.Item
      name={['mediosPago', name]}
      label={label}
      style={{ marginBottom: 8 }}
      extra="Opcional. Si se desactiva este medio se eliminará este serial."
    >
      <Input placeholder={placeholder} maxLength={60} style={{ textTransform: 'uppercase' }} />
    </Form.Item>
  )
}

// Checkbox de medio de pago: el valor se registra en el form mediante un
// Form.Item OCULTO (para que useWatch, validateFields y el submit siempre lo
// tengan en cuenta), y el checkbox visible está controlado manualmente.
// - Al ACTIVAR un medio: cambia de inmediato.
// - Al DESACTIVAR un medio que YA tiene serial: se muestra un modal ANTES de
//   cambiar; solo si el usuario confirma se desactiva y se borra el serial.
// Si cancela, el checkbox queda intacto.
const CheckboxMedio = ({ campo, serialCampo, children }: { campo: string; serialCampo: string; children: ReactNode }) => {
  const form = Form.useFormInstance()
  const activo = Form.useWatch(['mediosPago', campo], form) || false

  const handleChange = (e: { target: { checked: boolean } }) => {
    const nuevo = e.target.checked
    // Activación -> aplicar de inmediato
    if (nuevo) {
      form.setFieldValue(['mediosPago', campo], true)
      return
    }
    // Se intenta desactivar: si hay serial, pedir confirmación antes
    const serialActual = form.getFieldValue(['mediosPago', serialCampo])
    if (serialActual && String(serialActual).trim() !== '') {
      Modal.confirm({
        title: 'Desactivar medio de pago',
        content: `Este medio tiene el serial "${String(serialActual).toUpperCase()}" asignado. Al desactivarlo se eliminará ese serial de la máquina. ¿Desea continuar?`,
        okText: 'Sí, desactivar',
        okType: 'danger',
        cancelText: 'Cancelar',
        onOk: () => {
          form.setFieldValue(['mediosPago', campo], false)
          form.setFieldValue(['mediosPago', serialCampo], undefined)
        },
        onCancel: () => {
          // Se mantiene activo y conserva su serial
          form.setFieldValue(['mediosPago', campo], true)
        },
      })
      return
    }
    // Desactivar sin serial: cambio directo
    form.setFieldValue(['mediosPago', campo], false)
  }

  return (
    <>
      {/* Registra el campo en el form para que useWatch / submit lo conserven */}
      <Form.Item name={['mediosPago', campo]} valuePropName="checked" hidden initialValue={false} />
      <Checkbox checked={activo} onChange={handleChange}>{children}</Checkbox>
    </>
  )
}

const Maquinas = () => {
  const [data, setData] = useState<Maquina[]>([])
  const [clientes, setClientes] = useState<any[]>([])
  const [operadores, setOperadores] = useState<any[]>([])
  const [productos, setProductos] = useState<any[]>([])
  const [recetasVersion, setRecetasVersion] = useState(0)
  const [fetching, setFetching] = useState(true)
  const [initialLoading, setInitialLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [fTipo, setFTipo] = useState<string | null>(null)
  const [fOperador, setFOperador] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Maquina | null>(null)
  // Tipo de máquina y de negociación que se está eligiendo en el formulario (también al crear una nueva):
  // de ellos depende qué se pide (espirales o insumos, botones, lectura NRQ).
  const [tipoSel, setTipoSel] = useState<string>('SNACK')
  const [negSel, setNegSel] = useState<string>('NORMAL')
  const [loading, setLoading] = useState(false)
  const [espirales, setEspirales] = useState<Espiral[]>([])
  const [botones, setBotones] = useState<BotonNRQ[]>([])
  // Cafeteras: si dispensa con mezclador (el insumo Mezclador va en una tolva).
  const [llevaMezclador, setLlevaMezclador] = useState(true)
  const perm = usePermissions('maquinas')
  const permRecetas = usePermissions('recetasCafe')

  const [openEspModal, setOpenEspModal] = useState(false)
  const [editEspIdx, setEditEspIdx] = useState<number | null>(null)
  const [formEsp] = Form.useForm()

  const [openBtnModal, setOpenBtnModal] = useState(false)
  const [editBtnIdx, setEditBtnIdx] = useState<number | null>(null)
  const [formBtn] = Form.useForm()

  const loadData = useCallback(async () => {
    setFetching(true)
    try {
      const [maquinasRes, clientesRes, operadoresRes, productosRes] = await Promise.all([
        apiService.getAll('/maquinas'),
        apiService.getAll('/clientes'),
        apiService.getAll('/operadores'),
        apiService.getAll('/productos'),
      ])

      const maquinasList = Array.isArray(maquinasRes) ? maquinasRes : (maquinasRes?.data || [])
      const clientesList = Array.isArray(clientesRes) ? clientesRes : (clientesRes?.data || [])
      const operadoresList = Array.isArray(operadoresRes) ? operadoresRes : (operadoresRes?.data || [])
      const productosList = Array.isArray(productosRes) ? productosRes : (productosRes?.data || [])

      const maquinasMapeadas: Maquina[] = maquinasList.map((m: any) => ({
        id: m.idMaquina ?? m.id,
        serial: m.serial ?? '',
        marca: m.marca ?? '',
        tipo: normalizarTipo(m.tipo ?? m.Tipo_Maquina),
        tipoNegociacion: m.tipoNegociacion ?? 'NORMAL',
        lecturaNrqEspiral: m.lecturaNrqEspiral ?? 'CORTE_MES',
        fechaInicioFacturacion: m.fechaInicioFacturacion ? String(m.fechaInicioFacturacion).slice(0, 10) : null,
        llevaMezclador: m.llevaMezclador ?? true,
        clienteId: m.idCliente ?? m.clienteId,
        clienteNombre: m.cliente?.razonSocial ?? m.clienteNombre ?? '',
        operadorId: m.idOperador ?? m.operadorId,
        operadorNombre: m.operador?.nombreCompleto ?? m.operador?.usuario?.nombre ?? m.operadorNombre ?? '',
        zona: m.ubicacionEsp ?? m.zona ?? '',
        base: Number(m.base ?? 0),
        estado: normalizarEstado(m.estado ?? m.estado_operacion),
        mediosPago: normalizarMedios(m.mediosPago ?? m.Medios_Pago),
        espirales: Array.isArray(m.mapaMateriaPrima)
          ? m.mapaMateriaPrima.map((e: any) => ({
              id: e.idMapaMp ?? Math.random(),
              espiral: e.espiralCodigo ?? '',
              capacidad_max: e.capacidadMax ?? 0,
              cantidad_actual: Number(e.capacidadActual ?? e.cantidad_actual ?? 0),
              porcentajeCliente: Number(e.porcentajeCliente ?? (e.precioCero ? 100 : 0)),
              lecturaInicial: Number(e.lecturaInicial ?? 0),
              productoId: e.idProducto,
              productoNombre: e.producto?.nombreProducto ?? e.producto?.nombre ?? '',
              productoCategoria: e.producto?.categoriaInsumo ?? '',
              precio_venta_cliente: e.precioVentaCliente,
            }))
          : (m.espirales ?? genEspiralesVacio()),
        botonesNRQ: Array.isArray(m.mapaCafeNrq)
          ? m.mapaCafeNrq.map((b: any) => ({
              id: b.idMapaNrq ?? Math.random(),
              boton: b.opcionBoton ?? '',
              productoId: b.idProdTerm,
              productoNombre: b.productoTerminado?.nombreProducto ?? b.productoTerminado?.nombre ?? '',
              precio_venta_cliente: b.precioVentaCliente,
              lecturaInicial: Number(b.lecturaInicial ?? 0),
              porcentajeCliente: Number(b.porcentajeCliente ?? 0),
              varianteCafe: b.varianteCafe ?? null,
            }))
          : (m.botonesNRQ ?? genBotonesVacio()),
      }))

      setData(maquinasMapeadas)
      setClientes(clientesList)
      setOperadores(operadoresList)
      setProductos(productosList)
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Error al cargar datos')
    } finally {
      setFetching(false)
      setInitialLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const filtered = useMemo(() => {
    const s = search.toLowerCase()
    return data.filter((c) => {
      if (fTipo && c.tipo !== fTipo) return false
      if (fOperador != null && (fOperador === -1 ? !!c.operadorId : Number(c.operadorId) !== fOperador)) return false
      if (!s) return true
      return c.serial.toLowerCase().includes(s) || c.serial.toLowerCase().includes(s.replace(/[^0-9a-z]/g, '')) || c.marca.toLowerCase().includes(s) || c.clienteNombre.toLowerCase().includes(s)
    })
  }, [data, search, fTipo, fOperador])

  // Operadores que realmente tienen máquinas en la lista.
  const operadoresFiltro = useMemo(() => {
    const m = new Map<number, string>()
    data.forEach((d) => { if (d.operadorId) m.set(Number(d.operadorId), d.operadorNombre || `Operador ${d.operadorId}`) })
    return [...m].sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([value, label]) => ({ value, label }))
  }, [data])

  const resetDrawer = () => {
    setEditing(null)
    setTipoSel('SNACK')
    setNegSel('NORMAL')
    setLlevaMezclador(true)
    setEspirales([])
    setBotones([])
    setOpen(false)
  }

  // Al cambiar de snacks a café (o al revés) en una máquina nueva, lo ya digitado no aplica al otro tipo.
  const cambiarTipo = (nuevo: string) => {
    const eraCafe = tipoSel === 'CAFE'
    setTipoSel(nuevo)
    if (!editing && (eraCafe !== (nuevo === 'CAFE')) && (espirales.length || botones.length)) {
      setEspirales([])
      setBotones([])
      message.info(nuevo === 'CAFE'
        ? 'Cambió a máquina de café: los espirales digitados se descartaron. Agrega los insumos y los botones.'
        : 'Cambió el tipo de máquina: los insumos y botones digitados se descartaron.')
    }
  }

  // Las recetas por botón se recargan al guardar insumos o botones.
  const loadRendimiento = async (_id: number) => {
    setRecetasVersion((v) => v + 1)
  }

  const openEdit = async (m: Maquina) => {
    setEditing(m)
    setTipoSel(m.tipo)
    setNegSel(m.tipoNegociacion ?? 'NORMAL')
    setLlevaMezclador(m.llevaMezclador ?? true)
    setEspirales([])
    setBotones([])
    setOpen(true)
    try {
      // Cargar detalle completo (mapa espirales/botones + precio de venta por cliente)
      const det: any = await apiService.get(`/maquinas/${m.id}`)
      const info: any = det?.data ?? det ?? {}
      const esp = info.mapaMateriaPrima ?? []
      const bot = info.mapaCafeNrq ?? []
      setEspirales(
        esp.map((e: any) => ({
          id: e.idMapaMp ?? Math.random(),
          espiral: e.espiralCodigo ?? '',
          capacidad_max: e.capacidadMax ?? 0,
          cantidad_actual: Number(e.capacidadActual ?? e.cantidad_actual ?? 0),
          porcentajeCliente: Number(e.porcentajeCliente ?? (e.precioCero ? 100 : 0)),
          lecturaInicial: Number(e.lecturaInicial ?? 0),
          productoId: e.idProducto,
          productoNombre: e.producto?.nombreProducto ?? e.producto?.nombre ?? '',
          precio_venta_cliente: e.precioVentaCliente,
        })),
      )
      setBotones(
        bot.map((b: any) => ({
          id: b.idMapaNrq ?? Math.random(),
          boton: b.opcionBoton ?? '',
          productoId: b.idProdTerm,
          productoNombre: b.productoTerminado?.nombreProducto ?? b.productoTerminado?.nombre ?? '',
          precio_venta_cliente: b.precioVentaCliente,
          lecturaInicial: Number(b.lecturaInicial ?? 0),
          porcentajeCliente: Number(b.porcentajeCliente ?? 0),
          varianteCafe: b.varianteCafe ?? null,
        })),
      )
      if (m.tipo === 'CAFE') {
        loadRendimiento(m.id)
      }
    } catch {
      // Si falla el detalle, mantener lo que venga en la lista
      setEspirales(m.espirales ? [...m.espirales] : [])
      setBotones(m.botonesNRQ ? [...m.botonesNRQ] : [])
    }
  }
  const openCreate = () => {
    setEditing(null)
    setTipoSel('SNACK')
    setNegSel('NORMAL')
    setLlevaMezclador(true)
    setEspirales([])
    setBotones([])
    setOpen(true)
  }

  const handleSubmit = async (values: any) => {
    setLoading(true)
    try {
      const body: any = {
        serial: values.serial,
        marca: values.marca,
        tipo: values.tipo,
        tipoNegociacion: values.tipoNegociacion,
        lecturaNrqEspiral: values.lecturaNrqEspiral,
        fechaInicioFacturacion: values.fechaInicioFacturacion || null,
        idCliente: values.clienteId ?? null,
        idOperador: values.operadorId ?? null,
        ubicacionEsp: values.zona,
        base: values.base ?? 0,
        llevaMezclador: values.tipo === 'CAFE' ? llevaMezclador : true,
        mediosPago: values.mediosPago ? { ...values.mediosPago, efectivo: true } : undefined,
        estado: values.estado ? values.estado !== 'FUERA_SERVICIO' && values.estado !== 'FUERA SERVICIO' : true,
      }

      let savedMaquina: any
      if (editing) {
        savedMaquina = await apiService.patch(`/maquinas/${editing.id}`, body)
        message.success('Máquina actualizada')
      } else {
        savedMaquina = await apiService.post('/maquinas', body)
        message.success('Máquina creada')
      }

      // En máquinas CAFÉ existentes, insumos y botones ya se guardan en vivo
      // (al agregar/quitar). Solo se re-persisten aquí para máquinas NO-CAFÉ
      // (donde se guardan al cerrar) y para máquinas CAFÉ recién creadas
      // (que aún no tienen id para guardarse en vivo).
      const cafeExistente = editing?.tipo === 'CAFE' && editing?.id != null
      if ((!cafeExistente) && (espirales.length > 0 || botones.length > 0)) {
        const mid = savedMaquina?.idMaquina ?? savedMaquina?.id ?? editing?.id
        const fallos: string[] = []
        try {
          if (espirales.length > 0) {
            await apiService.post(`/maquinas/${mid}/espirales`, { espirales })
          }
          if (botones.length > 0) {
            await apiService.post(`/maquinas/${mid}/botones`, { botones })
          }
        } catch (err: any) {
          fallos.push(String(err?.response?.data?.message || err?.message || 'error desconocido'))
        }
        if (fallos.length) {
          message.warning(`La máquina se guardó, pero no se pudieron persistir espirales/botones: ${fallos.join('; ')}`)
        }
      }

      await loadData()
      resetDrawer()
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Error al guardar máquina')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await apiService.remove(`/maquinas/${id}`)
      setData(data.filter((c) => c.id !== id))
      message.success('Máquina eliminada')
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Error al eliminar máquina')
    }
  }

  const estadoColor = (e: string) => (e === 'OPERANDO' ? 'green' : e === 'MANTENIMIENTO' ? 'gold' : 'red')
  const tipoColor = (t: string) => (t === 'CAFE' ? 'purple' : 'orange')

  const openAddEspiral = () => {
    setEditEspIdx(null)
    formEsp.resetFields()
    formEsp.setFieldsValue({
      espiral: '',
      productoId: undefined,
      capacidad_max: 15,
      cantidad_actual: 0,
      porcentajeCliente: 0,
      lecturaInicial: 0,
    })
    setOpenEspModal(true)
  }

  const openEditEspiral = (idx: number) => {
    const esp = espirales[idx]
    setEditEspIdx(idx)
    formEsp.setFieldsValue({
      espiral: esp.espiral,
      productoId: esp.productoId,
      cantidad_actual: esp.cantidad_actual ?? 0,
      porcentajeCliente: esp.porcentajeCliente ?? 0,
      lecturaInicial: esp.lecturaInicial ?? 0,
      capacidad_max: esp.capacidad_max,
    })
    setOpenEspModal(true)
  }

  const closeEspModal = () => {
    setOpenEspModal(false)
    setEditEspIdx(null)
  }

  // Decide si la cafetera dispensa con mezclador. En una máquina existente se guarda al instante.
  const cambiarMezclador = async (valor: boolean) => {
    if (!editing?.id) { setLlevaMezclador(valor); return }
    try {
      await apiService.patch(`/maquinas/${editing.id}`, { llevaMezclador: valor })
      setLlevaMezclador(valor)
      setRecetasVersion((v) => v + 1)
      message.success(valor ? 'La máquina lleva mezclador' : 'La máquina no lleva mezclador')
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'No se pudo cambiar el mezclador')
    }
  }

  const saveEspiral = async () => {
    try {
      const values = await formEsp.validateFields()
      const prod = productos.find((p) => (p.idProducto ?? p.id) === values.productoId)
      const prodName = prod?.nombreProducto ?? prod?.nombre
      const esCafe = tipoSel === 'CAFE'
      if (esCafe && !llevaMezclador && prod?.categoriaInsumo === 'MEZCLADOR') {
        message.error('La máquina está marcada como "sin mezclador": actívalo en Botones y recetas o elige otro insumo')
        return
      }
      // En café no se pide código de espiral; se genera internamente (I01, I02…) con un secuencial único
      const nextInsumo = (() => {
        let maxN = 0
        for (const e of espirales) {
          const n = parseInt(String(e.espiral).replace(/\D/g, ''), 10) || 0
          if (n > maxN) maxN = n
        }
        return String(maxN + 1).padStart(2, '0')
      })()
      const codEspiral = esCafe
        ? editEspIdx === null ? `I${nextInsumo}` : espirales[editEspIdx].espiral
        : String(values.espiral).trim().toUpperCase()

      let ns: Espiral[]
      if (editEspIdx === null) {
        const newId = Math.max(0, ...espirales.map((e) => e.id), 0) + 1
        const nuevo: Espiral = {
          id: newId,
          espiral: codEspiral,
          capacidad_max: Number(values.capacidad_max),
          cantidad_actual: Number(values.cantidad_actual ?? 0),
          porcentajeCliente: values.porcentajeCliente ?? 0,
          lecturaInicial: values.lecturaInicial,
          productoId: values.productoId,
          productoNombre: prodName,
          precio_venta_cliente: undefined,
        }
        ns = [...espirales, nuevo]
        message.success(esCafe ? 'Insumo agregado' : `Espiral ${nuevo.espiral} agregada`)
      } else {
        ns = [...espirales]
        const original = ns[editEspIdx]
        ns[editEspIdx] = {
          ...original,
          espiral: codEspiral,
          capacidad_max: Number(values.capacidad_max),
          cantidad_actual: Number(values.cantidad_actual ?? 0),
          porcentajeCliente: values.porcentajeCliente ?? 0,
          lecturaInicial: values.lecturaInicial ?? original?.lecturaInicial,
          productoId: values.productoId,
          productoNombre: prodName,
          precio_venta_cliente: original?.precio_venta_cliente,
        }
        message.success(esCafe ? 'Insumo actualizado' : `Espiral ${ns[editEspIdx].espiral} actualizada`)
      }

      setEspirales(ns)
      // Persistir a BD si la máquina ya existe
      if (editing?.id) {
        try {
          await apiService.post(`/maquinas/${editing.id}/espirales`, { espirales: ns })
          if (editing.tipo === 'CAFE') loadRendimiento(editing.id)
        } catch {
          message.warning(esCafe ? 'El insumo quedó pendiente de guardar (verifica conexión y vuelve a Guardar la máquina)' : 'El espiral quedó pendiente de guardar (verifica conexión y vuelve a Guardar la máquina)')
        }
      }
      closeEspModal()
    } catch {}
  }

  const deleteEspiral = (idx: number) => {
    const ns = [...espirales]
    const removed = ns.splice(idx, 1)[0]
    setEspirales(ns)
    message.success(tipoSel === 'CAFE' ? 'Insumo quitado' : `Espiral ${removed.espiral} eliminada`)
    if (editing?.id && editing.tipo === 'CAFE') {
      apiService.post(`/maquinas/${editing.id}/espirales`, { espirales: ns }).then(() => loadRendimiento(editing.id)).catch(() => {})
    }
  }

  const openAddBoton = () => {
    setEditBtnIdx(null)
    formBtn.resetFields()
    formBtn.setFieldsValue({
      boton: '',
      productoId: undefined,
      lecturaInicial: 0,
      porcentajeCliente: 0,
      varianteCafe: undefined,
    })
    setOpenBtnModal(true)
  }

  const openEditBoton = (idx: number) => {
    const b = botones[idx]
    setEditBtnIdx(idx)
    formBtn.setFieldsValue({
      boton: b.boton,
      productoId: b.productoId,
      lecturaInicial: b.lecturaInicial ?? 0,
      porcentajeCliente: b.porcentajeCliente ?? 0,
      varianteCafe: b.varianteCafe ?? cafeSugerido(b.productoId),
    })
    setOpenBtnModal(true)
  }

  const closeBtnModal = () => {
    setOpenBtnModal(false)
    setEditBtnIdx(null)
  }

  const saveBoton = async () => {
    try {
      const values = await formBtn.validateFields()
      const prod = productos.find((p) => (p.idProducto ?? p.id) === values.productoId)
      const prodName = prod?.nombreProducto ?? prod?.nombre
      let ns: BotonNRQ[]

      if (editBtnIdx === null) {
        const newId = Math.max(0, ...botones.map((b) => b.id), 0) + 1
        const nuevo: BotonNRQ = {
          id: newId,
          boton: String(values.boton).trim().toUpperCase(),
          productoId: values.productoId,
          productoNombre: prodName,
          precio_venta_cliente: undefined,
          lecturaInicial: values.lecturaInicial,
          porcentajeCliente: values.porcentajeCliente ?? 0,
          varianteCafe: llevaCafe(values.productoId) ? values.varianteCafe : undefined,
        }
        ns = [...botones, nuevo]
        message.success(`Botón ${nuevo.boton} agregado`)
      } else {
        ns = [...botones]
        ns[editBtnIdx] = {
          ...ns[editBtnIdx],
          boton: String(values.boton).trim().toUpperCase(),
          productoId: values.productoId,
          productoNombre: prodName,
          precio_venta_cliente: ns[editBtnIdx]?.precio_venta_cliente,
          lecturaInicial: values.lecturaInicial,
          porcentajeCliente: values.porcentajeCliente ?? 0,
          varianteCafe: llevaCafe(values.productoId) ? values.varianteCafe : undefined,
        }
        message.success(`Botón ${ns[editBtnIdx].boton} actualizado`)
      }
      setBotones(ns)
      // Persistir a BD si la máquina ya existe
      if (editing?.id) {
        try {
          await apiService.post(`/maquinas/${editing.id}/botones`, { botones: ns })
          if (editing.tipo === 'CAFE') loadRendimiento(editing.id)
        } catch {
          message.warning('El botón quedó pendiente de guardar (verifica conexión y vuelve a Guardar la máquina)')
        }
      }
      closeBtnModal()
    } catch {}
  }

  const deleteBoton = (idx: number) => {
    const ns = [...botones]
    const removed = ns.splice(idx, 1)[0]
    setBotones(ns)
    message.success(`Botón ${removed.boton} eliminado`)
    if (editing?.id && editing.tipo === 'CAFE') {
      apiService.post(`/maquinas/${editing.id}/botones`, { botones: ns }).then(() => loadRendimiento(editing.id)).catch(() => {})
    }
  }

  const columns = [
    { title: 'Serial', dataIndex: 'serial', key: 's', render: (v: string) => <code>{v}</code> },
    { title: 'Marca', dataIndex: 'marca', key: 'm' },
    { title: 'Tipo', dataIndex: 'tipo', key: 't', render: (v: string) => <Tag color={tipoColor(v)}>{v}</Tag> },
    { title: 'Cliente', dataIndex: 'clienteNombre', key: 'c', render: (v: string) => <Tag color="blue">{v}</Tag> },
    { title: 'Operador', dataIndex: 'operadorNombre', key: 'o' },
    { title: 'Zona', dataIndex: 'zona', key: 'z' },
    {
      title: 'Base ($)',
      key: 'base',
      dataIndex: 'base',
      render: (v: number) => <strong style={{ color: '#cf1322' }}>${(v || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</strong>,
    },
    {
      title: 'Estado',
      key: 'e',
      dataIndex: 'estado',
      render: (v: string) => (
        <Badge status={v === 'OPERANDO' ? 'success' : v === 'MANTENIMIENTO' ? 'warning' : 'error'} text={<Tag color={estadoColor(v)}>{v}</Tag>} />
      ),
    },
    {
      title: 'Acciones',
      key: 'acc',
      render: (_: any, r: Maquina) => (
        <Space>
          {perm.editar && <Button type="link" icon={<EditOutlined />} onClick={() => openEdit(r)}>Editar</Button>}
          {perm.eliminar && (
            <Popconfirm title="¿Eliminar máquina?" onConfirm={() => handleDelete(r.id)} okText="Eliminar" cancelText="Cancelar" okButtonProps={{ danger: true }}>
              <Button type="link" danger icon={<DeleteOutlined />}>Eliminar</Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ]

  const totalEspirales = espirales.length
  const totalBotones = botones.length

  // Solo productos DOSIFICADOS (receta café) para asignar a los botones NRQ.
  const productosDosificados = useMemo(
    () => productos.filter((p: any) => {
      const t = String(p?.tipoProducto ?? p?.Tipo_Producto ?? p?.tipo ?? '').toUpperCase()
      return t.includes('DOSIF') || t === 'DOSIFICADO'
    }),
    [productos],
  )

  // ---- Tipo de café del botón ----
  const categoriaDe = (idProducto?: number) =>
    productos.find((p: any) => (p.idProducto ?? p.id) === idProducto)?.categoriaInsumo as string | undefined
  // Cafés que la máquina tiene en sus insumos (tolvas).
  const cafesMaquina = CAFES.filter((c) => espirales.some((e) => categoriaDe(e.productoId) === c.categoria))
  // Variantes de café que tiene la receta del producto terminado (vacío si la bebida no lleva café).
  const variantesDe = (idProducto?: number): string[] =>
    (productosDosificados.find((p: any) => (p.idProducto ?? p.id) === idProducto)?.variantesCafe ?? []) as string[]
  // Se puede elegir cualquier café que lleve la receta de la bebida, aunque a la máquina todavía le falte el insumo.
  const opcionesCafe = (idProducto?: number) => CAFES.filter((c) => variantesDe(idProducto).includes(c.value))
  const maquinaTieneCafe = (variante?: string) => cafesMaquina.some((c) => c.value === variante)
  const llevaCafe = (idProducto?: number) => CAFES.some((c) => variantesDe(idProducto).includes(c.value))
  // Por defecto: el único café que tiene la máquina en sus insumos, o grano si tiene los dos.
  // Si la máquina aún no tiene café, no se preselecciona nada: hay que elegirlo.
  const cafeSugerido = (idProducto?: number): string | undefined => {
    const op = opcionesCafe(idProducto).filter((c) => maquinaTieneCafe(c.value))
    return op.length ? (op.find((c) => c.value === 'GRANO') ?? op[0]).value : undefined
  }
  const productoBoton = Form.useWatch('productoId', formBtn) as number | undefined
  const varianteBoton = Form.useWatch('varianteCafe', formBtn) as string | undefined

  const nombreProveedorProducto = (p: any) => {
    if (!p) return ''
    const prov = p.proveedor ?? p.Proveedor ?? null
    return (prov?.razonSocial ?? prov?.razon_social ?? prov?.nombre ?? '')
  }

  const descargarPDFMaquina = () => {
    if (!editing) {
      message.warning('Primero debe abrir la máquina en edición para descargar su información')
      return
    }
    const esCafe = editing.tipo === 'CAFE'
    const mp: MediosPago = editing.mediosPago ?? ({} as MediosPago)
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const margin = 16
    const gris = 90

    // ---- Encabezado sobrio ----
    doc.setFontSize(15)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(33, 37, 41)
    doc.text('FICHA DE MÁQUINA VENDING', margin, 17)
    doc.setFontSize(8.5)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(gris)
    const fecha = new Date().toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
    doc.text(`Generado: ${fecha}`, pageWidth - margin, 17, { align: 'right' })
    doc.setDrawColor(180, 180, 180)
    doc.setLineWidth(0.3)
    doc.line(margin, 21, pageWidth - margin, 21)

    let y = 26

    // ---- Resumen compacto: datos básicos + asignaciones ----
    const filasDatos = [
      ['Serial', editing.serial || '—'],
      ['Marca', editing.marca || '—'],
      ['Tipo', editing.tipo],
      ['Negociación', editing.tipoNegociacion],
      ...(editing.tipoNegociacion === 'ESPECIAL' ? [['NRQ espiral', editing.lecturaNrqEspiral === 'CORTE_MES' ? 'Corte de mes' : 'Cada visita']] : []),
      ['Estado', editing.estado],
      ['Ubicación / Zona', editing.zona || '—'],
      ['Base en Dinero ($)', editing.base ? editing.base.toLocaleString('es-CO') : '—'],
      ['Cliente', editing.clienteNombre || 'Sin asignar'],
      ['Operador a Cargo', editing.operadorNombre || 'Sin asignar'],
    ]
    doc.setFontSize(10.5)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(33, 37, 41)
    doc.text('INFORMACIÓN GENERAL', margin, y)
    doc.setFontSize(8)
    y += 3.5
    autoTable(doc, {
      startY: y,
      theme: 'plain',
      styles: { fontSize: 8, cellPadding: { top: 1.2, right: 2, bottom: 1.2, left: 0 } },
      columnStyles: { 0: { fontStyle: 'bold', textColor: [90, 90, 90], cellWidth: 55 }, 1: { textColor: [33, 37, 41] } },
      margin: { left: margin, right: margin },
      body: filasDatos,
    })
    y = (doc as any).lastAutoTable.finalY as number

    // ---- Medios de pago (compacto) ----
    const nombrarSerial = (label: string, activo: boolean, serial?: string) =>
      activo ? `${label}: ${serial || 'sin serial'}` : null
    const mediosActivos = [
      nombrarSerial('Veos', !!mp.veos, mp.serialVeos),
      nombrarSerial('Datafono', !!mp.datafono, mp.serialDatafono),
      nombrarSerial('Cupos', !!mp.cupos, mp.serialCupos),
      nombrarSerial('Monedero', true, mp.serialEfectivoMonedero),
      nombrarSerial('Billetero', true, mp.serialEfectivoBilletero),
    ].filter(Boolean) as string[]
    const filasMedios = mediosActivos.length ? mediosActivos.map((m) => [m]) : [['Sin medios de pago digitales registrados']]

    y += 6
    doc.setFontSize(10.5)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(33, 37, 41)
    doc.text('MEDIOS DE PAGO', margin, y)
    doc.setFontSize(8)
    y += 3.5
    autoTable(doc, {
      startY: y,
      theme: 'plain',
      styles: { fontSize: 8, cellPadding: { top: 1.2, right: 2, bottom: 1.2, left: 0 }, textColor: [33, 37, 41] },
      margin: { left: margin, right: margin },
      columnStyles: { 0: { cellWidth: 120 } },
      body: filasMedios,
    })
    y = (doc as any).lastAutoTable.finalY as number

    // ---- Mapa de la máquina ----
    let tituloMapa = 'MAPA MP (ESPIRALES)'
    let columnas: string[] = ['Espiral', 'Producto Asignado', 'Precio Venta', 'Capacidad Actual', 'Capacidad Máx.', '% cliente']
    let filas: any[] = []

    if (esCafe) {
      tituloMapa = 'MAPA DE INSUMOS'
      columnas = ['Espiral', 'Producto Asignado', 'Capacidad Actual', 'Capacidad Máx.', '% cliente']
      filas = espirales.map((e) => [
        e.espiral,
        e.productoNombre || 'Sin asignar',
        e.cantidad_actual ?? 0,
        e.capacidad_max ?? 0,
        `${e.porcentajeCliente ?? 0}%`,
      ])
      if (botones.length > 0) {
        tituloMapa = 'MAPA DE INSUMOS + BOTONES NRQ'
        columnas = ['Botón/Espiral', 'Producto Asignado', 'Precio Venta', 'Capacidad Actual', 'Capacidad Máx.', '% cliente']
        const filasBotones = botones.map((b) => [
          b.boton,
          b.productoNombre || 'Sin asignar',
          b.precio_venta_cliente ?? '—',
          '—',
          '—',
          `${b.porcentajeCliente ?? 0}%`,
        ])
        filas = [...filasBotones, ...filas.map(fila => [...fila.slice(0, 2), '—', ...fila.slice(2)])]
      }
    } else {
      filas = espirales.map((e) => [
        e.espiral,
        e.productoNombre || 'Sin asignar',
        e.precio_venta_cliente !== undefined && e.precio_venta_cliente !== null
          ? `$${Number(e.precio_venta_cliente).toLocaleString('es-CO')}`
          : '—',
        e.cantidad_actual ?? 0,
        e.capacidad_max ?? 0,
        `${e.porcentajeCliente ?? 0}%`,
      ])
    }
    if (!esCafe && botones.length) {
      tituloMapa = 'MAPA DE ESPIRALES + BOTONES NRQ'
      filas.push(...botones.map(b => [
        b.boton, b.productoNombre || 'Sin asignar', b.precio_venta_cliente ?? '—', '—', '—',
        `${b.porcentajeCliente ?? 0}%`,
      ]))
    }

    doc.setFontSize(10.5)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(33, 37, 41)
    doc.text(tituloMapa, margin, y + 6)
    y += 9.5
    autoTable(doc, {
      startY: y,
      theme: 'striped',
      headStyles: { fillColor: [52, 58, 64], textColor: 255 },
      styles: { fontSize: 8.5, cellPadding: 2 },
      margin: { left: margin, right: margin },
      head: [columnas],
      body: filas.length ? filas : [['No hay productos asignados', '', '', '', '']],
      columnStyles: esCafe && botones.length === 0 ? {} : { 0: { cellWidth: 30 } },
    })

    const fileName = `Maquina_${String(editing.serial || editing.id).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`
    doc.save(fileName)
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 12 }}>
        <Title level={4} style={{ margin: 0 }}>Máquinas Vending</Title>
        {perm.crear && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>Nueva Máquina</Button>}
      </div>
      <Space wrap style={{ marginBottom: 16 }}>
        <Button icon={<ReloadOutlined spin={fetching} />} onClick={loadData}>Recargar</Button>
        <Input allowClear prefix={<SearchOutlined />} placeholder="Buscar serial, marca..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 260 }} />
        <Select allowClear placeholder="Tipo" value={fTipo} onChange={(v) => setFTipo(v ?? null)} style={{ width: 130 }}
          options={[{ value: 'SNACK', label: 'Snacks' }, { value: 'CAFE', label: 'Café' }]} />
        <Select allowClear showSearch optionFilterProp="label" placeholder="Operador" value={fOperador} onChange={(v) => setFOperador(v ?? null)} style={{ width: 200 }}
          options={[{ value: -1, label: 'Sin operador' }, ...operadoresFiltro]} />
        {perm.ver && <DescargarInventarioMaquinas maquinas={data as any} />}
      </Space>
      <Spin spinning={initialLoading}>
        <Table rowKey="id" dataSource={filtered} columns={columns} pagination={{ pageSize: 10, showTotal: (t) => `Total ${t} máquinas` }} scroll={{ x: 1100 }} />
      </Spin>
      <ModalDrawer
        title={editing ? 'Editar Máquina' : 'Nueva Máquina'} open={open} onClose={resetDrawer} onSubmit={handleSubmit}
        initialValues={editing || { tipo: 'SNACK', estado: 'OPERANDO' }} loading={loading} width={920}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <Form.Item name="tipo" label="Tipo Máquina" rules={[{ required: true }]} initialValue="SNACK" style={{ flex: 1, minWidth: 0 }}>
            <Select onChange={cambiarTipo}
              disabled={!!editing && (espirales.length > 0 || botones.length > 0)}>
              <Option value="SNACK">🥨 SNACK (espirales con productos)</Option>
              <Option value="CAFE">☕ CAFÉ (insumos y botones)</Option>
            </Select>
          </Form.Item>
          {editing && (
            <Form.Item label="&nbsp;" style={{ flexShrink: 0, marginBottom: 24 }}>
              <Button icon={<DownloadOutlined />} onClick={descargarPDFMaquina}>Descargar PDF</Button>
            </Form.Item>
          )}
        </div>
        <Form.Item name="tipoNegociacion" label="Tipo de negociación" initialValue="NORMAL">
          <Select onChange={(v: string) => setNegSel(v)} options={[{ value: 'NORMAL', label: 'Normal' }, { value: 'ESPECIAL', label: 'Especial' }]} />
        </Form.Item>
        <Form.Item noStyle shouldUpdate={(a: Partial<Maquina>, b: Partial<Maquina>) => a.tipoNegociacion !== b.tipoNegociacion}>
          {({ getFieldValue }: { getFieldValue: (field: string) => unknown }) => getFieldValue('tipoNegociacion') === 'ESPECIAL' && (
            <Form.Item name="lecturaNrqEspiral" label="Lectura NRQ por espiral" initialValue="CORTE_MES">
              <Select options={[{ value: 'CORTE_MES', label: 'Corte de mes' }, { value: 'CADA_VISITA', label: 'Cada visita' }]} />
            </Form.Item>
          )}
        </Form.Item>
        <Tabs
          items={[
            {
              key: 'GENERAL',
              label: '📋 Datos Básicos',
              children: (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="serial" label="Serial" rules={[{ required: true }]} normalize={(v) => String(v ?? '').replace(/[^0-9A-Za-z]/g, '')} extra="Solo letras y números, sin guiones ni comas"><Input prefix={<DesktopOutlined />} /></Form.Item>
                    <Form.Item name="marca" label="Marca" rules={[{ required: true }]}><Input /></Form.Item>
                  </div>
                  <Form.Item name="zona" label="Ubicación / Zona" rules={[{ required: true }]}><Input placeholder="Ej: Piso 3 - Cafetería" /></Form.Item>
                  <Form.Item name="base" label="Base en Dinero ($)" extra="Monto base que maneja esta máquina">
                    <InputNumber prefix="$" min={0} precision={2} style={{ width: '100%' }} placeholder="0" />
                  </Form.Item>
                  <Form.Item name="fechaInicioFacturacion" label="Inicio de facturación al cliente"
                    extra="Primer día que se factura al cliente cuando la máquina aún no tiene un corte de mes anterior.">
                    <Input type="date" allowClear style={{ width: '100%' }} />
                  </Form.Item>
                </>
              ),
            },
            {
              key: 'ASIG',
              label: '👥 Asignaciones',
              children: (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="clienteId" label="Cliente" extra={editing ? 'Puede dejarse vacío para desasignar la máquina (no operando).' : 'Opcional al crear.'}>
                      <Select placeholder="Seleccione o escriba el cliente" allowClear showSearch filterOption={filtrarPorNombre}
                        options={clientes.map((c) => ({ value: c.idCliente ?? c.id, label: String(c.razonSocial ?? c.nombre ?? '').trim() }))} />
                    </Form.Item>
                    <Form.Item name="operadorId" label="Operador a Cargo" extra={editing ? 'Puede dejarse vacío para desasignar la máquina.' : 'Opcional al crear.'}>
                      <Select placeholder="Seleccione o escriba el operador" allowClear showSearch filterOption={filtrarPorNombre}
                        options={operadores.map((o) => ({ value: o.idOperador ?? o.id, label: String(o.nombreCompleto ?? o.usuario?.nombre ?? o.nombre ?? '').trim() }))} />
                    </Form.Item>
                  </div>
                </>
              ),
            },
            {
              key: 'MEDIOS',
              label: '💳 Medios de Pago',
              children: (
                <>
                  <div style={{ color: '#666', fontSize: 12, marginBottom: 12 }}>
                    Seleccione los medios de pago que maneja esta máquina. Todas las máquinas reciben <strong>efectivo</strong>.
                    <br />
                    Al activar un medio puede registrar el <em>serial</em> del dispositivo de cobro. El serial es opcional por ahora y se conserva en la base de datos.
                  </div>

                  <CheckboxMedio campo="veos" serialCampo="serialVeos">
                    <b>Veos</b>
                  </CheckboxMedio>
                  <SerialMedioPago name="serialVeos" label="Serial del dispositivo Veos" placeholder="Ej: VEO-000-123" dependeDe="veos" />

                  <CheckboxMedio campo="datafono" serialCampo="serialDatafono">
                    <b>Datafono</b>
                  </CheckboxMedio>
                  <SerialMedioPago name="serialDatafono" label="Serial del Datafono" placeholder="Ej: DAT-000-123" dependeDe="datafono" />

                  <CheckboxMedio campo="cupos" serialCampo="serialCupos">
                    <b>Cupos</b>
                  </CheckboxMedio>
                  <SerialMedioPago name="serialCupos" label="Serial del dispositivo de Cupos" placeholder="Ej: CUP-000-123" dependeDe="cupos" />

                  <Form.Item name={['mediosPago', 'efectivo']} valuePropName="checked" initialValue={true}>
                    <Checkbox disabled checked>Efectivo (siempre activo)</Checkbox>
                  </Form.Item>
                  <div style={{ color: '#666', fontSize: 12, marginBottom: 8 }}>
                    El efectivo siempre está activo. Registre los seriales de sus dispositivos de cobro en efectivo.
                  </div>
                  <SerialMedioPago name="serialEfectivoMonedero" label="Serial del Monedero (efectivo)" placeholder="Ej: MON-000-123" activo={true} />
                  <SerialMedioPago name="serialEfectivoBilletero" label="Serial del Billetero (efectivo)" placeholder="Ej: BIL-000-123" activo={true} />
                </>
              ),
            },
            ...[
              (() => {
                const esCafe = tipoSel === 'CAFE'
                return {
                  key: 'MAPA',
                  label: esCafe
                    ? `🧺 Mapa de Insumos ${totalEspirales > 0 ? `· ${totalEspirales}` : ''}`
                    : `🗂️ Mapa MP (Espirales) ${totalEspirales > 0 ? `· ${totalEspirales}` : ''}`,
                  children: (
                    <Card
                      size="small"
                      title={esCafe
                        ? 'Insumos de la máquina de café — los productos (materia prima) que se le asignan'
                        : 'Configurar espirales y productos — defínelas una a una'}
                      type="inner"
                      extra={
                        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAddEspiral}>
                          {esCafe ? 'Agregar Insumo' : 'Agregar Espiral'}
                        </Button>
                      }
                    >
                      <Table
                        size="small"
                        rowKey="id"
                        dataSource={espirales}
                        pagination={false}
                        locale={{ emptyText: esCafe ? 'Sin insumos asignados. Clic en "Agregar Insumo" para asignar un producto.' : 'Sin espirales asignadas. Clic en "Agregar Espiral" para crear una.' }}
                        columns={[
                          ...(esCafe
                            ? []
                            : [
                                {
                                  title: 'Espiral',
                                  dataIndex: 'espiral',
                                  width: 100,
                                  render: (v: string) => <Tag color="blue" style={{ fontFamily: 'monospace' }}>{v}</Tag>,
                                },
                              ]),
                          {
                            title: esCafe ? 'Insumo Asignado' : 'Producto Asignado',
                            dataIndex: 'productoNombre',
                            render: (v: string) => v ? <span>{v}</span> : <Tag color="default">Sin asignar</Tag>,
                          },
                          {
                            title: 'Precio Venta',
                            dataIndex: 'precio_venta_cliente',
                            width: 120,
                            align: 'right',
                            render: (v: number) =>
                              v != null && !isNaN(v) ? (
                                <b style={{ color: '#1677ff' }}>${Number(v).toLocaleString('es-CO')}</b>
                              ) : (
                                <Tag color="gold">Sin precio</Tag>
                              ),
                          },
                          {
                            title: 'Capacidad Actual',
                            dataIndex: 'cantidad_actual',
                            width: 130,
                            align: 'right',
                            render: (v: number, r: Espiral) => {
                              const val = v ?? 0
                              const max = r.capacidad_max ?? 1
                              const pct = Math.min(100, Math.round((val / max) * 100))
                              return (
                                <Space>
                                  <b>{val}</b>
                                  <Tag color={val === 0 ? 'red' : pct > 50 ? 'green' : 'gold'}>
                                    {pct}%
                                  </Tag>
                                </Space>
                              )
                            },
                          },
                          {
                            title: 'Capacidad Máx.',
                            dataIndex: 'capacidad_max',
                            width: 120,
                            align: 'right',
                            render: (v: number) => <span>{v ?? 0}</span>,
                          },
                          {
                            title: 'Acciones',
                            key: 'acc',
                            width: 140,
                            render: (_: any, r: Espiral, i: number) => (
                              <Space size={4}>
                                <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEditEspiral(i)}>
                                  Editar
                                </Button>
                                <Popconfirm title={esCafe ? '¿Quitar este insumo?' : `¿Eliminar espiral ${r.espiral}?`} onConfirm={() => deleteEspiral(i)} okText="Eliminar" cancelText="Cancelar" okButtonProps={{ danger: true }}>
                                  <Button size="small" type="link" danger icon={<DeleteOutlined />}>
                                    Quitar
                                  </Button>
                                </Popconfirm>
                              </Space>
                            ),
                          },
                        ]}
                      />
                    </Card>
                  ),
                }
              })(),
              ...(tipoSel === 'CAFE'
                ? [
                    {
                      key: 'NRQ',
                    label: `🔘 Botones y recetas ${totalBotones > 0 ? `· ${totalBotones}` : ''}`,
                    children: (
                      <>
                      <Card size="small" type="inner" style={{ marginBottom: 12 }}>
                        <Space align="center" wrap>
                          <Switch checked={llevaMezclador} onChange={cambiarMezclador} disabled={!!editing && !perm.editar}
                            checkedChildren="Con mezclador" unCheckedChildren="Sin mezclador" />
                          <span>
                            <b>¿Esta máquina lleva mezclador?</b>{' '}
                            <Typography.Text type="secondary">
                              {llevaMezclador
                                ? 'Agrega el insumo Mezclador en una tolva (pestaña de insumos) para que las recetas lo descuenten.'
                                : 'Las recetas de los botones se arman sin mezclador y su costo no lo incluye.'}
                            </Typography.Text>
                          </span>
                        </Space>
                      </Card>
                      <Card
                        size="small"
                        title="Configurar botones dosificadora — defínelos uno a uno"
                        type="inner"
                        extra={
                          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAddBoton}>
                            Agregar Botón
                          </Button>
                        }
                      >
                        <Table
                          size="small"
                          rowKey="id"
                          dataSource={botones}
                          pagination={false}
                          locale={{ emptyText: 'Sin botones asignados. Clic en "Agregar Botón" para crear uno.' }}
                          columns={[
                            {
                              title: 'Botón',
                              dataIndex: 'boton',
                              width: 120,
                              render: (v: string) => <Tag color="purple" style={{ fontFamily: 'monospace' }}>{v}</Tag>,
                            },
                            {
                              title: 'Producto Dosificado',
                              dataIndex: 'productoNombre',
                              render: (v: string) => v ? <span>{v}</span> : <Tag color="default">Sin asignar</Tag>,
                            },
                            {
                              title: 'Café',
                              dataIndex: 'varianteCafe',
                              width: 110,
                              render: (v: string | null) => v === 'GRANO' || v === 'SOLUBLE' ? (
                                <Space direction="vertical" size={2}>
                                  <Tag color={v === 'GRANO' ? 'orange' : 'volcano'} style={{ marginInlineEnd: 0 }}>{v === 'GRANO' ? 'En grano' : 'Soluble'}</Tag>
                                  {!maquinaTieneCafe(v) && <Tag color="red" style={{ marginInlineEnd: 0 }}>Falta insumo</Tag>}
                                </Space>
                              ) : <span style={{ color: '#999' }}>—</span>,
                            },
                            {
                              title: 'Precio Venta',
                              dataIndex: 'precio_venta_cliente',
                              width: 120,
                              align: 'right',
                              render: (v: number) =>
                                v != null && !isNaN(v) ? (
                                  <b style={{ color: '#1677ff' }}>${Number(v).toLocaleString('es-CO')}</b>
                                ) : (
                                  <Tag color="gold">Sin precio</Tag>
                                ),
                            },
                            {
                              title: 'Acciones',
                              key: 'acc',
                              width: 140,
                              render: (_: any, r: BotonNRQ, i: number) => (
                                <Space size={4}>
                                  <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEditBoton(i)}>
                                    Editar
                                  </Button>
                                  <Popconfirm title={`¿Eliminar botón ${r.boton}?`} onConfirm={() => deleteBoton(i)} okText="Eliminar" cancelText="Cancelar" okButtonProps={{ danger: true }}>
                                    <Button size="small" type="link" danger icon={<DeleteOutlined />}>
                                      Quitar
                                    </Button>
                                  </Popconfirm>
                                </Space>
                              ),
                            },
                          ]}
                        />
                      </Card>
                      {!editing && (
                        <Alert style={{ marginTop: 12 }} type="info" showIcon
                          message="La receta de cada botón se arma sola al guardar la máquina"
                          description="Primero agrega los insumos (tolvas) y los botones. Al guardar, cada botón copia la receta estándar con solo los insumos de esta máquina; después podrás ajustarla aquí." />
                      )}
                      {editing && <CafeteraRecetas idMaquina={editing.id} version={recetasVersion} puedeEditar={perm.editar} puedeVerEstandar={permRecetas.ver} />}
                      </>
                    ),
                  },
                ]
              : []),
            ],
          ]}
        />
      </ModalDrawer>

      <Drawer
        title={(() => {
          const esCafe = tipoSel === 'CAFE'
          return editEspIdx === null
            ? (esCafe ? 'Agregar Insumo' : 'Agregar Espiral')
            : `Editar ${esCafe ? 'Insumo' : `Espiral ${editEspIdx !== null && espirales[editEspIdx] ? espirales[editEspIdx].espiral : ''}`}`
        })()}
        width={520}
        open={openEspModal}
        onClose={closeEspModal}
        destroyOnClose={false}
        maskClosable={false}
        zIndex={1500}
        extra={
          <Space>
            <Button onClick={closeEspModal}>Cancelar</Button>
            <Button type="primary" onClick={saveEspiral}>Guardar</Button>
          </Space>
        }
      >
        <Spin spinning={false}>
          <Form form={formEsp} layout="vertical" requiredMark={false} style={{ maxWidth: '100%' }} preserve>
            {tipoSel !== 'CAFE' && (
              <Form.Item
                label="Código Espiral"
                name="espiral"
                rules={[
                  { required: true, message: 'Digite el código de la espiral' },
                  { max: 3, message: 'Máximo 3 caracteres permitidos' },
                  { pattern: /^[A-Za-z0-9_-]+$/, message: 'Solo letras, números, _ o -' },
                ]}
                extra="Escriba el código manualmente (máx 3 carácteres). Ej: A1, ZZ, 01, -A"
              >
                <Input
                  maxLength={3}
                  placeholder="Ej: A1"
                  style={{ textTransform: 'uppercase', letterSpacing: 2, fontSize: 18, fontFamily: 'monospace', fontWeight: 600 }}
                />
              </Form.Item>
            )}
            <Form.Item label={tipoSel === 'CAFE' ? 'Insumo (Producto Materia Prima)' : 'Producto Asignado'} name="productoId">
              <Select
                allowClear
                showSearch
                placeholder={tipoSel === 'CAFE' ? 'Seleccione el insumo para esta máquina' : 'Seleccione el producto para esta espiral'}
                optionFilterProp="label"
              >
                {productos.filter((p: any) => {
                  // Cafetera: solo materia prima con categoría. Snacks: productos estándar. Combinada: ambos.
                  const t = String(p?.tipoProducto ?? '').toUpperCase()
                  if (t === 'DOSIFICADO') return false
                  // Café: solo materia prima (insumos). Snack: solo productos estándar, nunca materia prima.
                  if (tipoSel === 'CAFE') return t === 'MATERIA_PRIMA'
                  return t === 'ESTANDAR'
                }).map((p: any) => {
                  const prov = nombreProveedorProducto(p)
                  const nm = p.nombreProducto ?? p.nombre ?? ''
                  return (
                    <Option key={p.idProducto ?? p.id} value={p.idProducto ?? p.id} label={`${nm}${prov ? ` · ${prov}` : ''}`}>
                      <span>{nm}</span>
                      {p.categoriaInsumo ? <Tag color="purple" style={{ marginLeft: 8 }}>{String(p.categoriaInsumo).replace(/_/g, ' ').toLowerCase()}</Tag> : null}
                      {prov ? <Tag color="cyan" style={{ marginLeft: 8 }}>{prov}</Tag> : null}
                    </Option>
                  )
                })}
              </Select>
            </Form.Item>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Form.Item
                label="Capacidad Máxima"
                name="capacidad_max"
                rules={[{ required: true, message: 'Digite capacidad máxima' }]}
                initialValue={15}
              >
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                label="Capacidad Actual"
                name="cantidad_actual"
                rules={[{ required: true }]}
                initialValue={0}
                extra={(tipoSel === 'CAFE' ? 'Stock actual del insumo en la tolva de la máquina.' : 'Stock actual del producto en la espiral.') + ' Se calcula sola: físico del operador + lo despachado (cambia cuando bodega despacha). Lo que se digita aquí solo vale mientras la máquina no tenga ningún despacho.'}
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </div>
            <Form.Item name="porcentajeCliente" label="Porcentaje a cargo del cliente">
              <PorcentajeCliente />
            </Form.Item>
          </Form>
        </Spin>
      </Drawer>

      <Drawer
        title={editBtnIdx === null ? 'Agregar Botón Café (NRQ)' : `Editar Botón NRQ ${editBtnIdx !== null && botones[editBtnIdx] ? botones[editBtnIdx].boton : ''}`}
        width={520}
        open={openBtnModal}
        onClose={closeBtnModal}
        destroyOnClose={false}
        maskClosable={false}
        zIndex={1500}
        extra={
          <Space>
            <Button onClick={closeBtnModal}>Cancelar</Button>
            <Button type="primary" onClick={saveBoton}>Guardar</Button>
          </Space>
        }
      >
        <Spin spinning={false}>
          <Form form={formBtn} layout="vertical" requiredMark={false} style={{ maxWidth: '100%' }} preserve>
            <Form.Item name="porcentajeCliente" label="Porcentaje a cargo del cliente">
              <PorcentajeCliente />
            </Form.Item>
            {negSel === 'ESPECIAL' && <Form.Item label="Lectura inicial NRQ del espiral" name="lecturaInicial"
              rules={[{ type: 'integer', min: 0, max: Number.MAX_SAFE_INTEGER }]}
              extra="Solo se usa si el espiral todavía no tiene una lectura registrada.">
              <InputNumber min={0} max={Number.MAX_SAFE_INTEGER} precision={0} />
            </Form.Item>}
            <Form.Item label="Lectura inicial NRQ" name="lecturaInicial"
              rules={[{ required: true, type: 'integer', min: 0, max: Number.MAX_SAFE_INTEGER, message: 'Ingresa un entero no negativo' }]}
              extra="Se usa solo mientras este botón no tenga lecturas registradas.">
              <InputNumber min={0} max={Number.MAX_SAFE_INTEGER} precision={0} />
            </Form.Item>
            <Form.Item
              label="Código Botón"
              name="boton"
              rules={[
                { required: true, message: 'Digite el código del botón' },
                { max: 3, message: 'Máximo 3 caracteres permitidos' },
                { pattern: /^[A-Za-z0-9_-]+$/, message: 'Solo letras, números, _ o -' },
              ]}
              extra="Escriba el código manualmente (máx 3 carácteres). Ej: C1, ESP, A12, -B"
            >
              <Input
                maxLength={3}
                placeholder="Ej: C1"
                style={{ textTransform: 'uppercase', letterSpacing: 2, fontSize: 18, fontFamily: 'monospace', fontWeight: 600 }}
              />
            </Form.Item>
            <Form.Item
              label="Producto Dosificado"
              name="productoId"
              rules={[{ required: true, message: 'Seleccione un producto DOSIFICADO para este botón' }]}
              extra={`Solo se muestran productos DOSIFICADOS (receta café). Disponibles: ${productosDosificados.length}`}
            >
              <Select
                allowClear
                showSearch
                placeholder="Seleccione el producto DOSIFICADO para este botón"
                optionFilterProp="label"
                onChange={(id: number) => formBtn.setFieldsValue({ varianteCafe: cafeSugerido(id) })}
              >
                {productosDosificados.map((p: any) => {
                const prov = nombreProveedorProducto(p)
                const nm = p.nombreProducto ?? p.nombre ?? ''
                return (
                  <Option key={p.idProducto ?? p.id} value={p.idProducto ?? p.id} label={`${nm}${prov ? ` · ${prov}` : ''}`}>
                    <span>{nm}</span>
                    {prov ? <Tag color="cyan" style={{ marginLeft: 8 }}>{prov}</Tag> : null}
                  </Option>
                )
              })}
              </Select>
            </Form.Item>
            {llevaCafe(productoBoton) && (
              <Form.Item
                label="Tipo de café"
                name="varianteCafe"
                rules={[{ required: true, message: 'Elige el tipo de café de este botón' }]}
                extra={cafesMaquina.length === 0
                  ? 'Elige el café con el que se prepara este botón. A esta máquina aún le falta asignar el insumo de café en Mapa de Insumos.'
                  : cafesMaquina.length === 1
                    ? 'La máquina solo tiene café ' + (cafesMaquina[0].value === 'GRANO' ? 'en grano' : 'soluble') + ' en sus insumos.'
                    : 'La máquina tiene los dos cafés: elige con cuál se prepara este botón.'}
              >
                <Select placeholder="Seleccione el tipo de café" options={opcionesCafe(productoBoton).map((c) => ({ value: c.value, label: c.label }))} />
              </Form.Item>
            )}
            {llevaCafe(productoBoton) && varianteBoton && !maquinaTieneCafe(varianteBoton) && (
              <Alert type="warning" showIcon style={{ marginBottom: 12 }}
                message={`Falta asignar el insumo de café ${varianteBoton === 'GRANO' ? 'en grano' : 'soluble'}`}
                description="Puedes guardar el botón. Agrega ese insumo en Mapa de Insumos y la receta del botón se completa sola con la dosis estándar." />
            )}
            {editBtnIdx !== null && llevaCafe(productoBoton) && botones[editBtnIdx]?.varianteCafe &&
              botones[editBtnIdx].varianteCafe !== formBtn.getFieldValue('varianteCafe') && (
              <Alert type="warning" showIcon style={{ marginBottom: 12 }}
                message="Al cambiar el tipo de café, la receta de este botón se arma de nuevo con la receta estándar." />
            )}
          </Form>
        </Spin>
      </Drawer>
    </div>
  )
}

export default Maquinas
