import { describe, it, expect } from 'vitest';
import { leerFechaDMA, formatearFechaAlEscribir } from '../src/web/util.js';

describe('Campo de fecha en el celular (día/mes/año)', () => {
  it('acepta la fecha escrita solo con números, como la escribe el teclado numérico', () => {
    expect(leerFechaDMA('10112026')).toBe('2026-11-10');
    expect(leerFechaDMA('101126')).toBe('2026-11-10');
    expect(leerFechaDMA('10/11/2026')).toBe('2026-11-10');
    expect(leerFechaDMA('7/12/25')).toBe('2025-12-07');
    expect(leerFechaDMA('07 12 2025')).toBe('2025-12-07');
    expect(leerFechaDMA('')).toBeNull();
  });
  it('rechaza fechas imposibles', () => {
    expect(Number.isNaN(leerFechaDMA('31022026'))).toBe(true);
    expect(Number.isNaN(leerFechaDMA('1011202'))).toBe(true);
    expect(Number.isNaN(leerFechaDMA('13132026'))).toBe(true);
  });
  it('agrega las barras al escribir y no estorba al borrar', () => {
    let t = '';
    for (const c of '10112026') t = formatearFechaAlEscribir(t, t + c);
    expect(t).toBe('10/11/2026');
    expect(formatearFechaAlEscribir('10/11/2026', '10/11/202')).toBe('10/11/202');
    expect(formatearFechaAlEscribir('10/1', '10/')).toBe('10/');
    expect(formatearFechaAlEscribir('7', '7/')).toBe('7/'); // quien escribe con barra puede usar un solo dígito
    expect(formatearFechaAlEscribir('7/', '7/1')).toBe('7/1');
  });
});

describe('Barras escritas a mano', () => {
  it('respeta «10/1/2026» escrito con barras propias', () => {
    let t = '';
    for (const c of '10/1/2026') t = formatearFechaAlEscribir(t, t + c);
    expect(t).toBe('10/1/2026');
    expect(leerFechaDMA(t)).toBe('2026-01-10');
  });
});
