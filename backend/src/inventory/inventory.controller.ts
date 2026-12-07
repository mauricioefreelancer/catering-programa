import { Controller, Get, Post, Body, Param, Query, UseGuards, Req, UnauthorizedException } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { AjusteInventarioDto, AnularDto, CreateIngresoDto, QueryIngresoDto, QueryMovimientosDto } from './dto/inventory.dto';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';

/** Id del usuario de la sesión: lo que queda registrado como "quién" nunca viene del cuerpo de la petición. */
export function usuarioSesion(req: { user?: { sub?: number } }): number {
  const id = req.user?.sub;
  if (typeof id !== 'number') throw new UnauthorizedException();
  return id;
}

@Controller()
@UseGuards(AuthGuard('jwt'))
export class InventoryController {
  constructor(private readonly srv: InventoryService) {}

  @Get('ingresos-bodega') @Permissions('inventario', 'ver') findAll(@Query() q: QueryIngresoDto) { return this.srv.findAll(q); }
  @Get('ingresos-bodega/factura-existe') @Permissions('inventario', 'ver') facturaExiste(@Query('factura') factura: string) { return this.srv.facturaExiste(factura); }
  @Get('ingresos-bodega/:id') @Permissions('inventario', 'ver') findOne(@Param('id') id: string) { return this.srv.findOne(+id); }
  @Post('ingresos-bodega') @Permissions('inventario', 'crear')
  create(@Body() dto: CreateIngresoDto, @Req() req: any) { return this.srv.create(dto, usuarioSesion(req)); }
  @Post('ingresos-bodega/:id/anular') @Permissions('inventario', 'eliminar')
  anular(@Param('id') id: string, @Body() dto: AnularDto, @Req() req: any) { return this.srv.anular(+id, dto.motivo, usuarioSesion(req)); }

  /** Solo lectura de existencias: lo usa el módulo "Inventario" del perfil Bodega. */
  @Get('inventario/general') @Permissions('inventarioGeneral', 'ver', ['inventario', 'ver'])
  general(@Query() q: { skip?: string; take?: string }) { return this.srv.general(q); }

  @Post('inventario/ajustes') @Permissions('inventario', 'crear')
  ajustar(@Body() dto: AjusteInventarioDto, @Req() req: any) { return this.srv.ajustar(dto, usuarioSesion(req)); }
  @Get('inventario/movimientos') @Permissions('inventario', 'ver') movimientos(@Query() q: QueryMovimientosDto) { return this.srv.movimientos(q); }
  @Get('inventario/cuadre') @Permissions('inventario', 'ver') cuadre() { return this.srv.cuadre(); }
}
