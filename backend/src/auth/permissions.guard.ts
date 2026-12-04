import { ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

export const PERMISSIONS_KEY = 'permissions';
/**
 * Permiso requerido por la ruta. Opcionalmente se aceptan permisos alternativos [módulo, acción]:
 * sirve para lecturas de apoyo (p. ej. la lista de productos que necesita la pantalla de Ingresos)
 * sin tener que dar acceso a todo el módulo de productos.
 */
export const Permissions = (modulo: string, accion: string, ...alternativas: [string, string][]) =>
  SetMetadata(PERMISSIONS_KEY, { modulo, accion, alternativas });

export interface JwtPayload {
  sub: number;
  email: string;
  idRol: number;
  permisos: Record<string, Record<string, boolean>>;
  /** Identificador de sesión (solo operadores): abrir otra sesión invalida la anterior. */
  sid?: string;
}

/**
 * Guard global. Las rutas sin @Permissions pasan a la autenticación de su controlador
 * (login, refresh y las que solo piden estar autenticado). Las que declaran
 * @Permissions(modulo, accion) exigen JWT válido y ese permiso, que JwtStrategy lee de
 * la base en cada petición: un cambio de rol aplica de inmediato.
 */
/**
 * ¿Concede el rol el permiso requerido (o alguno de sus alternativos)?
 * "ver" también se concede a quien puede crear, editar o eliminar en el módulo (igual que la pantalla).
 */
export function permisoConcedido(
  permisos: JwtPayload['permisos'] | undefined,
  required: { modulo: string; accion: string; alternativas?: [string, string][] },
): boolean {
  const tiene = (nombre: string, accion: string) => {
    const modulo = permisos?.[nombre];
    return !!modulo && (modulo[accion] === true || (accion === 'ver' && Object.values(modulo).some(v => v === true)));
  };
  return tiene(required.modulo, required.accion) || (required.alternativas ?? []).some(([m, a]) => tiene(m, a));
}

@Injectable()
export class PermissionsGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<{ modulo: string; accion: string; alternativas?: [string, string][] } | undefined>(
      PERMISSIONS_KEY, [context.getHandler(), context.getClass()],
    );
    if (!required) return true;
    await super.canActivate(context);
    const user = context.switchToHttp().getRequest().user as JwtPayload | undefined;
    const permitido = permisoConcedido(user?.permisos, required);
    if (!permitido) {
      throw new ForbiddenException(`No tiene permiso para ${required.accion} en ${required.modulo}`);
    }
    return true;
  }
}
