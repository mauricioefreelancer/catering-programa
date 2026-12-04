import { Controller, Get, Post, Body, Patch, Param, Delete, Query, UseGuards, Req } from '@nestjs/common';
import { ProductsService } from './products.service';
import { CreateProductoDto, UpdateProductoDto, QueryProductoDto } from './dto/producto.dto';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';
import { usuarioSesion } from '../inventory/inventory.controller';

@Controller('productos')
@UseGuards(AuthGuard('jwt'))
export class ProductsController {
  constructor(private readonly srv: ProductsService) {}

  @Get() @Permissions('productos', 'ver', ['inventario', 'ver'], ['despachos', 'ver']) findAll(@Query() q: QueryProductoDto) { return this.srv.findAll(q); }
  @Get(':id') @Permissions('productos', 'ver') findOne(@Param('id') id: string) { return this.srv.findOne(+id); }
  @Post() @Permissions('productos', 'crear') create(@Body() dto: CreateProductoDto, @Req() req: any) { return this.srv.create(dto, usuarioSesion(req)); }
  @Patch(':id') @Permissions('productos', 'editar') update(@Param('id') id: string, @Body() dto: UpdateProductoDto, @Req() req: any) { return this.srv.update(+id, dto, usuarioSesion(req)); }
  @Delete(':id') @Permissions('productos', 'eliminar') remove(@Param('id') id: string) { return this.srv.remove(+id); }
}
