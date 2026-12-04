import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CompletarEfectivoNrDto, CreateEfectivoNrDto, CreateSaldoDigitalDto } from './treasury.dto';

const errores = async (o: object) => (await validate(o, { whitelist: true })).map(e => e.property);

describe('Tesorería: los valores negativos se rechazan (antes se convertían en 0 sin avisar)', () => {
  const base = { idGrupo: 1, idMaquina: 1, idOperador: 1 };

  it('un recaudo correcto no necesita idUsuario (se toma de la sesión)', async () => {
    expect(await errores(plainToInstance(CreateEfectivoNrDto, { ...base, efectivoRecog: 1000, veosRecog: 0 }))).toEqual([]);
  });

  it.each(['efectivoRecog', 'efectivoBilletes', 'efectivoMonedas', 'veosRecog', 'datafonoRecog', 'cuposRecog', 'nequiRecog'])(
    'rechaza %s negativo', async (campo) => {
      expect(await errores(plainToInstance(CreateEfectivoNrDto, { ...base, [campo]: -1 }))).toContain(campo);
    });

  it('rechaza negativos al completar un recaudo pendiente', async () => {
    expect(await errores(plainToInstance(CompletarEfectivoNrDto, { efectivoRecog: -5 }))).toContain('efectivoRecog');
    expect(await errores(plainToInstance(CompletarEfectivoNrDto, { efectivoRecog: 5, efectivoBilletes: -1 }))).toContain('efectivoBilletes');
  });

  it('rechaza un saldo digital negativo y acepta cero o positivo', async () => {
    expect(await errores(plainToInstance(CreateSaldoDigitalDto, { idMaquina: 1, plataforma: 'VEOS', montoTransaccion: -10 }))).toContain('montoTransaccion');
    expect(await errores(plainToInstance(CreateSaldoDigitalDto, { idMaquina: 1, plataforma: 'VEOS', montoTransaccion: 0 }))).toEqual([]);
    expect(await errores(plainToInstance(CreateSaldoDigitalDto, { idMaquina: 1, plataforma: 'VEOS', montoTransaccion: 2500 }))).toEqual([]);
  });
});
