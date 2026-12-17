import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearEntorno } from './ayuda.js';
import { abrirBD, respaldarAntesDeMigrar } from '../src/server/db.js';

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;

const PROVEEDOR = 'PROVEEDOR-CONFIDENCIAL';
const FACTURA = 'FAC-SECRETA-77';

/** Imagen real con metadatos EXIF (cámara y GPS) para comprobar que el catálogo los quita. */
async function foto(color: string, ancho = 2400) {
  return sharp({ create: { width: ancho, height: Math.round(ancho * 0.75), channels: 3, background: color } })
    .jpeg({ quality: 92 })
    .withExif({ IFD0: { Make: 'CamaraPrivada', Model: 'Modelo-X' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 28/1 0/1' } })
    .toBuffer();
}

/** Compra confirmada con precio final aprobado: crea el producto, su precio vigente y suma existencias al libro. */
async function compraConPrecio(e: Entorno, codigo: string, cantidad: number, costo: string, precioCent: number | null, fecha = '2026-12-01') {
  const c = await e.pedir('POST', '/api/compras', { proveedor: PROVEEDOR, numero_factura: `${FACTURA}-${codigo}-${fecha}`, moneda: 'DOP', impuesto_tratamiento: 'incluido', fecha_compra: fecha });
  const id = c.json.id_compra;
  const l = (await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: [{ codigo_producto: codigo, descripcion_original: `Desc proveedor ${codigo}`, cantidad_comprada: cantidad, costo_unitario_origen: costo, campos_inciertos: [] }] })).json.lineas[0];
  if (precioCent) await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: precioCent }] });
  const r = await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true, aceptarDuplicado: true });
  expect(r.status).toBe(200);
  return id as number;
}

async function preparar() {
  const e = await crearEntorno({});
  // A001: con precio, existencia 3, publicado.
  await compraConPrecio(e, 'A001', 3, '600', 165_000);
  await e.pedir('PATCH', '/api/productos/A001', { nombre: 'Aretes Luna', categoria: 'Aretes', material: 'Plata 925', descripcion_web: 'Aretes delicados en plata.', notas: 'NOTA-INTERNA' });
  // B002: publicado pero sin precio final aprobado (solo sugerido): no debe aparecer.
  await compraConPrecio(e, 'B002', 2, '400', null);
  await e.pedir('PATCH', '/api/productos/B002', { nombre: 'Collar sin precio', categoria: 'Collares' });
  // C003: con precio pero sin existencia.
  await compraConPrecio(e, 'C003', 1, '300', 90_000);
  await e.pedir('PATCH', '/api/productos/C003', { nombre: 'Pulsera agotada', categoria: 'Pulseras' });
  await e.pedir('POST', '/api/inventario/ajustes', { codigo: 'C003', cantidad: -1, nota: 'vendida', clave: 'c003-venta' });
  // D004: con precio y existencia pero sin publicar.
  await compraConPrecio(e, 'D004', 5, '200', 60_000);
  await e.pedir('PATCH', '/api/productos/D004', { nombre: 'Anillo no publicado' });
  await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['A001', 'B002', 'C003'], publicar: true });
  // Cada artículo visible necesita al menos una foto autorizada para el catálogo.
  for (const c of ['A001', 'B002', 'C003', 'D004']) await fotoVisible(e, c, '#d8c4a0');
  await e.pedir('PUT', '/api/catalogo-digital/config', { fuente_existencias: 'lunett', whatsapp: '809 555 0100', habilitado: true });
  return e;
}

const publico = (e: Entorno, url: string) => e.app.inject({ method: 'GET', url });

async function fotoVisible(e: Entorno, codigo: string, color: string) {
  const r = await e.subir(`/api/productos/${codigo}/fotos`, [{ nombre: `${codigo}.jpg`, datos: await foto(color, 800), tipo: 'image/jpeg' }]);
  expect(r.status).toBe(200);
  await e.pedir('PATCH', `/api/fotos/${r.json.creadas[0]}`, { visible_catalogo: true });
  return r.json.creadas[0] as number;
}

describe('Catálogo público: solo lectura y solo datos autorizados', () => {
  it('muestra solo lo publicado, con precio final vigente y existencia; sin costos, proveedores, facturas ni cantidades', async () => {
    const e = await preparar();
    const r = await publico(e, '/api/publico/catalogo');
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.productos.map((p: any) => p.codigo)).toEqual(['A001']);
    const p = d.productos[0];
    expect(Object.keys(p).sort()).toEqual(
      ['categoria', 'categoria_slug', 'codigo', 'colecciones', 'descripcion', 'destacado', 'disponible', 'fotos', 'material', 'nombre', 'novedad', 'precio_cent', 'publicado_en', 'temporada'].sort(),
    );
    expect(p).toMatchObject({ nombre: 'Aretes Luna', precio_cent: 165_000, disponible: true, material: 'Plata 925', descripcion: 'Aretes delicados en plata.' });
    expect(d.whatsapp).toBe('18095550100');
    // Nada administrativo en toda la respuesta.
    for (const prohibido of [PROVEEDOR, FACTURA, 'NOTA-INTERNA', 'Desc proveedor', '60000', 'costo', 'proveedor', 'cantidad', 'factura', 'margen', 'id_compra', 'notas']) {
      expect(r.body.includes(prohibido), prohibido).toBe(false);
    }
  });

  it('producto individual: visible solo si cumple las condiciones; sin sesión no hay administración', async () => {
    const e = await preparar();
    expect((await publico(e, '/api/publico/catalogo/productos/A001')).statusCode).toBe(200);
    for (const c of ['B002', 'C003', 'D004', 'NO-EXISTE']) expect((await publico(e, `/api/publico/catalogo/productos/${c}`)).statusCode).toBe(404);
    for (const url of ['/api/catalogo-digital', '/api/productos/A001', '/api/productos', '/api/compras', '/api/inventario/existencias']) {
      expect((await publico(e, url)).statusCode, url).toBe(401);
    }
    const escribir = await e.app.inject({ method: 'POST', url: '/api/catalogo-digital/publicar', headers: { 'x-lunett': '1' }, payload: { codigos: ['D004'], publicar: true } });
    expect(escribir.statusCode).toBe(401);
  });

  it('deshabilitado: el público no lo ve; la propietaria con sesión sí (vista previa)', async () => {
    const e = await preparar();
    await e.pedir('PUT', '/api/catalogo-digital/config', { habilitado: false });
    expect((await publico(e, '/api/publico/catalogo')).statusCode).toBe(404);
    const v = await e.pedir('GET', '/api/publico/catalogo');
    expect(v.status).toBe(200);
    expect(v.json.vista_previa).toBe(true);
  });

  it('no se puede habilitar sin elegir la fuente de existencias y el WhatsApp', async () => {
    const e = await crearEntorno({});
    expect((await e.pedir('PUT', '/api/catalogo-digital/config', { habilitado: true })).status).toBe(422);
    await e.pedir('PUT', '/api/catalogo-digital/config', { fuente_existencias: 'invoice_manager' });
    expect((await e.pedir('PUT', '/api/catalogo-digital/config', { habilitado: true })).status).toBe(422);
    expect((await e.pedir('PUT', '/api/catalogo-digital/config', { whatsapp: '12' })).status).toBe(400);
    await e.pedir('PUT', '/api/catalogo-digital/config', { whatsapp: '+1 (809) 555-0100' });
    expect((await e.pedir('PUT', '/api/catalogo-digital/config', { habilitado: true })).json.habilitado).toBe(true);
  });

  it('verificar la selección dice sí/no sin revelar cantidades', async () => {
    const e = await preparar();
    const r = await e.app.inject({ method: 'POST', url: '/api/publico/catalogo/verificar', headers: { 'x-lunett': '1' }, payload: { items: [{ codigo: 'A001', cantidad: 2 }, { codigo: 'A001', cantidad: 50 }, { codigo: 'C003', cantidad: 1 }, { codigo: 'D004', cantidad: 1 }] } });
    expect(r.statusCode).toBe(200);
    expect(r.json().items).toEqual([
      { codigo: 'A001', disponible: true, cantidad_ok: true, precio_cent: 165_000 },
      { codigo: 'A001', disponible: true, cantidad_ok: false, precio_cent: 165_000 },
      { codigo: 'C003', disponible: false, cantidad_ok: false, precio_cent: null },
      { codigo: 'D004', disponible: false, cantidad_ok: false, precio_cent: null },
    ]);
  });
});

describe('Sincronización con el inventario (en cada consulta)', () => {
  it('precio, agotado, reposición, publicación, fotos y descripción se reflejan al momento', async () => {
    const e = await preparar();
    const ver = async () => (await publico(e, '/api/publico/catalogo')).json().productos as any[];

    // Nueva compra con otro precio final aprobado: manda la más reciente.
    await compraConPrecio(e, 'A001', 1, '600', 175_000, '2026-12-10');
    expect((await ver())[0].precio_cent).toBe(175_000);
    // Descripción.
    await e.pedir('PATCH', '/api/productos/A001', { descripcion_web: 'Nueva descripción comercial.' });
    expect((await ver())[0].descripcion).toBe('Nueva descripción comercial.');
    // Se vende todo (ajuste o venta registrada en el libro): se oculta.
    await e.pedir('POST', '/api/inventario/ajustes', { codigo: 'A001', cantidad: -4, nota: 'vendidas', clave: 'a001-venta-1' });
    expect(await ver()).toEqual([]);
    // Reposición: vuelve a aparecer.
    await e.pedir('POST', '/api/inventario/ajustes', { codigo: 'A001', cantidad: 2, nota: 'reposición', clave: 'a001-repos-1' });
    expect((await ver()).map((p) => p.codigo)).toEqual(['A001']);
    // Desactivar: ocultar o archivar.
    await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['A001'], publicar: false });
    expect(await ver()).toEqual([]);
    await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['A001'], publicar: true });
    await e.pedir('PATCH', '/api/productos/A001', { estado: 'archivado' });
    expect(await ver()).toEqual([]);
  });

  it('con Invoice Manager como fuente, usa las existencias del último archivo aplicado', async () => {
    const e = await preparar();
    await e.pedir('PUT', '/api/catalogo-digital/config', { fuente_existencias: 'invoice_manager' });
    expect((await publico(e, '/api/publico/catalogo')).json().productos).toEqual([]); // sin archivo importado: nada disponible
    const db = e.ctx.db;
    const imp = Number(db.prepare(`INSERT INTO importaciones (tipo, archivo_nombre, sha256, estado, fecha_corte) VALUES ('im_existencias','im.xlsx','abc123','aplicada','2026-12-15T10:00:00Z')`).run().lastInsertRowid);
    db.prepare('INSERT INTO existencias (importacion_id, producto_codigo, cantidad) VALUES (?,?,?)').run(imp, 'A001', '2');
    db.prepare('INSERT INTO existencias (importacion_id, producto_codigo, cantidad) VALUES (?,?,?)').run(imp, 'C003', '4');
    expect((await publico(e, '/api/publico/catalogo')).json().productos.map((p: any) => p.codigo)).toEqual(['A001', 'C003']);
  });

  it('no altera precios, costos, compras ni existencias', async () => {
    const e = await preparar();
    const db = e.ctx.db;
    const foto = () => JSON.stringify([db.prepare('SELECT * FROM compras').all(), db.prepare('SELECT * FROM lineas_compra').all(), db.prepare('SELECT * FROM movimientos_inventario').all()]);
    const antes = foto();
    await publico(e, '/api/publico/catalogo');
    await e.app.inject({ method: 'POST', url: '/api/publico/catalogo/verificar', headers: { 'x-lunett': '1' }, payload: { items: [{ codigo: 'A001', cantidad: 3 }] } });
    await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['D004'], publicar: true });
    await e.pedir('PUT', '/api/productos/A001/catalogo', { destacado: true, novedad: true, temporada: 'Navidad 2026' });
    expect(foto()).toBe(antes);
  });
});

describe('Fotos del catálogo', () => {
  it('varias fotos, solo las visibles salen al público, optimizadas y sin metadatos; reemplazar y ocultar', async () => {
    const e = await preparar();
    const subida = await e.subir('/api/productos/A001/fotos', [
      { nombre: 'a.jpg', datos: await foto('#c9a27a'), tipo: 'image/jpeg' },
      { nombre: 'b.jpg', datos: await foto('#e8dcc8'), tipo: 'image/jpeg' },
      { nombre: 'c.jpg', datos: await foto('#333333'), tipo: 'image/jpeg' },
    ]);
    expect(subida.status).toBe(200);
    const [f1, f2, f3] = subida.json.creadas as number[];
    await e.pedir('PATCH', `/api/fotos/${f1}`, { visible_catalogo: true });
    await e.pedir('PATCH', `/api/fotos/${f2}`, { visible_catalogo: true, principal: true });
    let p = (await publico(e, '/api/publico/catalogo/productos/A001')).json();
    expect(p.fotos).toHaveLength(3); // la de preparar + f1 y f2; f3 no es visible
    // La principal va primero.
    const tokPrincipal = (e.ctx.db.prepare('SELECT token_catalogo t FROM fotos WHERE id=?').get(f2) as { t: string }).t;
    expect(p.fotos[0].web).toContain(tokPrincipal);
    const img = await publico(e, p.fotos[0].web);
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/webp');
    const meta = await sharp(img.rawPayload).metadata();
    expect(meta.width).toBe(1600); // reducida desde 2400
    expect(meta.exif).toBeUndefined(); // sin cámara ni GPS
    expect(img.rawPayload.length).toBeLessThan((await foto('#e8dcc8')).length);
    const mini = await sharp((await publico(e, p.fotos[0].mini)).rawPayload).metadata();
    expect(mini.width).toBe(640);

    // Una foto no visible no tiene enlace público; el documento original sigue siendo privado.
    const docF3 = (e.ctx.db.prepare('SELECT documento_id d FROM fotos WHERE id=?').get(f3) as { d: string }).d;
    expect((await publico(e, `/api/archivos/${docF3}`)).statusCode).toBe(401);

    // Reemplazar conserva el lugar y la visibilidad, con enlace nuevo; el anterior deja de servir.
    const urlAnterior = p.fotos[0].web;
    const r = await e.subir(`/api/fotos/${f2}/reemplazar`, [{ nombre: 'b2.jpg', datos: await foto('#aa8855'), tipo: 'image/jpeg' }]);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: f2, principal: 1, visible_catalogo: 1 });
    expect((await publico(e, urlAnterior)).statusCode).toBe(404);
    p = (await publico(e, '/api/publico/catalogo/productos/A001')).json();
    expect(p.fotos).toHaveLength(3);

    // Ocultar una foto retira su enlace.
    const tokF1 = (e.ctx.db.prepare('SELECT token_catalogo t FROM fotos WHERE id=?').get(f1) as { t: string }).t;
    const urlF1 = p.fotos.find((x: any) => x.web.includes(tokF1)).web;
    await e.pedir('PATCH', `/api/fotos/${f1}`, { visible_catalogo: false });
    expect((await publico(e, urlF1)).statusCode).toBe(404);
    // Producto oculto: tampoco sus fotos.
    await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['A001'], publicar: false });
    expect((await publico(e, p.fotos[0].web)).statusCode).toBe(404);
  });

  it('rechaza archivos que no son imágenes', async () => {
    const e = await preparar();
    const r = await e.subir('/api/productos/A001/fotos', [{ nombre: 'x.jpg', datos: Buffer.from('no es una imagen'), tipo: 'image/jpeg' }]);
    expect(r.status).toBe(400);
  });
});

describe('Administración del catálogo', () => {
  it('lista pendientes de fotos, descripción, precio y existencias; colecciones y campos del producto', async () => {
    const e = await preparar();
    const col = await e.pedir('POST', '/api/colecciones', { nombre: 'Navidad Dorada' });
    expect((await e.pedir('POST', '/api/colecciones', { nombre: 'navidad dorada' })).status).toBe(409);
    await e.pedir('PUT', '/api/productos/A001/catalogo', { colecciones: [col.json.id], destacado: true, novedad: true, temporada: 'Navidad 2026' });
    const d = (await e.pedir('GET', '/api/catalogo-digital')).json;
    const por = Object.fromEntries(d.productos.map((p: any) => [p.codigo, p]));
    expect(por.A001).toMatchObject({ visible: true, fotos_visibles: 1, tiene_descripcion: true, cantidad: 3, colecciones: ['Navidad Dorada'] });
    expect(por.B002.motivos).toContain('sin precio final vigente');
    expect(por.C003.motivos).toContain('agotado');
    expect(por.D004.motivos).toContain('no publicado');
    const pub = (await publico(e, '/api/publico/catalogo')).json();
    expect(pub.colecciones.map((c: any) => c.slug)).toEqual(['navidad-dorada']);
    expect(pub.productos[0]).toMatchObject({ destacado: true, novedad: true, temporada: 'Navidad 2026', colecciones: [{ nombre: 'Navidad Dorada', slug: 'navidad-dorada' }] });
  });

  it('no publica empaques ni artículos de uso interno', async () => {
    const e = await preparar();
    await e.pedir('PATCH', '/api/productos/D004', { tipo: 'empaque' });
    expect((await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: ['D004'], publicar: true })).status).toBe(422);
  });
});

describe('Respaldo antes de cambiar la estructura de datos', () => {
  it('copia la base completa antes de aplicar migraciones pendientes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-resp-'));
    const archivo = path.join(dir, 'lunett.db');
    const db = abrirBD(archivo);
    db.prepare("INSERT INTO productos (codigo, nombre) VALUES ('Z1','Producto existente')").run();
    // Simula una migración pendiente.
    db.prepare("DELETE FROM migraciones WHERE nombre = '009_catalogo_digital.sql'").run();
    const copia = respaldarAntesDeMigrar(db, archivo)!;
    expect(copia).toMatch(/respaldos\/antes-de-migrar_.*_009_catalogo_digital\.db$/);
    expect(fs.existsSync(copia)).toBe(true);
    const r = abrirBD(':memory:');
    r.exec(`ATTACH DATABASE '${copia}' AS c`);
    expect((r.prepare("SELECT nombre FROM c.productos WHERE codigo='Z1'").get() as { nombre: string }).nombre).toBe('Producto existente');
    // Sin migraciones pendientes no se copia.
    db.prepare("INSERT INTO migraciones (nombre) VALUES ('009_catalogo_digital.sql')").run();
    expect(respaldarAntesDeMigrar(db, archivo)).toBeNull();
  });
});
