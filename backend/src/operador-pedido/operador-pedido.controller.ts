import { Controller, Get, Post, Query, Body, Param, UseGuards, Req, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { OperadorPedidoService } from './operador-pedido.service';
import { AnularVisitaDto, CreatePedidoOperadorDto } from './dto/operador-pedido.dto';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';

@Controller('pedidos-operador')
@UseGuards(AuthGuard('jwt'))
export class OperadorPedidoController {
  constructor(private readonly srv: OperadorPedidoService) {}

  @Get()
  @Permissions('pedidosOperador', 'ver')
  findAll(
    @Query('idOperador') idOperador?: string,
    @Query('idMaquina') idMaquina?: string,
    @Query('estado') estado?: string,
    @Query('fechaDesde') fechaDesde?: string,
    @Query('fechaHasta') fechaHasta?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
  ) {
    return this.srv.findAll({
      idOperador: idOperador ? Number(idOperador) : undefined,
      idMaquina: idMaquina ? Number(idMaquina) : undefined,
      estado, fechaDesde, fechaHasta, skip, take,
    });
  }

  /** Solo administradores (permiso de eliminar en pedidos): hoy Engenitix y el rol Administrador. */
  /** Despachos → "Eliminar pedido": anula el pedido completo o, si ya salió parte, solo lo que sigue pendiente. */
  @Post('visitas/:id/eliminar-pendiente')
  @Permissions('pedidosOperador', 'eliminar')
  eliminarPendiente(@Param('id') id: string, @Body() dto: AnularVisitaDto, @Req() req: Request) {
    return this.srv.eliminarPedidoPendiente(+id, dto.motivo, this.userId(req) ?? (() => { throw new UnauthorizedException(); })());
  }

  /** Despachos de snacks que el operador aún no confirma como cargados. */
  @Get('por-recibir')
  @Permissions('pedidosOperador', 'ver')
  porRecibir(@Req() req: Request) { return this.srv.porRecibir(this.userId(req)); }

  /** El operador confirma que ya cargó la máquina (Administrador / Engenitix pueden hacerlo por cualquiera). */
  @Post('visitas/:id/recibido')
  @Permissions('pedidosOperador', 'crear')
  recibido(@Param('id') id: string, @Req() req: Request) {
    const uid = this.userId(req) ?? (() => { throw new UnauthorizedException(); })();
    const permisos = (req as any).user?.permisos?.pedidosOperador;
    return this.srv.confirmarRecibido(+id, uid, !!permisos?.eliminar);
  }

  @Post('visitas/:id/anular')
  @Permissions('pedidosOperador', 'eliminar')
  anularVisita(@Param('id') id: string, @Body() dto: AnularVisitaDto, @Req() req: Request) {
    return this.srv.anularVisita(+id, dto.motivo, this.userId(req) ?? (() => { throw new UnauthorizedException(); })());
  }

  @Post()
  @Permissions('pedidosOperador', 'crear')
  create(@Body() dto: CreatePedidoOperadorDto, @Req() req: Request) {
    return this.srv.create(dto, this.userId(req));
  }

  private userId(req: Request): number | null {
    const u = (req as any).user as any;
    return u && typeof u.sub === 'number' ? u.sub : null;
  }
}
