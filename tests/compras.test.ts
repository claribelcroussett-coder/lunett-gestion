import { describe, it, expect, beforeEach } from 'vitest';
import { crearEntorno, Entorno, png, pdf } from './ayuda.js';
import factura from './fixtures/compra-prueba-medcrystal.json';
import type { FacturaExtraida } from '../src/server/servicios/extraccion.js';

const lineasMedcrystal = factura.lineas.map((l) => ({
  codigo_proveedor: l.codigo_proveedor,
  descripcion_original: l.descripcion,
  cantidad_comprada: l.cantidad,
  costo_unitario_origen: l.costo_unitario,
  importe_linea_origen: l.importe,
  campos_inciertos: (l as { inciertos?: string[] }).inciertos ?? [],
}));

async function compraManual(e: Entorno, cab: Record<string, unknown>, lineas: unknown[]) {
  const r = await e.pedir('POST', '/api/compras', cab);
  expect(r.status).toBe(200);
  const id = r.json.id_compra as number;
  const l = await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas });
  expect(l.status).toBe(200);
  return { id, detalle: l.json };
}

describe('Flujo de compra Medcrystal por la API', () => {
  let e: Entorno;
  beforeEach(async () => {
    e = await crearEntorno();
  });

  it('calcula RD$13 de envío por unidad, total RD$12,000, y confirma una sola vez', async () => {
    const { id, detalle } = await compraManual(
      e,
      { proveedor: 'Medcrystal', moneda: 'DOP', subtotal_mercancia_cent: 1_161_000, envio_total_cent: 39_000, total_pagado_cent: 1_200_000, metodo_prorrateo: 'cantidad', impuesto_tratamiento: 'incluido', impuesto_pct: '18' },
      lineasMedcrystal,
    );
    expect(detalle.lineas).toHaveLength(factura.lineas.length);
    expect(detalle.lineas.every((l: { envio_unitario_cent: number }) => l.envio_unitario_cent === 1300)).toBe(true);
    expect(detalle.calculo.totales.total_calculado_dop_cent).toBe(1_200_000);
    expect(detalle.calculo.avisos.filter((a: { tipo: string }) => a.tipo === 'bloqueo')).toEqual([]);
    // Fecha, número de factura, códigos y precios quedan pendientes sin impedir la confirmación
    expect(detalle.compra.fecha_compra).toBeNull();
    expect(detalle.compra.numero_factura).toBeNull();
    // La cantidad dudosa (X-DUDA) queda marcada
    expect(detalle.lineas.find((l: { codigo_proveedor: string }) => l.codigo_proveedor === 'X-DUDA').campos_inciertos).toContain('cantidad_comprada');

    // Confirmar exige revisar el dato dudoso antes
    const c0 = await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
    expect(c0.status).toBe(422);
    expect(c0.json.detalle.bloqueos.map((b: { codigo: string }) => b.codigo)).toEqual(['dato_incierto']);
    const revisadas = detalle.lineas.map((l: Record<string, unknown>) => ({
      id_linea_compra: l.id_linea_compra,
      codigo_proveedor: l.codigo_proveedor,
      descripcion_original: l.descripcion_original,
      cantidad_comprada: l.cantidad_comprada,
      costo_unitario_origen: l.costo_unitario_origen,
      importe_linea_origen: l.importe_linea_origen,
      campos_inciertos: [],
    }));
    expect((await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: revisadas })).status).toBe(200);

    const c1 = await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
    expect(c1.status).toBe(200);
    expect(c1.json.compra.estado_compra).toBe('confirmada');
    const c2 = await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
    expect(c2.json.ya_confirmada).toBe(true);
    const ops = await e.pedir('GET', '/api/sync/operaciones?sistema=invoice_manager');
    expect(ops.json.filter((o: { tipo: string }) => o.tipo === 'registrar_compra')).toHaveLength(1);
    // Costos congelados tras confirmar
    const editar = await e.pedir('PATCH', `/api/compras/${id}`, { envio_total_cent: 50_000 });
    expect(editar.status).toBe(409);
  });

  it('impuesto ambiguo bloquea la confirmación', async () => {
    const { id } = await compraManual(e, { proveedor: 'X', total_pagado_cent: 10_000 }, [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    const r = await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
    expect(r.status).toBe(422);
    expect(r.json.detalle.bloqueos.map((b: { codigo: string }) => b.codigo)).toContain('impuesto_ambiguo');
  });

  it('diferencia con el total se puede aceptar explícitamente', async () => {
    const { id } = await compraManual(e, { proveedor: 'X', total_pagado_cent: 10_050, impuesto_tratamiento: 'no_aplica' }, [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    expect((await e.pedir('POST', `/api/compras/${id}/confirmar`, {})).status).toBe(422);
    expect((await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true })).status).toBe(200);
  });

  it('factura duplicada: mismo proveedor y número exige confirmación expresa', async () => {
    const cab = { proveedor: 'Medcrystal', numero_factura: 'B0100000123', fecha_compra: '2026-08-06', total_pagado_cent: 10_000, impuesto_tratamiento: 'incluido' };
    const a = await compraManual(e, cab, [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    expect((await e.pedir('POST', `/api/compras/${a.id}/confirmar`, {})).status).toBe(200);
    const b = await compraManual(e, { ...cab, numero_factura: ' b0100000123 ' }, [{ cantidad_comprada: 1, costo_unitario_origen: '100' }]);
    expect(b.detalle.duplicados).toHaveLength(1);
    const r = await e.pedir('POST', `/api/compras/${b.id}/confirmar`, {});
    expect(r.status).toBe(409);
    expect(r.json.detalle.duplicados[0].id_compra).toBe(a.id);
  });

  it('subir dos veces el mismo archivo no crea dos compras (reintento)', async () => {
    const r1 = await e.subir('/api/compras/factura', [{ nombre: 'factura.png', datos: png(1) }]);
    expect(r1.status).toBe(200);
    expect(r1.json.extraccion).toBe('pendiente_configuracion');
    expect(r1.json.mensaje).toMatch(/Lectura automática pendiente de configuración/);
    const r2 = await e.subir('/api/compras/factura', [{ nombre: 'factura-otra-vez.png', datos: png(1) }]);
    expect(r2.json.reutilizada).toBe(true);
    expect(r2.json.id_compra).toBe(r1.json.id_compra);
    const lista = await e.pedir('GET', '/api/compras');
    expect(lista.json).toHaveLength(1);
  });

  it('rechaza archivos que no son PDF/JPG/PNG aunque traigan la extensión', async () => {
    const r = await e.subir('/api/compras/factura', [{ nombre: 'virus.pdf', datos: Buffer.from('MZ ejecutable') }]);
    expect(r.status).toBe(400);
  });

  it('reposición del mismo producto y selección del precio más reciente', async () => {
    const base = { proveedor: 'Medcrystal', impuesto_tratamiento: 'incluido' };
    const vieja = await compraManual(e, { ...base, fecha_compra: '2026-03-01', numero_factura: 'A1' }, [{ codigo_producto: 'lun-ar-001', cantidad_comprada: 2, costo_unitario_origen: '350' }]);
    const nueva = await compraManual(e, { ...base, fecha_compra: '2026-08-06', numero_factura: 'A2' }, [{ codigo_producto: 'LUN-AR-001', cantidad_comprada: 3, costo_unitario_origen: '380' }]);
    for (const c of [vieja, nueva]) expect((await e.pedir('POST', `/api/compras/${c.id}/confirmar`, {})).status).toBe(200);
    // Un solo producto (el código se normaliza): las reposiciones son compras de su historial
    const prods = await e.pedir('GET', '/api/productos');
    expect(prods.json.map((p: { codigo: string }) => p.codigo)).toEqual(['LUN-AR-001']);
    const lv = (await e.pedir('GET', `/api/compras/${vieja.id}`)).json.lineas[0];
    const ln = (await e.pedir('GET', `/api/compras/${nueva.id}`)).json.lineas[0];
    // Se aprueba primero la NUEVA y después la vieja: manda la fecha, no el orden de aprobación
    await e.pedir('POST', `/api/compras/${nueva.id}/precios`, { precios: [{ id_linea_compra: ln.id_linea_compra, precio_venta_final_cent: 95_000 }] });
    await e.pedir('POST', `/api/compras/${vieja.id}/precios`, { precios: [{ id_linea_compra: lv.id_linea_compra, precio_venta_final_cent: 85_000 }] });
    const p = await e.pedir('GET', '/api/productos/LUN-AR-001');
    expect(p.json.estado.precio).toMatchObject({ estado: 'vigente', precio_cent: 95_000, compra: nueva.id });
    expect(p.json.historial).toHaveLength(2);
    // Cambiar un precio no vuelve a registrar la compra
    await e.pedir('POST', `/api/compras/${nueva.id}/precios`, { precios: [{ id_linea_compra: ln.id_linea_compra, precio_venta_final_cent: 99_000 }] });
    const ops = await e.pedir('GET', '/api/sync/operaciones?sistema=invoice_manager');
    expect(ops.json.filter((o: { tipo: string }) => o.tipo === 'registrar_compra')).toHaveLength(2);
    expect((await e.pedir('GET', '/api/compras')).json).toHaveLength(2);
    // El precio aprobado queda pendiente de anotarse en el Excel oficial
    const excel = await e.pedir('GET', '/api/sync/operaciones?sistema=excel');
    expect(excel.json.length).toBeGreaterThanOrEqual(2);
  });

  it('compras sin fecha o empatadas dejan el precio pendiente de revisión', async () => {
    const base = { proveedor: 'P', impuesto_tratamiento: 'incluido' };
    const a = await compraManual(e, { ...base, fecha_compra: '2026-05-01', numero_factura: 'X1' }, [{ codigo_producto: 'COD-1', cantidad_comprada: 1, costo_unitario_origen: '10' }]);
    const b = await compraManual(e, { ...base, fecha_compra: '2026-05-01', numero_factura: 'X2' }, [{ codigo_producto: 'COD-1', cantidad_comprada: 1, costo_unitario_origen: '12' }]);
    for (const c of [a, b]) {
      await e.pedir('POST', `/api/compras/${c.id}/confirmar`, {});
      const l = (await e.pedir('GET', `/api/compras/${c.id}`)).json.lineas[0];
      await e.pedir('POST', `/api/compras/${c.id}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: 5000 }] });
    }
    let p = (await e.pedir('GET', '/api/productos/COD-1')).json;
    expect(p.estado.precio.estado).toBe('pendiente_revision');
    expect(p.estado.precio.motivo).toMatch(/Empate/);
    // Asignar secuencia (permitido tras confirmar) resuelve el empate
    await e.pedir('PATCH', `/api/compras/${a.id}`, { secuencia_compra: 1 });
    await e.pedir('PATCH', `/api/compras/${b.id}`, { secuencia_compra: 2 });
    p = (await e.pedir('GET', '/api/productos/COD-1')).json;
    expect(p.estado.precio).toMatchObject({ estado: 'vigente', compra: b.id });
    const sinFecha = await compraManual(e, { ...base, numero_factura: 'X3' }, [{ codigo_producto: 'COD-1', cantidad_comprada: 1, costo_unitario_origen: '11' }]);
    await e.pedir('POST', `/api/compras/${sinFecha.id}/confirmar`, {});
    p = (await e.pedir('GET', '/api/productos/COD-1')).json;
    expect(p.estado.precio.estado).toBe('pendiente_revision');
    expect(p.estado.precio.motivo).toMatch(/sin fecha/);
  });
});

describe('Lectura automática de facturas', () => {
  it('crea un borrador con datos inciertos marcados y sin inventar valores', async () => {
    const datos: FacturaExtraida = {
      proveedor: 'Medcrystal', fecha: null, numero_factura: null, moneda: 'DOP', subtotal: '11610.00', descuento_general: null, impuestos: null,
      impuesto_pct: '18', impuestos_incluidos_en_precios: 'si', envio: null, total: '11610.00',
      lineas: factura.lineas.map((l) => ({
        referencia: l.codigo_proveedor, descripcion: l.descripcion, cantidad: l.codigo_proveedor === 'X-DUDA' ? null : String(l.cantidad), unidad: null,
        costo_unitario: l.costo_unitario, descuento_pct: '0', importe_linea: l.importe, campos_inciertos: l.codigo_proveedor === 'X-DUDA' ? ['cantidad'] : [],
      })),
      campos_inciertos: ['fecha', 'numero_factura'],
      observaciones: ['La cantidad de X-DUDA está marcada como dudosa.'],
    };
    const e = await crearEntorno({ extractor: async () => ({ estado: 'completada', datos, modelo: 'simulado' }) });
    const r = await e.subir('/api/compras/factura', [{ nombre: 'medcrystal.pdf', datos: pdf('medcrystal') }]);
    expect(r.json.extraccion).toBe('completada');
    const d = (await e.pedir('GET', `/api/compras/${r.json.id_compra}`)).json;
    expect(d.compra.estado_compra).toBe('en_revision');
    expect(d.compra.impuesto_tratamiento).toBe('incluido');
    expect(d.lineas).toHaveLength(factura.lineas.length);
    const pbr = d.lineas.find((l: { codigo_proveedor: string }) => l.codigo_proveedor === 'X-DUDA');
    expect(pbr.cantidad_comprada).toBeNull();
    expect(pbr.campos_inciertos).toContain('cantidad_comprada');
    expect(d.lineas.every((l: { codigo_producto: string | null }) => l.codigo_producto === null)).toBe(true);
    // No se puede confirmar con una cantidad ilegible
    expect((await e.pedir('POST', `/api/compras/${r.json.id_compra}/confirmar`, {})).status).toBe(422);
    // El documento original se ve mediante enlace temporal
    const enlace = (await e.pedir('GET', `/api/documentos/${d.compra.documento_original}/enlace`)).json.url;
    const arch = await e.pedir('GET', enlace);
    expect(arch.status).toBe(200);
    expect(arch.headers['content-type']).toBe('application/pdf');
  });

  it('si la lectura falla, ofrece la entrada manual', async () => {
    const e = await crearEntorno({ extractor: async () => ({ estado: 'fallida', error: 'Servicio no disponible.' }) });
    const r = await e.subir('/api/compras/factura', [{ nombre: 'f.jpg', datos: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]) }]);
    expect(r.json.extraccion).toBe('fallida');
    expect(r.json.mensaje).toMatch(/manualmente/);
  });
});
