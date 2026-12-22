import { useAuth } from './useAuth'

/** El perfil Engenitix es el único que ve los botones de eliminar (lo que se elimina no se puede deshacer). */
export const useEsEngenitix = () => {
  const { usuario } = useAuth()
  const rol = String(usuario?.rol ?? usuario?.rolNombre ?? usuario?.perfil ?? '').trim().toLowerCase()
  return rol === 'engenitix'
}
