/**
 * Caché breve (en memoria) del usuario con su rol para validar la sesión en cada petición.
 * Evita una consulta a la base por petición (y por tanto agotar el pool de conexiones en horas pico).
 * Cualquier cambio de usuarios, roles o inicio de sesión limpia la caché; además vence a los pocos segundos.
 */
const TTL_MS = Number(process.env.SESSION_CACHE_TTL_MS ?? 5000);

const cache = new Map<number, { vence: number; valor: Promise<any> }>();

export function usuarioEnCache<T>(idUsuario: number, cargar: () => Promise<T | null>): Promise<T | null> {
  if (TTL_MS <= 0) return cargar();
  const ahora = Date.now();
  const hit = cache.get(idUsuario);
  if (hit && hit.vence > ahora) return hit.valor as Promise<T | null>;
  const valor = cargar().then(
    (u) => { if (!u) cache.delete(idUsuario); return u },
    (e) => { cache.delete(idUsuario); throw e },
  );
  cache.set(idUsuario, { vence: ahora + TTL_MS, valor });
  if (cache.size > 500) for (const [k, v] of cache) if (v.vence <= ahora) cache.delete(k);
  return valor;
}

/** Descarta lo guardado: se llama cuando cambian usuarios, roles o sesiones. */
export function limpiarCacheSesiones() { cache.clear(); }
