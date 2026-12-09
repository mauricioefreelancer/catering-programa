import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  Table,
  Button,
  Input,
  Space,
  message,
  Typography,
  Select,
  InputNumber,
  Modal,
  Form,
  Row,
  Col,
  Tag,
  Alert,
  Divider,
  Spin,
} from 'antd'
import { PlusOutlined, SearchOutlined, SaveOutlined, RiseOutlined, ReloadOutlined, EditOutlined } from '@ant-design/icons'
import { usePermissions } from '../../hooks/usePermissions'
import { apiService } from '../../api/services/api'
import DescargarInventarioPrecios from './DescargarInventarioPrecios'

const { Title } = Typography
const { Option } = Select

interface Precio {
  id: number
  clienteId: number
  clienteNombre: string
  productoId: number
  productoNombre: string
  costo_total: number // costo base sin IVA: los precios de venta se manejan sin IVA
  precio_venta: number
  // Solo para el informe descargable
  clienteNit?: string
  codigo?: string
  tipo?: string
  proveedor?: string
  ipc?: number
  actualizado?: string | null
}

interface Cliente {
  id: number
  razonSocial?: string
  nombre?: string
}

interface Producto {
  id: number
  nombreProducto?: string
  nombre?: string
}

const Precios = () => {
  const [data, setData] = useState<Precio[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [productos, setProductos] = useState<Producto[]>([])
  const [fetching, setFetching] = useState<boolean>(true)
  const [initialLoading, setInitialLoading] = useState<boolean>(true)
  const [fCliente, setFCliente] = useState<number | null>(null)
  const [fProducto, setFProducto] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [editMap, setEditMap] = useState<Record<number, number>>({})
  const [editingRowId, setEditingRowId] = useState<number | null>(null)
  const [openIPC, setOpenIPC] = useState(false)
  const [loading, setLoading] = useState(false)
  const [ipcForm] = Form.useForm()
  const [preview, setPreview] = useState<Precio[] | null>(null)
  const [openCrear, setOpenCrear] = useState(false)
  const [crearLoading, setCrearLoading] = useState(false)
  const [crearForm] = Form.useForm()
  const crearCliente = Form.useWatch('idCliente', crearForm)
  // Un producto solo puede tener UN precio por cliente: se muestran los que ya tiene asignados.
  const preciosDelCliente = useMemo(() => {
    const m = new Map<number, number>()
    if (crearCliente != null) data.filter((p) => p.clienteId === crearCliente).forEach((p) => m.set(Number(p.productoId), p.precio_venta))
    return m
  }, [data, crearCliente])
  const yaAsignado = (productoId: number) => preciosDelCliente.get(Number(productoId))
  const mensajeYaAsignado = (productoId: number) =>
    `Ese producto ya tiene un valor asignado a este cliente ($ ${Number(yaAsignado(productoId)).toLocaleString('es-CO')}). Edite el precio existente en la lista.`
  const perm = usePermissions('precios')

  const loadData = useCallback(async () => {
    setFetching(true)
    try {
      const [preciosRes, clientesRes, productosRes] = await Promise.all([
        apiService.getAll('/precios-cliente'),
        apiService.getAll('/clientes'),
        apiService.getAll('/productos'),
      ])

      const preciosData = preciosRes?.data ?? preciosRes ?? []
      const clientesData = clientesRes?.data ?? clientesRes ?? []
      const productosData = productosRes?.data ?? productosRes ?? []

      setClientes(clientesData.map((c: any) => ({ id: Number(c.idCliente ?? c.id), razonSocial: c.razonSocial || c.nombre, nombre: c.nombre || c.razonSocial })))
      setProductos(productosData.map((p: any) => ({ id: Number(p.idProducto ?? p.id), nombreProducto: p.nombreProducto || p.nombre, nombre: p.nombre || p.nombreProducto })))

      const mapped: Precio[] = preciosData.reduce((acc: Precio[], p: any) => {
        // Evitar duplicados de cliente+producto (unique en BD intenta forzarlo,
        // pero si la BD ya tiene filas repetidas de versiones viejas, se muestran todas).
        if (acc.some((x) => x.clienteId === p.idCliente && x.productoId === p.idProducto)) return acc;
        const cli = p.cliente || clientesData.find((c: any) => Number(c.idCliente ?? c.id) === Number(p.idCliente))
        const prodCompleto = productosData.find((pr: any) => Number(pr.idProducto ?? pr.id) === Number(p.idProducto))
        const prod = p.producto || prodCompleto
        acc.push({
          id: p.idPrecio ?? p.idPrecioCliente ?? p.id,
          clienteId: p.idCliente,
          clienteNombre: cli?.razonSocial || cli?.nombre || `Cliente #${p.idCliente}`,
          productoId: p.idProducto,
          productoNombre: prod?.nombreProducto || prod?.nombre || `Producto #${p.idProducto}`,
          costo_total: Number(prod?.costoBase ?? p.costoBase ?? p.costo_base ?? 0),
          precio_venta: Number(p.precioVenta ?? p.precio_venta ?? 0),
          clienteNit: cli?.nit ? String(cli.nit) : '',
          codigo: prod?.codigoBarras ?? '',
          tipo: prod?.tipoProducto ?? '',
          proveedor: prodCompleto?.proveedor?.razonSocial ?? '',
          ipc: Number(p.aumentoIpc ?? 0),
          actualizado: p.fechaUltimaActualizacion ? String(p.fechaUltimaActualizacion).slice(0, 10) : null,
        })
        return acc
      }, [])

      setData(mapped)
    } catch (err: any) {
      message.error('Error al cargar los datos: ' + (err?.message || err))
    } finally {
      setFetching(false)
      setInitialLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const filtered = useMemo(() => {
    return data.filter((p) => {
      if (fCliente && p.clienteId !== fCliente) return false
      if (fProducto && p.productoId !== fProducto) return false
      if (search && !(p.productoNombre + p.clienteNombre).toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [data, fCliente, fProducto, search])

  const updatePrice = (id: number, newVal: number) => {
    const em = { ...editMap, [id]: newVal }
    setEditMap(em)
    setData(data.map((p) => (p.id === id ? { ...p, precio_venta: newVal } : p)))
  }

  const saveAll = async () => {
    const cambios = Object.entries(editMap).map(([id, precio_venta]) => ({
      id: Number(id),
      precio_venta,
    }))
    if (cambios.length === 0) return
    try {
      await apiService.patch('/precios-cliente/bulk', { cambios })
      message.success(`Precios actualizados (${cambios.length} cambios)`)
      setEditMap({})
      await loadData()
    } catch (err: any) {
      const is404 = err?.response?.status === 404 || err?.status === 404
      message.error(is404 ? 'Endpoint bulk no disponible (404). Cambios mantenidos localmente.' : 'Error al guardar: ' + (err?.message || err) + '. Cambios mantenidos localmente.')
    }
  }

  // Margen sobre el precio de venta, igual que el que calcula el servidor: (precio - costo base) / precio.
  // El servidor marca alerta de margen por debajo de 30 %.
  const margenDe = (pv: number, ct: number) => (pv > 0 ? ((pv - ct) / pv) * 100 : 0)
  const margenColor = (pv: number, ct: number) => {
    if (ct === 0) return 'default'
    const m = margenDe(pv, ct)
    if (m < 15) return 'red'
    if (m < 30) return 'gold'
    return 'green'
  }

  const rowBg = (pv: number, ct: number) => {
    if (ct === 0) return ''
    const m = margenDe(pv, ct)
    if (m < 15) return { background: 'rgba(255, 77, 79, 0.12)' }
    if (m < 30) return { background: 'rgba(250, 173, 20, 0.15)' }
    return {}
  }

  const handleIPC = async (values: any) => {
    setLoading(true)
    try {
      const target = [...data]
      const factor = 1 + Number(values.porcentaje) / 100
      const result = target.map((p) => {
        let aplica = false
        if (values.modo === 'TODOS') aplica = true
        if (values.modo === 'CLIENTE' && values.idCliente === p.clienteId) aplica = true
        if (values.modo === 'PRODUCTO' && values.idProducto === p.productoId) aplica = true
        if (!aplica) return p
        return { ...p, precio_venta: Math.round(p.precio_venta * factor) }
      })
      setPreview(result)
    } finally {
      setLoading(false)
    }
  }

  const confirmIPC = async () => {
    if (!preview) return
    setData(preview)
    const cambios = preview
      .filter((p, i) => data[i] && p.precio_venta !== data[i].precio_venta)
      .map((p) => ({
        id: p.id,
        precio_venta: p.precio_venta,
      }))
    if (cambios.length > 0) {
      try {
        await apiService.patch('/precios-cliente/bulk', { cambios })
        message.success(`Aumento IPC aplicado exitosamente (${cambios.length} cambios)`)
      } catch (err: any) {
        const is404 = err?.response?.status === 404 || err?.status === 404
        message.error(is404 ? 'Endpoint bulk no disponible (404). Cambios mantenidos localmente.' : 'Error al guardar IPC: ' + (err?.message || err) + '. Cambios mantenidos localmente.')
      }
    } else {
      message.success('Aumento IPC aplicado (sin cambios detectados)')
    }
    setPreview(null)
    setOpenIPC(false)
    ipcForm.resetFields()
  }

  const handleCrear = async (values: any) => {
    setCrearLoading(true)
    try {
      await apiService.post('/precios-cliente', {
        idCliente: values.idCliente,
        idProducto: values.idProducto,
        precioVenta: Number(values.precioVenta),
      })
      message.success('Precio asignado correctamente')
      setOpenCrear(false)
      crearForm.resetFields()
      await loadData()
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Error al asignar precio'
      message.error(Array.isArray(msg) ? msg.join(', ') : msg)
    } finally {
      setCrearLoading(false)
    }
  }

  const columns = [
    { title: 'Cliente', dataIndex: 'clienteNombre', key: 'c', width: 200, render: (v: string) => <Tag color="blue">{v}</Tag> },
    { title: 'Producto', dataIndex: 'productoNombre', key: 'p', render: (v: string) => <strong>{v}</strong> },
    { title: 'Costo base (sin IVA)', dataIndex: 'costo_total', key: 'ct', render: (v: number) => `$ ${v.toLocaleString('es-CO')}`, width: 130 },
    {
      title: 'Precio Venta',
      dataIndex: 'precio_venta',
      key: 'pv',
      width: 240,
      render: (v: number, r: Precio) => {
        const esEdicion = editingRowId === r.id
        return (
          <Space.Compact style={{ width: '100%' }}>
            {esEdicion ? (
              <InputNumber
                size="small"
                min={0}
                defaultValue={v}
                prefix="$"
                style={{ width: '100%' }}
                onChange={(val) => updatePrice(r.id, Number(val))}
              />
            ) : (
              <span style={{ lineHeight: '24px', fontSize: 13 }}>$ {v.toLocaleString('es-CO')}</span>
            )}
            {esEdicion ? (
              <Button type="primary" size="small" onClick={() => setEditingRowId(null)}>Ok</Button>
            ) : (
              <Button size="small" icon={<EditOutlined />} onClick={() => setEditingRowId(r.id)}>Editar</Button>
            )}
          </Space.Compact>
        )
      },
    },
    {
      title: 'Margen %',
      key: 'm',
      width: 110,
      render: (_: any, r: Precio) => {
        const m = margenDe(r.precio_venta, r.costo_total)
        return <Tag color={margenColor(r.precio_venta, r.costo_total)}>{m.toFixed(1)}%</Tag>
      },
    },
  ]

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <Title level={4} style={{ margin: 0 }}>Precios por Cliente</Title>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={loadData} loading={fetching}>Recargar</Button>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Buscar..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 240 }} />
          <Select allowClear showSearch optionFilterProp="children" notFoundContent="Ningún cliente coincide" placeholder="Filtrar Cliente (escriba para buscar)" value={fCliente} onChange={(v) => setFCliente(v)} style={{ width: 260 }}>
            {clientes.map((c) => <Option key={c.id} value={c.id}>{c.razonSocial || c.nombre || `Cliente #${c.id}`}</Option>)}
          </Select>
          <Select allowClear showSearch optionFilterProp="children" notFoundContent="Ningún producto coincide" placeholder="Filtrar Producto (escriba para buscar)" value={fProducto} onChange={(v) => setFProducto(v)} style={{ width: 280 }}>
            {productos.map((p) => <Option key={p.id} value={p.id}>{p.nombreProducto || p.nombre || `Producto #${p.id}`}</Option>)}
          </Select>
          {perm.ver && <DescargarInventarioPrecios precios={data} />}
          {perm.crear && (
            <>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => { setOpenCrear(true); crearForm.resetFields(); crearForm.setFieldsValue({ idCliente: fCliente ?? undefined }) }}>
                Nueva Asignación
              </Button>
              <Button icon={<RiseOutlined />} onClick={() => setOpenIPC(true)}>
                Aumento IPC
              </Button>
            </>
          )}
          {perm.editar && (
            <Button type="primary" icon={<SaveOutlined />} onClick={saveAll} disabled={Object.keys(editMap).length === 0}>
              Guardar ({Object.keys(editMap).length})
            </Button>
          )}
        </Space>
      </div>

      <Spin spinning={initialLoading}>
        <Alert
          type="info"
          showIcon
          message="Leyenda márgenes:"
          description={
            <Space>
              <Tag color="green">≥ 30% (Saludable)</Tag>
              <Tag color="gold">15% - 30% (Bajo, con alerta)</Tag>
              <Tag color="red">{`< 15% (Crítico - fila resaltada)`}</Tag>
            </Space>
          }
          style={{ marginBottom: 12 }}
        />

        <Table
          rowKey="id"
          dataSource={filtered}
          columns={columns}
          pagination={{ pageSize: 12, showTotal: (t) => `Total ${t} precios` }}
          onRow={(r) => ({ style: rowBg(r.precio_venta, r.costo_total) })}
          scroll={{ x: 900 }}
        />
      </Spin>

      <Modal
        title="Aumento IPC Masivo"
        open={openIPC}
        onCancel={() => { setOpenIPC(false); setPreview(null); ipcForm.resetFields() }}
        okText={preview ? '✅ Confirmar Aplicar' : '🔍 Previsualizar'}
        cancelText="Cancelar"
        confirmLoading={loading}
        onOk={preview ? confirmIPC : ipcForm.submit}
        width={640}
      >
        <Form form={ipcForm} layout="vertical" onFinish={handleIPC}>
          <Form.Item name="modo" label="Modo de Aplicación" rules={[{ required: true }]} initialValue="TODOS">
            <Select>
              <Option value="TODOS">Todos los Precios</Option>
              <Option value="CLIENTE">Solo por Cliente</Option>
              <Option value="PRODUCTO">Solo por Producto</Option>
            </Select>
          </Form.Item>
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item noStyle shouldUpdate={(p, c) => p.modo !== c.modo}>
                {({ getFieldValue }) => {
                  const modo = getFieldValue('modo')
                  if (modo === 'CLIENTE') {
                    return (
                      <Form.Item name="idCliente" label="Seleccionar Cliente" rules={[{ required: true }]}>
                        <Select showSearch optionFilterProp="children" notFoundContent="Ningún cliente coincide" placeholder="Escriba o seleccione el cliente">
                          {clientes.map((c) => <Option key={c.id} value={c.id}>{c.razonSocial || c.nombre || `Cliente #${c.id}`}</Option>)}
                        </Select>
                      </Form.Item>
                    )
                  }
                  if (modo === 'PRODUCTO') {
                    return (
                      <Form.Item name="idProducto" label="Seleccionar Producto" rules={[{ required: true }]}>
                        <Select showSearch optionFilterProp="children" notFoundContent="Ningún producto coincide" placeholder="Escriba o seleccione el producto">
                          {productos.map((p) => <Option key={p.id} value={p.id}>{p.nombreProducto || p.nombre || `Producto #${p.id}`}</Option>)}
                        </Select>
                      </Form.Item>
                    )
                  }
                  return null
                }}
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="porcentaje" label="Porcentaje de aumento (%)" rules={[{ required: true }]} initialValue={5}>
                <InputNumber style={{ width: '100%' }} min={0} max={100} step={0.5} addonAfter="%" />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        {preview && (
          <>
            <Divider>PREVIEW Aumento</Divider>
            <Alert type="warning" showIcon message={`${preview.length} precios serán actualizados. Revise antes de confirmar.`} />
            <div style={{ maxHeight: 240, overflowY: 'auto', marginTop: 8, border: '1px solid #f0f0f0', borderRadius: 8 }}>
              <Table
                size="small"
                rowKey="id"
                dataSource={preview.slice(0, 50)}
                pagination={false}
                columns={[
                  { title: 'Cliente', dataIndex: 'clienteNombre' },
                  { title: 'Producto', dataIndex: 'productoNombre' },
                  {
                    title: 'Antes → Después',
                    key: 'cmp',
                    render: (_: any, r: Precio, i: number) => {
                      const old = data[i]?.precio_venta || 0
                      return (
                        <Space>
                          <span style={{ textDecoration: 'line-through', color: '#999' }}>${old.toLocaleString('es-CO')}</span>
                          <PlusOutlined style={{ color: '#52c41a' }} />
                          <strong style={{ color: '#52c41a' }}>${r.precio_venta.toLocaleString('es-CO')}</strong>
                        </Space>
                      )
                    },
                  },
                ]}
              />
            </div>
          </>
        )}
      </Modal>

      <Modal
        title="Nueva Asignación de Precio"
        open={openCrear}
        onCancel={() => { setOpenCrear(false); crearForm.resetFields() }}
        okText="Asignar Precio"
        cancelText="Cancelar"
        confirmLoading={crearLoading}
        onOk={() => crearForm.submit()}
        width={520}
      >
        <Form form={crearForm} layout="vertical" onFinish={handleCrear}>
          {fCliente ? (
            <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`Se usará el cliente del filtro: ${clientes.find((c) => c.id === fCliente)?.razonSocial || clientes.find((c) => c.id === fCliente)?.nombre || `Cliente #${fCliente}`}. Si desea otro, limpie el filtro de cliente.`} />
          ) : null}
          <Form.Item name="idCliente" label="Cliente" rules={[{ required: true, message: 'Seleccione el cliente' }]}>
            <Select showSearch placeholder="Seleccione el cliente" optionFilterProp="children" disabled={!!fCliente}>
              {clientes.map((c) => <Option key={c.id} value={c.id}>{c.razonSocial || c.nombre || `Cliente #${c.id}`}</Option>)}
            </Select>
          </Form.Item>
          <Form.Item
            name="idProducto" label="Producto" dependencies={['idCliente']}
            rules={[
              { required: true, message: 'Seleccione el producto' },
              ({ getFieldValue }) => ({
                validator: (_, v) => (v != null && getFieldValue('idCliente') != null && yaAsignado(v) !== undefined
                  ? Promise.reject(new Error(mensajeYaAsignado(v))) : Promise.resolve()),
              }),
            ]}
          >
            <Select showSearch placeholder="Seleccione el producto" optionFilterProp="label"
              options={productos.map((p) => {
                const ya = yaAsignado(p.id)
                const nombre = p.nombreProducto || p.nombre || `Producto #${p.id}`
                return { value: p.id, label: ya !== undefined ? `${nombre} — ya asignado ($ ${Number(ya).toLocaleString('es-CO')})` : nombre, disabled: ya !== undefined }
              })} />
          </Form.Item>
          <Form.Item name="precioVenta" label="Precio de Venta" rules={[{ required: true, message: 'Ingrese el precio de venta' }]}>
            <InputNumber style={{ width: '100%' }} min={0} step={100} prefix="$" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export default Precios
