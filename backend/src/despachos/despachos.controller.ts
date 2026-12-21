import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';
import { usuarioSesion } from '../inventory/inventory.controller';
import { DespachosService } from './despachos.service';
import { AnularDespachoDto, AnularLoteRevirtiendoDto, CreateDespachoDto, DevolucionDto, RegistroHistoricoDto } from './dto/despacho.dto';

@Controller()
@UseGuards(AuthGuard('jwt'))
export class DespachosController {
  constructor(private readonly srv: DespachosService) {}

  @Get('despachos/pendientes')
  @Permissions('despachos', 'ver')
  pendientes(@Req() req: any) { return this.srv.pendientes(usuarioSesion(req)); }

  @Get('despachos/para-manana')
  @Permissions('despachos', 'ver')
  paraManana(@Req() req: any) { return this.srv.paraManana(usuarioSesion(req)); }

  @Post('despachos/adelantar/:idVisita')
  @Permissions('despachos', 'crear')
  adelantar(@Param('idVisita') idVisita: string, @Req() req: any) { return this.srv.adelantar(+idVisita, usuarioSesion(req)); }

  @Get('despachos/pendientes-por-despachar')
  @Permissions('despachos', 'ver')
  pendientesPorDespachar() { return this.srv.pendientesPorDespachar(); }

  /** Solo Administrador / Engenitix (permiso de eliminar pedidos): pedido + despacho con fecha pasada. */
  @Post('despachos/registro-historico')
  @Permissions('despachos', 'crear')
  registroHistorico(@Body() dto: RegistroHistoricoDto, @Req() req: any) {
    if (!req.user?.permisos?.pedidosOperador?.eliminar) throw new ForbiddenException('Solo Administrador puede registrar pedidos con fecha pasada');
    return this.srv.registrarHistorico(dto, usuarioSesion(req));
  }

  @Post('despachos')
  @Permissions('despachos', 'crear')
  create(@Body() dto: CreateDespachoDto, @Req() req: any) { return this.srv.create(dto, usuarioSesion(req)); }

  @Get('despachos/tirilla/:lote')
  @Permissions('despachos', 'ver')
  tirilla(@Param('lote') lote: string) { return this.srv.tirilla(+lote); }

  @Get('despachos/lote/:lote')
  @Permissions('despachos', 'ver')
  detalle(@Param('lote') lote: string) { return this.srv.detalleLote(+lote); }

  @Post('despachos/lote/:lote/anular')
  @Permissions('despachos', 'eliminar')
  anularLote(@Param('lote') lote: string, @Body() dto: AnularDespachoDto, @Req() req: any) { return this.srv.anularLote(+lote, dto.motivo, usuarioSesion(req)); }

  @Post('despachos/lote/:lote/anular-revirtiendo-devoluciones')
  @Permissions('despachos', 'eliminar')
  anularLoteRevirtiendo(@Param('lote') lote: string, @Body() dto: AnularLoteRevirtiendoDto, @Req() req: any) {
    return this.srv.anularLoteRevirtiendoDevoluciones(+lote, dto.motivo, dto.idsDevoluciones, usuarioSesion(req));
  }

  @Get('despachos/exportar')
  @Permissions('despachos', 'ver')
  exportar(@Query() q: { fechaDesde?: string; fechaHasta?: string }, @Req() req: any) { return this.srv.exportar(q, usuarioSesion(req)); }

  @Get('despachos/historial')
  @Permissions('despachos', 'ver')
  historial(@Query() q: { skip?: string; take?: string; fechaDesde?: string; fechaHasta?: string; buscar?: string }) { return this.srv.historial(q); }

  @Post('despachos/:id/anular')
  @Permissions('despachos', 'eliminar')
  anular(@Param('id') id: string, @Body() dto: AnularDespachoDto, @Req() req: any) { return this.srv.anular(+id, dto.motivo, usuarioSesion(req)); }

  @Post('devoluciones')
  @Permissions('despachos', 'crear')
  devolver(@Body() dto: DevolucionDto, @Req() req: any) { return this.srv.devolver(dto, usuarioSesion(req)); }

  @Get('devoluciones')
  @Permissions('despachos', 'ver')
  devoluciones(@Query() q: { skip?: string; take?: string; fechaDesde?: string; fechaHasta?: string }) { return this.srv.devoluciones(q); }
}
