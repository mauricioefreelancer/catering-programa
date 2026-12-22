import { SoloEngenitixGuard } from '../auth/solo-engenitix.guard';
import { Controller, Get, Post, Body, Patch, Param, Delete, Query, UseGuards, Req } from '@nestjs/common';
import { Request } from 'express';
import { MachinesService } from './machines.service';
import {
  CreateMaquinaDto, UpdateMaquinaDto, QueryMaquinaDto,
} from './dto/maquina.dto';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../auth/permissions.guard';

@Controller('maquinas')
@UseGuards(AuthGuard('jwt'))
export class MachinesController {
  constructor(private readonly srv: MachinesService) {}

  @Get() @Permissions('maquinas', 'ver') findAll(@Query() q: QueryMaquinaDto, @Req() req: Request) { return this.srv.findAll(q, q.soloMias === 'true' ? this.userId(req) : null); }
  @Get(':id') @Permissions('maquinas', 'ver') findOne(@Param('id') id: string) { return this.srv.findOne(+id); }
  @Post() @Permissions('maquinas', 'crear') create(@Body() dto: CreateMaquinaDto, @Req() req: Request) { return this.srv.create(dto, this.userId(req), this.clientIp(req)); }
  @Patch(':id') @Permissions('maquinas', 'editar') update(@Param('id') id: string, @Body() dto: UpdateMaquinaDto, @Req() req: Request) { return this.srv.update(+id, dto, this.userId(req), this.clientIp(req)); }
  @Delete(':id') @Permissions('maquinas', 'eliminar') @UseGuards(SoloEngenitixGuard) remove(@Param('id') id: string) { return this.srv.remove(+id); }

  private userId(req: Request): number | null {
    const u = (req as any).user as any;
    return u && typeof u.sub === 'number' ? u.sub : null;
  }

  private clientIp(req: Request): string | null {
    const u = (req as any).user as any;
    const xff = req.headers?.['x-forwarded-for'];
    const ip = (Array.isArray(xff) ? xff[0] : xff) || req.ip || '';
    return String(ip).split(',')[0].trim() || null;
  }

  @Get(':id/ultimas-lecturas') @Permissions('maquinas', 'ver') getUltimasLecturas(@Param('id') id: string) { return this.srv.getUltimasLecturas(+id); }

  @Post(':id/espirales') @Permissions('maquinas', 'editar') saveEspirales(@Param('id') id: string, @Body() body: any) { return this.srv.saveMapaEspirales(+id, body?.espirales); }
  @Post(':id/botones') @Permissions('maquinas', 'editar') saveBotones(@Param('id') id: string, @Body() body: any) { return this.srv.saveMapaBotones(+id, body?.botones); }

}
