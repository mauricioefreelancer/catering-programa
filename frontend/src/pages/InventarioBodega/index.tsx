import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Card, Col, Input, Row, Select, Space, Statistic, Table, Tag, Typography, message } from 'antd'
import { AppstoreOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import { apiService } from '../../api/services/api'

const { Title } = Typography

interface Fila {
  idProducto: number
  codigoBarras: string
  nombreProducto: string
  tipoProducto: string
  categoriaInsumo?: string | null
  unidadCompra?: string
  stockActual: number
  stockMin: number
  stockMax: number
  estado: boolean
  proveedor?: { razonSocial?: string } | null
}

type EstadoStock = 'OK' | 'BAJO' | 'SIN_STOCK'
const estadoDe = (f: Fila): EstadoStock => (f.stockActual <= 0 ? 'SIN_STOCK' : f.stockActual <= f.stockMin ? 'BAJO' : 'OK')
const ETIQUETA: Record<EstadoStock, { texto: string; color: string }> = {
  OK: { texto: 'Disponible', color: 'green' },
  BAJO: { texto: 'Bajo mínimo', color: 'orange' },
  SIN_STOCK: { texto: 'Sin stock', color: 'red' },
}

/** Consulta del inventario general de bodega: solo lectura, sin costos ni precios. */
export default function InventarioBodega() {
  const [data, setData] = useState<Fila[]>([])
  const [cargando, setCargando] = useState(true)
  const [texto, setTexto] = useState('')
  const [tipo, setTipo] = useState<string | undefined>()
  const [estado, setEstado] = useState<EstadoStock | undefined>()
  const [proveedor, setProveedor] = useState<string | undefined>()

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r = await apiService.getAll<Fila>('/inventario/general')
      setData(r.data)
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'No se pudo cargar el inventario')
    } finally {
      setCargando(false)
    }
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const proveedores = useMemo(
    () => [...new Set(data.map((f) => f.proveedor?.razonSocial?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'es')),
    [data],
  )
  const filtradas = useMemo(() => {
    const t = texto.trim().toLowerCase()
    return data.filter((f) => {
      if (t && !`${f.nombreProducto} ${f.codigoBarras}`.toLowerCase().includes(t)) return false
      if (tipo && f.tipoProducto !== tipo) return false
      if (estado && estadoDe(f) !== estado) return false
      if (proveedor && f.proveedor?.razonSocial?.trim() !== proveedor) return false
      return true
    })
  }, [data, texto, tipo, estado, proveedor])

  const unidades = filtradas.reduce((s, f) => s + f.stockActual, 0)
  const bajo = filtradas.filter((f) => estadoDe(f) === 'BAJO').length
  const sin = filtradas.filter((f) => estadoDe(f) === 'SIN_STOCK').length

  return (
    <div>
      <Space style={{ marginBottom: 16 }} align="center">
        <Title level={4} style={{ margin: 0 }}><AppstoreOutlined style={{ marginRight: 8 }} />Inventario de bodega</Title>
        <Button icon={<ReloadOutlined />} onClick={cargar} loading={cargando}>Recargar</Button>
      </Space>
      <Alert style={{ marginBottom: 16 }} type="info" showIcon message="Consulta de existencias en bodega. Solo lectura: el stock cambia con Ingresos, Despachos, Devoluciones y Ajustes." />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Productos" value={filtradas.length} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Unidades en bodega" value={unidades} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Bajo mínimo" value={bajo} valueStyle={{ color: '#fa8c16' }} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Sin stock" value={sin} valueStyle={{ color: '#cf1322' }} /></Card></Col>
      </Row>
      <Space wrap style={{ marginBottom: 12 }}>
        <Input allowClear prefix={<SearchOutlined />} placeholder="Buscar nombre o código" value={texto} onChange={(e) => setTexto(e.target.value)} style={{ width: 280 }} />
        <Select allowClear placeholder="Tipo" value={tipo} onChange={setTipo} style={{ width: 150 }}
          options={[{ value: 'ESTANDAR', label: 'Snacks' }, { value: 'MATERIA_PRIMA', label: 'Insumos' }]} />
        <Select allowClear placeholder="Estado del stock" value={estado} onChange={setEstado} style={{ width: 180 }}
          options={(Object.keys(ETIQUETA) as EstadoStock[]).map((v) => ({ value: v, label: ETIQUETA[v].texto }))} />
        <Select allowClear showSearch placeholder="Proveedor" value={proveedor} onChange={setProveedor} style={{ width: 300 }}
          options={proveedores.map((p) => ({ value: p, label: p }))} />
      </Space>
      <Table
        rowKey="idProducto" size="middle" loading={cargando} dataSource={filtradas} scroll={{ x: 900 }}
        pagination={{ pageSize: 25, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], showTotal: (t) => `Total ${t} productos` }}
        columns={[
          { title: 'Código', dataIndex: 'codigoBarras', width: 150 },
          { title: 'Producto', dataIndex: 'nombreProducto', sorter: (a: Fila, b: Fila) => a.nombreProducto.localeCompare(b.nombreProducto, 'es'), render: (v: string, f: Fila) => <span><strong>{v}</strong>{!f.estado && <Tag style={{ marginLeft: 8 }}>Inactivo</Tag>}</span> },
          { title: 'Tipo', dataIndex: 'tipoProducto', width: 100, render: (v: string) => (v === 'MATERIA_PRIMA' ? <Tag color="purple">Insumo</Tag> : <Tag color="blue">Snack</Tag>) },
          { title: 'Proveedor', render: (_: any, f: Fila) => f.proveedor?.razonSocial || '—' },
          { title: 'Stock actual', dataIndex: 'stockActual', align: 'right' as const, width: 120, sorter: (a: Fila, b: Fila) => a.stockActual - b.stockActual, defaultSortOrder: 'descend' as const, render: (v: number) => <strong>{v.toLocaleString('es-CO')}</strong> },
          { title: 'Mínimo', dataIndex: 'stockMin', align: 'right' as const, width: 90 },
          { title: 'Máximo', dataIndex: 'stockMax', align: 'right' as const, width: 90 },
          { title: 'Estado', width: 130, render: (_: any, f: Fila) => <Tag color={ETIQUETA[estadoDe(f)].color}>{ETIQUETA[estadoDe(f)].texto}</Tag> },
        ]}
      />
    </div>
  )
}
