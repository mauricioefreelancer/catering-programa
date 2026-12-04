import { IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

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

export class DevolucionDto {
  @IsInt() idOperador: number;
  @IsInt() idProducto: number;
  @IsOptional() @IsInt() idMaquina?: number;
  @IsInt() @Min(1, { message: 'La cantidad devuelta debe ser mayor que 0' }) cantidad: number;
  @IsString() @MinLength(3, { message: 'Indica el motivo de la devolución' }) motivo: string;
}
