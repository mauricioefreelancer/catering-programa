import { useMemo, useState } from 'react'
import { Alert, Button, Checkbox, Divider, Input, InputNumber, Modal, Select, Typography, message } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import * as XLSX from 'xlsx'
import {
  COLUMNAS_OPCIONALES_PRECIOS, OPCIONES_MARGEN, ahoraBogota, construirLibroPrecios, filtrarPrecios, filtrosPreciosBase, nombreArchivoPrecios,
  type FiltrosPrecios, type PrecioInventario,
} from '../../utils/inventarioPrecios'

interface Props { precios: PrecioInventario[] }

export default function DescargarInventarioPrecios({ precios }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [filtros, setFiltros] = useState<FiltrosPrecios>(filtrosPreciosBase())
  const [columnas, setColumnas] = useState<string[]>(COLUMNAS_OPCIONALES_PRECIOS.map((c) => c.clave))
  const [conMatriz, setConMatriz] = useState(true)
  const [generando, setGenerando] = useState(false)

  const set = (c: Partial<FiltrosPrecios>) => setFiltros((f) => ({ ...f, ...c }))
  const seleccion = useMemo(() => filtrarPrecios(precios, filtros), [precios, filtros])

  const opciones = useMemo(() => {
    const clientes = new Map<number, string>(); const productos = new Map<number, string>()
    precios.forEach((p) => { clientes.set(p.clienteId, p.clienteNombre); productos.set(p.productoId, p.productoNombre) })
    const ord = (m: Map<number, string>) => [...m].sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([value, label]) => ({ value, label }))
    const proveedores = [...new Set(precios.map((p) => p.proveedor || '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
    return { clientes, productos, listaClientes: ord(clientes), listaProductos: ord(productos), proveedores }
  }, [precios])

  const descargar = () => {
    if (!seleccion.length) { message.warning('No hay precios con estos filtros'); return }
    setGenerando(true)
    try {
      const generado = ahoraBogota()
      const libro = construirLibroPrecios({
        precios: seleccion, filtros, columnas, conMatriz, generado,
        ctx: { nombreCliente: (id) => opciones.clientes.get(id) || String(id), nombreProducto: (id) => opciones.productos.get(id) || String(id) },
      })
      XLSX.writeFile(libro, nombreArchivoPrecios(generado))
      message.success(`Inventario descargado: ${seleccion.length} precio(s)`)
      setAbierto(false)
    } catch (e: any) {
      message.error('No se pudo generar el archivo: ' + (e?.message || e))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <>
      <Button icon={<DownloadOutlined />} onClick={() => { setFiltros(filtrosPreciosBase()); setAbierto(true) }}>Descargar inventario de precios</Button>
      <Modal
        open={abierto} title="Descargar inventario de precios" onCancel={() => setAbierto(false)} width={760}
        okText="Descargar Excel" cancelText="Cancelar"
        okButtonProps={{ icon: <DownloadOutlined />, disabled: !seleccion.length, loading: generando }} onOk={descargar}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Un solo Excel con Resumen, el listado de precios por cliente y, si lo desea, una matriz de productos por cliente. Precios y costos sin IVA. Sin filtros descarga todos los precios (no depende de los filtros de la pantalla).
        </Typography.Paragraph>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <Typography.Text>Cliente</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.clientes} onChange={(v) => set({ clientes: v })}
              optionFilterProp="label" options={opciones.listaClientes} />
          </div>
          <div>
            <Typography.Text>Producto</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.productos} onChange={(v) => set({ productos: v })}
              optionFilterProp="label" options={opciones.listaProductos} />
          </div>
          <div>
            <Typography.Text>Tipo de producto</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.tipos} onChange={(v) => set({ tipos: v })}
              options={[{ value: 'ESTANDAR', label: 'Snacks' }, { value: 'DOSIFICADO', label: 'Terminados café' }]} />
          </div>
          <div>
            <Typography.Text>Proveedor</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.proveedores} onChange={(v) => set({ proveedores: v })}
              options={opciones.proveedores.map((p) => ({ value: p, label: p }))} />
          </div>
          <div>
            <Typography.Text>Estado del margen</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.estadosMargen} onChange={(v) => set({ estadosMargen: v })}
              options={OPCIONES_MARGEN} />
          </div>
          <div>
            <Typography.Text>Precio de venta ($)</Typography.Text>
            <div style={{ display: 'flex', gap: 8 }}>
              <InputNumber style={{ width: '100%' }} min={0} placeholder="Desde" value={filtros.precioMin} onChange={(v) => set({ precioMin: v == null ? null : Number(v) })} />
              <InputNumber style={{ width: '100%' }} min={0} placeholder="Hasta" value={filtros.precioMax} onChange={(v) => set({ precioMax: v == null ? null : Number(v) })} />
            </div>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <Typography.Text>Buscar por cliente, producto, NIT o código</Typography.Text>
          <Input allowClear value={filtros.texto} onChange={(e) => set({ texto: e.target.value })} placeholder="Opcional" />
        </div>

        <Divider style={{ margin: '16px 0 10px' }} />
        <Typography.Text strong>Columnas del listado</Typography.Text>
        <div style={{ margin: '6px 0' }}>
          <Checkbox.Group value={columnas} onChange={(v) => setColumnas(v as string[])}
            options={COLUMNAS_OPCIONALES_PRECIOS.map((c) => ({ value: c.clave, label: c.titulo }))} />
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>Cliente, producto y precio de venta siempre van.</Typography.Text>

        <div style={{ marginTop: 12 }}>
          <Checkbox checked={conMatriz} onChange={(e) => setConMatriz(e.target.checked)}>
            Incluir hoja "Matriz cliente x producto" (una fila por producto y una columna por cliente, vacío si el cliente no lo maneja)
          </Checkbox>
        </div>

        <Alert style={{ marginTop: 16 }} type={seleccion.length ? 'info' : 'warning'} showIcon
          message={seleccion.length ? `Se exportarán ${seleccion.length} de ${precios.length} precios` : 'Ningún precio cumple estos filtros'} />
      </Modal>
    </>
  )
}
