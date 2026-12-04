import { Module } from '@nestjs/common';
import { DespachosService } from './despachos.service';
import { DespachosController } from './despachos.controller';
import { OperadorPedidoModule } from '../operador-pedido/operador-pedido.module';

@Module({ imports: [OperadorPedidoModule], controllers: [DespachosController], providers: [DespachosService] })
export class DespachosModule {}
