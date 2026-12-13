import { describe, it, expect } from 'vitest';
import { crearEntorno, png } from './ayuda.js';
import { precioSugeridoExcel } from '../src/server/dominio/precioExcel.js';
import { D } from '../src/server/dominio/dinero.js';
import type { FacturaExtraida } from '../src/server/servicios/extraccion.js';

const base = { multiplicador: new D(2), itbis_pct: new D(18), costo_neto_cent: 0, costo_total_cent: 0, envio_unitario_cent: 0, costo_factura_cent: 0, regalo_cent: 0 };

describe('Precio sugerido con las fórmulas del Excel', () => {
  it('proveedor local: reproduce ROEL SD 2 fila 204 (costo 100, 15 % desc., regalo 100, tarjeta 6 %) = RD$318', () => {
    const r = precioSugeridoExcel({ ...base, modelo: 'excel_local', base: 'costo_factura', costo_factura_cent: 10_000, costo_neto_cent: 8_500, regalo_cent: 10_000, itbis: 'pendiente', tarjeta_pct: new D(6) });
    expect(r.cent).toBe(31_800);
    expect(r.traza.join(' ')).toContain('sin confirmar');
  });
  it('proveedor local: el envío entra en la base de la tarjeta, como (J+L+M+K)', () => {
    const r = precioSugeridoExcel({ ...base, modelo: 'excel_local', base: 'costo_factura', costo_factura_cent: 10_000, envio_unitario_cent: 1_300, regalo_cent: 10_000, itbis: 'no_sumar', tarjeta_pct: new D(6) });
    expect(r.cent).toBe(31_878); // 200 + 100 + (200+100+13)×6 %
  });
  it('ITBIS solo se suma cuando la regla lo confirma (J × 18 %)', () => {
    const sin = precioSugeridoExcel({ ...base, modelo: 'excel_local', base: 'costo_factura', costo_factura_cent: 10_000, itbis: 'pendiente', tarjeta_pct: null });
    const con = precioSugeridoExcel({ ...base, modelo: 'excel_local', base: 'costo_factura', costo_factura_cent: 10_000, itbis: 'sumar', tarjeta_pct: null });
    expect(sin.cent).toBe(20_000);
    expect(con.cent).toBe(23_600);
  });
  it('importación: reproduce ALIEXPRESS fila 48 ((162 + regalo 100) × 1,06 × 2) = RD$555.44', () => {
    const r = precioSugeridoExcel({ ...base, modelo: 'excel_importacion', base: 'costo_total', costo_total_cent: 16_200, regalo_cent: 10_000, itbis: 'no_sumar', tarjeta_pct: new D(6) });
    expect(r.cent).toBe(55_544);
  });
});

/** Factura leída: una línea con costo ilegible y otra con cantidad dudosa. */
const leida: FacturaExtraida = {
  proveedor: 'Medcrystal',
  numero_factura: 'B0100000123',
  fecha: '2026-11-10',
  moneda: 'DOP',
  subtotal: '1550.00',
  descuento_general: null,
  impuestos: null,
  impuestos_incluidos_en_precios: 'si',
  impuesto_pct: '18',
  envio: '60.00',
  total: '1610.00',
  lineas: [
    { referencia: 'AR-77', descripcion: 'Aretes corazón', cantidad: '2', unidad: 'par', costo_unitario: '350.00', descuento_pct: null, importe_linea: '700.00', campos_inciertos: [] },
    { referencia: 'CO-12', descripcion: 'Collar luna', cantidad: '2', unidad: null, costo_unitario: '425.00', descuento_pct: null, importe_linea: '850.00', campos_inciertos: ['cantidad'] },
    { referencia: null, descripcion: 'Cadena (borrosa)', cantidad: '1', unidad: null, costo_unitario: null, descuento_pct: null, importe_linea: null, campos_inciertos: ['costo_unitario', 'referencia'] },
  ],
  campos_inciertos: [],
  observaciones: ['La tercera línea está parcialmente tapada.'],
} as unknown as FacturaExtraida;

describe('Factura → borrador → precio → código (sin pasos automáticos)', () => {
  it('lee con la copia reducida, deja dudosos marcados, calcula costo con envío y precio del Excel, y no asigna ni confirma', async () => {
    const recibidos: { tam: number; mime: string }[] = [];
    const e = await crearEntorno({
      extractor: async (buf, mime) => {
        recibidos.push({ tam: buf.length, mime });
        return { estado: 'completada', datos: leida, modelo: 'simulado' };
      },
    });
    // Regla del proveedor como en el Excel, guardada con el nombre de la hoja.
    const prov = await e.pedir('POST', '/api/proveedores', { nombre: 'MED CRYSTAL' });
    await e.pedir('PUT', `/api/proveedores/${prov.json.id}/reglas`, { modelo_precio: 'excel_local', base_precio: 'costo_factura', multiplicador: '2', regalo_precio_cent: 10_000, comision_tarjeta_pct: '7', itbis_venta: 'pendiente', metodo_envio: 'cantidad' });

    const lectura = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
    const original = png();
    const r = await e.subir('/api/compras/factura', [
      { nombre: 'factura.png', datos: original, tipo: 'image/png' },
      { nombre: 'lectura.jpg', datos: lectura, tipo: 'image/jpeg', campo: 'lectura' },
    ]);
    expect(r.status).toBe(200);
    expect(recibidos).toEqual([{ tam: lectura.length, mime: 'image/jpeg' }]); // se leyó la copia reducida
    const id = r.json.id_compra;
    let d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.compra.estado_compra).toBe('en_revision');
    expect(d.compra.documento_original).toBeTruthy();
    expect(d.compra.documento_lectura).toBeTruthy();
    expect(d.lineas).toHaveLength(3);
    expect(d.lineas[0]).toMatchObject({ codigo_proveedor: 'AR-77', descripcion_original: 'Aretes corazón', cantidad_comprada: 2, unidad_compra: 'par', costo_unitario_origen: '350', importe_linea_origen: '700' });
    expect(d.lineas[1].campos_inciertos).toContain('cantidad_comprada');
    expect(d.lineas[2].costo_unitario_origen).toBeNull(); // ilegible: queda pendiente, no se inventa
    expect(d.lineas[2].campos_inciertos).toContain('costo_unitario_origen');

    // Corregir: quitar la línea ilegible y añadir otra escrita a mano.
    const lineas = d.lineas.slice(0, 2).map((l: Record<string, unknown>) => ({ id_linea_compra: l.id_linea_compra, codigo_proveedor: l.codigo_proveedor, descripcion_original: l.descripcion_original, unidad_compra: l.unidad_compra, cantidad_comprada: l.cantidad_comprada, costo_unitario_origen: l.costo_unitario_origen, importe_linea_origen: l.importe_linea_origen, campos_inciertos: [] }));
    lineas.push({ descripcion_original: 'Cadena fina', cantidad_comprada: 1, costo_unitario_origen: '60.00', campos_inciertos: [] } as never);
    await e.pedir('PATCH', `/api/compras/${id}`, { subtotal_mercancia_cent: 161_000, total_pagado_cent: 167_000, metodo_prorrateo: 'cantidad' });
    d = (await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas })).json;

    // Envío RD$60 por cantidad entre 5 unidades = RD$12 por unidad, guardado aparte; el costo del producto es solo el neto.
    expect(d.lineas.map((l: { envio_unitario_cent: number }) => l.envio_unitario_cent)).toEqual([1200, 1200, 1200]);
    expect(d.lineas[0].costo_unitario_total_cent).toBe(35_000);
    // Precio sugerido como el Excel: 350×2 + 100 + 7 % de (700 + 100 + 12) = 856.84. Sin ITBIS (sin confirmar).
    expect(d.lineas[0].precio_sugerido_cent).toBe(85_684);
    expect(d.calculo.avisos.some((a: { codigo: string }) => a.codigo === 'itbis_venta_pendiente')).toBe(true);
    // Nada se aprueba, asigna ni confirma solo.
    expect(d.lineas.every((l: { precio_venta_final_cent: number | null; precio_estado: string; codigo_producto: string | null }) => l.precio_venta_final_cent === null && l.precio_estado === 'pendiente' && l.codigo_producto === null)).toBe(true);
    expect(d.compra.estado_compra).toBe('en_revision');

    // Ajustar y aprobar el precio final (redondeado a mano, como en el Excel).
    const ap = await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: d.lineas[0].id_linea_compra, precio_venta_final_cent: 85_000 }] });
    expect(ap.status).toBe(200);
    expect(ap.json.lineas[0]).toMatchObject({ precio_venta_final_cent: 85_000, precio_estado: 'aprobado', codigo_producto: null });
    expect(ap.json.compra.estado_compra).toBe('en_revision');

    // Leer de nuevo usa también la copia reducida.
    recibidos.length = 0;
    await e.pedir('POST', `/api/compras/${id}/extraer`);
    expect(recibidos[0]?.mime).toBe('image/jpeg');
  });

  it('una foto pesada sin copia reducida no se envía al servicio y se explica cómo seguir', async () => {
    const { crearExtractor } = await import('../src/server/servicios/extraccion.js');
    const { configPrueba } = await import('./ayuda.js');
    const ex = crearExtractor(configPrueba({ extraccion: { proveedor: 'anthropic', apiKey: 'clave-falsa', modelo: 'claude-opus-5-5' } }));
    const r = await ex(Buffer.alloc(4 * 1024 * 1024), 'image/jpeg');
    expect(r).toMatchObject({ estado: 'fallida' });
    expect((r as { error: string }).error).toContain('5 MB');
  });
});

describe('Fórmula de precio escrita en la factura', () => {
  it('base = (neto + envío unitario) × 2; tarjeta e impuesto sobre la misma base; + empaque; sin redondeo', async () => {
    const { precioSugeridoFactura } = await import('../src/server/dominio/costos.js');
    // Medcrystal: neto 387 + envío 13 = 400 × 2 = 800; tarjeta 5 % = 40; impuesto 18 % = 144; empaque 25 → 1,009
    const p = precioSugeridoFactura({ neto_cent: 38_700, envio_unitario_cent: 1_300, tarjeta_pct: new D(5), impuesto_pct: new D(18), empaque_cent: 2_500 });
    expect(p.desglose).toMatchObject({ base_cent: 80_000, tarjeta_cent: 4_000, impuesto_cent: 14_400, empaque_cent: 2_500, sugerido_cent: 100_900 });
    // Centavos sin redondeo comercial: 333.33 → base 666.66; 5,5 % = 36.67 (36.6663)
    const q = precioSugeridoFactura({ neto_cent: 33_333, envio_unitario_cent: 0, tarjeta_pct: new D('5.5'), impuesto_pct: new D(0), empaque_cent: 0 });
    expect(q.cent).toBe(70_333);
  });

  it('se guarda en la factura, acepta cero, reparte el envío por cantidad, calcula sin código y conserva precios aprobados', async () => {
    const llamadas: number[] = [];
    const e = await crearEntorno({ extractor: async () => { llamadas.push(1); return { estado: 'fallida', error: 'no debe llamarse' }; } });
    // Una regla de proveedor existente no debe imponerse si la factura trae sus valores.
    const prov = await e.pedir('POST', '/api/proveedores', { nombre: 'MED CRYSTAL' });
    await e.pedir('PUT', `/api/proveedores/${prov.json.id}/reglas`, { modelo_precio: 'excel_local', multiplicador: '2', regalo_precio_cent: 10_000, comision_tarjeta_pct: '7' });
    const c = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP' });
    const id = c.json.id_compra ?? c.json.id;
    await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: [
        { descripcion_original: 'Aretes', cantidad_comprada: 20, costo_unitario_origen: '400', campos_inciertos: [] },
        { descripcion_original: 'Collar', cantidad_comprada: 10, costo_unitario_origen: '361', campos_inciertos: [] },
      ],
    });
    let d = (await e.pedir('PATCH', `/api/compras/${id}`, { envio_total_cent: 39_000, metodo_prorrateo: 'cantidad', empaque_unitario_cent: 0, tarjeta_pct: '0', impuesto_venta_pct: '0' })).json;
    d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.compra).toMatchObject({ empaque_unitario_cent: 0, tarjeta_pct: '0', impuesto_venta_pct: '0' });
    expect(d.lineas.map((l: { envio_unitario_cent: number }) => l.envio_unitario_cent)).toEqual([1_300, 1_300]);
    expect(d.lineas.map((l: { precio_sugerido_cent: number }) => l.precio_sugerido_cent)).toEqual([81_300, 73_500]); // 400×2 + 13, 361×2 + 13
    expect(d.lineas[0].codigo_producto).toBeNull();

    // Aprobar un precio final ajustado a mano; luego cambiar tarjeta/impuesto/empaque y recalcular.
    await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: d.lineas[0].id_linea_compra, precio_venta_final_cent: 85_000 }] });
    await e.pedir('PATCH', `/api/compras/${id}`, { empaque_unitario_cent: 2_500, tarjeta_pct: '5', impuesto_venta_pct: '18' });
    d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    // Base 400 × 2 = 800 → + envío 13 + empaque 25 + impuesto 18 % 144 + tarjeta 5 % 40 = 1,022.00
    expect(d.lineas[0].precio_sugerido_cent).toBe(102_200);
    expect(d.lineas[0].desglose_precio).toMatchObject({ formula: 3, impuesto_compra_cent: 0, costo_cent: 40_000, base_cent: 80_000, envio_unitario_cent: 1_300, tarjeta_cent: 4_000, impuesto_cent: 14_400, empaque_cent: 2_500 });
    expect(d.lineas[0]).toMatchObject({ precio_venta_final_cent: 85_000, precio_estado: 'aprobado' }); // el aprobado no cambia
    expect(d.lineas[0].empaque_unitario_cent).toBe(2_500); // se guarda aparte, como referencia del precio
    expect(d.lineas[0].costo_unitario_total_cent).toBe(40_000); // costo = solo neto: sin envío ni empaque
    expect(d.lineas[0].envio_unitario_cent).toBe(1_300); // el envío se guarda aparte
    // El envío cuenta en el total de la factura; el empaque no altera el total ni su cuadre.
    expect(d.calculo.totales.total_calculado_dop_cent).toBe(20 * 40_000 + 10 * 36_100 + 39_000);
    expect(llamadas).toHaveLength(0); // ningún cálculo llama al servicio de lectura
    // Porcentaje fuera de rango: no se guarda
    const mal = await e.pedir('PATCH', `/api/compras/${id}`, { tarjeta_pct: '-1' });
    expect(mal.status).toBe(400);
  });

  it('fórmula vigente: base = neto × 2; sugerido = base + envío + empaque + % impuesto y % tarjeta sobre la base', async () => {
    const { precioSugeridoFactura } = await import('../src/server/dominio/costos.js');
    const p = precioSugeridoFactura({ neto_cent: 38_700, envio_unitario_cent: 1_300, tarjeta_pct: new D(5), impuesto_pct: new D(18), empaque_cent: 2_500, formula: 2 });
    // 387 × 2 = 774; + 13 + 25 + 139.32 + 38.70 = 990.02
    expect(p.desglose).toMatchObject({ base_cent: 77_400, impuesto_cent: 13_932, tarjeta_cent: 3_870, sugerido_cent: 99_002 });
  });

  it('un borrador anterior conserva su fórmula hasta que se pide; al pedirlo cambia solo ese borrador y conserva el precio aprobado', async () => {
    const llamadas: number[] = [];
    const e = await crearEntorno({ extractor: async () => { llamadas.push(1); return { estado: 'fallida', error: 'no debe llamarse' }; } });
    const nueva = async () => {
      const c = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', impuesto_tratamiento: 'incluido', fecha_compra: '2026-12-01' });
      const id = c.json.id_compra ?? c.json.id;
      await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: [{ descripcion_original: 'Aretes', cantidad_comprada: 30, costo_unitario_origen: '387', campos_inciertos: [] }] });
      await e.pedir('PATCH', `/api/compras/${id}`, { envio_total_cent: 39_000, metodo_prorrateo: 'cantidad', empaque_unitario_cent: 2_500, tarjeta_pct: '5', impuesto_venta_pct: '18' });
      return id as number;
    };
    const a = await nueva();
    const b = await nueva();
    // Simula dos borradores creados antes del cambio (fórmula anterior).
    e.ctx.db.prepare('UPDATE compras SET formula_precio = NULL WHERE id_compra IN (?, ?)').run(a, b);
    await e.pedir('POST', `/api/compras/${a}/recalcular`);
    await e.pedir('POST', `/api/compras/${b}/recalcular`);
    let d = (await e.pedir('GET', `/api/compras/${a}`)).json;
    expect(d.lineas[0].costo_unitario_total_cent).toBe(40_000); // anterior: neto + envío
    await e.pedir('POST', `/api/compras/${a}/precios`, { precios: [{ id_linea_compra: d.lineas[0].id_linea_compra, precio_venta_final_cent: 99_500 }] });
    const otraAntes = e.ctx.db.prepare('SELECT * FROM lineas_compra WHERE id_compra = ?').get(b);

    d = (await e.pedir('POST', `/api/compras/${a}/formula-vigente`)).json;
    expect(d.compra.formula_precio).toBe(3);
    expect(d.lineas[0]).toMatchObject({ costo_unitario_total_cent: 38_700, envio_unitario_cent: 1_300, empaque_unitario_cent: 2_500, precio_sugerido_cent: 99_002, precio_venta_final_cent: 99_500, precio_estado: 'aprobado' });
    expect(d.calculo.totales.total_calculado_dop_cent).toBe(30 * 38_700 + 39_000); // RD$12,000: el envío cuenta, el empaque no
    // El otro borrador no cambió.
    expect(e.ctx.db.prepare('SELECT * FROM lineas_compra WHERE id_compra = ?').get(b)).toEqual(otraAntes);
    expect(e.ctx.db.prepare('SELECT formula_precio FROM compras WHERE id_compra = ?').get(b)).toEqual({ formula_precio: null });
    expect(llamadas).toHaveLength(0);
  });

  it('fórmula 3: el impuesto de compra cobrado aparte se reparte una vez y entra en el costo; el % para precio no toca el costo', async () => {
    const e = await crearEntorno();
    const c = await e.pedir('POST', '/api/compras', { proveedor: 'Proveedor X', moneda: 'DOP' });
    const id = c.json.id_compra ?? c.json.id;
    await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: [
        { descripcion_original: 'A', cantidad_comprada: 3, costo_unitario_origen: '100', campos_inciertos: [] },
        { descripcion_original: 'B', cantidad_comprada: 1, costo_unitario_origen: '200', campos_inciertos: [] },
      ],
    });
    // Neto 300 + 200 = 500; impuesto de compra cobrado aparte RD$90 → A 54 (18/u), B 36. Envío 40 por cantidad = 10/u.
    let d = (await e.pedir('PATCH', `/api/compras/${id}`, { impuesto_tratamiento: 'agregar', impuestos_factura_cent: 9_000, envio_total_cent: 4_000, metodo_prorrateo: 'cantidad', empaque_unitario_cent: 2_000, tarjeta_pct: '5', impuesto_venta_pct: '18', total_pagado_cent: 63_000 })).json;
    d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.compra.formula_precio).toBe(3);
    expect(d.lineas.map((l: { impuesto_unitario_cent: number }) => l.impuesto_unitario_cent)).toEqual([1_800, 3_600]);
    expect(d.lineas.map((l: { costo_unitario_total_cent: number }) => l.costo_unitario_total_cent)).toEqual([11_800, 23_600]);
    // A: base 236; + envío 10 + empaque 20 + tarjeta 11.80 + impuesto para precio 42.48 = 320.28
    expect(d.lineas[0].precio_sugerido_cent).toBe(32_028);
    expect(d.lineas[0].desglose_precio).toMatchObject({ formula: 3, impuesto_compra_cent: 1_800, costo_cent: 11_800, base_cent: 23_600, tarjeta_cent: 1_180, impuesto_cent: 4_248 });
    // Lo pagado: 500 + 90 de impuesto (una sola vez) + 40 de envío = 630. El % para precio y el empaque no cuentan.
    expect(d.calculo.totales.total_calculado_dop_cent).toBe(63_000);
    expect(d.calculo.avisos.some((a: { codigo: string }) => a.codigo === 'total_no_cuadra')).toBe(false);

    // Impuesto ya incluido: no se suma otra vez.
    d = (await e.pedir('PATCH', `/api/compras/${id}`, { impuesto_tratamiento: 'incluido', total_pagado_cent: 54_000 })).json;
    d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.lineas.map((l: { costo_unitario_total_cent: number }) => l.costo_unitario_total_cent)).toEqual([10_000, 20_000]);
    expect(d.calculo.totales.total_calculado_dop_cent).toBe(54_000);
  });
});
