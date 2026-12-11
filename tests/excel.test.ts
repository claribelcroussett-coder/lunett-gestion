import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { crearEntorno, Entorno } from './ayuda.js';

/** Libro de prueba con la forma de "Inventario LUNETT.xlsx": hojas por proveedor, fórmulas, filas vacías, notas y subtotales. */
async function libroPrueba(precioNuevo = 1250) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Medcrystal');
  ws.addRow(['COMPRAS MEDCRYSTAL 2026']);
  ws.addRow(['Fecha', 'Factura', 'Código', 'Ref. proveedor', 'Descripción', 'Cantidad', 'Costo unit.', 'Envío', 'Costo total', 'Precio venta']);
  const fila = (r: number, fecha: Date | null, fact: string, cod: string, ref: string, desc: string, cant: number, costo: number, envio: number, precio: number | null) => {
    ws.addRow([fecha, fact, cod, ref, desc, cant, costo, envio, { formula: `G${r}+H${r}`, result: costo + envio }, precio]);
  };
  fila(3, new Date('2026-03-01'), 'A-1', 'LUN-TP-001', 'TPL2-16', 'Topo redondo ámbar', 2, 350, 13, 950);
  fila(4, new Date('2026-03-01'), 'A-1', 'LUN-JY-004', 'JY4', 'Joyero cuadrado', 12, 180, 13, 450);
  ws.addRow([null, null, null, null, null, null, null, null, { formula: 'G5+H5', result: 0 }, null]); // fila vacía con fórmula
  ws.addRow(['Nota: el envío de marzo se pagó en efectivo']);
  fila(7, new Date('2026-08-06'), 'B-7', 'LUN-TP-001', 'TPL2-16', 'Topo redondo ámbar', 2, 350, 13, precioNuevo); // reposición
  ws.addRow([null, null, null, null, 'Subtotal', 16, null, null, { formula: 'SUM(I3:I7)', result: 1089 }, null]);
  fila(9, null, '', 'LUN-BR-010', 'PBR6', 'Broche mariposa', 1, 550, 13, null); // sin fecha
  ws.getCell('J9').value = { formula: 'I9*2.5' } as ExcelJS.CellFormulaValue; // fórmula sin resultado guardado
  const g = wb.addWorksheet('Gastos');
  g.addRow(['Fecha', 'Concepto', 'Importe']);
  g.addRow([new Date('2026-04-01'), 'Bolsas de regalo', 1500]);
  const c = wb.addWorksheet('Componentes');
  c.addRow(['Código', 'Componente', 'Cantidad componente']);
  c.addRow(['LUN-COL-1', 'LUN-DIJ-1', 1]);
  c.addRow(['LUN-COL-1', 'LUN-CAD-1', 1]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function importar(e: Entorno, buf: Buffer) {
  const r = await e.subir('/api/importaciones/excel_inventario', [{ nombre: 'Inventario LUNETT.xlsx', datos: buf }]);
  expect(r.status).toBe(200);
  return r.json;
}

describe('Importador del Excel', () => {
  it('analiza hojas, detecta encabezados y fórmulas sin modificar el original', async () => {
    const e = await crearEntorno();
    const buf = await libroPrueba();
    const copia = Buffer.from(buf);
    const r = await importar(e, buf);
    expect(buf.equals(copia)).toBe(true);
    const med = r.analisis.find((h: { nombre: string }) => h.nombre === 'Medcrystal');
    expect(med.fila_encabezado).toBe(2);
    expect(med.tipo_sugerido).toBe('compras');
    const costoTotal = med.formulas.find((f: { letra: string }) => f.letra === 'I');
    expect(costoTotal.patrones[0].patron).toBe('=G{f}+H{f}');
    const precio = med.formulas.find((f: { letra: string }) => f.letra === 'J');
    expect(precio.sin_resultado).toBe(1);
    expect(r.analisis.find((h: { nombre: string }) => h.nombre === 'Gastos').tipo_sugerido).toBe('gastos');
  });

  it('clasifica filas, muestra conflictos, aplica sin duplicar y selecciona el precio más reciente', async () => {
    const e = await crearEntorno();
    const r = await importar(e, await libroPrueba());
    const mapeo = {
      Medcrystal: { tipo: 'compras', fila_encabezado: 2, proveedor: 'Medcrystal', columnas: { fecha: 0, numero_factura: 1, codigo_producto: 2, codigo_proveedor: 3, descripcion: 4, cantidad: 5, costo_unitario: 6, envio_unitario: 7, costo_total_unitario: 8, precio_venta_final: 9 } },
      Gastos: { tipo: 'gastos', fila_encabezado: 1, columnas: { fecha: 0, concepto: 1, importe: 2 } },
      Componentes: { tipo: 'componentes', fila_encabezado: 1, columnas: { codigo_producto: 0, componente: 1, cantidad_componente: 2 } },
    };
    const vp = await e.pedir('PUT', `/api/importaciones/${r.importacion.id}/mapeo`, { mapeo });
    expect(vp.status).toBe(200);
    const res = vp.json.vista_previa;
    expect(res.compras_lineas).toBe(4);
    expect(res.compras_agrupadas).toBe(3);
    expect(res.excluidas).toBe(3); // vacía con fórmula, nota, subtotal
    expect(res.gastos).toBe(1);
    expect(res.componentes).toBe(2);
    expect(res.codigos_con_reposiciones).toBe(1);
    const pend = res.precios_pendientes.map((p: { codigo: string }) => p.codigo);
    expect(pend).toContain('LUN-BR-010'); // sin fecha ni precio
    expect(pend).not.toContain('LUN-TP-001');
    const filas = (await e.pedir('GET', `/api/importaciones/${r.importacion.id}?clasificacion=excluida`)).json.filas;
    expect(filas.map((f: { motivo: string }) => f.motivo).sort()).toEqual(['Fila vacía con fórmulas', 'Nota', 'Subtotal o total']);
    const conflictos = (await e.pedir('GET', `/api/importaciones/${r.importacion.id}?conflictos=true`)).json.filas;
    const sinFecha = conflictos.find((f: { fila: number }) => f.fila === 9);
    expect(sinFecha.conflictos.join(' ')).toMatch(/Sin fecha/);
    expect(sinFecha.conflictos.join(' ')).toMatch(/sin resultado guardado/);
    const repo = conflictos.find((f: { fila: number }) => f.fila === 7);
    expect(repo.conflictos.join(' ')).toMatch(/Reposición/);
    expect(repo.celdas.costo_total_unitario).toMatchObject({ origen: 'calculado', formula: '=G7+H7' });

    const ap = await e.pedir('POST', `/api/importaciones/${r.importacion.id}/aplicar`, {});
    expect(ap.json.resumen).toMatchObject({ compras_nuevas: 3, lineas_nuevas: 4, gastos: 1, componentes: 2 });
    const tp = (await e.pedir('GET', '/api/productos/LUN-TP-001')).json;
    expect(tp.estado.precio).toMatchObject({ estado: 'vigente', precio_cent: 125_000 });
    expect(tp.estado.precio.procedencia).toMatch(/hoja "Medcrystal", fila 7/);
    expect(tp.historial).toHaveLength(2);
    // Compras históricas: no son inventario
    const compras = (await e.pedir('GET', '/api/compras')).json;
    expect(compras.every((c: { estado_compra: string }) => c.estado_compra === 'referencia_historica')).toBe(true);
    expect((await e.pedir('GET', '/api/inventario')).json.existencias).toEqual([]);
    // Aplicar otra vez es idempotente
    const ap2 = await e.pedir('POST', `/api/importaciones/${r.importacion.id}/aplicar`, {});
    expect(ap2.json.resumen.lineas_nuevas).toBe(4);
    expect((await e.pedir('GET', '/api/compras')).json).toHaveLength(3);

    // Nueva versión del archivo con otro precio: no duplica compras ni modifica registros existentes; informa la diferencia
    const precioAntes = (await e.pedir('GET', '/api/productos/LUN-TP-001')).json.estado.precio.precio_cent;
    const r2 = await importar(e, await libroPrueba(1300));
    await e.pedir('PUT', `/api/importaciones/${r2.importacion.id}/mapeo`, { mapeo });
    const ap3 = await e.pedir('POST', `/api/importaciones/${r2.importacion.id}/aplicar`, {});
    expect(ap3.json.resumen).toMatchObject({ compras_nuevas: 0, lineas_nuevas: 0, lineas_existentes: 4, precios_actualizados: 0 });
    expect(ap3.json.resumen.conflictos_precio).toHaveLength(1);
    expect((await e.pedir('GET', '/api/compras')).json).toHaveLength(3);
    expect((await e.pedir('GET', '/api/productos/LUN-TP-001')).json.estado.precio.precio_cent).toBe(precioAntes);

    // Si en la aplicación se aprobó otro precio después, una reimportación no lo pisa en silencio
    const compra = (await e.pedir('GET', '/api/compras')).json.find((c: { numero_factura: string }) => c.numero_factura === 'B-7');
    const linea = (await e.pedir('GET', `/api/compras/${compra.id_compra}`)).json.lineas[0];
    await e.pedir('POST', `/api/compras/${compra.id_compra}/precios`, { precios: [{ id_linea_compra: linea.id_linea_compra, precio_venta_final_cent: 140_000 }] });
    const r3 = await importar(e, await libroPrueba(1350));
    await e.pedir('PUT', `/api/importaciones/${r3.importacion.id}/mapeo`, { mapeo });
    const ap4 = await e.pedir('POST', `/api/importaciones/${r3.importacion.id}/aplicar`, {});
    expect(ap4.json.resumen.conflictos_precio).toHaveLength(1);
    expect((await e.pedir('GET', '/api/productos/LUN-TP-001')).json.estado.precio.precio_cent).toBe(140_000);
    expect((await e.pedir('GET', '/api/importaciones')).json).toHaveLength(3);
  });
});

describe('Invoice Manager por archivos', () => {
  it('existencias con fecha de corte y ventas sin duplicar', async () => {
    const e = await crearEntorno();
    const stock = Buffer.from('Item Code;Item Name;Stock\nLUN-TP-001;Topo;5\nLUN-JY-004;Joyero;0\n;;\nTotal;;5\n');
    const r = await e.subir('/api/importaciones/im_existencias', [{ nombre: 'stock.csv', datos: stock }]);
    expect(r.status).toBe(200);
    const sinCorte = await e.pedir('PUT', `/api/importaciones/${r.json.importacion.id}/mapeo`, { mapeo: { hoja: 'CSV', fila_encabezado: 1, columnas: { codigo: 0, nombre: 1, cantidad: 2 } } });
    expect(sinCorte.status).toBe(400);
    const vp = await e.pedir('PUT', `/api/importaciones/${r.json.importacion.id}/mapeo`, { mapeo: { hoja: 'CSV', fila_encabezado: 1, columnas: { codigo: 0, nombre: 1, cantidad: 2 } }, fecha_corte: '2026-12-10T18:00' });
    expect(vp.json.vista_previa).toMatchObject({ existencias: 2, excluidas: 2 });
    await e.pedir('POST', `/api/importaciones/${r.json.importacion.id}/aplicar`, {});
    const panel = (await e.pedir('GET', '/api/panel')).json;
    expect(panel.inventario_actualizado.fecha_corte).toBe('2026-12-10T18:00');

    const ventas = Buffer.from('Invoice No,Date,Client,Item Code,Description,Qty,Amount\nINV-1,10/12/2026,Cliente A,LUN-TP-001,Topo,1,950\nINV-1,10/12/2026,Cliente A,LUN-TP-001,Topo,1,950\nINV-2,11/12/2026,Cliente B,LUN-JY-004,Joyero,2,900\n');
    const mapeoV = { hoja: 'CSV', fila_encabezado: 1, columnas: { documento: 0, fecha: 1, cliente: 2, codigo: 3, descripcion: 4, cantidad: 5, total: 6 } };
    const v1 = await e.subir('/api/importaciones/im_ventas', [{ nombre: 'ventas.csv', datos: ventas }]);
    await e.pedir('PUT', `/api/importaciones/${v1.json.importacion.id}/mapeo`, { mapeo: mapeoV });
    const a1 = await e.pedir('POST', `/api/importaciones/${v1.json.importacion.id}/aplicar`, {});
    expect(a1.json.resumen).toMatchObject({ ventas_nuevas: 3, ventas_ya_registradas: 0 });
    // La misma exportación (o una que se solapa) no descuenta dos veces
    const v2 = await e.subir('/api/importaciones/im_ventas', [{ nombre: 'ventas-otra-vez.csv', datos: ventas }]);
    expect(v2.json.importaciones_previas_mismo_archivo).toHaveLength(1);
    await e.pedir('PUT', `/api/importaciones/${v2.json.importacion.id}/mapeo`, { mapeo: mapeoV });
    const a2 = await e.pedir('POST', `/api/importaciones/${v2.json.importacion.id}/aplicar`, {});
    expect(a2.json.resumen).toMatchObject({ ventas_nuevas: 0, ventas_ya_registradas: 3 });
    expect((await e.pedir('GET', '/api/inventario')).json.ventas).toHaveLength(3);
  });

  it('exporta productos sobre la plantilla oficial verificada y deja el paso manual registrado', async () => {
    const e = await crearEntorno();
    const sinPlantilla = await e.pedir('POST', '/api/invoice-manager/exportar-productos', {});
    expect(sinPlantilla.status).toBe(400);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Products');
    ws.addRow(['Item Name', 'Item Code', 'Rate', 'Purchase Price', 'Description']);
    ws.addRow(['Ejemplo', 'EJ-1', 10, 5, 'fila de ejemplo']);
    const plantilla = Buffer.from(await wb.xlsx.writeBuffer());
    const p = await e.subir('/api/invoice-manager/plantilla', [{ nombre: 'plantilla-im.xlsx', datos: plantilla }]);
    expect(p.json.plantilla.columnas).toMatchObject({ nombre: 0, codigo: 1, precio_venta: 2, costo: 3, descripcion: 4 });
    await e.pedir('PUT', '/api/invoice-manager/plantilla/mapeo', { columnas: p.json.plantilla.columnas });
    // Producto con compra confirmada y precio aprobado
    const c = (await e.pedir('POST', '/api/compras', { proveedor: 'P', fecha_compra: '2026-08-06', impuesto_tratamiento: 'incluido' })).json.id_compra;
    await e.pedir('PUT', `/api/compras/${c}/lineas`, { lineas: [{ codigo_producto: 'LUN-1', descripcion_original: 'Topo', cantidad_comprada: 1, costo_unitario_origen: '350' }] });
    await e.pedir('POST', `/api/compras/${c}/confirmar`, {});
    const l = (await e.pedir('GET', `/api/compras/${c}`)).json.lineas[0];
    await e.pedir('POST', `/api/compras/${c}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: 95_000 }] });
    await e.pedir('PATCH', '/api/productos/LUN-1', { nombre: 'Topo redondo', estado: 'aprobado' });
    const ex = await e.pedir('POST', '/api/invoice-manager/exportar-productos', {});
    expect(ex.status).toBe(200);
    expect(ex.json.productos).toBe(1);
    const doc = e.ctx.almacen.obtener(ex.json.documento)!;
    const leido = new ExcelJS.Workbook();
    await leido.xlsx.load(e.ctx.almacen.leer(doc) as unknown as ArrayBuffer);
    const hoja = leido.getWorksheet('Products')!;
    expect(hoja.getRow(1).values).toEqual([undefined, 'Item Name', 'Item Code', 'Rate', 'Purchase Price', 'Description']);
    expect(hoja.getRow(2).values).toEqual([undefined, 'Topo redondo', 'LUN-1', 950, 350]);
    expect(hoja.rowCount).toBe(2);
    const op = (await e.pedir('GET', '/api/sync/operaciones?sistema=invoice_manager')).json.find((o: { tipo: string }) => o.tipo === 'cargar_productos');
    expect(op.estado).toBe('pendiente_manual');
    await e.pedir('POST', `/api/sync/operaciones/${op.id}/manual`, { nota: 'Cargado el 11/12' });
    const prod = (await e.pedir('GET', '/api/productos/LUN-1')).json;
    expect(prod.externos.find((x: { sistema: string }) => x.sistema === 'invoice_manager')).toBeTruthy();
  });
});

describe('Catálogo y piezas compuestas', () => {
  it('collar = dije + cadena, sin ciclos, y los empaques no se publican', async () => {
    const e = await crearEntorno();
    for (const codigo of ['COL-1', 'DIJ-1', 'CAD-1', 'EMP-1']) expect((await e.pedir('POST', '/api/productos', { codigo, nombre: codigo })).status).toBe(200);
    expect((await e.pedir('POST', '/api/productos', { codigo: 'col-1' })).status).toBe(409);
    const r = await e.pedir('PUT', '/api/productos/COL-1/componentes', { componentes: [{ componente_codigo: 'DIJ-1', cantidad: '1' }, { componente_codigo: 'CAD-1', cantidad: '1' }] });
    expect(r.status).toBe(200);
    expect((await e.pedir('PUT', '/api/productos/DIJ-1/componentes', { componentes: [{ componente_codigo: 'COL-1', cantidad: '1' }] })).status).toBe(400);
    await e.pedir('PATCH', '/api/productos/EMP-1', { tipo: 'empaque' });
    expect((await e.pedir('PATCH', '/api/productos/EMP-1', { publicar_web: true })).status).toBe(400);
    const comps = (await e.pedir('GET', '/api/componentes')).json;
    expect(comps[0].detalle.map((d: { codigo: string }) => d.codigo).sort()).toEqual(['CAD-1', 'DIJ-1']);
    expect((await e.pedir('GET', '/api/productos/DIJ-1')).json.estado.es_componente_de).toEqual(['COL-1']);
  });

  it('fotos: varias, principal, orden, aprobación y sin duplicar al reintentar', async () => {
    const e = await crearEntorno();
    await e.pedir('POST', '/api/productos', { codigo: 'LUN-1', nombre: 'Topo' });
    const { png } = await import('./ayuda.js');
    const s = await e.subir('/api/productos/LUN-1/fotos', [{ nombre: 'a.png', datos: png(1) }, { nombre: 'b.png', datos: png(2) }], {});
    expect(s.json.creadas).toHaveLength(2);
    const s2 = await e.subir('/api/productos/LUN-1/fotos', [{ nombre: 'a-otra.png', datos: png(1) }]);
    expect(s2.json.creadas).toEqual([s.json.creadas[0]]);
    const [a, b] = s.json.creadas;
    await e.pedir('PATCH', `/api/fotos/${b}`, { tipo: 'web', aprobada: true, principal: true });
    await e.pedir('PUT', '/api/productos/LUN-1/fotos/orden', { ids: [b, a] });
    const p = (await e.pedir('GET', '/api/productos/LUN-1')).json;
    expect(p.estado.foto_principal_aprobada).toBe(true);
    const f = p.fotos.find((x: { id: number }) => x.id === b);
    expect(f.token_publico).toBeTruthy();
    // La foto pública solo se sirve si el producto es para vender y está marcado para la web
    expect((await e.pedir('GET', `/publico/fotos/${f.token_publico}`, undefined, { sinCookie: true })).status).toBe(404);
    await e.pedir('PATCH', '/api/productos/LUN-1', { publicar_web: true });
    expect((await e.pedir('GET', `/publico/fotos/${f.token_publico}`, undefined, { sinCookie: true })).status).toBe(200);
    // Una foto original (no aprobada) nunca es pública
    expect((await e.pedir('GET', `/publico/fotos/inventado`, undefined, { sinCookie: true })).status).toBe(404);
  });
});

/**
 * Libro sintético con la estructura real de "Inventario LUNETT.xlsx" (sin sus datos):
 * hojas por proveedor con «Precio unitario FINAL» = costo × 2, «Costo final» con el descuento ya aplicado,
 * «Regalo», fecha y referencia PUR en la zona «Suplidor», fechas escritas como texto d/m/aa mezcladas con
 * celdas de fecha que Excel pudo invertir, piezas armadas (fila sin código debajo) y una hoja «Gastos» con PUR.
 */
async function libroLunettReal(opciones: { fechaPUR11?: string } = {}) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('MED CRYSTAL');
  ws.addRow(['Codigo', 'Codigo', 'Articulo', 'Cantidad', 'Costo', 'Desc', 'Costo final', 'Costo Total', 'Costo Total Final', 'Precio  unitario FINAL', 'envio', 'Regalo', 'Impuesto 18%', 'Tarjeta 5.95%', 'Precio final', 'Precio total', 'Ganancia', 'Ganancia %', 'Ganancia Total', 'Suplidor', 'Cantidad actual']);
  const fila = (cod: string | null, prov: string, art: string, cant: number, costo: number, netoF: string, neto: number, regalo: number, precio: number | null, suplidor: unknown, ref: string | null, extra?: unknown) => {
    const r = ws.rowCount + 1;
    ws.addRow([
      cod, prov, art, cant, costo, { formula: `G${r}/E${r}-1`, result: neto / costo - 1 }, { formula: netoF.replace(/#/g, String(r)), result: neto },
      { formula: `D${r}*G${r}`, result: cant * neto }, { formula: `G${r}*D${r}`, result: cant * neto }, { formula: `E${r}*2`, result: costo * 2 },
      null, regalo, 0, { formula: `(J${r}+L${r}+M${r}+K${r})*4.95%`, result: 1 }, precio, null, { formula: `O${r}-(K${r}+G${r})`, result: 1 }, { formula: `O${r}/G${r}-1`, result: 1 }, null, suplidor, ref, extra ?? null,
    ]);
  };
  // PUR10: fecha escrita como texto (segura), día > 12
  fila('M01', 'ARP9-8', 'Argolla plata', 2, 450, 'E#-67.5', 382.5, 80, 1050, '22/11/2025', 'PUR10', 'RD$1,020');
  fila('M02', 'ARP1', 'Anillo corazón', 1, 200, 'E#-(E#*0.2)', 160, 50, 500, '22/11/2025', 'PUR10');
  // PUR11: celda de fecha 2025-07-12 (Excel pudo leer «7/12/25» como 12 de julio); vecinas: noviembre y diciembre 2025
  fila('M01', 'ARP9-8', 'Argolla plata', 3, 450, 'E#-67.5', 382.5, 80, 1150, new Date(opciones.fechaPUR11 ?? '2025-07-12'), 'PUR11');
  // PUR12: texto 20/12/2025
  fila('M03', 'DJ1', 'Dije luna', 1, 300, 'E#', 300, 50, 900, '20/12/2025', 'PUR12');
  // Pieza armada: la ganancia de M04 incluye la fila de abajo (cadena sin código)
  const r = ws.rowCount + 1;
  fila('M04', 'DJ2', 'Dije estrella', 1, 300, 'E#', 300, 50, 1200, '20/12/2025', 'PUR12');
  ws.getCell(`Q${r}`).value = { formula: `O${r}-(G${r}+G${r + 1})`, result: 800 };
  fila(null, 'CAD', 'Cadena', 1, 100, 'E#', 100, 0, null, '20/12/2025', 'PUR12');
  // Bloque sin referencia: la primera fila tiene fecha y las siguientes no
  fila('M05', 'X1', 'Arete gota', 1, 150, 'E#', 150, 50, 450, '15/01/2026', null, 13370);
  fila('M06', 'X2', 'Arete aro', 1, 150, 'E#', 150, 50, 450, null, null);
  fila(null, '', 'Envío suplidora', 1, 250, 'E#', 250, 0, null, null, null);
  ws.getCell(`A${ws.rowCount}`).value = new Date('2025-05-03'); // fecha escrita en la columna de código

  const co = wb.addWorksheet('ROEL Colombia PLATA');
  co.addRow(['Codigo', 'Codigo Roel', 'Articulo', 'Cantidad', 'Costo unitario cop', 'Desc', 'Costo unitario final', 'Costo Total COP', 'Costo total DOP', 'Costo unitario DOP', 'envio', 'Regalo', 'Precio  unitario FINAL', 'Impuesto 18%', 'Tarjeta 4.95%', 'Precio final', 'Precio total', 'Ganancia', 'Ganancia %', 'Ganancia Total', 'Suplidor']);
  co.addRow(['RP1', 'P0116', 'Dije', 1, 33150, { formula: 'G2/E2-1', result: 0 }, 33150, { formula: 'G2*D2', result: 33150 }, { formula: 'H2/4500*65', result: 478.83 }, { formula: 'G2/4500*65', result: 478.83 }, null, 50, { formula: '(J2+K2)*2', result: 957.67 }, null, null, 1570, null, null, null, null, '14/11/2025', 'PUR13']);

  const g = wb.addWorksheet('Gastos');
  g.addRow([]);
  g.addRow(['Fecha Factura', 'Proveedor', 'Monto Total', 'COL', '/USD', 'Cambio', 'Ref']);
  g.addRow(['30/11/2025', 'MedCrystal', 1350, null, null, null, 'PUR11']);
  g.addRow(['29/11/2025', 'Dume', 875, null, null, null, 'EXP13']);
  g.addRow(['21/11/2025', 'Roel', 500, null, null, null, 'PUR9']);
  g.addRow(['25/12/2025', 'Roel', 700, null, null, null, 'PUR14']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function mapeoSugerido(analisis: any[], extra: Record<string, unknown> = {}) {
  return Object.fromEntries(
    analisis.map((h) => {
      const columnas: Record<string, number> = {};
      for (const e of h.encabezados) if (e.sugerido) columnas[e.sugerido] = e.col;
      return [h.nombre, { tipo: h.tipo_sugerido, fila_encabezado: h.fila_encabezado, moneda: h.moneda_sugerida, columnas, ...extra }];
    }),
  );
}

describe('Importador con la estructura real del Excel de Lunett', () => {
  it('reconoce columnas: precio final ≠ «Precio unitario FINAL», costo con descuento, regalo, códigos y moneda', async () => {
    const e = await crearEntorno();
    const r = await importar(e, await libroLunettReal());
    const med = r.analisis.find((h: any) => h.nombre === 'MED CRYSTAL');
    const col = (campo: string) => med.encabezados.find((x: any) => x.sugerido === campo)?.letra;
    expect(col('codigo_producto')).toBe('A');
    expect(col('codigo_proveedor')).toBe('B');
    expect(col('costo_unitario')).toBe('E');
    expect(col('costo_neto_unitario')).toBe('G');
    expect(col('precio_sugerido')).toBe('J');
    expect(col('precio_venta_final')).toBe('O');
    expect(col('empaque_unitario')).toBe('L');
    expect(col('proveedor')).toBe('T');
    expect(col('cantidad')).toBe('D'); // nunca «Cantidad actual»
    expect(med.encabezados.find((x: any) => x.texto === 'Costo Total').sugerido).toBeNull(); // importe de línea, no unitario
    expect(med.avisos.join(' ')).toMatch(/precio sugerido, no como precio final/);
    const co = r.analisis.find((h: any) => h.nombre === 'ROEL Colombia PLATA');
    expect(co.moneda_sugerida).toBe('COP');
    expect(co.encabezados.find((x: any) => x.sugerido === 'costo_unitario_dop').letra).toBe('J');
    const gastos = r.analisis.find((h: any) => h.nombre === 'Gastos');
    expect(gastos.tipo_sugerido).toBe('ignorar'); // totales de compras PUR: no son gastos
  });

  it('fechas: texto d/m, inversión día/mes por el orden PUR, filas heredadas, PUR, piezas armadas y costos sin doble descuento', async () => {
    const e = await crearEntorno();
    const r = await importar(e, await libroLunettReal());
    const mapeo = mapeoSugerido(r.analisis);
    const vp = await e.pedir('PUT', `/api/importaciones/${r.importacion.id}/mapeo`, { mapeo });
    expect(vp.status).toBe(200);
    const v = vp.json.vista_previa;
    expect(v.compras_agrupadas).toBe(5); // PUR10, PUR11, PUR12, bloque sin PUR (incluye la fila con fecha en el código), PUR13
    expect(v.compras_con_referencia_im).toBe(4);
    expect(v.fechas.corregidas_dia_mes).toBe(1);
    expect(v.fechas.heredadas).toBe(2);
    expect(v.piezas_compuestas).toBe(1);
    const filas = (await e.pedir('GET', `/api/importaciones/${r.importacion.id}?clasificacion=compra`)).json.filas;
    const f = (n: number, hoja = 'MED CRYSTAL') => filas.find((x: any) => x.fila === n && x.hoja === hoja);
    // Costos: el descuento se deduce del «Costo final» y no se aplica de nuevo; regalo = empaque; impuesto y tarjeta fuera del costo
    expect(f(2).datos).toMatchObject({ costo_unitario: '450', costo_neto_cent: 38250, descuento_pct: '15', empaque_unitario_cent: 8000, costo_total_unitario_cent: 38250, precio_sugerido_cent: 90000, precio_venta_final_cent: 105000, fecha: '2025-11-22', referencia_im: 'PUR10', secuencia: 10, proveedor: 'MED CRYSTAL', codigo_proveedor: 'ARP9-8' });
    expect(f(3).datos).toMatchObject({ descuento_pct: '20', costo_neto_cent: 16000 });
    // 2025-07-12 entre noviembre y diciembre de 2025: Excel invirtió día y mes; las fechas de Lunett son día/mes/año → 07/12/2025, con aviso
    expect(f(4).datos).toMatchObject({ fecha: '2025-12-07', fecha_sugerida: '2025-12-07', fecha_estado: 'corregida_dma' });
    expect(f(4).conflictos.join(' ')).toMatch(/día y mes invertidos.*Se lee como día\/mes\/año: 07\/12\/2025/);
    // Pieza armada
    expect(f(6).conflictos.join(' ')).toMatch(/Pieza compuesta/);
    expect(f(7).datos.componente_de).toBe('M04');
    expect(f(7).conflictos.join(' ')).not.toMatch(/Sin código Lunett/);
    // Bloque sin PUR: la segunda fila hereda la fecha como sugerencia; el total del grupo (13370) no se toma como dato
    expect(f(8).datos).toMatchObject({ fecha: '2026-01-15', referencia_im: null });
    expect(f(9).datos).toMatchObject({ fecha: null, fecha_sugerida: '2026-01-15', fecha_estado: 'heredada' });
    // Hoja en COP: costo en DOP tomado de la columna convertida del Excel
    expect(f(2, 'ROEL Colombia PLATA').datos).toMatchObject({ moneda_origen: 'COP', costo_neto_cent: 47883, empaque_unitario_cent: 5000, precio_venta_final_cent: 157000, fecha: '2025-11-14' });
    // M01 toma el precio de PUR11 (07/12/2025), la compra más reciente
    expect(v.precios_pendientes.map((p: any) => p.codigo)).not.toContain('M01');

    // Si la hoja se configura para dejar pendientes las inversiones, M01 queda pendiente (no se elige en silencio el de PUR10)
    const vpP = await e.pedir('PUT', `/api/importaciones/${r.importacion.id}/mapeo`, { mapeo: mapeoSugerido(r.analisis, { fechas_invertidas: 'pendiente' }) });
    expect(vpP.json.vista_previa.precios_pendientes.map((p: any) => p.codigo)).toContain('M01');

    // Usando la fecha de la fila anterior para las filas sin fecha
    const mapeo2 = mapeoSugerido(r.analisis, { fechas_dudosas: 'aceptar_sugeridas' });
    const vp2 = await e.pedir('PUT', `/api/importaciones/${r.importacion.id}/mapeo`, { mapeo: mapeo2 });
    expect(vp2.json.vista_previa.fechas.heredadas).toBe(2);
    expect(vp2.json.vista_previa.precios_pendientes.map((p: any) => p.codigo)).not.toContain('M06');
    const ap = await e.pedir('POST', `/api/importaciones/${r.importacion.id}/aplicar`, {});
    expect(ap.json.resumen).toMatchObject({ compras_nuevas: 5, lineas_nuevas: 10 });
    expect((await e.pedir('GET', '/api/productos/2025-05-03')).status).toBe(404);
    const m01 = (await e.pedir('GET', '/api/productos/M01')).json;
    expect(m01.estado.precio).toMatchObject({ estado: 'vigente', precio_cent: 115_000 });
    const compras = (await e.pedir('GET', '/api/compras')).json;
    const pur11 = compras.find((c: any) => c.referencia_invoice_manager === 'PUR11');
    expect(pur11).toMatchObject({ fecha_compra: '2025-12-07', secuencia_compra: 11, estado_compra: 'referencia_historica' });
    const det = (await e.pedir('GET', `/api/compras/${pur11.id_compra}`)).json;
    expect(det.lineas[0].calculo_traza.join(' ')).toMatch(/hoja "MED CRYSTAL", fila 4/);

    // Reimportar el mismo archivo no duplica nada
    const r2 = await importar(e, await libroLunettReal());
    await e.pedir('PUT', `/api/importaciones/${r2.importacion.id}/mapeo`, { mapeo: mapeo2 });
    const ap2 = await e.pedir('POST', `/api/importaciones/${r2.importacion.id}/aplicar`, {});
    expect(ap2.json.resumen).toMatchObject({ compras_nuevas: 0, lineas_nuevas: 0, lineas_existentes: 10 });
  });

  it('una fecha corregida en el Excel no crea otra compra y no pisa la fecha guardada', async () => {
    const e = await crearEntorno();
    const r = await importar(e, await libroLunettReal());
    const mapeo = mapeoSugerido(r.analisis, { fechas_invertidas: 'pendiente' });
    await e.pedir('PUT', `/api/importaciones/${r.importacion.id}/mapeo`, { mapeo });
    await e.pedir('POST', `/api/importaciones/${r.importacion.id}/aplicar`, {});
    const pur11 = (await e.pedir('GET', '/api/compras')).json.find((c: any) => c.referencia_invoice_manager === 'PUR11');
    expect(pur11.fecha_compra).toBeNull(); // quedó pendiente (hoja configurada para no corregir inversiones)
    // La usuaria corrige la fecha en el Excel (texto 7/12/2025): la compra PUR11 se reconoce, no se duplica y NO se modifica
    const r2 = await importar(e, await libroLunettReal({ fechaPUR11: '2025-12-07' }));
    await e.pedir('PUT', `/api/importaciones/${r2.importacion.id}/mapeo`, { mapeo });
    const ap = await e.pedir('POST', `/api/importaciones/${r2.importacion.id}/aplicar`, {});
    expect(ap.json.resumen).toMatchObject({ compras_nuevas: 0, fechas_completadas: 0 });
    expect(ap.json.resumen.conflictos_fecha.some((t: string) => t.includes('07/12/2025') && t.includes('No se cambió'))).toBe(true);
    expect((await e.pedir('GET', '/api/compras')).json).toHaveLength(5);
    expect((await e.pedir('GET', `/api/compras/${pur11.id_compra}`)).json.compra.fecha_compra).toBeNull();
  });
});

describe('Fechas día/mes/año y facturas PUR de Invoice Manager', () => {
  it('lee el texto como día/mes/año, rechaza fechas imposibles y normaliza el número PUR', async () => {
    const { leerDMA, fechaDMA, normalizarPUR } = await import('../src/server/dominio/fechas.js');
    expect(leerDMA('7/12/25')).toBe('2025-12-07');
    expect(leerDMA('07/12/2025')).toBe('2025-12-07');
    expect(leerDMA('25/9/26')).toBe('2026-09-25');
    expect(leerDMA('31/02/2026')).toBeNull();
    expect(leerDMA('12/25/2025')).toBeNull(); // mes 25: no es día/mes/año
    expect(fechaDMA('2025-12-07')).toBe('07/12/2025');
    expect(normalizarPUR(' pur 53 ')).toBe('PUR53');
    expect(normalizarPUR('#PUR-007')).toBe('PUR7');
  });

  it('la misma factura PUR en dos compras se avisa como duplicado', async () => {
    const e = await crearEntorno();
    const a = (await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal' })).json.id_compra;
    const b = (await e.pedir('POST', '/api/compras', { proveedor: 'Roel' })).json.id_compra;
    expect((await e.pedir('PATCH', `/api/compras/${a}`, { referencia_invoice_manager: 'pur 90' })).status).toBe(200);
    await e.pedir('PATCH', `/api/compras/${b}`, { referencia_invoice_manager: 'PUR90' });
    const det = (await e.pedir('GET', `/api/compras/${b}`)).json;
    expect(det.compra.referencia_invoice_manager).toBe('PUR90');
    expect(det.duplicados.map((d: any) => d.motivo).join(' ')).toMatch(/Misma factura de Invoice Manager \(PUR90\)/);
  });
});
