import { useState } from 'react'
import { Button, Popconfirm, message } from 'antd'
import { CheckCircleOutlined, StopOutlined } from '@ant-design/icons'
import { apiService } from '../api/services/api'

interface Props {
  /** Ruta del recurso, por ejemplo "/clientes". */
  ruta: string
  id: number
  activo: boolean
  /** "el cliente", "la máquina"… para armar la pregunta. */
  articulo: string
  nombre: string
  /** Qué implica desactivarlo (se muestra en la confirmación). */
  efectoDesactivar?: string
  onCambiado: (activo: boolean) => void
}

/** Botón «Activar» / «Desactivar» con confirmación, para el estado de clientes, proveedores, operadores y máquinas. */
export default function CambiarEstado({ ruta, id, activo, articulo, nombre, efectoDesactivar, onCambiado }: Props) {
  const [cargando, setCargando] = useState(false)
  const accion = activo ? 'desactivar' : 'activar'
  const confirmar = async () => {
    setCargando(true)
    try {
      await apiService.patch(`${ruta}/${id}`, { estado: !activo })
      message.success(`Se ${activo ? 'desactivó' : 'activó'} ${articulo} ${nombre}`)
      onCambiado(!activo)
    } catch (e: any) {
      const m = e?.response?.data?.message || e?.message || `No se pudo ${accion}`
      message.error(Array.isArray(m) ? m.join(', ') : String(m))
    } finally {
      setCargando(false)
    }
  }
  return (
    <Popconfirm
      title={`¿Desea ${accion} ${articulo} ${nombre}?`}
      description={activo ? efectoDesactivar : 'Volverá a quedar activo.'}
      okText={activo ? 'Sí, desactivar' : 'Sí, activar'}
      cancelText="Cancelar"
      okButtonProps={{ danger: activo, loading: cargando }}
      onConfirm={confirmar}
    >
      <Button type="link" danger={activo} loading={cargando} icon={activo ? <StopOutlined /> : <CheckCircleOutlined />}>
        {activo ? 'Desactivar' : 'Activar'}
      </Button>
    </Popconfirm>
  )
}
