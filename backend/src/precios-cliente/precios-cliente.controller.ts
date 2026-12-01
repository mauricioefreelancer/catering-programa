import { Controller, Get, Post, Body, Patch, Param, Delete, Query, UseGuards } from '@nestjs/common';
import { PreciosClienteService } from './precios-cliente.service';
import { CreatePrecioClienteDto, UpdatePrecioClienteDto, AumentoIpcDto, QueryPrecioDto } from './dto/precios-cliente.dto';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';

@Controller('precios-cliente')
@UseGuards(AuthGuard('jwt'))
export class PreciosClienteController {
  constructor(private readonly srv: PreciosClienteService) {}

  @Get() @Permissions('precios', 'ver') findAll(@Query() q: QueryPrecioDto) { return this.srv.findAll(q); }
  @Get('alertas-margen') @Permissions('precios', 'ver') alertas() { return this.srv.alertasMargen(); }
  @Get(':id') @Permissions('precios', 'ver') findOne(@Param('id') id: string) { return this.srv.findOne(+id); }
  @Post() @Permissions('precios', 'crear') create(@Body() dto: CreatePrecioClienteDto) { return this.srv.create(dto); }
  @Patch('bulk') @Permissions('precios', 'editar') bulkUpdate(@Body() body: any) { return this.srv.bulkUpdate(body.cambios); }
  @Post('aumento-ipc') @Permissions('precios', 'editar') aumento(@Body() dto: AumentoIpcDto) { return this.srv.aumentoIpc(dto); }
  @Patch(':id') @Permissions('precios', 'editar') update(@Param('id') id: string, @Body() dto: UpdatePrecioClienteDto) { return this.srv.update(+id, dto); }
  @Delete(':id') @Permissions('precios', 'eliminar') remove(@Param('id') id: string) { return this.srv.remove(+id); }
}
