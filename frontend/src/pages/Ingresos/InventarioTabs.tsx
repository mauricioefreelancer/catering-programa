import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Radio, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { ReloadOutlined, StopOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { usePermissions } from '../../hooks/usePermissions'
import { apiService } from '../../api/services/api'

const { Text } = Typography
const { RangePicker } = DatePicker
const { TextArea } = Input

const errorDe = (e: any) => {
  const m = e?.response?.data?.message || e?.message || 'Error inesperado'
  return Array.isArray(m) ? m.join(', ') : String(m)
}
const pesos = (v: number) => `$ ${Number(v || 0).toLocaleString('es-CO')}`
const fechaHora = (v: string) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '')
const lista = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? [])
const rangoPorDefecto = () => [dayjs().subtract(30, 'day'), dayjs()] as [dayjs.Dayjs, dayjs.Dayjs]

export const TIPO_MOVIMIENTO: Record<string, { texto: string; color: string }> = {
  INGRESO: { texto: 'Ingreso', color: 'green' },
  ANULACION_INGRESO: { texto: 'Anulación de ingreso', color: 'red' },
  DESPACHO: { texto: 'Despacho', color: 'blue' },
  ANULACION_DESPACHO: { texto: 'Anulación de despacho', color: 'orange' },
  DEVOLUCION: { texto: 'Devolución de operador', color: 'cyan' },
  CONTEO: { texto: 'Conteo físico', color: 'purple' },
  MERMA: { texto: 'Merma', color: 'volcano' },
  VENCIMIENTO: { texto: 'Vencimiento', color: 'volcano' },
  MANUAL: { texto: 'Cambio manual', color: 'gold' },
  INICIAL: { texto: 'Stock inicial', color: 'geekblue' },
}

/** Motivo + confirmación para anular: se pide siempre el motivo. */
function useAnular(url: (id: number) => string, onHecho: () => void, titulo: string) {
  const [objetivo, setObjetivo] = useState<number | null>(null)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const modal = (
    <Modal
      open={objetivo != null} title={titulo} okText="Anular" okButtonProps={{ danger: true, loading: enviando }} cancelText="Cancelar"
      onCancel={() => { setObjetivo(null); setMotivo('') }}
      onOk={async () => {
        if (motivo.trim().length < 3) { message.warning('Escribe el motivo de la anulación'); return }
        setEnviando(true)
        try {
          await apiService.post(url(objetivo!), { motivo: motivo.trim() })
          message.success('Anulado: el stock se corrigió y quedó en el historial')
          setObjetivo(null); setMotivo(''); onHecho()
        } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
      }}
    >
      <Text type="secondary">La anulación no borra el registro: queda marcado y el stock se corrige. Esta acción no se puede deshacer.</Text>
      <TextArea rows={3} style={{ marginTop: 12 }} placeholder="Motivo (obligatorio)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
    </Modal>
  )
  return { abrir: (id: number) => { setMotivo(''); setObjetivo(id) }, modal }
}

/** Ingresos ya registrados, con la opción de anularlos. */
export function HistorialIngresos() {
  const perm = usePermissions('inventario')
  const [rango, setRango] = useState(rangoPorDefecto())
  const [data, setData] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargando, setCargando] = useState(false)
  const PAGINA = 25
  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r: any = await apiService.get('/ingresos-bodega', {
        take: PAGINA, skip: (pagina - 1) * PAGINA, fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD'),
      })
      setData(lista(r)); setTotal(Number(r?.total ?? 0))
    } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [rango, pagina])
  useEffect(() => { cargar() }, [cargar])
  const { abrir, modal } = useAnular((id) => `/ingresos-bodega/${id}/anular`, cargar, 'Anular ingreso a bodega')
  const totalIngreso = (r: any) => (r.detalleIngresos || []).reduce((s: number, d: any) => s + Number(d.cantidadRecib) * Number(d.costoUnitarioCompra), 0)
  return (
    <Card>
      <Space style={{ marginBottom: 12 }} wrap>
        <RangePicker value={rango} onChange={(v) => { if (v && v[0] && v[1]) { setRango([v[0], v[1]]); setPagina(1) } }} format="DD/MM/YYYY" allowClear={false} />
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
      </Space>
      <Table
        rowKey="idIngreso" size="small" loading={cargando} dataSource={data} scroll={{ x: 1100 }}
        pagination={{ current: pagina, pageSize: PAGINA, total, showSizeChanger: false, onChange: setPagina, showTotal: (t) => `Total ${t} ingresos` }}
        expandable={{
          expandedRowRender: (r: any) => (
            <>
            <div style={{ marginBottom: 8 }}><b>Observaciones:</b> {r.observaciones?.trim() ? r.observaciones : <span style={{ color: '#999' }}>Sin observaciones</span>}</div>
            <Table rowKey="idDetIngreso" size="small" pagination={false} dataSource={r.detalleIngresos || []}
              columns={[
                { title: 'Producto', render: (_: any, d: any) => d.producto?.nombreProducto },
                { title: 'Cantidad', dataIndex: 'cantidadRecib', align: 'right' as const },
                { title: 'Costo unitario', dataIndex: 'costoUnitarioCompra', align: 'right' as const, render: (v: any) => pesos(Number(v)) },
              ]} />
            </>
          ),
        }}
        columns={[
          { title: '#', dataIndex: 'idIngreso', width: 70 },
          { title: 'Fecha', dataIndex: 'fechaHora', render: fechaHora, width: 150 },
          { title: 'Proveedor', render: (_: any, r: any) => r.proveedor?.razonSocial },
          { title: 'Factura', dataIndex: 'facturaNum' },
          { title: 'Observaciones', dataIndex: 'observaciones', width: 260, ellipsis: { showTitle: false }, render: (v: string) => (v?.trim() ? <Tooltip title={v} placement="topLeft"><span>{v}</span></Tooltip> : <span style={{ color: '#bbb' }}>—</span>) },
          { title: 'Registró', render: (_: any, r: any) => r.usuario?.nombreCompleto || r.idUsuario },
          { title: 'Total', align: 'right' as const, render: (_: any, r: any) => pesos(totalIngreso(r)) },
          {
            title: 'Estado', width: 190, render: (_: any, r: any) => r.anulado
              ? <Tag color="red" title={r.motivoAnulacion}>Anulado: {r.motivoAnulacion}</Tag> : <Tag color="green">Vigente</Tag>,
          },
          {
            title: 'Acciones', width: 110, render: (_: any, r: any) => perm.eliminar && !r.anulado
              ? <Button size="small" danger icon={<StopOutlined />} onClick={() => abrir(r.idIngreso)}>Anular</Button> : null,
          },
        ]}
      />
      {modal}
    </Card>
  )
}

/** Conteo físico, mermas y vencimientos. */
export function AjusteInventario() {
  const perm = usePermissions('inventario')
  const [form] = Form.useForm()
  const [productos, setProductos] = useState<any[]>([])
  const [enviando, setEnviando] = useState(false)
  const idProducto = Form.useWatch('idProducto', form)
  const tipo = Form.useWatch('tipo', form) || 'CONTEO'
  const cantidad = Form.useWatch('cantidad', form)
  const cargarProductos = useCallback(async () => {
    try { setProductos(lista(await apiService.getAll('/productos')).filter((p: any) => p.tipoProducto !== 'DOSIFICADO')) } catch (e: any) { message.error(errorDe(e)) }
  }, [])
  useEffect(() => { cargarProductos() }, [cargarProductos])
  const producto = useMemo(() => productos.find((p) => p.idProducto === idProducto), [productos, idProducto])
  const nuevo = producto && cantidad != null ? (tipo === 'CONTEO' ? Number(cantidad) : Number(producto.stockActual) - Number(cantidad)) : null
  const enviar = (v: any) => {
    Modal.confirm({
      title: 'Confirmar ajuste de inventario',
      content: `«${producto?.nombreProducto}»: el stock pasa de ${producto?.stockActual} a ${nuevo}. Queda registrado en el historial con tu usuario y el motivo.`,
      okText: 'Registrar ajuste', cancelText: 'Cancelar',
      onOk: async () => {
        setEnviando(true)
        try {
          const r: any = await apiService.post('/inventario/ajustes', { idProducto: v.idProducto, tipo: v.tipo, cantidad: Number(v.cantidad), motivo: v.motivo.trim() })
          message.success(r?.sinCambio ? 'El stock ya era ese: no se registró ningún movimiento' : `Ajuste registrado. Stock actual: ${r.stockActual}`)
          form.resetFields(); await cargarProductos()
        } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
      },
    })
  }
  if (!perm.crear) return <Alert type="info" showIcon message="No tienes permiso para registrar ajustes de inventario." />
  return (
    <Card style={{ maxWidth: 720 }}>
      <Alert style={{ marginBottom: 16 }} type="info" showIcon
        message="Úsalo para corregir el stock con un conteo físico o para descartar mercancía dañada o vencida. No cambia costos." />
      <Form form={form} layout="vertical" initialValues={{ tipo: 'CONTEO' }} onFinish={enviar}>
        <Form.Item name="idProducto" label="Producto" rules={[{ required: true, message: 'Selecciona el producto' }]}>
          <Select showSearch optionFilterProp="label" placeholder="Busca por nombre"
            options={productos.map((p) => ({ value: p.idProducto, label: `${p.nombreProducto} (stock ${p.stockActual})` }))} />
        </Form.Item>
        <Form.Item name="tipo" label="Tipo de ajuste">
          <Radio.Group>
            <Radio.Button value="CONTEO">Conteo físico</Radio.Button>
            <Radio.Button value="MERMA">Merma (dañado)</Radio.Button>
            <Radio.Button value="VENCIMIENTO">Vencimiento</Radio.Button>
          </Radio.Group>
        </Form.Item>
        <Form.Item name="cantidad" label={tipo === 'CONTEO' ? 'Cantidad contada (stock real)' : 'Cantidad que se descarta'} rules={[{ required: true, message: 'Ingresa la cantidad' }]}>
          <InputNumber min={0} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        {producto && nuevo != null && (
          <Alert style={{ marginBottom: 16 }} type={nuevo < 0 ? 'error' : 'warning'} showIcon
            message={nuevo < 0 ? `No se puede descartar más de lo que hay (${producto.stockActual})` : `El stock pasaría de ${producto.stockActual} a ${nuevo}`} />
        )}
        <Form.Item name="motivo" label="Motivo" rules={[{ required: true, min: 3, message: 'Escribe el motivo' }]}>
          <TextArea rows={2} placeholder="Ej: conteo físico de fin de mes; empaques rotos; lote vencido" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={enviando} disabled={nuevo != null && nuevo < 0}>Registrar ajuste</Button>
      </Form>
    </Card>
  )
}

/** Historial (kardex) de movimientos del stock. */
export function Movimientos() {
  const [rango, setRango] = useState(rangoPorDefecto())
  const [producto, setProducto] = useState<number | undefined>()
  const [tipo, setTipo] = useState<string | undefined>()
  const [productos, setProductos] = useState<any[]>([])
  const [data, setData] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargando, setCargando] = useState(false)
  const PAGINA = 50
  useEffect(() => { apiService.getAll('/productos').then((r) => setProductos(lista(r))).catch(() => undefined) }, [])
  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r: any = await apiService.get('/inventario/movimientos', {
        take: PAGINA, skip: (pagina - 1) * PAGINA, idProducto: producto, tipo,
        fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD'),
      })
      setData(r.data || []); setTotal(r.total || 0)
    } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [rango, producto, tipo, pagina])
  useEffect(() => { cargar() }, [cargar])
  return (
    <Card>
      <Space style={{ marginBottom: 12 }} wrap>
        <RangePicker value={rango} onChange={(v) => { if (v && v[0] && v[1]) { setRango([v[0], v[1]]); setPagina(1) } }} format="DD/MM/YYYY" allowClear={false} />
        <Select allowClear showSearch optionFilterProp="label" placeholder="Producto" style={{ width: 280 }} value={producto}
          onChange={(v) => { setProducto(v); setPagina(1) }} options={productos.map((p) => ({ value: p.idProducto, label: p.nombreProducto }))} />
        <Select allowClear placeholder="Tipo de movimiento" style={{ width: 220 }} value={tipo} onChange={(v) => { setTipo(v); setPagina(1) }}
          options={Object.entries(TIPO_MOVIMIENTO).map(([value, t]) => ({ value, label: t.texto }))} />
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
      </Space>
      <Table
        rowKey="idMovimiento" size="small" loading={cargando} dataSource={data}
        pagination={{ current: pagina, pageSize: PAGINA, total, showSizeChanger: false, onChange: setPagina, showTotal: (t) => `Total ${t} movimientos` }}
        columns={[
          { title: 'Fecha', dataIndex: 'fechaHora', render: fechaHora, width: 150 },
          { title: 'Producto', render: (_: any, r: any) => r.producto?.nombreProducto },
          { title: 'Movimiento', dataIndex: 'tipo', render: (t: string) => <Tag color={TIPO_MOVIMIENTO[t]?.color}>{TIPO_MOVIMIENTO[t]?.texto || t}</Tag> },
          { title: 'Cantidad', dataIndex: 'cantidad', align: 'right' as const, render: (v: number) => <Text strong type={v < 0 ? 'danger' : 'success'}>{v > 0 ? `+${v}` : v}</Text> },
          { title: 'Stock', align: 'right' as const, render: (_: any, r: any) => `${r.stockAntes} → ${r.stockDespues}` },
          { title: 'Usuario', dataIndex: 'usuario' },
          { title: 'Detalle', render: (_: any, r: any) => [r.refTipo && r.refId ? `${r.refTipo} #${r.refId}` : r.refTipo, r.motivo].filter(Boolean).join(' · ') },
        ]}
      />
    </Card>
  )
}

/** Cuadre: el stock debe ser igual a lo que dicen los movimientos y los documentos. */
export function Cuadre() {
  const [data, setData] = useState<any[]>([])
  const [descuadrados, setDescuadrados] = useState(0)
  const [soloDescuadrados, setSoloDescuadrados] = useState(false)
  const [cargando, setCargando] = useState(false)
  const cargar = useCallback(async () => {
    setCargando(true)
    try { const r: any = await apiService.get('/inventario/cuadre'); setData(r.data || []); setDescuadrados(r.descuadrados || 0) }
    catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  const filas = soloDescuadrados ? data.filter((f) => !f.cuadra) : data
  const num = (v: number) => <span style={{ color: v < 0 ? '#cf1322' : undefined }}>{v}</span>
  return (
    <Card>
      <Alert style={{ marginBottom: 12 }} type={descuadrados ? 'error' : 'success'} showIcon
        message={descuadrados ? `${descuadrados} producto(s) no cuadran` : `Los ${data.length} productos cuadran: el stock es igual a la suma de sus movimientos y de los documentos`}
        description="Ingresos, despachos y devoluciones se comparan contra los documentos; los ajustes y cambios manuales se muestran aparte. Una diferencia distinta de 0 indica un movimiento que no quedó registrado." />
      <Space style={{ marginBottom: 12 }}>
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recalcular</Button>
        <Radio.Group value={soloDescuadrados} onChange={(e) => setSoloDescuadrados(e.target.value)}>
          <Radio.Button value={false}>Todos</Radio.Button>
          <Radio.Button value={true}>Solo los que no cuadran</Radio.Button>
        </Radio.Group>
      </Space>
      <Table
        rowKey="idProducto" size="small" loading={cargando} dataSource={filas} pagination={{ pageSize: 25 }} scroll={{ x: 1000 }}
        columns={[
          { title: 'Producto', dataIndex: 'nombre', fixed: 'left' as const, width: 260 },
          { title: 'Stock actual', dataIndex: 'stock', align: 'right' as const },
          { title: 'Ingresos', dataIndex: 'ingresos', align: 'right' as const, render: num },
          { title: 'Despachos', dataIndex: 'despachos', align: 'right' as const, render: num },
          { title: 'Devoluciones', dataIndex: 'devoluciones', align: 'right' as const, render: num },
          { title: 'Ajustes', dataIndex: 'ajustes', align: 'right' as const, render: num },
          { title: 'Manuales / inicial', dataIndex: 'manuales', align: 'right' as const, render: num },
          { title: 'Dif. historial', dataIndex: 'difHistorial', align: 'right' as const },
          { title: 'Dif. documentos', dataIndex: 'difDocumentos', align: 'right' as const },
          { title: 'Estado', dataIndex: 'cuadra', render: (v: boolean) => (v ? <Tag color="green">Cuadra</Tag> : <Tag color="red">No cuadra</Tag>) },
        ]}
      />
    </Card>
  )
}
