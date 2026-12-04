import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AjusteInventarioDto, AnularDto, CreateIngresoDto } from './inventory.dto';

const ingreso = (over: any = {}) => plainToInstance(CreateIngresoDto, {
  idProveedor: 1, facturaNum: 'FE-1', observaciones: 'ok',
  detalle: [{ idProducto: 1, cantidadRecib: 5, costoUnitarioCompra: 1000 }], ...over,
});
const errores = async (o: object) => (await validate(o, { whitelist: true })).flatMap(e => [e.property, ...(e.children ?? []).flatMap(c => [c.property, ...(c.children ?? []).map(h => h.property)])]);

describe('validación de ingresos a bodega', () => {
  it('acepta un ingreso correcto sin idUsuario (se toma de la sesión)', async () => {
    expect(await errores(ingreso())).toEqual([]);
  });
  it('rechaza cantidades en cero o negativas', async () => {
    expect(await errores(ingreso({ detalle: [{ idProducto: 1, cantidadRecib: 0, costoUnitarioCompra: 10 }] }))).toContain('cantidadRecib');
    expect(await errores(ingreso({ detalle: [{ idProducto: 1, cantidadRecib: -3, costoUnitarioCompra: 10 }] }))).toContain('cantidadRecib');
  });
  it('rechaza costo negativo', async () => {
    expect(await errores(ingreso({ detalle: [{ idProducto: 1, cantidadRecib: 2, costoUnitarioCompra: -1 }] }))).toContain('costoUnitarioCompra');
  });
  it('rechaza un ingreso sin productos', async () => {
    expect(await errores(ingreso({ detalle: [] }))).toContain('detalle');
  });
  it('rechaza cantidades con decimales', async () => {
    expect(await errores(ingreso({ detalle: [{ idProducto: 1, cantidadRecib: 1.5, costoUnitarioCompra: 10 }] }))).toContain('cantidadRecib');
  });
});

describe('validación de anulaciones y ajustes', () => {
  it('la anulación exige motivo', async () => {
    expect(await errores(plainToInstance(AnularDto, { motivo: '' }))).toContain('motivo');
    expect(await errores(plainToInstance(AnularDto, { motivo: 'Factura duplicada' }))).toEqual([]);
  });
  it('el ajuste exige tipo válido, cantidad no negativa y motivo', async () => {
    expect(await errores(plainToInstance(AjusteInventarioDto, { idProducto: 1, tipo: 'CONTEO', cantidad: 10, motivo: 'Conteo mensual' }))).toEqual([]);
    expect(await errores(plainToInstance(AjusteInventarioDto, { idProducto: 1, tipo: 'OTRO', cantidad: 10, motivo: 'x y z' }))).toContain('tipo');
    expect(await errores(plainToInstance(AjusteInventarioDto, { idProducto: 1, tipo: 'MERMA', cantidad: -2, motivo: 'Se dañó' }))).toContain('cantidad');
    expect(await errores(plainToInstance(AjusteInventarioDto, { idProducto: 1, tipo: 'MERMA', cantidad: 2, motivo: '' }))).toContain('motivo');
  });
});
