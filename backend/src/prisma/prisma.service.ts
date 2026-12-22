import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Pool de conexiones a la base: por defecto Prisma abre solo 9 y espera 10 s, y en horas pico (envío de pedidos
 * y despachos al tiempo) se agotaba. Se amplía a 20 conexiones y 30 s de espera, sin pisar lo que ya traiga la URL.
 * Se puede ajustar con DB_POOL_LIMIT y DB_POOL_TIMEOUT (segundos).
 */
export function urlConPool(url?: string): string | undefined {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', process.env.DB_POOL_LIMIT || '20');
    if (!u.searchParams.has('pool_timeout')) u.searchParams.set('pool_timeout', process.env.DB_POOL_TIMEOUT || '30');
    return u.toString();
  } catch {
    return url;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    super({
      errorFormat: 'minimal',
      log: ['warn','error'],
      datasources: { db: { url: urlConPool(process.env.DATABASE_URL) } },
    });
  }

  async onModuleInit() {
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        const t = setTimeout(() => {
          clearTimeout(t);
          reject(new Error('Prisma $connect timeout (>10s) - skipping, will lazy connect on 1st query'));
        }, 10000);
      });
      await Promise.race([ this.$connect(), timeoutPromise ]);
      console.log('[Prisma] onModuleInit: Conexion exitosa (lazy-race 10s) ✅');
    } catch (err) {
      console.warn('[Prisma] onModuleInit: No se conecto en 10s o error. Se conectara en la primera consulta. Detalle:', err instanceof Error ? err.message : String(err));
    }
  }

  async setCurrentUser(userId: number | null, ip?: string | null) {
    const uid = userId ? String(userId) : '';
    const ipStr = ip || '';
    await this.$executeRawUnsafe(`SELECT set_config('app.current_user_id', '${uid}', TRUE)`);
    if (ipStr) {
      await this.$executeRawUnsafe(`SELECT set_config('app.client_ip', '${ipStr}', TRUE)`);
    }
  }
}
