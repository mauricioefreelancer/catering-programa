import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/** Campos que nunca deben salir del servidor (el hash de la contraseña de los usuarios). */
const CAMPOS_PRIVADOS = new Set(['passwordHash', 'Password_Hash']);

/** Quita los campos privados de cualquier respuesta, a cualquier profundidad. */
export function quitarCamposPrivados<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map(quitarCamposPrivados) as unknown as T;
  // Solo objetos simples: fechas, Decimal y similares se serializan con su propio toJSON.
  if (valor && typeof valor === 'object' && Object.getPrototypeOf(valor) === Object.prototype) {
    const limpio: Record<string, unknown> = {};
    for (const [clave, v] of Object.entries(valor as Record<string, unknown>)) {
      if (!CAMPOS_PRIVADOS.has(clave)) limpio[clave] = quitarCamposPrivados(v);
    }
    return limpio as T;
  }
  return valor;
}

@Injectable()
export class SinContrasenasInterceptor implements NestInterceptor {
  intercept(_contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    return siguiente.handle().pipe(map(quitarCamposPrivados));
  }
}
