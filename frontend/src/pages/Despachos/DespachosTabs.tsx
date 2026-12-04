import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
import { FileTextOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { usePermissions } from '../../hooks/usePermissions'
import { apiService } from '../../api/services/api'
import { descargarTirilla } from '../../utils/tirillaDespacho'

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

/** Despachos ya hechos, con la opción de anularlos (devuelve el stock a bodega). */
export function HistorialDespachos() {
  const perm = usePermissions('despachos')
  const [rango, setRango] = useState(rangoPorDefecto())
  const [data, setData] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargando, setCargando] = useState(false)
  const PAGINA = 25
  const [objetivo, setObjetivo] = useState<any | null>(null)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r: any = await apiService.get('/despachos/historial', { take: PAGINA, skip: (pagina - 1) * PAGINA, fechaDesde: rango[0].format('YYYY-MM-DD'), fechaHasta: rango[1].format('YYYY-MM-DD') })
      setData(lista(r)); setTotal(Number(r?.total ?? 0))
    } catch (e: any) { message.error(errorDe(e)) } finally { setCargando(false) }
  }, [rango, pagina])
  useEffect(() => { cargar() }, [cargar])
  const anular = async () => {
    if (motivo.trim().length < 3) { message.warning('Escribe el motivo de la anulación'); return }
    setEnviando(true)
    try {
      await apiService.post(`/despachos/${objetivo.idDespacho}/anular`, { motivo: motivo.trim() })
      message.success('Despacho anulado: el stock volvió a bodega y el pedido quedó pendiente')
      setObjetivo(null); setMotivo(''); await cargar()
    } catch (e: any) { message.error(errorDe(e)) } finally { setEnviando(false) }
  }
  return (
    <Card>
      <Space style={{ marginBottom: 12 }} wrap>
        <RangePicker value={rango} onChange={(v) => { if (v && v[0] && v[1]) { setRango([v[0], v[1]]); setPagina(1) } }} format="DD/MM/YYYY" allowClear={false} />
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
      </Space>
      <Table
        rowKey="idDespacho" size="small" loading={cargando} dataSource={data} scroll={{ x: 1000 }}
        pagination={{ current: pagina, pageSize: PAGINA, total, showSizeChanger: false, onChange: setPagina, showTotal: (t) => `Total ${t} movimientos` }}
        columns={[
          { title: '#', dataIndex: 'idDespacho', width: 70 },
          { title: 'Fecha', dataIndex: 'fechaHora', render: fechaHora, width: 150 },
          { title: 'Máquina', dataIndex: 'serial' },
          { title: 'Producto', dataIndex: 'producto' },
          { title: 'Operador', dataIndex: 'operador' },
          { title: 'Cantidad', dataIndex: 'cantidad', align: 'right' as const, render: (v: number) => <Text strong type={v < 0 ? 'danger' : undefined}>{v}</Text> },
          { title: 'Stock', align: 'right' as const, render: (_: any, r: any) => `${r.stockAntes} → ${r.stockDespues}` },
          { title: 'Registró', dataIndex: 'usuario' },
          {
            title: 'Estado', render: (_: any, r: any) => r.anulaA ? <Tag color="orange">Anulación del #{r.anulaA}</Tag>
              : r.anulado ? <Tag color="red">Anulado</Tag> : <Tag color="green">Vigente</Tag>,
          },
          {
            title: 'Acciones', width: 230, render: (_: any, r: any) => (
              <Space>
                {r.idVisita && (
                  <Button size="small" icon={<FileTextOutlined />} onClick={async () => {
                    try { await descargarTirilla(r.idVisita) } catch (e: any) { message.error(errorDe(e)) }
                  }}>Tirilla</Button>
                )}
                {perm.eliminar && r.cantidad > 0 && !r.anulado && !r.anulaA
                  ? <Button size="small" danger icon={<StopOutlined />} onClick={() => { setMotivo(''); setObjetivo(r) }}>Anular</Button> : null}
              </Space>
            ),
          },
        ]}
      />
      <Modal open={!!objetivo} title="Anular despacho" okText="Anular" okButtonProps={{ danger: true, loading: enviando }} cancelText="Cancelar"
        onCancel={() => setObjetivo(null)} onOk={anular}>
        <Text>{objetivo ? `Se devolverán ${objetivo.cantidad} unidades de «${objetivo.producto}» a bodega y el pedido de ${objetivo.serial} quedará pendiente de nuevo.` : ''}</Text>
        <div style={{ marginTop: 8 }}><Text type="secondary">Si la máquina ya tuvo otra visita, no se puede anular: registra una devolución del operador.</Text></div>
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
