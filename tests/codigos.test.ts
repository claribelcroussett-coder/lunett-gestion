import { describe, it, expect, beforeEach } from 'vitest';
import { crearEntorno, Entorno } from './ayuda.js';
import { categoriaDeDescripcion, claveProveedor } from '../src/server/servicios/codigos.js';

/** Compra confirmada (DOP, sin envío) con precios aprobados. Devuelve el id. */
async function compraConfirmada(e: Entorno, proveedor: string, fecha: string, lineas: { codigo: string; desc: string; costo: string; precio: number | null }[]) {
  const r = await e.pedir('POST', '/api/compras', { proveedor, moneda: 'DOP', fecha_compra: fecha, impuesto_tratamiento: 'incluido' });
  const id = r.json.id_compra as number;
  const l = await e.pedir('PUT', `/api/compras/${id}/lineas`, {
    lineas: lineas.map((x) => ({ codigo_producto: x.codigo, descripcion_original: x.desc, cantidad_comprada: 2, costo_unitario_origen: x.costo })),
  });
  expect(l.status).toBe(200);
  const c = await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
  expect(c.status).toBe(200);
  const precios = (l.json.lineas as { id_linea_compra: number }[])
    .map((ln, i) => ({ id_linea_compra: ln.id_linea_compra, precio_venta_final_cent: lineas[i].precio }))
    .filter((p) => p.precio_venta_final_cent != null);
  if (precios.length) expect((await e.pedir('POST', `/api/compras/${id}/precios`, { precios })).status).toBe(200);
  return id;
}

const buscar = (e: Entorno, q: Record<string, string | number>) => e.pedir('GET', `/api/codigos/buscar?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`);

describe('Buscador de códigos Lunett para las líneas de compra', () => {
  let e: Entorno;
  beforeEach(async () => {
    e = await crearEntorno();
    await compraConfirmada(e, 'MED CRYSTAL', '2025-11-02', [
      { codigo: 'M01', desc: 'Aretes corazón dorado', costo: '350', precio: 95_000 },
      { codigo: 'M02', desc: 'Arete estrella', costo: '350', precio: 120_000 },
      { codigo: 'M10', desc: 'Cadena fina', costo: '350', precio: 95_000 },
    ]);
    await compraConfirmada(e, 'ROEL SD', '2025-11-03', [{ codigo: 'A001', desc: 'Aretes perla', costo: '350', precio: 95_000 }]);
  });

  it('marca como reutilizable el código del mismo proveedor con igual categoría, costo y precio', async () => {
    // "Medcrystal" es el mismo proveedor que "MED CRYSTAL"; el diseño distinto no impide reutilizar.
    const r = await buscar(e, { proveedor: 'Medcrystal', categoria: 'Aretes', costo_neto_cent: 35_000, precio_cent: 95_000 });
    expect(r.status).toBe(200);
    const porCodigo = Object.fromEntries(r.json.resultados.map((x: { codigo: string }) => [x.codigo, x]));
    expect(porCodigo.M01.reutilizable).toBe(true);
    expect(porCodigo.M01.categoria).toBe('Arete');
    expect(porCodigo.M01.categoria_deducida).toBe(true);
    expect(r.json.resultados[0].codigo).toBe('M01');
    expect(porCodigo.M02.reutilizable).toBe(false); // otro precio
    expect(porCodigo.M02.coincide).toMatchObject({ proveedor: true, categoria: true, costo: true, precio: false });
    expect(porCodigo.M10.reutilizable).toBe(false); // otra categoría
    expect(porCodigo.A001.reutilizable).toBe(false); // otro proveedor
    expect(porCodigo.A001.coincide.proveedor).toBe(false);
  });

  it('muestra código, descripción, proveedor, categoría, costo y precio, y filtra por proveedor y categoría', async () => {
    const r = await buscar(e, { proveedor: 'MED CRYSTAL', solo_proveedor: '1', categoria: 'arete', solo_categoria: '1' });
    expect(r.json.resultados.map((x: { codigo: string }) => x.codigo).sort()).toEqual(['M01', 'M02']);
    const m01 = r.json.resultados.find((x: { codigo: string }) => x.codigo === 'M01');
    expect(m01).toMatchObject({ descripcion: 'Aretes corazón dorado', proveedores: ['MED CRYSTAL'], categoria: 'Arete', costo_neto_cent: 35_000, costo_total_cent: 35_000, precio_cent: 95_000 });
    const t = await buscar(e, { texto: 'perla' });
    expect(t.json.resultados.map((x: { codigo: string }) => x.codigo)).toEqual(['A001']);
  });

  it('sin precio de venta no declara ningún código reutilizable', async () => {
    const r = await buscar(e, { proveedor: 'MED CRYSTAL', categoria: 'Arete', costo_neto_cent: 35_000 });
    expect(r.json.resultados.some((x: { reutilizable: boolean }) => x.reutilizable)).toBe(false);
  });

  it('muestra la secuencia del proveedor con el siguiente código libre, sin asignarlo', async () => {
    const s = await e.pedir('GET', '/api/codigos/secuencia?proveedor=Medcrystal');
    expect(s.json.total).toBe(3);
    expect(s.json.series[0]).toMatchObject({ prefijo: 'M', cantidad: 3, mayor: 'M10', siguiente: 'M11' });
    expect(s.json.series[0].huecos).toContain('M03');
    // Un código ya elegido en otra línea de la misma compra no se vuelve a proponer.
    const r = await e.pedir('GET', '/api/codigos/secuencia?proveedor=Medcrystal&reservados=M11');
    expect(r.json.series[0].siguiente).toBe('M12');
    // Conserva el ancho de los números (A001 → A002).
    const roel = await e.pedir('GET', '/api/codigos/secuencia?proveedor=ROEL%20SD');
    expect(roel.json.series[0].siguiente).toBe('A002');
    // Consultar no crea productos.
    const productos = await e.pedir('GET', '/api/productos');
    expect(productos.json.map((p: { codigo: string }) => p.codigo).sort()).toEqual(['A001', 'M01', 'M02', 'M10']);
  });

  it('permite dejar la asignación pendiente en el borrador y la quita al asignar un código', async () => {
    const r = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', impuesto_tratamiento: 'incluido' });
    const id = r.json.id_compra as number;
    let l = await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: [
        { descripcion_original: 'Aretes luna', cantidad_comprada: 1, costo_unitario_origen: '350', codigo_pendiente_motivo: 'Falta el precio de venta', categoria_propuesta: 'Arete' },
        { descripcion_original: 'Collar sol', cantidad_comprada: 1, costo_unitario_origen: '400' },
      ],
    });
    expect(l.status).toBe(200);
    expect(l.json.compra.estado_compra).toBe('en_revision'); // sigue siendo borrador en revisión
    expect(l.json.lineas[0]).toMatchObject({ codigo_producto: null, codigo_pendiente_motivo: 'Falta el precio de venta', categoria_propuesta: 'Arete' });
    const avisos = l.json.calculo.avisos.filter((a: { codigo: string }) => a.codigo === 'sin_codigo');
    expect(avisos.map((a: { linea: number }) => a.linea)).toEqual([1]); // solo la línea no decidida
    expect(avisos.every((a: { tipo: string }) => a.tipo === 'alerta')).toBe(true);

    l = await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: l.json.lineas.map((x: Record<string, unknown>, i: number) => ({
        id_linea_compra: x.id_linea_compra,
        descripcion_original: x.descripcion_original,
        cantidad_comprada: x.cantidad_comprada,
        costo_unitario_origen: x.costo_unitario_origen,
        codigo_producto: i === 0 ? 'M01' : null,
        codigo_pendiente_motivo: i === 0 ? 'Falta el precio de venta' : null,
        categoria_propuesta: x.categoria_propuesta,
      })),
    });
    expect(l.json.lineas[0]).toMatchObject({ codigo_producto: 'M01', codigo_pendiente_motivo: null });
    // Guardar el borrador no crea fichas.
    expect((await e.pedir('GET', '/api/productos/M11')).status).toBe(404);
  });

  it('reutilizar un código existente no modifica su ficha; un código nuevo se crea con la categoría elegida', async () => {
    const antes = (await e.pedir('GET', '/api/productos/M01')).json.producto;
    const r = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', fecha_compra: '2025-12-01', impuesto_tratamiento: 'incluido' });
    const id = r.json.id_compra as number;
    await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: [
        { codigo_producto: 'M01', descripcion_original: 'Aretes trébol (otro diseño)', cantidad_comprada: 3, costo_unitario_origen: '350', categoria_propuesta: 'Aretes de fantasía' },
        { codigo_producto: 'M11', descripcion_original: 'Pulsera nueva', cantidad_comprada: 1, costo_unitario_origen: '500', categoria_propuesta: 'Pulsera' },
      ],
    });
    expect((await e.pedir('POST', `/api/compras/${id}/confirmar`, {})).status).toBe(200);
    const despues = (await e.pedir('GET', '/api/productos/M01')).json;
    expect(despues.producto).toEqual(antes);
    expect(despues.historial).toHaveLength(2); // la reposición se agrega al historial del mismo código
    const nuevo = (await e.pedir('GET', '/api/productos/M11')).json.producto;
    expect(nuevo).toMatchObject({ codigo: 'M11', nombre: 'Pulsera nueva', categoria: 'Pulsera' });
  });

  it('en una compra confirmada se puede asignar después el código pendiente sin tocar costos', async () => {
    const r = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', impuesto_tratamiento: 'incluido' });
    const id = r.json.id_compra as number;
    const l = await e.pedir('PUT', `/api/compras/${id}/lineas`, {
      lineas: [{ descripcion_original: 'Aretes luna', cantidad_comprada: 1, costo_unitario_origen: '350', codigo_pendiente_motivo: 'Falta el precio de venta' }],
    });
    await e.pedir('POST', `/api/compras/${id}/confirmar`, {});
    const ln = l.json.lineas[0];
    const a = await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: [{ id_linea_compra: ln.id_linea_compra, codigo_producto: 'M01', categoria_propuesta: 'Arete' }] });
    expect(a.status).toBe(200);
    expect(a.json.lineas[0]).toMatchObject({ codigo_producto: 'M01', codigo_pendiente_motivo: null, costo_unitario_total_cent: ln.costo_unitario_total_cent });
  });

  it('exige sesión', async () => {
    const r = await e.pedir('GET', '/api/codigos/buscar', undefined, { sinCookie: true });
    expect(r.status).toBe(401);
  });
});

describe('Normalización para comparar', () => {
  it('proveedor y categoría', () => {
    expect(claveProveedor('MED CRYSTAL')).toBe(claveProveedor('Medcrystal'));
    expect(categoriaDeDescripcion('Aretes larimar')).toBe('Arete');
    expect(categoriaDeDescripcion('Chocker corazón')).toBe('Choker');
    expect(categoriaDeDescripcion('#f5f1eb')).toBeNull();
  });
});
