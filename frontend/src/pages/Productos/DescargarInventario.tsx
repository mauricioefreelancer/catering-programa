import { useMemo, useState } from 'react'
import { Alert, Button, Checkbox, Divider, InputNumber, Input, Modal, Radio, Select, Space, Typography, message } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import * as XLSX from 'xlsx'
import { get } from '../../api/services/api'
import { CATEGORIAS_INSUMO } from '../../constants/productos'
import {
  COLUMNAS_OPCIONALES, GRUPOS, ahoraBogota, construirLibro, filtrarProductos, nombreArchivo,
  type EstadoActivo, type EstadoStock, type FiltrosInventario, type GrupoInventario,
  type ProductoInventario, type RecetaEstandarFila,
} from '../../utils/inventarioProductos'

const ETIQUETA_VARIANTE: Record<string, string> = { GRANO: 'Grano', SOLUBLE: 'Soluble', SIN_CAFE: 'Sin café' }

interface Props {
  productos: ProductoInventario[]
  proveedores: { id: number; nombre: string }[]
  textoInicial?: string
  /** Quien tiene permiso de Recetas café puede incluir la hoja de recetas estándar. */
  puedeVerRecetas: boolean
}

const filtrosBase = (texto: string): FiltrosInventario => ({
  grupos: ['SNACKS', 'INSUMOS', 'TERMINADOS'], proveedores: [], categorias: [], estadoStock: 'TODOS',
  estadoActivo: 'TODOS', costoMin: null, costoMax: null, texto,
})

export default function DescargarInventario({ productos, proveedores, textoInicial = '', puedeVerRecetas }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [filtros, setFiltros] = useState<FiltrosInventario>(filtrosBase(textoInicial))
  const [columnas, setColumnas] = useState<string[]>(COLUMNAS_OPCIONALES.map((c) => c.clave))
  const [conRecetas, setConRecetas] = useState(true)
  const [generando, setGenerando] = useState(false)

  const nombreProveedor = (id?: number | null) => proveedores.find((p) => Number(p.id) === Number(id))?.nombre || ''
  const ctx = useMemo(() => ({
    proveedor: nombreProveedor,
    categoria: (c?: string | null) => CATEGORIAS_INSUMO.find((o) => o.value === (c || '').toUpperCase())?.label.replace(/^\S+\s/, '') || c || '',
    nombresProveedores: (ids: number[]) => ids.map((i) => (i === -1 ? 'Sin proveedor' : nombreProveedor(i))).join(', '),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [proveedores])

  const seleccion = useMemo(() => filtrarProductos(productos, filtros), [productos, filtros])
  const porGrupo = (g: GrupoInventario) => seleccion.filter((p) => (g === 'SNACKS' ? p.tipo === 'ESTANDAR' : g === 'INSUMOS' ? p.tipo === 'MATERIA_PRIMA' : p.tipo === 'DOSIFICADO')).length
  const set = (c: Partial<FiltrosInventario>) => setFiltros((f) => ({ ...f, ...c }))

  const abrir = () => { setFiltros(filtrosBase(textoInicial)); setAbierto(true) }

  const cargarRecetas = async (terminados: ProductoInventario[]): Promise<RecetaEstandarFila[]> => {
    const [cat, est] = await Promise.all([
      get<{ categorias: { clave: string; nombre: string; unidad: string }[] }>('/recetas-cafe/categorias'),
      get<{ idProducto: number; nombreProducto: string; recetas: Record<string, Record<string, number>> }[]>('/recetas-cafe/estandar'),
    ])
    const ids = new Set(terminados.map((p) => p.id))
    const filas: RecetaEstandarFila[] = []
    for (const p of est.filter((x) => ids.has(x.idProducto))) {
      for (const [variante, lineas] of Object.entries(p.recetas ?? {})) {
        for (const [categoria, dosis] of Object.entries(lineas)) {
          const info = cat.categorias.find((c) => c.clave === categoria)
          filas.push({ producto: p.nombreProducto, variante: ETIQUETA_VARIANTE[variante] ?? variante, categoria: info?.nombre ?? categoria, dosis: Number(dosis), unidad: info?.unidad ?? '' })
        }
      }
    }
    return filas
  }

  const descargar = async () => {
    if (!seleccion.length) { message.warning('No hay productos con estos filtros'); return }
    setGenerando(true)
    try {
      const incluirRecetas = puedeVerRecetas && conRecetas && filtros.grupos.includes('TERMINADOS')
      let recetas: RecetaEstandarFila[] | null = null
      if (incluirRecetas) {
        try { recetas = await cargarRecetas(seleccion.filter((p) => p.tipo === 'DOSIFICADO')) }
        catch { message.warning('No se pudieron cargar las recetas; el archivo se genera sin esa hoja') }
      }
      const generado = ahoraBogota()
      const libro = construirLibro({ productos: seleccion, filtros, columnas, ctx, recetas, generado })
      XLSX.writeFile(libro, nombreArchivo(generado))
      message.success(`Inventario descargado: ${seleccion.length} producto(s)`)
      setAbierto(false)
    } catch (e: any) {
      message.error('No se pudo generar el archivo: ' + (e?.message || e))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <>
      <Button icon={<DownloadOutlined />} onClick={abrir}>Descargar inventario</Button>
      <Modal
        open={abierto}
        title="Descargar inventario de productos"
        onCancel={() => setAbierto(false)}
        width={720}
        okText="Descargar Excel"
        cancelText="Cancelar"
        okButtonProps={{ icon: <DownloadOutlined />, disabled: !seleccion.length, loading: generando }}
        onOk={descargar}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Un solo Excel con una hoja por grupo (Snacks, Insumos y Terminados café) y un Resumen. Sin filtros descarga todo el panel de productos.
        </Typography.Paragraph>

        <Typography.Text strong>Qué incluir</Typography.Text>
        <div style={{ margin: '6px 0 12px' }}>
          <Checkbox.Group
            value={filtros.grupos}
            onChange={(v) => set({ grupos: v as GrupoInventario[] })}
            options={GRUPOS.map((g) => ({ value: g.clave, label: `${g.titulo} (${porGrupo(g.clave)})` }))}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <Typography.Text>Proveedor</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.proveedores}
              onChange={(v) => set({ proveedores: v })} optionFilterProp="label"
              options={[{ value: -1, label: 'Sin proveedor' }, ...proveedores.map((p) => ({ value: Number(p.id), label: p.nombre }))]} />
          </div>
          <div>
            <Typography.Text>Categoría de insumo</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todas" value={filtros.categorias}
              onChange={(v) => set({ categorias: v })} options={CATEGORIAS_INSUMO.map((c) => ({ value: c.value, label: c.label }))} />
          </div>
          <div>
            <Typography.Text>Estado del stock</Typography.Text>
            <Select style={{ width: '100%' }} value={filtros.estadoStock} onChange={(v: EstadoStock) => set({ estadoStock: v })}
              options={[{ value: 'TODOS', label: 'Todos' }, { value: 'OK', label: 'OK' }, { value: 'BAJO_MINIMO', label: 'Bajo mínimo' }, { value: 'SIN_STOCK', label: 'Sin stock' }]} />
          </div>
          <div>
            <Typography.Text>Productos activos</Typography.Text>
            <Select style={{ width: '100%' }} value={filtros.estadoActivo} onChange={(v: EstadoActivo) => set({ estadoActivo: v })}
              options={[{ value: 'TODOS', label: 'Todos' }, { value: 'ACTIVOS', label: 'Solo activos' }, { value: 'INACTIVOS', label: 'Solo inactivos' }]} />
          </div>
          <div>
            <Typography.Text>Costo total + IVA desde</Typography.Text>
            <InputNumber style={{ width: '100%' }} min={0} value={filtros.costoMin ?? null} onChange={(v) => set({ costoMin: v == null ? null : Number(v) })} />
          </div>
          <div>
            <Typography.Text>Costo total + IVA hasta</Typography.Text>
            <InputNumber style={{ width: '100%' }} min={0} value={filtros.costoMax ?? null} onChange={(v) => set({ costoMax: v == null ? null : Number(v) })} />
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <Typography.Text>Buscar por nombre o código</Typography.Text>
          <Input allowClear value={filtros.texto} onChange={(e) => set({ texto: e.target.value })} placeholder="Opcional" />
        </div>

        <Divider style={{ margin: '16px 0 10px' }} />
        <Typography.Text strong>Columnas</Typography.Text>
        <div style={{ margin: '6px 0' }}>
          <Checkbox.Group value={columnas} onChange={(v) => setColumnas(v as string[])}
            options={COLUMNAS_OPCIONALES.map((c) => ({ value: c.clave, label: c.titulo.replace(/ \(.*\)$/, '') }))} />
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>El nombre siempre va. Cada hoja solo muestra las columnas que le aplican.</Typography.Text>

        {puedeVerRecetas && (
          <div style={{ marginTop: 12 }}>
            <Checkbox checked={conRecetas} onChange={(e) => setConRecetas(e.target.checked)}>
              Incluir hoja "Recetas estándar" de los terminados de café
            </Checkbox>
          </div>
        )}

        <Alert style={{ marginTop: 16 }} type={seleccion.length ? 'info' : 'warning'} showIcon
          message={seleccion.length ? `Se exportarán ${seleccion.length} de ${productos.length} productos` : 'Ningún producto cumple estos filtros'} />
        <Space />
      </Modal>
    </>
  )
}
