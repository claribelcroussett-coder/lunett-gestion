import { describe, it, expect } from 'vitest';
import { repartirCentavos, D, aDecimal, pesosACentavos, redondeoComercial, formatoRD } from '../src/server/dominio/dinero.js';
import { calcularCompra, CabeceraEntrada, LineaEntrada } from '../src/server/dominio/costos.js';
import { seleccionarPrecioVigente, LineaCandidata } from '../src/server/dominio/precios.js';
import factura from './fixtures/compra-prueba-medcrystal.json';
import { creaCiclo, costoCompuesto } from '../src/server/dominio/componentes.js';

const cab = (o: Partial<CabeceraEntrada> = {}): CabeceraEntrada => ({
  moneda: 'DOP',
  metodo_prorrateo: 'cantidad',
  impuesto_tratamiento: 'incluido',
  ...o,
});

describe('Compra de prueba Medcrystal (factura real transcrita)', () => {
  // RD$11,610 de mercancía en 30 unidades de compra, RD$390 de envío por cantidad, ITBIS incluido.
  const lineas: LineaEntrada[] = factura.lineas.map((l) => ({
    descripcion_original: l.descripcion,
    cantidad_comprada: l.cantidad,
    costo_unitario_origen: l.costo_unitario,
    importe_linea_origen: l.importe,
  }));
  const r = calcularCompra(
    cab({ subtotal_mercancia_cent: 1_161_000, envio_total_cent: 39_000, total_pagado_cent: 1_200_000 }),
    lineas,
  );

  it('reparte RD$13 de envío por unidad de compra', () => {
    expect(r.lineas).toHaveLength(factura.lineas.length);
    expect(r.lineas.every((l) => l.envio_unitario_cent === 1300)).toBe(true);
    expect(r.totales.envio_repartido_cent).toBe(39_000);
  });

  it('el total con envío es exactamente RD$12,000 y no hay bloqueos', () => {
    expect(r.totales.unidades).toBe(30);
    expect(r.totales.mercancia_neta_dop_cent).toBe(1_161_000);
    expect(r.totales.total_calculado_dop_cent).toBe(1_200_000);
    expect(r.totales.diferencia_total_cent).toBe(0);
    expect(r.avisos.filter((a) => a.tipo === 'bloqueo')).toEqual([]);
    const suma = r.lineas.reduce((a, l, i) => a + (l.costo_unitario_total_cent as number) * (lineas[i].cantidad_comprada as number), 0);
    expect(suma).toBe(1_200_000);
  });

  it('no suma otro 18 % cuando el impuesto está incluido', () => {
    expect(r.lineas.every((l) => l.impuesto_unitario_cent === 0)).toBe(true);
    // Joyero JY4: 180 + 13 de envío = 193, sin ITBIS adicional
    expect(r.lineas[0].costo_unitario_total_cent).toBe(18_000 + 1300);
  });

  it('respeta las unidades de la factura: un par es una unidad de compra', () => {
    const par = calcularCompra(cab({ envio_total_cent: 39_000 }), [{ cantidad_comprada: 30, costo_unitario_origen: '387' }]);
    expect(par.lineas[0].costo_unitario_total_cent).toBe(40_000);
  });

  it('sin regla ni valores en la factura: sugerido = (neto + envío) × 2, sin tarjeta, impuesto ni redondeo', () => {
    expect(r.lineas.every((l) => l.precio_sugerido_cent === (l.costo_unitario_neto_cent! + l.envio_unitario_cent!) * 2)).toBe(true);
    expect(r.avisos.some((a) => a.codigo === 'itbis_venta_pendiente')).toBe(false);
  });
});

describe('Reparto de centavos', () => {
  it('la suma coincide exactamente con el total', () => {
    const rep = repartirCentavos(100, [new D(1), new D(1), new D(1)]);
    expect(rep.reduce((a, b) => a + b, 0)).toBe(100);
    expect(rep).toEqual([34, 33, 33]);
  });
  it('método del mayor residuo con pesos de valor', () => {
    const rep = repartirCentavos(1001, [new D('333.33'), new D('333.33'), new D('333.34')]);
    expect(rep.reduce((a, b) => a + b, 0)).toBe(1001);
  });
  it('envío no divisible: la línea recibe el ajuste y el total cuadra', () => {
    const r = calcularCompra(cab({ envio_total_cent: 1000, total_pagado_cent: 1000 + 3 * 1000 + 7 * 2000 }), [
      { cantidad_comprada: 3, costo_unitario_origen: '10' },
      { cantidad_comprada: 7, costo_unitario_origen: '20' },
    ]);
    expect(r.totales.envio_repartido_cent).toBe(1000);
    expect(r.lineas.reduce((a, l) => a + (l.envio_linea_cent as number), 0)).toBe(1000);
    // 1000 centavos / 10 unidades = 100 por unidad exactos
    expect(r.lineas.map((l) => l.envio_unitario_cent)).toEqual([100, 100]);
    const r2 = calcularCompra(cab({ envio_total_cent: 100 }), [{ cantidad_comprada: 3, costo_unitario_origen: '10' }]);
    expect(r2.lineas[0].envio_linea_cent).toBe(100);
    expect(r2.lineas[0].envio_unitario_cent).toBe(33);
    expect(r2.lineas[0].ajuste_redondeo_cent).toBe(1);
  });
  it('por valor neto', () => {
    const r = calcularCompra(cab({ metodo_prorrateo: 'valor', envio_total_cent: 30_000 }), [
      { cantidad_comprada: 1, costo_unitario_origen: '100' },
      { cantidad_comprada: 1, costo_unitario_origen: '200' },
    ]);
    expect(r.lineas.map((l) => l.envio_linea_cent)).toEqual([10_000, 20_000]);
  });
  it('manual: exige que la suma coincida', () => {
    const mal = calcularCompra(cab({ metodo_prorrateo: 'manual', envio_total_cent: 1000 }), [
      { cantidad_comprada: 1, costo_unitario_origen: '100', envio_manual_cent: 400 },
      { cantidad_comprada: 1, costo_unitario_origen: '100', envio_manual_cent: 500 },
    ]);
    expect(mal.avisos.some((a) => a.codigo === 'envio_manual_no_cuadra')).toBe(true);
    const bien = calcularCompra(cab({ metodo_prorrateo: 'manual', envio_total_cent: 1000 }), [
      { cantidad_comprada: 1, costo_unitario_origen: '100', envio_manual_cent: 400 },
      { cantidad_comprada: 1, costo_unitario_origen: '100', envio_manual_cent: 600 },
    ]);
    expect(bien.avisos.some((a) => a.codigo.startsWith('envio_manual'))).toBe(false);
  });
});

describe('Impuestos y descuentos', () => {
  it('impuesto ambiguo bloquea la confirmación', () => {
    const r = calcularCompra(cab({ impuesto_tratamiento: 'pendiente' }), [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    expect(r.avisos.some((a) => a.tipo === 'bloqueo' && a.codigo === 'impuesto_ambiguo')).toBe(true);
  });
  it('impuesto a agregar se calcula una sola vez', () => {
    const r = calcularCompra(cab({ impuesto_tratamiento: 'agregar', impuesto_pct: '18', total_pagado_cent: 11_800 }), [
      { cantidad_comprada: 1, costo_unitario_origen: '100' },
    ]);
    expect(r.lineas[0].impuesto_unitario_cent).toBe(1800);
    expect(r.lineas[0].costo_unitario_total_cent).toBe(11_800);
    expect(r.totales.diferencia_total_cent).toBe(0);
  });
  it('el descuento de la línea no se suma al de la regla del proveedor', () => {
    const r = calcularCompra(cab(), [{ cantidad_comprada: 1, costo_unitario_origen: '100', descuento_pct: '10' }], { descuento_pct: '20' });
    expect(r.lineas[0].costo_unitario_neto_cent).toBe(9000);
  });
  it('detecta un importe total puesto como unitario', () => {
    const r = calcularCompra(cab(), [{ cantidad_comprada: 5, costo_unitario_origen: '500', importe_linea_origen: '500' }]);
    const a = r.avisos.find((x) => x.codigo === 'importe_no_cuadra');
    expect(a?.mensaje).toMatch(/parece un total/);
  });
  it('detecta descuento aplicado dos veces', () => {
    const r = calcularCompra(cab(), [{ cantidad_comprada: 2, costo_unitario_origen: '90', descuento_pct: '10', importe_linea_origen: '180' }]);
    expect(r.avisos.find((x) => x.codigo === 'importe_no_cuadra')?.mensaje).toMatch(/dos veces/);
  });
  it('moneda extranjera exige tasa; con tasa convierte', () => {
    const sin = calcularCompra(cab({ moneda: 'USD' }), [{ cantidad_comprada: 1, costo_unitario_origen: '10' }]);
    expect(sin.avisos.some((a) => a.codigo === 'tasa_faltante')).toBe(true);
    const con = calcularCompra(cab({ moneda: 'USD', tasa_cambio_dop: '58.75' }), [{ cantidad_comprada: 2, costo_unitario_origen: '10.10' }]);
    expect(con.lineas[0].costo_unitario_neto_cent).toBe(59_338); // 10.10 × 58.75 = 593.375 → 593.38
  });
  it('total que no cuadra bloquea', () => {
    const r = calcularCompra(cab({ total_pagado_cent: 50_000 }), [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    expect(r.avisos.some((a) => a.codigo === 'total_no_cuadra')).toBe(true);
  });
});

describe('Precio sugerido', () => {
  it('aplica multiplicador, comisión y redondeo, sin margen universal', () => {
    const r = calcularCompra(cab(), [{ cantidad_comprada: 1, costo_unitario_origen: '400' }], {
      multiplicador: '2.5', comision_tarjeta_pct: '5', redondeo: 'arriba_50',
    });
    // 400 × 2.5 = 1000 / 0.95 = 1052.63 → arriba a múltiplo de 50 = 1100
    expect(r.lineas[0].precio_sugerido_cent).toBe(110_000);
  });
});

describe('Dinero', () => {
  it('interpreta formatos habituales', () => {
    expect(pesosACentavos('RD$11,610.00')).toBe(1_161_000);
    expect(pesosACentavos('387,50')).toBe(38_750);
    expect(aDecimal('ilegible')).toBeNull();
    expect(aDecimal('')).toBeNull();
    expect(formatoRD(1_200_000)).toBe('RD$12,000.00');
    expect(redondeoComercial(105_263, 'arriba_5')).toBe(105_500);
  });
});

const cand = (o: Partial<LineaCandidata>): LineaCandidata => ({
  id_compra: 1, id_linea_compra: 1, fecha_compra: '2026-01-10', secuencia_compra: 1, proveedor: 'Medcrystal',
  numero_factura: 'F-1', precio_venta_final_cent: 100_000, precio_estado: 'aprobado', origen: 'factura', ...o,
});

describe('Selección del precio vigente', () => {
  it('reposición: manda la compra más reciente por fecha, no por fila', () => {
    const r = seleccionarPrecioVigente([
      cand({ id_compra: 3, id_linea_compra: 30, fecha_compra: '2026-03-01', precio_venta_final_cent: 150_000 }),
      cand({ id_compra: 1, id_linea_compra: 10, fecha_compra: '2026-01-10', precio_venta_final_cent: 100_000 }),
      cand({ id_compra: 2, id_linea_compra: 20, fecha_compra: '2026-02-01', precio_venta_final_cent: 120_000 }),
    ]);
    expect(r).toMatchObject({ estado: 'vigente', precio_cent: 150_000, compra: 3 });
  });
  it('misma fecha: decide la secuencia', () => {
    const r = seleccionarPrecioVigente([
      cand({ id_compra: 5, fecha_compra: '2026-04-01', secuencia_compra: 2, precio_venta_final_cent: 200_000 }),
      cand({ id_compra: 4, fecha_compra: '2026-04-01', secuencia_compra: 1, precio_venta_final_cent: 180_000 }),
    ]);
    expect(r).toMatchObject({ estado: 'vigente', precio_cent: 200_000 });
  });
  it('empate ambiguo -> pendiente de revisión', () => {
    const r = seleccionarPrecioVigente([
      cand({ id_compra: 5, fecha_compra: '2026-04-01', secuencia_compra: null }),
      cand({ id_compra: 4, fecha_compra: '2026-04-01', secuencia_compra: null }),
    ]);
    expect(r.estado).toBe('pendiente_revision');
  });
  it('fecha ausente -> pendiente de revisión', () => {
    const r = seleccionarPrecioVigente([cand({ id_compra: 1 }), cand({ id_compra: 2, fecha_compra: null })]);
    expect(r).toMatchObject({ estado: 'pendiente_revision' });
  });
  it('una sola compra sin fecha: no hay nada que elegir, vale su precio aprobado', () => {
    const r = seleccionarPrecioVigente([cand({ id_compra: 7, fecha_compra: null, precio_venta_final_cent: 90_000 })]);
    expect(r).toMatchObject({ estado: 'vigente', precio_cent: 90_000, compra: 7 });
    // ...pero dos líneas de la misma compra con precios distintos siguen pendientes
    const r2 = seleccionarPrecioVigente([
      cand({ id_compra: 7, id_linea_compra: 1, fecha_compra: null, precio_venta_final_cent: 90_000 }),
      cand({ id_compra: 7, id_linea_compra: 2, fecha_compra: null, precio_venta_final_cent: 95_000 }),
    ]);
    expect(r2.estado).toBe('pendiente_revision');
  });
  it('la compra más reciente sin precio aprobado no cae en silencio al precio anterior', () => {
    const r = seleccionarPrecioVigente([
      cand({ id_compra: 1, fecha_compra: '2026-01-01', precio_venta_final_cent: 100_000 }),
      cand({ id_compra: 2, fecha_compra: '2026-02-01', precio_venta_final_cent: 130_000, precio_estado: 'pendiente' }),
    ]);
    expect(r).toMatchObject({ estado: 'pendiente_revision', referencia_cent: 100_000 });
  });
  it('sin compras', () => {
    expect(seleccionarPrecioVigente([]).estado).toBe('sin_compras');
  });
});

describe('Piezas compuestas', () => {
  it('detecta ciclos', () => {
    const rel = [{ producto_codigo: 'COL-1', componente_codigo: 'DIJ-1', cantidad: '1' }];
    expect(creaCiclo(rel, 'DIJ-1', 'COL-1')).toBe(true);
    expect(creaCiclo(rel, 'COL-1', 'CAD-1')).toBe(false);
    expect(creaCiclo(rel, 'X', 'X')).toBe(true);
  });
  it('costo de collar = dije + cadena, y avisa si se duplicaría', () => {
    const c = costoCompuesto([
      { codigo: 'DIJ-1', cantidad: '1', costo_unitario_cent: 25_000 },
      { codigo: 'CAD-1', cantidad: '1', costo_unitario_cent: 15_000 },
    ], null);
    expect(c.total_cent).toBe(40_000);
    expect(c.avisos).toEqual([]);
    const dup = costoCompuesto([{ codigo: 'DIJ-1', cantidad: '2', costo_unitario_cent: 25_000 }], 30_000);
    expect(dup.total_cent).toBe(50_000);
    expect(dup.avisos[0]).toMatch(/duplicar/);
  });
});
