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
