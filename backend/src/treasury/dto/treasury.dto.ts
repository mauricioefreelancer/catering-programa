import { IsDateString, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateEfectivoNrDto {
  @IsInt() @Min(1) idGrupo: number;
  @IsInt() @IsNotEmpty() idMaquina: number;
  @IsInt() @IsNotEmpty() idOperador: number;
  /** Se ignora: el usuario es el de la sesión. */
  @IsOptional() @IsInt() idUsuario?: number;
  @IsOptional() @IsNumber() nrActual?: number;
  @IsOptional() @IsNumber() nrAnterior?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'El efectivo recogido no puede ser negativo' }) efectivoRecog?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Los billetes no pueden ser negativos' }) efectivoBilletes?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Las monedas no pueden ser negativas' }) efectivoMonedas?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Veos recogido no puede ser negativo' }) veosRecog?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Datáfono recogido no puede ser negativo' }) datafonoRecog?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Nequi recogido no puede ser negativo' }) nequiRecog?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Cupos recogidos no puede ser negativo' }) cuposRecog?: number;
  @IsOptional() @IsDateString() fechaHora?: string;
}

// DTO para completar (guardar parcial -> cerrar) un recaudo PENDIENTE con el efectivo.
export class CompletarEfectivoNrDto {
  @IsOptional() @IsNumber() @Min(0, { message: 'El efectivo recogido no puede ser negativo' }) efectivoRecog?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Los billetes no pueden ser negativos' }) efectivoBilletes?: number;
  @IsOptional() @IsNumber() @Min(0, { message: 'Las monedas no pueden ser negativas' }) efectivoMonedas?: number;
}

export class CreateSaldoDigitalDto {
  @IsInt() @IsNotEmpty() idMaquina: number;
  @IsOptional() @IsInt() @Min(1) idVisita?: number | null;
  @IsString() @IsNotEmpty() plataforma: string;
  @IsNumber() @Min(0, { message: 'El monto de la transacción no puede ser negativo' }) montoTransaccion: number;
  @IsOptional() @IsDateString() fechaTransaccion?: string;
  @IsOptional() @IsString() referencia?: string;
  /** Se ignora: el usuario es el de la sesión. */
  @IsOptional() @IsInt() idUsuario?: number;
}

export class UpdateSaldoDigitalDto {
  @IsOptional() @IsInt() idMaquina?: number;
  @IsOptional() @IsInt() @Min(1) idVisita?: number | null;
  @IsOptional() @IsString() plataforma?: string;
  @IsOptional() @IsNumber() @Min(0, { message: 'El monto de la transacción no puede ser negativo' }) montoTransaccion?: number;
  @IsOptional() @IsString() referencia?: string;
}

export class QueryFacturacionNrqDto {
  @IsDateString() @IsNotEmpty() fechaInicio: string;
  @IsDateString() @IsNotEmpty() fechaFin: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) idCliente?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) idProducto?: number;
}

// Query para "Vendido por Visita": mapea las ventas/despachos de cada máquina por visita.
export class QueryVendidoPorVisitaDto {
  @IsOptional() @IsDateString() fechaInicio?: string;
  @IsOptional() @IsDateString() fechaFin?: string;
  @IsOptional() @IsInt() idMaquina?: string;
  @IsOptional() @IsInt() idCliente?: string;
}
