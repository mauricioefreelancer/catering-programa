import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsNotEmpty, IsOptional, IsString, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PedidoItemDto } from '../../operador-pedido/dto/operador-pedido.dto';

export class DespachoItemDto {
  @IsInt() @IsNotEmpty() idPedido: number;
  @IsOptional() @IsInt() @Min(0) cantDespachada?: number;
  @IsOptional() @IsString() observaciones?: string;
  @IsOptional() @IsBoolean() noReponer?: boolean;
}

export class CreateDespachoDto {
  /** Se ignora: el usuario que despacha es el de la sesión. */
  @IsOptional() @IsInt() idUsuario?: number;
  @IsArray() @ValidateNested({ each: true }) @Type(() => DespachoItemDto) items: DespachoItemDto[];
}

export class AnularDespachoDto {
  @IsString() @MinLength(3, { message: 'Indica el motivo de la anulación' }) motivo: string;
}

/** Anula un despacho completo y revierte las devoluciones que ya se habían hecho para corregirlo (sin duplicar stock). */
export class AnularLoteRevirtiendoDto extends AnularDespachoDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsInt({ each: true }) idsDevoluciones: number[];
}

export class DevolucionDto {
  @IsInt() idOperador: number;
  @IsInt() idProducto: number;
  @IsOptional() @IsInt() idMaquina?: number;
  @IsInt() @Min(1, { message: 'La cantidad devuelta debe ser mayor que 0' }) cantidad: number;
  @IsString() @MinLength(3, { message: 'Indica el motivo de la devolución' }) motivo: string;
}

export class RegistroHistoricoDto {
  @IsInt() idMaquina: number;
  @IsInt() idOperador: number;
  /** Fecha y hora (con zona) del pedido y del despacho que no se registraron a tiempo. */
  @IsDateString() fecha: string;
  @IsString() @MinLength(3, { message: 'Indica el motivo del registro histórico' }) motivo: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => PedidoItemDto) items: PedidoItemDto[];
}
