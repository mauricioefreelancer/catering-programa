import { useMemo, useState } from 'react'
import { Alert, Button, Checkbox, Divider, Input, InputNumber, Modal, Select, Typography, message } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import * as XLSX from 'xlsx'
import {
  COLUMNAS_OPCIONALES_MAQ, ahoraBogota, construirLibroMaquinas, filtrarMaquinas, filtrosMaquinasBase, nombreArchivoMaquinas,
  type FiltrosMaquinas, type MaquinaInventario,
} from '../../utils/inventarioMaquinas'

interface Props { maquinas: MaquinaInventario[] }

const unicos = (xs: (string | undefined | null)[]) => [...new Set(xs.map((x) => (x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))

export default function DescargarInventarioMaquinas({ maquinas }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [filtros, setFiltros] = useState<FiltrosMaquinas>(filtrosMaquinasBase())
  const [columnas, setColumnas] = useState<string[]>(COLUMNAS_OPCIONALES_MAQ.map((c) => c.clave))
  const [conDetalle, setConDetalle] = useState(true)
  const [generando, setGenerando] = useState(false)

  const set = (c: Partial<FiltrosMaquinas>) => setFiltros((f) => ({ ...f, ...c }))
  const seleccion = useMemo(() => filtrarMaquinas(maquinas, filtros), [maquinas, filtros])

  const opciones = useMemo(() => {
    const clientes = new Map<number, string>(); const operadores = new Map<number, string>()
    maquinas.forEach((m) => {
      if (m.clienteId) clientes.set(Number(m.clienteId), m.clienteNombre || `Cliente ${m.clienteId}`)
      if (m.operadorId) operadores.set(Number(m.operadorId), m.operadorNombre || `Operador ${m.operadorId}`)
    })
    const ord = (mp: Map<number, string>) => [...mp].sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([value, label]) => ({ value, label }))
    return { clientes, operadores, listaClientes: ord(clientes), listaOperadores: [{ value: -1, label: 'Sin operador' }, ...ord(operadores)], marcas: unicos(maquinas.map((m) => m.marca)), zonas: unicos(maquinas.map((m) => m.zona)) }
  }, [maquinas])

  const descargar = () => {
    if (!seleccion.length) { message.warning('No hay máquinas con estos filtros'); return }
    setGenerando(true)
    try {
      const generado = ahoraBogota()
      const libro = construirLibroMaquinas({
        maquinas: seleccion, filtros, columnas, conDetalle, generado,
        ctx: { nombreCliente: (id) => opciones.clientes.get(id) || String(id), nombreOperador: (id) => opciones.operadores.get(id) || String(id) },
      })
      XLSX.writeFile(libro, nombreArchivoMaquinas(generado))
      message.success(`Inventario descargado: ${seleccion.length} máquina(s)`)
      setAbierto(false)
    } catch (e: any) {
      message.error('No se pudo generar el archivo: ' + (e?.message || e))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <>
      <Button icon={<DownloadOutlined />} onClick={() => { setFiltros(filtrosMaquinasBase()); setAbierto(true) }}>Descargar inventario Máquinas</Button>
      <Modal
        open={abierto} title="Descargar inventario de máquinas" onCancel={() => setAbierto(false)} width={760}
        okText="Descargar Excel" cancelText="Cancelar"
        okButtonProps={{ icon: <DownloadOutlined />, disabled: !seleccion.length, loading: generando }} onOk={descargar}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Un solo Excel con Resumen, el listado de máquinas y, si lo desea, el detalle de espirales, tolvas y botones. Sin filtros descarga todas las máquinas (no depende del buscador de la pantalla).
        </Typography.Paragraph>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <Typography.Text>Serial</Typography.Text>
            <Input allowClear value={filtros.texto} onChange={(e) => set({ texto: e.target.value })} placeholder="Contiene…" />
          </div>
          <div>
            <Typography.Text>Marca</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todas" value={filtros.marcas} onChange={(v) => set({ marcas: v })}
              options={opciones.marcas.map((m) => ({ value: m, label: m }))} />
          </div>
          <div>
            <Typography.Text>Tipo</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.tipos} onChange={(v) => set({ tipos: v })}
              options={[{ value: 'SNACK', label: 'Snacks' }, { value: 'CAFE', label: 'Café' }]} />
          </div>
          <div>
            <Typography.Text>Estado</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.estados} onChange={(v) => set({ estados: v })}
              options={[{ value: 'OPERANDO', label: 'Operando' }, { value: 'MANTENIMIENTO', label: 'Mantenimiento' }, { value: 'FUERA_SERVICIO', label: 'Fuera de servicio' }]} />
          </div>
          <div>
            <Typography.Text>Cliente</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.clientes} onChange={(v) => set({ clientes: v })}
              optionFilterProp="label" options={opciones.listaClientes} />
          </div>
          <div>
            <Typography.Text>Operador</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todos" value={filtros.operadores} onChange={(v) => set({ operadores: v })}
              optionFilterProp="label" options={opciones.listaOperadores} />
          </div>
          <div>
            <Typography.Text>Zona</Typography.Text>
            <Select mode="multiple" allowClear style={{ width: '100%' }} placeholder="Todas" value={filtros.zonas} onChange={(v) => set({ zonas: v })}
              options={opciones.zonas.map((z) => ({ value: z, label: z }))} />
          </div>
          <div>
            <Typography.Text>Base ($)</Typography.Text>
            <div style={{ display: 'flex', gap: 8 }}>
              <InputNumber style={{ width: '100%' }} min={0} placeholder="Desde" disabled={filtros.soloBaseCero} value={filtros.baseMin}
                onChange={(v) => set({ baseMin: v == null ? null : Number(v) })} />
              <InputNumber style={{ width: '100%' }} min={0} placeholder="Hasta" disabled={filtros.soloBaseCero} value={filtros.baseMax}
                onChange={(v) => set({ baseMax: v == null ? null : Number(v) })} />
            </div>
            <Checkbox checked={filtros.soloBaseCero} onChange={(e) => set({ soloBaseCero: e.target.checked, baseMin: null, baseMax: null })}>Solo base en $0</Checkbox>
          </div>
        </div>

        <Divider style={{ margin: '16px 0 10px' }} />
        <Typography.Text strong>Columnas del listado</Typography.Text>
        <div style={{ margin: '6px 0' }}>
          <Checkbox.Group value={columnas} onChange={(v) => setColumnas(v as string[])}
            options={COLUMNAS_OPCIONALES_MAQ.map((c) => ({ value: c.clave, label: c.titulo }))} />
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>El serial siempre va.</Typography.Text>

        <div style={{ marginTop: 12 }}>
          <Checkbox checked={conDetalle} onChange={(e) => setConDetalle(e.target.checked)}>
            Incluir hojas "Espirales y tolvas" y "Botones café" (producto, capacidad, cantidad, precio de cada posición)
          </Checkbox>
        </div>

        <Alert style={{ marginTop: 16 }} type={seleccion.length ? 'info' : 'warning'} showIcon
          message={seleccion.length ? `Se exportarán ${seleccion.length} de ${maquinas.length} máquinas` : 'Ninguna máquina cumple estos filtros'} />
      </Modal>
    </>
  )
}
