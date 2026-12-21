import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Checkbox, DatePicker, Divider, Input, Modal, Select, Typography, message } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import * as XLSX from 'xlsx'
import { apiService } from '../../api/services/api'
import {
  construirLibro, fechaBogota, filtrarLineas, nombreArchivo,
  type FiltrosDespachos, type LineaDespacho,
} from '../../utils/inventarioDespachos'

const { RangePicker } = DatePicker

interface Props {
  /** Período que el usuario tiene filtrado en la pantalla: es el inicial de la ventana. */
  rangoInicial: [dayjs.Dayjs, dayjs.Dayjs]
}

const filtrosBase: FiltrosDespachos = {
  clientes: [], operadores: [], texto: '', incluirAnulados: true, incluirNoDespachados: true, conCosto: true,
}
const pesos = (v: number) => `$ ${Math.round(v).toLocaleString('es-CO')}`
const errorDe = (e: any) => {
  const m = e?.response?.data?.message || e?.message || 'Error inesperado'
  return Array.isArray(m) ? m.join(', ') : String(m)
}

export default function DescargarDespachos({ rangoInicial }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [rango, setRango] = useState<[dayjs.Dayjs, dayjs.Dayjs]>(rangoInicial)
  const [todo, setTodo] = useState(false)
  const [filtros, setFiltros] = useState<FiltrosDespachos>(filtrosBase)
  const [lineas, setLineas] = useState<LineaDespacho[]>([])
  const [cargando, setCargando] = useState(false)
  const [generando, setGenerando] = useState(false)
  const set = (c: Partial<FiltrosDespachos>) => setFiltros((f) => ({ ...f, ...c }))

  const abrir = () => { setRango(rangoInicial); setTodo(false); setFiltros(filtrosBase); setAbierto(true) }

  // Trae las líneas del período elegido cada vez que cambia (solo con la ventana abierta).
  useEffect(() => {
    if (!abierto) return
    let vigente = true
    setCargando(true)
    const t = setTimeout(async () => {
      try {
        const r: any = await apiService.get('/despachos/exportar', todo ? {} : { fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD') })
        if (vigente) setLineas((r?.lineas ?? []) as LineaDespacho[])
      } catch (e: any) { if (vigente) { setLineas([]); message.error(errorDe(e)) } }
      finally { if (vigente) setCargando(false) }
    }, 250)
    return () => { vigente = false; clearTimeout(t) }
  }, [abierto, rango, todo])

  const clientes = useMemo(() => [...new Set(lineas.map((l) => l.cliente ?? 'Sin cliente'))].sort((a, b) => a.localeCompare(b, 'es')), [lineas])
  const operadores = useMemo(() => [...new Set(lineas.map((l) => l.operador))].sort((a, b) => a.localeCompare(b, 'es')), [lineas])
  const seleccion = useMemo(() => filtrarLineas(lineas, filtros), [lineas, filtros])
  const despachos = new Set(seleccion.map((l) => l.lote)).size
  const unidades = seleccion.reduce((s, l) => s + l.cantidad, 0)
  const valor = seleccion.reduce((s, l) => s + l.valor, 0)
  const periodo = todo ? 'Todo el historial' : `${rango[0].format('DD/MM/YYYY')} al ${rango[1].format('DD/MM/YYYY')}`

  const descargar = () => {
    setGenerando(true)
    try {
      const generado = fechaBogota(new Date().toISOString())
      const libro = construirLibro({ lineas: seleccion, filtros, periodo, generado })
      XLSX.writeFile(libro, nombreArchivo(todo ? {} : { desde: rango[0].format('YYYY-MM-DD'), hasta: rango[1].format('YYYY-MM-DD') }))
      message.success(`Despachos descargados: ${despachos} despacho(s)`)
      setAbierto(false)
    } catch (e: any) {
      message.error('No se pudo generar el archivo: ' + (e?.message || e))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <>
      <Button icon={<DownloadOutlined />} onClick={abrir}>Descargar despachos</Button>
      <Modal
        open={abierto}
        title="Descargar despachos"
        onCancel={() => setAbierto(false)}
        width={720}
        okText="Descargar Excel"
        cancelText="Cancelar"
        okButtonProps={{ icon: <DownloadOutlined />, disabled: !seleccion.length || cargando, loading: generando }}
        onOk={descargar}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Un solo Excel con Resumen, Despachos (uno por fila), Detalle por producto y, si lo eliges, los productos que no se despacharon.
        </Typography.Paragraph>

        <Typography.Text strong>Período</Typography.Text>
        <div style={{ margin: '6px 0 12px', display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <RangePicker value={rango} disabled={todo} format="DD/MM/YYYY" allowClear={false}
            onChange={(v) => { if (v && v[0] && v[1]) setRango([v[0], v[1]]) }} />
          <Checkbox checked={todo} onChange={(e) => setTodo(e.target.checked)}>Todo el historial</Checkbox>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <Typography.Text>Cliente</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.clientes}
              onChange={(v) => set({ clientes: v })} options={clientes.map((c) => ({ value: c, label: c }))} />
          </div>
          <div>
            <Typography.Text>Operador</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.operadores}
              onChange={(v) => set({ operadores: v })} options={operadores.map((o) => ({ value: o, label: o }))} />
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <Typography.Text>Buscar por máquina, cliente, operador o producto</Typography.Text>
          <Input allowClear value={filtros.texto} onChange={(e) => set({ texto: e.target.value })} placeholder="Opcional" />
        </div>

        <Divider style={{ margin: '16px 0 10px' }} />
        <Typography.Text strong>Qué incluir</Typography.Text>
        <div style={{ margin: '6px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Checkbox checked={filtros.conCosto} onChange={(e) => set({ conCosto: e.target.checked })}>
            Costo y utilidad (costo base de compra sin IVA)
          </Checkbox>
          <Checkbox checked={filtros.incluirAnulados} onChange={(e) => set({ incluirAnulados: e.target.checked })}>
            Despachos anulados (quedan marcados como «Anulado» y «Anulación»)
          </Checkbox>
          <Checkbox checked={filtros.incluirNoDespachados} onChange={(e) => set({ incluirNoDespachados: e.target.checked })}>
            Productos que no se despacharon por falta de stock (hoja «No despachados»)
          </Checkbox>
        </div>

        <Alert style={{ marginTop: 16 }} type={seleccion.length ? 'info' : 'warning'} showIcon
          message={cargando ? 'Consultando despachos…'
            : seleccion.length ? `Se exportarán ${despachos} despacho(s): ${unidades.toLocaleString('es-CO')} unidades por ${pesos(valor)}`
              : 'No hay despachos con estos filtros'} />
      </Modal>
    </>
  )
}
