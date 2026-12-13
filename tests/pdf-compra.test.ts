import { describe, it, expect } from 'vitest';
import { crearEntorno } from './ayuda.js';
import { datosPdfCompra } from '../src/server/servicios/pdfCompra.js';

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;

/** Instantánea de todas las tablas que el PDF no debe tocar. */
function huella(e: Entorno) {
  const db = e.ctx.db;
  return ['compras', 'lineas_compra', 'productos', 'movimientos_inventario', 'operaciones_sync', 'auditoria', 'documentos', 'existencias']
    .map((t) => {
      try {
        return JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all());
      } catch {
        return `${t}:no existe`;
      }
    })
    .join('|');
}

async function compraPrueba(e: Entorno) {
  // Compra ficticia: 2 líneas, envío RD$30 por cantidad, una línea con precio aprobado y otra sin código ni precio.
  const c = await e.pedir('POST', '/api/compras', {
    proveedor: 'Proveedor Ficticio', numero_factura: 'F-001', fecha_compra: '2026-12-07', moneda: 'DOP',
    impuesto_tratamiento: 'incluido', envio_total_cent: 3000, metodo_prorrateo: 'cantidad', total_pagado_cent: 3000 + 2 * 35000 + 42000,
  });
  const id = c.json.id_compra as number;
  const l = await e.pedir('PUT', `/api/compras/${id}/lineas`, {
    lineas: [
      { codigo_producto: 'T01', descripcion_original: 'Aretes de prueba', codigo_proveedor: 'REF-9', cantidad_comprada: 2, costo_unitario_origen: '350', campos_inciertos: [] },
      { codigo_producto: null, descripcion_original: 'Cadena de prueba', cantidad_comprada: 1, costo_unitario_origen: '420', campos_inciertos: [], codigo_pendiente_motivo: 'Por decidir' },
    ],
  });
  const idLinea = l.json.lineas[0].id_linea_compra as number;
  await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: idLinea, precio_venta_final_cent: 89500 }] });
  return id;
}

describe('PDF interno de compra para Invoice Manager', () => {
  it('separa costo de compra y precio de venta aprobado; los totales no incluyen precios de venta', async () => {
    const e = await crearEntorno({});
    const id = await compraPrueba(e);
    const d = datosPdfCompra(e.ctx.db, id);
    expect(d.borrador).toBe(true);
    expect(d.filas[0]).toMatchObject({ codigo: 'T01', cantidad: 2, costo_unitario_cent: 35000, importe_compra_cent: 70000, precio_venta_aprobado_cent: 89500, codigo_proveedor: 'REF-9' });
    expect(d.filas[1]).toMatchObject({ codigo: null, cantidad: 1, costo_unitario_cent: 42000, precio_venta_aprobado_cent: null });
    expect(d.totales.suma_lineas_cent).toBe(112000);
    expect(d.totales.envio_cent).toBe(3000);
    expect(d.totales.total_compra_cent).toBe(115000); // sin precios de venta
    expect(d.totales.ajuste_redondeo_cent).toBe(0);
    expect(d.avisos.join(' ')).toMatch(/sin código Lunett/);
    expect(d.avisos.join(' ')).toMatch(/sin precio de venta final aprobado/);
  });

  it('descargar el PDF no modifica datos ni registra operaciones', async () => {
    const e = await crearEntorno({});
    const id = await compraPrueba(e);
    const antes = huella(e);
    const r = await e.app.inject({ method: 'GET', url: `/api/compras/${id}/pdf-interno`, headers: { cookie: e.cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(String(r.headers['content-disposition'])).toMatch(/documento interno de compra/);
    expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(huella(e)).toBe(antes);
  });

  it('compra confirmada: usa los valores guardados y no cambia nada', async () => {
    const e = await crearEntorno({});
    const id = await compraPrueba(e);
    await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: (await e.pedir('GET', `/api/compras/${id}`)).json.lineas.map((l: any) => ({
        id_linea_compra: l.id_linea_compra, codigo_producto: l.codigo_producto ?? 'T02', descripcion_original: l.descripcion_original,
        codigo_proveedor: l.codigo_proveedor, cantidad_comprada: l.cantidad_comprada, costo_unitario_origen: l.costo_unitario_origen, campos_inciertos: [],
      })),
    });
    const conf = await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true, aceptarDuplicado: true });
    expect(conf.status).toBe(200);
    const antes = huella(e);
    const d = datosPdfCompra(e.ctx.db, id);
    expect(d.borrador).toBe(false);
    expect(d.filas.map((f) => f.codigo)).toEqual(['T01', 'T02']);
    expect(d.totales.total_compra_cent).toBe(115000);
    const r = await e.app.inject({ method: 'GET', url: `/api/compras/${id}/pdf-interno`, headers: { cookie: e.cookie } });
    expect(r.statusCode).toBe(200);
    expect(huella(e)).toBe(antes);
  });

  it('no se genera para compras históricas del Excel ni anuladas, ni sin sesión', async () => {
    const e = await crearEntorno({});
    const db = e.ctx.db;
    const hist = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra) VALUES ('ROEL','DOP','excel','referencia_historica')`).run().lastInsertRowid);
    const anul = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra) VALUES ('ROEL','DOP','manual','anulada')`).run().lastInsertRowid);
    expect((await e.pedir('GET', `/api/compras/${hist}/pdf-interno`)).status).toBe(422);
    expect((await e.pedir('GET', `/api/compras/${anul}/pdf-interno`)).status).toBe(422);
    const r = await e.app.inject({ method: 'GET', url: `/api/compras/${hist}/pdf-interno` });
    expect(r.statusCode).toBe(401);
  });
});
