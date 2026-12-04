import { useState, useMemo, useEffect, useCallback } from 'react'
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
  Radio,
  InputNumber,
  Tabs,
  Select,
  Switch,
  Spin,
  Alert,
  Modal,
} from 'antd'
import { Link } from 'react-router-dom'
import { PlusOutlined, SearchOutlined, EditOutlined, DeleteOutlined, ReloadOutlined } from '@ant-design/icons'
import ModalDrawer from '../../components/common/ModalDrawer'
import { usePermissions } from '../../hooks/usePermissions'
import { get, post, patch, remove } from '../../api/services/api'
import DescargarInventario from './DescargarInventario'
import { AYUDA_EQUIVALENCIA, CATEGORIAS_INSUMO, ETIQUETA_EQUIVALENCIA, UNIDADES_COMPRA, UNIDADES_CONSUMO, compraDeCategoria, consumoDeCompra } from '../../constants/productos'

const { Title } = Typography
const { Option } = Select


interface Producto {
  id: number
  idProveedor?: number | null
  codigo_barras: string
  nombre: string
  tipo: 'ESTANDAR' | 'MATERIA_PRIMA' | 'DOSIFICADO'
  categoria_insumo?: string | null
  tipo_cafe?: 'SOLUBLE' | 'GRANO' | null
  unidad_compra: string
  unidad_consumo: string
  equivalencia: number
  costo_base: number
  iva: number
  costo_total: number
  stock_actual: number
  stock_min: number
  stock_max: number
  activo?: boolean
  variantes?: string[]
  costo_sin_mezclador?: number | null
  mezclador?: 'OK' | 'PENDIENTE' | 'NA'
}

const TIPOS_VALIDOS = ['ESTANDAR', 'MATERIA_PRIMA', 'DOSIFICADO'] as const

// Categorías de insumo disponibles (catálogo cerrado). Sólo estas opciones.
// CAFE_SOLUBLE y CAFE_GRANO reemplazan al campo "Tipo de Café": la dosis se calcula según la categoría.
const catColor = (c?: string | null): string => {
  const cUp = (c || '').trim().toUpperCase()
  const match = CATEGORIAS_INSUMO.find((o) => o.value === cUp)
  return match ? match.color : 'default'
}
const catLabel = (c?: string | null): string => {
  if (!c) return ''
  const cUp = c.trim().toUpperCase()
  const match = CATEGORIAS_INSUMO.find((o) => o.value === cUp)
  return match ? match.label : c
}
// Unidad de compra de la materia prima: fija la unidad de consumo que le corresponde.
function SelectUnidadCompra({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  const form = Form.useFormInstance()
  return (
    <Select
      value={value}
      placeholder="Bolsa o paquete"
      options={UNIDADES_COMPRA}
      onChange={(v: string) => {
        onChange?.(v)
        form.setFieldsValue({ unidad_consumo: consumoDeCompra(v) })
      }}
    />
  )
}

// Categoría de insumo: al elegirla fija la unidad de compra y de consumo (g o und) del formulario.
function SelectCategoriaInsumo({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  const form = Form.useFormInstance()
  return (
    <Select
      allowClear
      value={value}
      placeholder="Seleccione la categoría del insumo"
      style={{ width: '100%' }}
      optionLabelProp="label"
      onChange={(c: string) => {
        onChange?.(c)
        const compra = compraDeCategoria(c)
        if (compra) form.setFieldsValue({ unidad_compra: compra, unidad_consumo: consumoDeCompra(compra) })
      }}
    >
      {CATEGORIAS_INSUMO.map((o) => (
        <Option key={o.value} value={o.value} label={o.label}>
          <Tag color={o.color} style={{ marginRight: 8 }}>{o.label}</Tag>
        </Option>
      ))}
    </Select>
  )
}

const Productos = () => {
  const [data, setData] = useState<Producto[]>([])
  const [proveedoresList, setProveedoresList] = useState<any[]>([])
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Producto | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingTable, setLoadingTable] = useState(false)
  const [tipoSel, setTipoSel] = useState<'ESTANDAR' | 'MATERIA_PRIMA' | 'DOSIFICADO'>(editing?.tipo || 'ESTANDAR')
  const [tabKey, setTabKey] = useState<'GENERAL' | 'RECETA'>('GENERAL')
  const [variantesCodigo, setVariantesCodigo] = useState<Producto[]>([])
  const perm = usePermissions('productos')
  const permRecetas = usePermissions('recetasCafe')

  const normalizeTipo = (t: any): 'ESTANDAR' | 'MATERIA_PRIMA' | 'DOSIFICADO' => {
    if (typeof t === 'string') {
      const up = t.trim().toUpperCase();
      if ((TIPOS_VALIDOS as readonly string[]).includes(up)) return up as any;
      if (up.includes('MATERIA')) return 'MATERIA_PRIMA';
      if (up.includes('DOSIF')) return 'DOSIFICADO';
    }
    return 'ESTANDAR'
  }

  const loadAll = useCallback(async () => {
    setLoadingTable(true)
    try {
      const [respProd, respProv] = await Promise.all([
        get('/productos?limit=500&take=500'),
        get('/proveedores?limit=500&take=500') as any,
      ])
      const raw: any[] = (respProd as any)?.data || []
      const mapped: Producto[] = raw.map((p: any) => ({
        id: Number(p.idProducto),
        idProveedor: (p.idProveedor as number | null) ?? null,
        codigo_barras: p.codigoBarras || p.codigo_barras || '',
        nombre: p.nombreProducto || p.nombre_producto || p.nombre || '',
        tipo: normalizeTipo(p.tipoProducto ?? p.Tipo_Producto ?? p.tipo),
        categoria_insumo: (p.categoriaInsumo ?? p.categoria_insumo ?? null) || null,
        tipo_cafe: (p.tipoCafe ?? p.tipo_cafe ?? null) || null,
        unidad_compra: p.unidadCompra || p.unidad_compra || 'Unidad',
        unidad_consumo: p.unidadConsumo || p.unidad_consumo || 'Unidad',
        equivalencia: Number(p.equivalencia || 1),
        costo_base: Number(p.costoBase || p.costo_base || 0),
        iva: Number(p.porcentajeImp || p.IVA || p.iva || 0),
        costo_total: Number(p.costoTotal || p.costo_total || 0),
        stock_actual: Number(p.stockActual || p.stock_actual || 0),
        stock_min: Number(p.stockMin || p.stock_min || 0),
        stock_max: Number(p.stockMax || p.stock_max || 0),
        activo: p.estado !== false,
        variantes: Array.isArray(p.variantesCafe) ? p.variantesCafe : [],
        costo_sin_mezclador: p.costoSinMezclador != null ? Number(p.costoSinMezclador) : null,
        mezclador: p.mezclador === 'OK' || p.mezclador === 'PENDIENTE' || p.mezclador === 'NA' ? p.mezclador : undefined,
      }))
      setData(mapped)
      setProveedoresList(respProv?.data || [])
    } catch (e: any) {
      message.error('Error cargando productos: ' + (e?.message || e))
    } finally {
      setLoadingTable(false)
    }
  }, [])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const filtered = useMemo(() => {
    if (!search) return data
    const s = search.toLowerCase()
    return data.filter((c) => c.nombre.toLowerCase().includes(s) || c.codigo_barras.includes(s))
  }, [data, search])

  useEffect(() => {
    if (tipoSel !== 'DOSIFICADO' && tabKey === 'RECETA') setTabKey('GENERAL')
  }, [tipoSel, tabKey])

  const resetDrawer = () => {
    setTipoSel('ESTANDAR')
    setTabKey('GENERAL')
    setVariantesCodigo([])
    setEditing(null)
    setOpen(false)
  }

  // Cambiar el stock a mano salta Ingresos y Despachos: se pide confirmación y el cambio queda en el
  // historial de movimientos (tipo MANUAL / INICIAL, con usuario y fecha).
  const confirmarStock = (titulo: string, detalle: string) =>
    new Promise<boolean>((resolve) => {
      Modal.confirm({
        title: titulo,
        content: detalle,
        okText: 'Sí, cambiar el stock',
        cancelText: 'Cancelar',
        okButtonProps: { danger: true },
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      })
    })

  const handleSubmit = async (values: any) => {
    setLoading(true)
    try {
      const esDosificado = (editing?.tipo || values.tipo) === 'DOSIFICADO'
      const stockNuevo = Number(values.stock_actual || 0)
      // Solo se envía el stock si el usuario lo cambió: guardar otros datos no debe pisar el stock real.
      const stockCambio = !esDosificado && (editing ? stockNuevo !== Number(editing.stock_actual || 0) : stockNuevo !== 0)
      if (stockCambio) {
        const confirmado = await confirmarStock(
          editing ? 'Va a cambiar el stock de este producto' : 'Va a crear el producto con stock inicial',
          editing
            ? `Stock de «${editing.nombre}»: de ${Number(editing.stock_actual || 0)} a ${stockNuevo} unidades. El stock normalmente cambia solo con Ingresos, Despachos, Devoluciones y Ajustes de bodega; este cambio manual queda registrado en el historial con su usuario y fecha. ¿Desea continuar?`
            : `El producto «${values.nombre}» nacerá con ${stockNuevo} unidades. Este stock inicial queda registrado en el historial con su usuario y fecha. ¿Desea continuar?`,
        )
        if (!confirmado) return
      }
      const costoTotal = Number(values.costo_base || 0) * (1 + Number(values.iva || 0))
      const payloadBackend: any = {
        idProveedor: values.idProveedor ? Number(values.idProveedor) : null,
        codigoBarras: values.codigo_barras,
        nombre: values.nombre,
        // los DOSIFICADOS se editan como está, sin re-guardar type de forma destructiva
        ...(editing?.tipo !== 'DOSIFICADO' ? { Tipo_Producto: values.tipo || 'ESTANDAR' } : {}),
        categoriaInsumo: (editing?.tipo !== 'DOSIFICADO' ? values.tipo : 'DOSIFICADO') === 'MATERIA_PRIMA' ? values.categoria_insumo || null : null,
        // Empaque, fracción y equivalencia solo aplican a la materia prima; el resto se maneja por unidades.
        ...((editing?.tipo !== 'DOSIFICADO' ? values.tipo : 'DOSIFICADO') === 'MATERIA_PRIMA'
          ? { unidadCompra: values.unidad_compra, unidadConsumo: values.unidad_consumo, equivalencia: Number(values.equivalencia || 1) }
          : { unidadCompra: 'Unidad', unidadConsumo: 'Unidad', equivalencia: 1 }),
        ...(!esDosificado ? {
          IVA: Number(values.iva || 0),
          costoBase: Number(values.costo_base || 0),
          costoTotal: Math.round(costoTotal * 100) / 100,
          ...(stockCambio ? { stockActual: stockNuevo } : {}),
        } : {}),
        stockMin: Number(values.stock_min || 0),
        stockMax: Number(values.stock_max || 0),
      }

      if (editing) {
        try {
          await patch(`/productos/${editing.id}`, payloadBackend)
          message.success('Producto actualizado')
        } catch (e: any) {
          message.error('Error actualizando producto: ' + (e?.response?.data?.message || e?.message || e))
          return
        }
      } else {
        try {
          await post('/productos', payloadBackend)
          message.success(esDosificado ? 'Producto terminado creado. Define su receta en Recetas café.' : 'Producto creado')
        } catch (e: any) {
          message.error('Error creando producto: ' + (e?.response?.data?.message || e?.message || e))
          return
        }
      }
      resetDrawer()
      await loadAll()
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      await remove(`/productos/${id}`)
      setData(data.filter((c) => c.id !== id))
      message.success('Producto eliminado')
    } catch (e: any) {
      message.error('Error eliminando producto: ' + (e?.message || e))
    }
  }

  const handleToggleMp = async (p: Producto, checked: boolean) => {
    if (p.tipo === 'DOSIFICADO') {
      message.warning('Un producto DOSIFICADO (receta) no puede cambiarse a Materia Prima')
      return
    }
    const nuevoTipo: 'ESTANDAR' | 'MATERIA_PRIMA' = checked ? 'MATERIA_PRIMA' : 'ESTANDAR'
    try {
      await patch(`/productos/${p.id}`, { Tipo_Producto: nuevoTipo })
      setData(data.map((c) => (c.id === p.id ? { ...c, tipo: nuevoTipo } : c)))
      message.success(checked ? 'Marcado como Insumo (Materia Prima)' : 'Volvió a Estándar')
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Error actualizando tipo: ' + (e?.message || e))
    }
  }

  const openEdit = async (p: Producto) => {
    setEditing(p)
    setTipoSel(p.tipo)
    setOpen(true)
    detectarVariantes(p.codigo_barras, p.id)
    setTabKey('GENERAL')
  }

  const openCreate = () => {
    setEditing(null)
    setTipoSel('ESTANDAR')
    setTabKey('GENERAL')
    setVariantesCodigo([])
    setOpen(true)
  }

  const tipoColor = (t: string) => {
    if (t === 'DOSIFICADO') return 'orange'
    if (t === 'MATERIA_PRIMA') return 'purple'
    return 'blue'
  }
  const tipoLabel = (t: string) => {
    if (t === 'DOSIFICADO') return 'DOSIFICADO · Receta (Bebida Café)'
    if (t === 'MATERIA_PRIMA') return 'MATERIA PRIMA · Insumo para recetas'
    return 'ESTÁNDAR · Compra/Venta en la misma unidad'
  }
  const proveedorNombrePorId = (idP: number | null | undefined) => {
    if (!idP) return ''
    const pr = proveedoresList.find((x: any) => Number(x.idProveedor || x.id) === Number(idP))
    return pr ? (pr.razonSocial || pr.razon_social || '') : ''
  }

  const detectarVariantes = (codigo: string, idActual?: number) => {
    const cod = (codigo || '').trim()
    if (!cod) {
      setVariantesCodigo([])
      return
    }
    const variantes = data.filter((c) => c.codigo_barras === cod && c.id !== idActual)
    setVariantesCodigo(variantes)
  }

  const columns = [
    { title: 'Código Barras', dataIndex: 'codigo_barras', key: 'codigo_barras', width: 160 },
    { title: 'Nombre', dataIndex: 'nombre', key: 'nombre', render: (v: string) => <strong>{v}</strong> },
    {
      title: 'Proveedor',
      key: 'proveedor',
      width: 200,
      render: (_: any, r: Producto) => {
        const n = proveedorNombrePorId(r.idProveedor || null)
        return n ? <Tag color="cyan">{n}</Tag> : <span style={{ color: '#999' }}>Sin asignar</span>
      },
    },
    { title: 'Tipo', dataIndex: 'tipo', key: 'tipo', render: (v: string) => <Tag color={tipoColor(v)}>{tipoLabel(v)}</Tag>, width: 170 },
    {
      title: 'Categoría Insumo',
      dataIndex: 'categoria_insumo',
      key: 'categoria_insumo',
      width: 160,
      render: (v: string | null) =>
        v ? <Tag color={catColor(v)}>{catLabel(v)}</Tag> : <span style={{ color: '#bbb' }}>—</span>,
    },
    {
      title: 'Tipo Café',
      dataIndex: 'tipo_cafe',
      key: 'tipo_cafe',
      width: 130,
      render: (_: string | null, r: Producto) => {
        const cat = (r.categoria_insumo || '').trim().toUpperCase()
        if (cat !== 'CAFE_SOLUBLE' && cat !== 'CAFE_GRANO') return <span style={{ color: '#bbb' }}>—</span>
        return cat === 'CAFE_SOLUBLE'
          ? <Tag color="green">☕ Soluble</Tag>
          : <Tag color="geekblue">☕ Grano</Tag>
      },
    },
    {
      title: 'Costo Base', dataIndex: 'costo_base', key: 'costo_base', width: 190,
      render: (v: number, r: Producto) => {
        const pesos = (n: number) => `$ ${n.toLocaleString('es-CO')}`
        if (r.tipo !== 'DOSIFICADO' || r.mezclador === undefined) return pesos(v)
        return (
          <div style={{ lineHeight: 1.4, whiteSpace: 'nowrap' }}>
            <div><span style={{ color: '#888', fontSize: 12 }}>Sin mezclador </span>{pesos(r.costo_sin_mezclador ?? v)}</div>
            <div><span style={{ color: '#888', fontSize: 12 }}>Con mezclador </span>
              {r.mezclador === 'PENDIENTE' ? <Tag color="gold" style={{ marginInlineEnd: 0 }}>Pendiente</Tag>
                : r.mezclador === 'NA' ? <span style={{ color: '#bbb' }}>No lleva</span> : pesos(v)}
            </div>
          </div>
        )
      },
    },
    { title: 'Costo Total + IVA', dataIndex: 'costo_total', key: 'costo_total', width: 160,
      render: (v: number, r: Producto) => r.tipo === 'DOSIFICADO' ? <span style={{ color: '#bbb' }}>—</span> : `$ ${v.toLocaleString('es-CO')}` },
    {
      title: 'Stock Actual',
      dataIndex: 'stock_actual',
      key: 'stock_actual',
      render: (v: number, r: Producto) => {
        if (r.tipo === 'DOSIFICADO') return <span style={{ color: '#bbb' }}>No maneja stock</span>
        const isMin = v <= r.stock_min
        return <Tag color={isMin ? 'red' : 'green'}>{isMin ? '⚠ ' : ''}{v} / Min {r.stock_min}</Tag>
      },
    },
    {
      title: '¿Usarlo como Insumo?',
      key: 'mp_toggle',
      width: 165,
      render: (_: any, r: Producto) => {
        if (r.tipo === 'DOSIFICADO') {
          return <Tag color="default">N/A (es Receta)</Tag>
        }
        return (
          <Switch
            checked={r.tipo === 'MATERIA_PRIMA'}
            checkedChildren="🟣 MP"
            unCheckedChildren="🔵 Est"
            onChange={(c) => handleToggleMp(r, c)}
          />
        )
      },
    },
    {
      title: 'Acciones',
      key: 'acc',
      width: 160,
      render: (_: any, r: Producto) => (
        <Space>
          {perm.editar && <Button type="link" icon={<EditOutlined />} onClick={() => openEdit(r)}>Editar</Button>}
          {perm.eliminar && r.tipo === 'DOSIFICADO' && (
            <Tag color="default" style={{ cursor: 'not-allowed' }}>🔒 Fijo</Tag>
          )}
          {perm.eliminar && r.tipo !== 'DOSIFICADO' && (
            <Popconfirm title="¿Eliminar producto?" onConfirm={() => handleDelete(r.id)} okText="Eliminar" cancelText="Cancelar" okButtonProps={{ danger: true }}>
              <Button type="link" danger icon={<DeleteOutlined />}>Eliminar</Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ]

  const initialVals: any = editing
    ? editing
    : { idProveedor: null, tipo: 'ESTANDAR', equivalencia: 1, iva: 0.19, costo_base: 0, stock_actual: 0, stock_min: 0, stock_max: 100 }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <Title level={4} style={{ margin: 0 }}>Productos</Title>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={loadAll} loading={loadingTable}>Recargar</Button>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Buscar nombre, código..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 320 }} />
          {perm.ver && (
            <DescargarInventario
              productos={data}
              proveedores={proveedoresList.map((x: any) => ({ id: Number(x.idProveedor || x.id), nombre: x.razonSocial || x.razon_social || '' }))}
              textoInicial={search}
              puedeVerRecetas={permRecetas.ver}
            />
          )}
          {perm.crear && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>Nuevo Producto</Button>}
        </Space>
      </div>

      <Spin spinning={loadingTable}>
        <Table rowKey="id" dataSource={filtered} columns={columns} pagination={{ pageSize: 10, showTotal: (t) => `Total ${t} productos` }} scroll={{ x: 1280 }} />
      </Spin>

      <ModalDrawer
        title={editing ? 'Editar Producto' : 'Nuevo Producto'}
        open={open} onClose={resetDrawer} onSubmit={handleSubmit}
        initialValues={initialVals} loading={loading} width={820}
      >
        <Tabs
          activeKey={tabKey}
          onChange={(k: any) => setTabKey(k)}
          items={[
            {
              key: 'GENERAL',
              label: '📋 General',
              children: (
                <>
                  {editing?.tipo === 'DOSIFICADO' ? (
                    <Form.Item label="Clasificación del producto" extra="Producto terminado de cafetera (catálogo fijo). Aquí solo se edita nombre y estado; su receta se ajusta en Recetas café.">
                      <Tag color="orange">🟧 Producto terminado (dosificado)</Tag>
                    </Form.Item>
                  ) : (
                    <Form.Item name="tipo" label="Clasificación del producto" rules={[{ required: true }]} initialValue="ESTANDAR" extra="Estándar: snacks y bebidas en espiral. Materia prima: insumo de cafetera (va en una tolva). Los productos terminados de café son un catálogo fijo con su receta y ya vienen cargados.">
                      <Radio.Group onChange={(e: any) => setTipoSel(e.target.value)}>
                        <Radio.Button value="ESTANDAR">🔵 Estándar</Radio.Button>
                        <Radio.Button value="MATERIA_PRIMA">🟣 Materia prima (insumo)</Radio.Button>
                      </Radio.Group>
                    </Form.Item>
                  )}
                  {tipoSel === 'MATERIA_PRIMA' && (
                    <Tag color="purple" style={{ marginBottom: 12 }}>
                      🟣 INSUMO: elige su categoría. Las recetas usan la categoría, no la marca.
                    </Tag>
                  )}
                  {tipoSel === 'DOSIFICADO' && (
                    <Tag color="orange" style={{ marginBottom: 12 }}>
                      🧪 Su costo sale de la receta estándar (Productos → Recetas café). No maneja stock.
                    </Tag>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="idProveedor" label="Proveedor (Opcional)">
                      <Select allowClear placeholder="Seleccione el proveedor de este producto">
                        {proveedoresList.map((pr: any) => (
                          <Option key={Number(pr.idProveedor || pr.id)} value={Number(pr.idProveedor || pr.id)}>
                            {pr.razonSocial || pr.razon_social || `Proveedor ${pr.idProveedor || pr.id}`}
                          </Option>
                        ))}
                      </Select>
                    </Form.Item>
                    <Form.Item name="codigo_barras" label="Código Barras" rules={[{ required: true }]}>
                      <Input onChange={(e) => detectarVariantes(e.target.value, editing?.id)} />
                    </Form.Item>
                  </div>
                  {variantesCodigo.length > 0 && (
                    <div style={{ marginBottom: 12, padding: 10, border: '1px solid #faad14', background: '#fffbe6', borderRadius: 6 }}>
                      <Tag color="warning">⚠️ Este código ya existe en {variantesCodigo.length} producto(s) de otro(s) proveedor(es):</Tag>
                      <div style={{ marginTop: 6 }}>
                        {variantesCodigo.map((v) => {
                          const prov = proveedorNombrePorId(v.idProveedor)
                          return (
                            <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                              <span>{v.nombre}</span>
                              {prov ? <Tag color="cyan">{prov}</Tag> : <Tag>Sin proveedor</Tag>}
                              <Tag color={v.tipo === 'MATERIA_PRIMA' ? 'purple' : 'blue'}>{v.tipo}</Tag>
                            </div>
                          )
                        })}
                      </div>
                      <div style={{ marginTop: 6, color: '#8c6d00', fontSize: 12 }}>
                        Puede guardar este producto con el mismo código: se tratará como un ítem independiente para ese proveedor. Elija el proveedor correcto arriba.
                      </div>
                    </div>
                  )}
                  <Form.Item name="nombre" label="Nombre" rules={[{ required: true }]}><Input /></Form.Item>
                  {tipoSel === 'MATERIA_PRIMA' && <Form.Item
                    name="categoria_insumo"
                    label="Categoría de insumo"
                    rules={[{ required: true, message: 'Elige la categoría del insumo' }]}
                    extra="Obligatoria. Define con qué tolva se cumple la receta. El tipo de café (grano o soluble) sale de aquí."
                  >
<SelectCategoriaInsumo />
                  </Form.Item>}
                  {tipoSel === 'MATERIA_PRIMA' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="unidad_compra" label="Unidad de compra (empaque)" rules={[{ required: true, message: 'Elige la unidad de compra' }]}>
                      <SelectUnidadCompra />
                    </Form.Item>
                    <Form.Item name="unidad_consumo" label="Unidad de consumo (fracción)" rules={[{ required: true, message: 'Elige la unidad de consumo' }]}
                      extra="Bolsa se consume en gramos; paquete, por unidades">
                      <Select disabled options={UNIDADES_CONSUMO} />
                    </Form.Item>
                  </div>}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    {tipoSel === 'MATERIA_PRIMA' && <Form.Item name="equivalencia" label={ETIQUETA_EQUIVALENCIA} rules={[{ required: true }]} extra={AYUDA_EQUIVALENCIA}>
                      <InputNumber style={{ width: '100%' }} min={1} />
                    </Form.Item>}
                    {tipoSel !== 'DOSIFICADO' && <Form.Item name="iva" label="IVA (decimal)" rules={[{ required: true }]}>
                      <InputNumber style={{ width: '100%' }} min={0} max={1} step={0.01} />
                    </Form.Item>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="costo_base" label="Costo Base" rules={[{ required: true }]}>
                      <InputNumber style={{ width: '100%' }} min={0} prefix="$" readOnly={tipoSel === 'DOSIFICADO'} />
                    </Form.Item>
                    <Form.Item name="stock_actual" label="Stock Actual" rules={[{ required: true }]}>
                      <InputNumber style={{ width: '100%' }} min={0} readOnly={tipoSel === 'DOSIFICADO'} />
                    </Form.Item>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <Form.Item name="stock_min" label="Stock Mínimo" rules={[{ required: true }]}>
                      <InputNumber style={{ width: '100%' }} min={0} />
                    </Form.Item>
                    <Form.Item name="stock_max" label="Stock Máximo" rules={[{ required: true }]}>
                      <InputNumber style={{ width: '100%' }} min={0} />
                    </Form.Item>
                  </div>
                </>
              ),
            },
            ...(tipoSel === 'DOSIFICADO' && permRecetas.ver
              ? [
                  {
                    key: 'RECETA',
                    label: '🧪 Receta',
                    children: (
                      <Alert
                        type="info"
                        showIcon
                        message="La receta se define en Productos → Recetas café"
                        description={<>
                          Allí se digita la dosis de cada insumo por variante (café en grano, café soluble o sin café),
                          como la tabla de dosificación de la empresa. Cada máquina copia esa receta en sus botones y la puede ajustar.
                          <div style={{ marginTop: 8 }}><Link to="/productos/recetas-cafe">Ir a Recetas café</Link></div>
                        </>}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </ModalDrawer>
    </div>
  )
}

export default Productos
