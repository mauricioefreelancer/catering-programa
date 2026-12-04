import axios from 'axios'

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'

const api = axios.create({
  baseURL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token')
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  (error) => Promise.reject(error)
)

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token')
      localStorage.removeItem('auth')
      // Se guarda el motivo (p. ej. "se abrió otra sesión") para mostrarlo en la pantalla de ingreso.
      const motivo = error.response?.data?.message
      if (typeof motivo === 'string' && /otro equipo|otra sesi/i.test(motivo)) sessionStorage.setItem('motivoCierreSesion', motivo)
      // El operador vuelve a su propia pantalla de ingreso.
      const destino = window.location.pathname.startsWith('/mobile') ? '/operador' : '/login'
      if (window.location.pathname !== destino) {
        window.location.href = destino
      }
    }
    return Promise.reject(error)
  }
)

export default api
