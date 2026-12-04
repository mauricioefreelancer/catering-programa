import api from '../axios'

export const get = async <T = any>(url: string, params?: any): Promise<T> => {
  const res = await api.get<T>(url, { params })
  return res.data
}

export const post = async <T = any>(url: string, data?: any): Promise<T> => {
  const res = await api.post<T>(url, data)
  return res.data
}

export const patch = async <T = any>(url: string, data?: any): Promise<T> => {
  const res = await api.patch<T>(url, data)
  return res.data
}

export const put = async <T = any>(url: string, data?: any): Promise<T> => {
  const res = await api.put<T>(url, data)
  return res.data
}

export const remove = async <T = any>(url: string): Promise<T> => {
  const res = await api.delete<T>(url)
  return res.data
}

/**
 * Trae TODAS las filas de un listado paginado (el servidor responde {data,total}): pide páginas de
 * `pagina` filas hasta completar el total, así ninguna pantalla se queda con una lista cortada.
 * Devuelve { data, total } para que el código que ya leía `res.data` siga igual.
 */
export const getAll = async <T = any>(url: string, params: Record<string, any> = {}, pagina = 1000): Promise<{ data: T[]; total: number }> => {
  const filas: T[] = []
  let total = Infinity
  for (let skip = 0; skip < total && skip < 1_000_000; skip += pagina) {
    const res: any = await get(url, { ...params, skip, take: pagina })
    if (Array.isArray(res)) return { data: res as T[], total: res.length } // endpoint sin paginar
    const lote: T[] = res?.data ?? []
    filas.push(...lote)
    total = Number(res?.total ?? filas.length)
    if (lote.length < pagina) break
  }
  return { data: filas, total: Number.isFinite(total) ? total : filas.length }
}

export const apiService = { get, post, patch, put, remove, getAll }
