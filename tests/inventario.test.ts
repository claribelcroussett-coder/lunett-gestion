import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { crearEntorno } from './ayuda.js';

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;

async function compraConfirmada(e: Entorno, lineas: { codigo: string | null; cantidad: number; costo: string; desc?: string }[], proveedor = 'Medcrystal') {
  const c = await e.pedir('POST', '/api/compras', { proveedor, moneda: 'DOP', impuesto_tratamiento: 'incluido', fecha_compra: '2026-12-01' });
  const id = c.json.id_compra;
  await e.pedir('PUT', `/api/compras/${id}/lineas`, {
    lineas: lineas.map((l) => ({ codigo_producto: l.codigo, descripcion_original: l.desc ?? `Artículo ${l.codigo}`, cantidad_comprada: l.cantidad, costo_unitario_origen: l.costo, campos_inciertos: [], codigo_pendiente_motivo: l.codigo ? null : 'Por decidir' })),
  });
  const r = await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true, aceptarDuplicado: true });
  if (r.status !== 200) console.log(JSON.stringify(r.json));
  expect(r.status).toBe(200);
  return id as number;
}
const stock = async (e: Entorno, codigo: string) => (await e.pedir('GET', `/api/inventario/historial/${codigo}`)).json.cantidad as number;

describe('Datos existentes intactos', () => {
  it('consultar no guarda; un borrador anterior conserva el empaque en el costo; una compra nueva lo separa', async () => {
    const e = await crearEntorno({});
    const db = e.ctx.db;
    // Borrador creado antes del cambio (empaque_separado vacío) con valores guardados.
    const viejo = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra, empaque_unitario_cent) VALUES ('Medcrystal','DOP','manual','en_revision', 2500)`).run().lastInsertRowid);
    db.prepare(`INSERT INTO lineas_compra (id_compra, orden, descripcion_original, cantidad_comprada, costo_unitario_origen, costo_unitario_total_cent, precio_sugerido_cent) VALUES (?,0,'Aretes',2,'350',11111,22222)`).run(viejo);
    const antes = JSON.stringify(db.prepare('SELECT * FROM lineas_compra WHERE id_compra=?').all(viejo));
    const d = (await e.pedir('GET', `/api/compras/${viejo}`)).json;
    expect(JSON.stringify(db.prepare('SELECT * FROM lineas_compra WHERE id_compra=?').all(viejo))).toBe(antes); // nada cambió al consultar
    expect(d.calculo_sin_guardar).toBe(true);
    expect(d.lineas[0].costo_unitario_total_cent).toBe(35_000 + 2_500); // criterio anterior: empaque en el costo
    // Solo al pedirlo se guarda
    await e.pedir('POST', `/api/compras/${viejo}/recalcular`);
    expect((db.prepare('SELECT costo_unitario_total_cent c FROM lineas_compra WHERE id_compra=?').get(viejo) as { c: number }).c).toBe(37_500);

    const nueva = (await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', empaque_unitario_cent: 2500 })).json.id_compra;
    const n = (await e.pedir('PUT', `/api/compras/${nueva}/lineas`, { lineas: [{ descripcion_original: 'Aretes', cantidad_comprada: 2, costo_unitario_origen: '350', campos_inciertos: [] }] })).json;
    expect(n.lineas[0].costo_unitario_total_cent).toBe(35_000); // regla nueva: sin empaque
    expect(n.lineas[0].empaque_unitario_cent).toBe(2_500);
  });

  it('compras ya confirmadas no generan movimientos ni cambian sus costos', async () => {
    const e = await crearEntorno({});
    const db = e.ctx.db;
    const id = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra, confirmada_en) VALUES ('ROEL','DOP','manual','confirmada','2026-01-01T00:00:00Z')`).run().lastInsertRowid);
    db.prepare(`INSERT INTO lineas_compra (id_compra, orden, codigo_producto, cantidad_comprada, costo_unitario_neto_cent, empaque_unitario_cent, costo_unitario_total_cent) VALUES (?,0,'A001',5,20000,10000,30000)`).run(id);
    await e.pedir('GET', `/api/compras/${id}`);
    expect((db.prepare('SELECT costo_unitario_total_cent c FROM lineas_compra WHERE id_compra=?').get(id) as { c: number }).c).toBe(30_000);
    expect((db.prepare('SELECT COUNT(*) n FROM movimientos_inventario').get() as { n: number }).n).toBe(0);
  });
});

describe('Entradas por compras', () => {
  it('el borrador no suma; confirmar suma una vez; anular registra el inverso; el código asignado después suma una vez', async () => {
    const e = await crearEntorno({});
    const c = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP' });
    await e.pedir('PUT', `/api/compras/${c.json.id_compra}/lineas`, { lineas: [{ codigo_producto: 'M90', descripcion_original: 'Aretes', cantidad_comprada: 3, costo_unitario_origen: '100', campos_inciertos: [] }] });
    expect(await stock(e, 'M90')).toBe(0); // borrador: no suma

    const id = await compraConfirmada(e, [{ codigo: 'M91', cantidad: 4, costo: '100' }, { codigo: null, cantidad: 2, costo: '50', desc: 'Sin código' }]);
    expect(await stock(e, 'M91')).toBe(4);
    await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true }); // confirmar dos veces
    expect(await stock(e, 'M91')).toBe(4);

    // Código asignado después de confirmar: suma una vez, aunque se guarde dos veces
    const d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    const lineas = d.lineas.map((l: { id_linea_compra: number; codigo_producto: string | null }) => ({ id_linea_compra: l.id_linea_compra, codigo_producto: l.codigo_producto ?? 'M92' }));
    await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas });
    await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas });
    expect(await stock(e, 'M92')).toBe(2);
    // Cambiar el código de una línea que ya sumó: se rechaza
    const mal = await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: lineas.map((l: { id_linea_compra: number; codigo_producto: string }) => ({ ...l, codigo_producto: l.codigo_producto === 'M91' ? 'M99' : l.codigo_producto })) });
    expect(mal.status).toBe(409);

    await e.pedir('POST', `/api/compras/${id}/anular`, { motivo: 'Factura equivocada' });
    await e.pedir('POST', `/api/compras/${id}/anular`, { motivo: 'Otra vez' });
    expect(await stock(e, 'M91')).toBe(0);
    const h = (await e.pedir('GET', '/api/inventario/historial/M91')).json;
    expect(h.movimientos.map((m: { tipo: string; cantidad: number }) => [m.tipo, m.cantidad])).toEqual([['anulacion_compra', -4], ['entrada_compra', 4]]);
    expect(h.movimientos[1].origen).toContain(`Compra #${id}`);
  });
});

describe('Inventario inicial', () => {
  it('manual: marca vacíos, desconocidos, repetidos y negativos sin resolverlos; aplica y concilia sin contar dos veces', async () => {
    const e = await crearEntorno({});
    const previa = await compraConfirmada(e, [{ codigo: 'A1', cantidad: 5, costo: '100' }, { codigo: 'B1', cantidad: 2, costo: '100' }]);
    const corte = (await e.pedir('POST', '/api/inventario/cortes', { fecha_corte: new Date().toISOString() })).json.id;
    let d = (await e.pedir('PUT', `/api/inventario/cortes/${corte}`, {
      lineas: [
        { codigo: 'A1', descripcion: 'Aretes', cantidad: '7' },
        { codigo: '', descripcion: 'Sin código', cantidad: '1' },
        { codigo: 'ZZ9', descripcion: 'Desconocido', cantidad: '1' },
        { codigo: 'B1', descripcion: 'Collar', cantidad: '-2' },
        { codigo: 'A1', descripcion: 'Repetido', cantidad: '1' },
      ],
    })).json;
    expect(d.lineas.map((l: { revision: string[] }) => l.revision)).toEqual([['duplicado'], ['vacio'], ['desconocido'], ['negativo'], ['duplicado']]);
    // La compra confirmada antes del corte se sugiere como incluida (editable)
    expect(d.compras.find((c: { id_compra: number }) => c.id_compra === previa)).toMatchObject({ incluida: true, antes_del_corte: true });
    const bloq = await e.pedir('POST', `/api/inventario/cortes/${corte}/aplicar`);
    expect(bloq.status).toBe(422);
    expect(await stock(e, 'A1')).toBe(5); // nada se aplicó

    d = (await e.pedir('PUT', `/api/inventario/cortes/${corte}`, {
      lineas: [
        { codigo: 'A1', descripcion: 'Aretes', cantidad: '7' },
        { codigo: '', descripcion: 'Sin código', cantidad: '1', incluir: false },
        { codigo: 'ZZ9', descripcion: 'Desconocido', cantidad: '1', incluir: false },
        { codigo: 'B1', descripcion: 'Collar', cantidad: '3' },
        { codigo: 'A1', descripcion: 'Repetido', cantidad: '1', incluir: false },
      ],
    })).json;
    expect(d.resumen.por_revisar).toBe(0);
    const ap = await e.pedir('POST', `/api/inventario/cortes/${corte}/aplicar`);
    expect(ap.json.movimientos).toBe(2);
    expect(await stock(e, 'A1')).toBe(7); // la compra previa ya estaba incluida en el conteo
    expect(await stock(e, 'B1')).toBe(3);
    expect((await e.pedir('POST', `/api/inventario/cortes/${corte}/aplicar`)).json.ya_aplicado).toBe(true);
    expect(await stock(e, 'A1')).toBe(7);

    // Entrada posterior al corte y ajuste posterior suman
    await compraConfirmada(e, [{ codigo: 'A1', cantidad: 2, costo: '100' }]);
    const clave = 'ajuste-prueba-0001';
    await e.pedir('POST', '/api/inventario/ajustes', { codigo: 'A1', cantidad: -1, nota: 'Pieza dañada', clave });
    await e.pedir('POST', '/api/inventario/ajustes', { codigo: 'A1', cantidad: -1, nota: 'Pieza dañada', clave }); // doble toque
    expect(await stock(e, 'A1')).toBe(8);
    const h = (await e.pedir('GET', '/api/inventario/historial/A1')).json;
    expect(h.movimientos.map((m: { tipo: string; cuenta: boolean }) => [m.tipo, m.cuenta])).toEqual([
      ['ajuste', true],
      ['entrada_compra', true],
      ['inicial', true],
      ['entrada_compra', false],
    ]);
    expect(h.movimientos[3].motivo_no_cuenta).toContain('conciliada');
  });

  it('archivo de Invoice Manager: detecta columnas, vista previa editable, registra el corte y no se aplica dos veces', async () => {
    const e = await crearEntorno({});
    await compraConfirmada(e, [{ codigo: 'C1', cantidad: 1, costo: '100' }, { codigo: 'C2', cantidad: 1, costo: '100' }]);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Stock');
    ws.addRow(['Informe de existencias']);
    ws.addRow(['Item Code', 'Item Name', 'Stock']);
    ws.addRow(['c1', 'Aretes', 10]);
    ws.addRow(['C2', 'Collar', 4]);
    ws.addRow([]);
    ws.addRow(['Total', null, 14]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const corte = new Date().toISOString();
    const r = await e.subir('/api/inventario/cortes/archivo', [{ nombre: 'existencias.xlsx', datos: buf }], { fecha_corte: corte });
    expect(r.status).toBe(200);
    const d = (await e.pedir('GET', `/api/inventario/cortes/${r.json.id}`)).json;
    expect(d.corte).toMatchObject({ origen: 'invoice_manager', archivo_nombre: 'existencias.xlsx', mapeo: { hoja: 'Stock', fila_encabezado: 2, codigo: 0, descripcion: 1, cantidad: 2 } });
    expect(d.lineas.map((l: { codigo: string; cantidad: string }) => [l.codigo, l.cantidad])).toEqual([['C1', '10'], ['C2', '4']]);
    // Concilia: la compra no estaba en el archivo → se desmarca y su entrada sí cuenta
    await e.pedir('PUT', `/api/inventario/cortes/${r.json.id}`, { compras_incluidas: [] });
    await e.pedir('POST', `/api/inventario/cortes/${r.json.id}/aplicar`);
    expect(await stock(e, 'C1')).toBe(11);
    // El mismo archivo otra vez: no se vuelve a sumar
    const otra = await e.subir('/api/inventario/cortes/archivo', [{ nombre: 'copia.xlsx', datos: buf }], { fecha_corte: corte });
    expect(otra.status).toBe(409);
    expect(await stock(e, 'C1')).toBe(11);
  });
});

describe('Exportar inventario a Excel', () => {
  it('dos hojas, filtros, encabezados repetidos, ajuste al ancho; no modifica el inventario', async () => {
    const e = await crearEntorno({});
    await compraConfirmada(e, [{ codigo: 'M10', cantidad: 3, costo: '350', desc: 'Aretes luna' }], 'Medcrystal');
    await compraConfirmada(e, [{ codigo: 'R10', cantidad: 2, costo: '200', desc: 'Collar sol' }], 'ROEL SD 2');
    const movs = () => JSON.stringify(e.ctx.db.prepare('SELECT * FROM movimientos_inventario').all());
    const antes = movs();
    const r = await e.app.inject({ method: 'GET', url: '/api/inventario/exportar?proveedor=MED%20CRYSTAL', headers: { cookie: e.cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toContain('Inventario Lunett');
    expect(movs()).toBe(antes);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.rawPayload as unknown as ArrayBuffer);
    const inv = wb.getWorksheet('Inventario')!;
    const conteo = wb.getWorksheet('Conteo físico')!;
    expect(inv.getRow(3).values).toEqual([undefined, 'Código Lunett', 'Descripción', 'Categoría', 'Proveedor', 'Cantidad disponible', 'Costo unitario', 'Precio de venta aprobado']);
    expect(inv.getRow(4).getCell(1).value).toBe('M10'); // filtro por proveedor (Medcrystal = MED CRYSTAL)
    expect(inv.getRow(4).getCell(5).value).toBe(3);
    expect(inv.getRow(4).getCell(6).value).toBe(350);
    expect(inv.getRow(5).getCell(1).value).toBe('Total');
    expect(String(inv.getCell(2, 1).value)).toMatch(/Exportado el \d{2}\/\d{2}\/\d{4}/);
    expect(conteo.getRow(3).values).toEqual([undefined, 'Código Lunett', 'Descripción', 'Cantidad', 'Precio de venta', 'Conteo físico']);
    for (const ws of [inv, conteo]) {
      expect(ws.pageSetup.printTitlesRow).toBe('3:3');
      expect(ws.pageSetup.fitToPage).toBe(true);
      expect(ws.pageSetup.fitToWidth).toBe(1);
      expect(ws.pageSetup.fitToHeight).toBe(0);
    }
    const r2 = await e.app.inject({ method: 'GET', url: '/api/inventario/exportar', headers: { cookie: e.cookie } });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(r2.rawPayload as unknown as ArrayBuffer);
    expect(wb2.getWorksheet('Inventario')!.rowCount).toBe(6); // título, fecha, encabezado, 2 códigos, total
  });

  it('sin sesión no se puede exportar', async () => {
    const e = await crearEntorno({});
    const r = await e.app.inject({ method: 'GET', url: '/api/inventario/exportar' });
    expect(r.statusCode).toBe(401);
  });
});
