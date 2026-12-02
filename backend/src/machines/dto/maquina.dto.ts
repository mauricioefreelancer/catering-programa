import { IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsObject, Max, Min } from 'class-validator';

export class CreateMaquinaDto {
  @IsOptional() @IsInt() idCliente?: number;
  @IsOptional() @IsInt() idOperador?: number;
  @IsString() @IsNotEmpty() serial: string;
  @IsOptional() @IsString() marca?: string;
  @IsOptional() @IsIn(['NORMAL', 'ESPECIAL']) tipoNegociacion?: string;
  @IsOptional() @IsIn(['CORTE_MES', 'CADA_VISITA']) lecturaNrqEspiral?: string;
  @IsOptional() @IsIn(['SNACKS', 'SNACK', 'CAFE', 'CAFÉ'], { message: 'El tipo de máquina debe ser SNACK o CAFE' }) tipo?: string;
  @IsOptional() @IsString() ubicacionEsp?: string;
  @IsOptional() @IsObject() mediosPago?: any;
  @IsOptional() @IsNumber() tarifaPromedioOverride?: number;
  @IsOptional() @IsDateString() fechaInstalacion?: string;
  @IsOptional() @IsDateString() fechaInicioFacturacion?: string | null;
  @IsOptional() @IsBoolean() estado?: boolean;
  @IsOptional() @IsNumber() base?: number;
  /** Solo cafeteras: dispensa con mezclador (por defecto sí). */
  @IsOptional() @IsBoolean() llevaMezclador?: boolean;
}

export class UpdateMaquinaDto {
  @IsOptional() @IsInt() idCliente?: number;
  @IsOptional() @IsInt() idOperador?: number;
  @IsOptional() @IsString() serial?: string;
  @IsOptional() @IsString() marca?: string;
  @IsOptional() @IsIn(['NORMAL', 'ESPECIAL']) tipoNegociacion?: string;
  @IsOptional() @IsIn(['CORTE_MES', 'CADA_VISITA']) lecturaNrqEspiral?: string;
  @IsOptional() @IsIn(['SNACKS', 'SNACK', 'CAFE', 'CAFÉ'], { message: 'El tipo de máquina debe ser SNACK o CAFE' }) tipo?: string;
  @IsOptional() @IsString() ubicacionEsp?: string;
  @IsOptional() @IsObject() mediosPago?: any;
  @IsOptional() @IsNumber() tarifaPromedioOverride?: number;
  @IsOptional() @IsDateString() fechaInstalacion?: string;
  @IsOptional() @IsDateString() fechaInicioFacturacion?: string | null;
  @IsOptional() @IsBoolean() estado?: boolean;
  @IsOptional() @IsNumber() base?: number;
  /** Solo cafeteras: dispensa con mezclador (por defecto sí). */
  @IsOptional() @IsBoolean() llevaMezclador?: boolean;
}

export class QueryMaquinaDto {
  @IsOptional() skip?: string;
  @IsOptional() take?: string;
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() tipo?: string;
  /** 'true': solo las máquinas del operador que inicia sesión (si el usuario no es operador, todas). */
  @IsOptional() @IsString() soloMias?: string;
}
