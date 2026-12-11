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
    await e.pedir('PATCH', `/api/compras/${id}`, { subtotal_mercancia_cent: 161_000, total_pagado_cent: 167_000 });
    d = (await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas })).json;

    // Envío RD$60 por cantidad entre 5 unidades = RD$12 por unidad; costo total = neto + envío.
    expect(d.lineas.map((l: { envio_unitario_cent: number }) => l.envio_unitario_cent)).toEqual([1200, 1200, 1200]);
    expect(d.lineas[0].costo_unitario_total_cent).toBe(36_200);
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
    expect(d.lineas.map((l: { precio_sugerido_cent: number }) => l.precio_sugerido_cent)).toEqual([82_600, 74_800]); // (400+13)×2, (361+13)×2
    expect(d.lineas[0].codigo_producto).toBeNull();

    // Aprobar un precio final ajustado a mano; luego cambiar tarjeta/impuesto/empaque y recalcular.
    await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: d.lineas[0].id_linea_compra, precio_venta_final_cent: 85_000 }] });
    await e.pedir('PATCH', `/api/compras/${id}`, { empaque_unitario_cent: 2_500, tarjeta_pct: '5', impuesto_venta_pct: '18' });
    d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    // 826 base → +5 % 41.30 +18 % 148.68 + 25 = 1,040.98
    expect(d.lineas[0].precio_sugerido_cent).toBe(104_098);
    expect(d.lineas[0].desglose_precio).toMatchObject({ base_cent: 82_600, tarjeta_cent: 4_130, impuesto_cent: 14_868, empaque_cent: 2_500 });
    expect(d.lineas[0]).toMatchObject({ precio_venta_final_cent: 85_000, precio_estado: 'aprobado' }); // el aprobado no cambia
    expect(d.lineas[0].empaque_unitario_cent).toBe(2_500); // se guarda aparte, como referencia del precio
    expect(d.lineas[0].costo_unitario_total_cent).toBe(40_000 + 1_300); // costo = neto + envío, sin empaque
    // El empaque no altera el total de la factura ni su cuadre.
    expect(d.calculo.totales.total_calculado_dop_cent).toBe(20 * 40_000 + 10 * 36_100 + 39_000);
    expect(llamadas).toHaveLength(0); // ningún cálculo llama al servicio de lectura
    // Porcentaje fuera de rango: no se guarda
    const mal = await e.pedir('PATCH', `/api/compras/${id}`, { tarjeta_pct: '-1' });
    expect(mal.status).toBe(400);
  });
});

describe('Empaque fuera del costo en compras ya confirmadas', () => {
  it('las identifica sin cambiarlas y solo las corrige cuando se pide, sin tocar precios ni inventario', async () => {
    const e = await crearEntorno({});
    const db = e.ctx.db;
    // Compra histórica con el criterio anterior: costo 382.50 + empaque 80 = 462.50, precio aprobado 900.
    const id = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra, fecha_compra) VALUES ('MED CRYSTAL','DOP','excel','referencia_historica','2025-11-22')`).run().lastInsertRowid);
    db.prepare(`INSERT INTO lineas_compra (id_compra, orden, codigo_producto, descripcion_original, cantidad_comprada, costo_unitario_neto_cent, envio_unitario_cent, empaque_unitario_cent, costo_unitario_total_cent, precio_venta_final_cent, precio_estado)
                VALUES (?,1,'M01','Aretes',2,38250,0,8000,46250,90000,'aprobado')`).run(id);
    const antes = await e.pedir('GET', '/api/compras/revision-empaque');
    expect(antes.json.compras).toMatchObject([{ id_compra: id, lineas: 1, empaque_min_cent: 8000 }]);
    // Identificar no modifica nada.
    expect((db.prepare('SELECT costo_unitario_total_cent c FROM lineas_compra WHERE id_compra=?').get(id) as { c: number }).c).toBe(46_250);

    const r = await e.pedir('POST', '/api/compras/revision-empaque/aplicar', { ids: [id] });
    expect(r.json).toEqual({ compras: 1, lineas: 1 });
    const l = db.prepare('SELECT * FROM lineas_compra WHERE id_compra=?').get(id) as Record<string, number | string>;
    expect(l).toMatchObject({ costo_unitario_total_cent: 38_250, empaque_unitario_cent: 8_000, precio_venta_final_cent: 90_000, precio_estado: 'aprobado', cantidad_comprada: 2 });
    // Repetir no resta dos veces.
    const otra = await e.pedir('POST', '/api/compras/revision-empaque/aplicar', { ids: [id] });
    expect(otra.json).toEqual({ compras: 0, lineas: 0 });
    expect((await e.pedir('GET', '/api/compras/revision-empaque')).json.compras).toHaveLength(0);
    // No se crea ningún gasto automático.
    const tablas = (db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%gasto%'`).all() as { name: string }[]).map((t) => t.name);
    for (const t of tablas) expect((db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n).toBe(0);
  });
});
