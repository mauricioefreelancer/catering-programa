import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min, MinLength, ValidateNested } from 'class-validator';

export class DetalleIngresoDto {
  @IsInt() @IsNotEmpty() idProducto: number;
  @IsInt() @Min(1, { message: 'La cantidad recibida debe ser mayor que 0' }) cantidadRecib: number;
  @IsNumber() @Min(0, { message: 'El costo de compra no puede ser negativo' }) costoUnitarioCompra: number;
  @IsOptional() @IsDateString() fechaVenc?: string;
}

export class CreateIngresoDto {
  @IsInt() @IsNotEmpty() idProveedor: number;
  @IsOptional() @IsDateString() fechaHora?: string;
  @IsString() @IsNotEmpty() facturaNum: string;
  @IsString() @IsNotEmpty() observaciones: string;
  /** Se ignora: el usuario que registra es el de la sesión. */
  @IsOptional() @IsInt() idUsuario?: number;
  @IsArray() @ArrayMinSize(1, { message: 'El ingreso debe tener al menos un producto' })
  @ValidateNested({ each: true }) @Type(() => DetalleIngresoDto) detalle: DetalleIngresoDto[];
}

export class AnularDto {
  @IsString() @MinLength(3, { message: 'Indica el motivo de la anulación' }) motivo: string;
}

export class AjusteInventarioDto {
  @IsInt() idProducto: number;
  /** CONTEO: la cantidad es el stock contado. MERMA / VENCIMIENTO: la cantidad es lo que se descarta. */
  @IsIn(['CONTEO', 'MERMA', 'VENCIMIENTO']) tipo: 'CONTEO' | 'MERMA' | 'VENCIMIENTO';
  @IsInt() @Min(0) cantidad: number;
  @IsString() @MinLength(3, { message: 'Indica el motivo del ajuste' }) motivo: string;
}

export class QueryIngresoDto {
  @IsOptional() skip?: string;
  @IsOptional() take?: string;
  @IsOptional() @IsInt() idProveedor?: string;
  @IsOptional() @IsDateString() fechaDesde?: string;
  @IsOptional() @IsDateString() fechaHasta?: string;
}

export class QueryMovimientosDto {
  @IsOptional() skip?: string;
  @IsOptional() take?: string;
  @IsOptional() idProducto?: string;
  @IsOptional() @IsString() tipo?: string;
  @IsOptional() @IsDateString() fechaDesde?: string;
  @IsOptional() @IsDateString() fechaHasta?: string;
}
