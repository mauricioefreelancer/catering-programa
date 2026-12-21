import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message } from 'antd'
import { FileTextOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { usePermissions } from '../../hooks/usePermissions'
import { apiService } from '../../api/services/api'
import { descargarTirilla, descargarTirillaRtf } from '../../utils/tirillaDespacho'
import DescargarDespachos from './DescargarDespachos'

const { Text } = Typography
const { RangePicker } = DatePicker
const { TextArea } = Input

const errorDe = (e: any) => {
  const m = e?.response?.data?.message || e?.message || 'Error inesperado'
  return Array.isArray(m) ? m.join(', ') : String(m)
}
const fechaHora = (v: string) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '')
const lista = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? [])
const rangoPorDefecto = () => [dayjs().subtract(30, 'day'), dayjs()] as [dayjs.Dayjs, dayjs.Dayjs]

const pesos = (v: number) => `$ ${Math.round(Number(v) || 0).toLocaleString('es-CO')}`

/** Detalle de un despacho: los productos que salieron (y los que no). Se carga al abrir la fila. */
function ProductosDelDespacho({ lote, puedeAnular, onCambio }: { lote: number; puedeAnular: boolean; onCambio: () => void }) {
  const [filas, setFilas] = useState<any[]>([])
  const [cargando, setCargando] = useState(true)
  const [objetivo, setObjetivo] = useState<any | null>(null)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const cargar = useCallback(async () => {
    setCargando(true)
    try { setFilas(await apiService.get(`/despachos/lote/${lote}`)) } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [lote])
  useEffect(() => { cargar() }, [cargar])
  const anular = async () => {
    if (motivo.trim().length < 3) { message.warning('Escribe el motivo de la anulación'); return }
    setEnviando(true)
    try {
      await apiService.post(`/despachos/${objetivo.idDespacho}/anular`, { motivo: motivo.trim() })
      message.success('Producto anulado: el stock volvió a bodega y el pedido quedó pendiente')
      setObjetivo(null); setMotivo(''); await cargar(); onCambio()
    } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
  }
  return (
    <>
      <Table
        rowKey="idDespacho" size="small" loading={cargando} dataSource={filas} pagination={false}
        columns={[
          { title: 'Esp.', dataIndex: 'espiral', width: 70 },
          { title: 'Producto', dataIndex: 'producto' },
          { title: 'Cantidad', dataIndex: 'cantidad', align: 'right' as const, width: 90, render: (v: number, r: any) => (r.despachado ? v : <Tag>No se despachó</Tag>) },
          { title: 'Precio', dataIndex: 'precio', align: 'right' as const, width: 110, render: (v: number | null, r: any) => (r.despachado && v != null ? pesos(v) : '—') },
          { title: 'Valor', dataIndex: 'valor', align: 'right' as const, width: 120, render: (v: number, r: any) => (r.despachado && r.precio != null ? pesos(v) : '—') },
          { title: 'Detalle', dataIndex: 'observaciones', render: (v: string | null, r: any) => (r.anulado ? <Tag color="red">Anulado</Tag> : v || '') },
          {
            title: '', width: 100, render: (_: any, r: any) => puedeAnular && r.despachado && !r.anulado
              ? <Button size="small" danger icon={<StopOutlined />} onClick={() => { setMotivo(''); setObjetivo(r) }}>Anular</Button> : null,
          },
        ]}
      />
      <Modal open={!!objetivo} title="Anular un producto del despacho" okText="Anular" okButtonProps={{ danger: true, loading: enviando }} cancelText="Cancelar"
        onCancel={() => setObjetivo(null)} onOk={anular}>
        <Text>{objetivo ? `Se devolverán ${objetivo.cantidad} unidades de «${objetivo.producto}» a bodega y esa línea del pedido quedará pendiente de nuevo.` : ''}</Text>
        <TextArea rows={3} style={{ marginTop: 12 }} placeholder="Motivo (obligatorio)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </Modal>
    </>
  )
}

/** Despachos ya hechos (uno por máquina y confirmación): se abre cada uno para ver sus productos, imprimir su tirilla o anularlo. */
export function HistorialDespachos() {
  const perm = usePermissions('despachos')
  const permPedidos = usePermissions('pedidosOperador')
  const [rango, setRango] = useState(rangoPorDefecto())
  const [buscar, setBuscar] = useState('')
  const [data, setData] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargando, setCargando] = useState(false)
  const PAGINA = 25
  const [objetivo, setObjetivo] = useState<any | null>(null)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [bajando, setBajando] = useState<number | null>(null)
  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r: any = await apiService.get('/despachos/historial', {
        take: PAGINA, skip: (pagina - 1) * PAGINA, buscar: buscar.trim() || undefined,
        fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD'),
      })
      setData(lista(r)); setTotal(Number(r?.total ?? 0))
    } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [rango, pagina, buscar])
  useEffect(() => { const t = setTimeout(cargar, 250); return () => clearTimeout(t) }, [cargar])
  const anular = async () => {
    if (motivo.trim().length < 3) { message.warning('Escribe el motivo de la anulación'); return }
    setEnviando(true)
    try {
      const r: any = await apiService.post(`/despachos/lote/${objetivo.lote}/anular`, { motivo: motivo.trim() })
      if (r?.pedidoEliminado) message.success('Despacho anulado: el stock volvió a bodega, el pedido se eliminó y la máquina quedó habilitada para el operador')
      else message.warning(`Despacho anulado y stock devuelto, pero el pedido NO se eliminó. ${(r?.avisos ?? []).join(' ')}`, 10)
      setObjetivo(null); setMotivo(''); await cargar()
    } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
  }
  const tirillaRtf = async (lote: number) => {
    setBajando(lote)
    try { await descargarTirillaRtf(lote) } catch (e: any) { message.error(errorDe(e)) } finally { setBajando(null) }
  }
  const tirilla = async (lote: number) => {
    setBajando(lote)
    try { await descargarTirilla(lote) } catch (e: any) { message.error(errorDe(e)) } finally { setBajando(null) }
  }
  return (
    <Card>
      <Space style={{ marginBottom: 12 }} wrap>
        <RangePicker value={rango} onChange={(v) => { if (v && v[0] && v[1]) { setRango([v[0], v[1]]); setPagina(1) } }} format="DD/MM/YYYY" allowClear={false} />
        <Input allowClear placeholder="Buscar máquina, cliente u operador" value={buscar} onChange={(e) => { setBuscar(e.target.value); setPagina(1) }} style={{ width: 300 }} />
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
        <DescargarDespachos rangoInicial={rango} />
      </Space>
      <Table
        rowKey="lote" size="small" loading={cargando} dataSource={data} scroll={{ x: 1100 }}
        pagination={{ current: pagina, pageSize: PAGINA, total, showSizeChanger: false, onChange: setPagina, showTotal: (t) => `Total ${t} despachos` }}
        expandable={{ expandedRowRender: (r: any) => <ProductosDelDespacho lote={r.lote} puedeAnular={!!perm.eliminar} onCambio={cargar} /> }}
        columns={[
          { title: 'Despacho #', dataIndex: 'lote', width: 100, render: (v: number) => <strong>{v}</strong> },
          { title: 'Fecha', dataIndex: 'fechaHora', render: fechaHora, width: 150 },
          { title: 'Máquina', dataIndex: 'serial', width: 130 },
          { title: 'Cliente', dataIndex: 'cliente' },
          { title: 'Operador', dataIndex: 'operador' },
          { title: 'Productos', dataIndex: 'lineas', align: 'right' as const, width: 90, render: (v: number, r: any) => (r.noDespachadas ? `${v} (+${r.noDespachadas} no)` : v) },
          { title: 'Unidades', dataIndex: 'unidades', align: 'right' as const, width: 90 },
          { title: 'Valor venta', dataIndex: 'valor', align: 'right' as const, width: 120, render: (v: number, r: any) => (r.tipoMaquina === 'CAFE' ? '—' : pesos(v)) },
          { title: 'Registró', dataIndex: 'usuario', width: 140 },
          {
            title: 'Estado', dataIndex: 'estado', width: 150, render: (v: string, r: any) => (
              <Space direction="vertical" size={2}>
                {v === 'ANULADO' ? <Tag color="red">Anulado</Tag> : v === 'PARCIAL' ? <Tag color="orange">Anulado en parte</Tag> : <Tag color="green">Vigente</Tag>}
                {v !== 'ANULADO' && r.tipoMaquina !== 'CAFE' && r.unidades > 0 && (r.recibidoEn
                  ? <Tag color="blue" title={`Confirmado por el operador: ${fechaHora(r.recibidoEn)}`}>Recibido</Tag>
                  : <Tag color="gold">Por recibir</Tag>)}
              </Space>
            ),
          },
          {
            title: 'Acciones', width: 460, render: (_: any, r: any) => (
              <Space>
                <Button size="small" icon={<FileTextOutlined />} loading={bajando === r.lote} onClick={() => tirillaRtf(r.lote)}>Tirilla</Button>
                <Button size="small" type="link" onClick={() => tirilla(r.lote)}>.txt</Button>
                {permPedidos.eliminar && r.estado !== 'ANULADO' && r.tipoMaquina !== 'CAFE' && r.unidades > 0 && !r.recibidoEn && r.idVisita && (
                  <Popconfirm title="¿Marcar este despacho como recibido?" description="El operador queda habilitado para enviar un pedido nuevo de la máquina." okText="Sí, marcar" cancelText="Cancelar"
                    onConfirm={async () => { try { await apiService.post(`/pedidos-operador/visitas/${r.idVisita}/recibido`); message.success('Despacho marcado como recibido'); await cargar() } catch (e: any) { message.error(errorDe(e)) } }}>
                    <Button size="small">Marcar recibido</Button>
                  </Popconfirm>
                )}
                {perm.eliminar && r.estado !== 'ANULADO' && r.lineas > 0 && (
                  <Button size="small" danger icon={<StopOutlined />} onClick={() => { setMotivo(''); setObjetivo(r) }}>Anular despacho</Button>
                )}
              </Space>
            ),
          },
        ]}
      />
      <Modal open={!!objetivo} title={`Anular el despacho #${objetivo?.lote ?? ''}`} okText="Anular despacho" okButtonProps={{ danger: true, loading: enviando }} cancelText="Cancelar"
        onCancel={() => setObjetivo(null)} onOk={anular}>
        <Text>{objetivo ? `Se devolverán a bodega las ${objetivo.unidades} unidades del despacho de la máquina ${objetivo.serial} y también se eliminará el pedido del operador (no queda nada pendiente) y la máquina volverá a estar disponible para que haga el pedido correcto.` : ''}</Text>
        <div style={{ marginTop: 8 }}><Text type="secondary">Si la máquina ya tuvo otra visita o el pedido ya tiene recaudo, el pedido no se puede eliminar: registra una devolución del operador. Para anular solo un producto, abre el despacho.</Text></div>
        <TextArea rows={3} style={{ marginTop: 12 }} placeholder="Motivo (obligatorio)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      </Modal>
    </Card>
  )
}

/** Producto que un operador devuelve a bodega. */
export function Devoluciones() {
  const perm = usePermissions('despachos')
  const [form] = Form.useForm()
  const [operadores, setOperadores] = useState<any[]>([])
  const [productos, setProductos] = useState<any[]>([])
  const [rango, setRango] = useState(rangoPorDefecto())
  const [data, setData] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargando, setCargando] = useState(false)
  const PAGINA = 20
  const [enviando, setEnviando] = useState(false)
  useEffect(() => {
    apiService.getAll('/operadores').then((r) => setOperadores(lista(r))).catch(() => undefined)
    apiService.getAll('/productos').then((r) => setProductos(lista(r).filter((p: any) => p.tipoProducto !== 'DOSIFICADO'))).catch(() => undefined)
  }, [])
  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r: any = await apiService.get('/devoluciones', { take: PAGINA, skip: (pagina - 1) * PAGINA, fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD') })
      setData(lista(r)); setTotal(Number(r?.total ?? 0))
    } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [rango, pagina])
  useEffect(() => { cargar() }, [cargar])
  const enviar = (v: any) => {
    const op = operadores.find((o) => o.idOperador === v.idOperador); const pr = productos.find((p) => p.idProducto === v.idProducto)
    Modal.confirm({
      title: 'Confirmar devolución a bodega',
      content: `${op?.nombreCompleto} devuelve ${v.cantidad} unidad(es) de «${pr?.nombreProducto}». El stock de bodega sube de ${pr?.stockActual} a ${Number(pr?.stockActual) + Number(v.cantidad)}.`,
      okText: 'Registrar devolución', cancelText: 'Cancelar',
      onOk: async () => {
        setEnviando(true)
        try {
          const r: any = await apiService.post('/devoluciones', { idOperador: v.idOperador, idProducto: v.idProducto, cantidad: Number(v.cantidad), motivo: v.motivo.trim() })
          message.success(`Devolución registrada. Stock actual: ${r.stockActual}`)
          form.resetFields()
          apiService.getAll('/productos').then((x) => setProductos(lista(x).filter((p: any) => p.tipoProducto !== 'DOSIFICADO'))).catch(() => undefined)
          await cargar()
        } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
      },
    })
  }
  return (
    <div>
      {perm.crear ? (
        <Card title="Registrar devolución de un operador" style={{ marginBottom: 16 }}>
          <Form form={form} layout="vertical" onFinish={enviar}>
            <Space align="start" wrap size={16}>
              <Form.Item name="idOperador" label="Operador" rules={[{ required: true, message: 'Selecciona el operador' }]}>
                <Select showSearch optionFilterProp="label" style={{ width: 240 }} placeholder="Operador" options={operadores.map((o) => ({ value: o.idOperador, label: o.nombreCompleto }))} />
              </Form.Item>
              <Form.Item name="idProducto" label="Producto" rules={[{ required: true, message: 'Selecciona el producto' }]}>
                <Select showSearch optionFilterProp="label" style={{ width: 320 }} placeholder="Producto" options={productos.map((p) => ({ value: p.idProducto, label: p.nombreProducto }))} />
              </Form.Item>
              <Form.Item name="cantidad" label="Cantidad" rules={[{ required: true, message: 'Cantidad' }]}>
                <InputNumber min={1} precision={0} style={{ width: 120 }} />
              </Form.Item>
              <Form.Item name="motivo" label="Motivo" rules={[{ required: true, min: 3, message: 'Escribe el motivo' }]}>
                <Input style={{ width: 320 }} placeholder="Ej: no cabía en el espiral; producto sobrante" />
              </Form.Item>
              <Form.Item label=" "><Button type="primary" htmlType="submit" loading={enviando}>Registrar devolución</Button></Form.Item>
            </Space>
          </Form>
        </Card>
      ) : <Alert style={{ marginBottom: 16 }} type="info" showIcon message="No tienes permiso para registrar devoluciones." />}
      <Card title="Devoluciones registradas">
        <Space style={{ marginBottom: 12 }} wrap>
          <RangePicker value={rango} onChange={(v) => { if (v && v[0] && v[1]) { setRango([v[0], v[1]]); setPagina(1) } }} format="DD/MM/YYYY" allowClear={false} />
          <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
        </Space>
        <Table
          rowKey="idDevolucion" size="small" loading={cargando} dataSource={data}
          pagination={{ current: pagina, pageSize: PAGINA, total, showSizeChanger: false, onChange: setPagina, showTotal: (t) => `Total ${t} devoluciones` }}
          columns={[
            { title: 'Fecha', dataIndex: 'fechaHora', render: fechaHora, width: 150 },
            { title: 'Operador', render: (_: any, r: any) => r.operador?.nombreCompleto },
            { title: 'Producto', render: (_: any, r: any) => r.producto?.nombreProducto },
            { title: 'Cantidad', dataIndex: 'cantidad', align: 'right' as const },
            { title: 'Motivo', dataIndex: 'motivo' },
            { title: 'Registró', render: (_: any, r: any) => r.usuario?.nombreCompleto },
          ]}
        />
      </Card>
    </div>
  )
}
