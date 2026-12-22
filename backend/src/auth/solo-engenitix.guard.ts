import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Solo el perfil Engenitix: para acciones que no se pueden deshacer, como eliminar proveedores, operadores o máquinas. */
@Injectable()
export class SoloEngenitixGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const id = ctx.switchToHttp().getRequest()?.user?.sub;
    const u = typeof id === 'number'
      ? await this.prisma.usuariosSistema.findUnique({ where: { idUsuario: id }, select: { rol: { select: { nombreRol: true } } } })
      : null;
    if (String(u?.rol?.nombreRol ?? '').trim().toLowerCase() !== 'engenitix') {
      throw new ForbiddenException('Solo el usuario Engenitix puede eliminar. Para sacar algo de uso, desactívelo.');
    }
    return true;
  }
}
