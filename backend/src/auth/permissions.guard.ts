import { ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

export const PERMISSIONS_KEY = 'permissions';
export const Permissions = (modulo: string, accion: string) =>
  SetMetadata(PERMISSIONS_KEY, { modulo, accion });

export interface JwtPayload {
  sub: number;
  email: string;
  idRol: number;
  permisos: Record<string, Record<string, boolean>>;
}

/**
 * Guard global. Las rutas sin @Permissions pasan a la autenticación de su controlador
 * (login, refresh y las que solo piden estar autenticado). Las que declaran
 * @Permissions(modulo, accion) exigen JWT válido y ese permiso, que JwtStrategy lee de
 * la base en cada petición: un cambio de rol aplica de inmediato.
 */
@Injectable()
export class PermissionsGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<{ modulo: string; accion: string } | undefined>(
      PERMISSIONS_KEY, [context.getHandler(), context.getClass()],
    );
    if (!required) return true;
    await super.canActivate(context);
    const user = context.switchToHttp().getRequest().user as JwtPayload | undefined;
    const modulo = user?.permisos?.[required.modulo];
    // "ver" también se concede a quien puede crear, editar o eliminar en el módulo (igual que la pantalla).
    const permitido = !!modulo && (modulo[required.accion] === true ||
      (required.accion === 'ver' && Object.values(modulo).some(v => v === true)));
    if (!permitido) {
      throw new ForbiddenException(`No tiene permiso para ${required.accion} en ${required.modulo}`);
    }
    return true;
  }
}
