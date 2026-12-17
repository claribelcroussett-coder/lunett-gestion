import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { crearEntorno, configPrueba, EMAIL, CLAVE } from './ayuda.js';
import { construirApp } from '../src/server/app.js';
import { abrirBD } from '../src/server/db.js';
import { hashContrasena } from '../src/server/servicios/seguridad.js';
import { precioPublico } from '../src/server/rutas/catalogoDigital.js';
import { normalizarInstagram, normalizarUrl } from '../src/server/servicios/catalogoDigital.js';

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;

const imagen = (color: string) => sharp({ create: { width: 900, height: 1100, channels: 3, background: color } }).jpeg().toBuffer();
const publico = (e: Entorno, url: string) => e.app.inject({ method: 'GET', url });

async function articulo(e: Entorno, codigo: string, nombre: string, precioCent: number, cantidad: number, conFoto = true) {
  const c = await e.pedir('POST', '/api/compras', { proveedor: 'PROV-X', numero_factura: `F-${codigo}`, moneda: 'DOP', impuesto_tratamiento: 'incluido', fecha_compra: '2026-12-01' });
  const id = c.json.id_compra;
  const l = (await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: [{ codigo_producto: codigo, descripcion_original: nombre, cantidad_comprada: cantidad, costo_unitario_origen: '100', campos_inciertos: [] }] })).json.lineas[0];
  await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: precioCent }] });
  await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true, aceptarDuplicado: true });
  await e.pedir('PATCH', `/api/productos/${codigo}`, { nombre });
  if (conFoto) {
    const r = await e.subir(`/api/productos/${codigo}/fotos`, [{ nombre: 'f.jpg', datos: await imagen('#cbb08a'), tipo: 'image/jpeg' }]);
    await e.pedir('PATCH', `/api/fotos/${r.json.creadas[0]}`, { visible_catalogo: true });
  }
  await e.pedir('POST', '/api/catalogo-digital/publicar', { codigos: [codigo], publicar: true });
}

async function entornoBase() {
  const e = await crearEntorno({});
  await e.pedir('PUT', '/api/catalogo-digital/config', { fuente_existencias: 'lunett', whatsapp: '8095550100', habilitado: true });
  return e;
}

describe('Ajustes del Catálogo Digital', () => {
  it('sin al menos una foto autorizada el artículo no se ve, aunque tenga precio y existencia', async () => {
    const e = await entornoBase();
    await articulo(e, 'S1', 'Sin foto', 70_000, 2, false);
    expect((await publico(e, '/api/publico/catalogo')).json().productos).toEqual([]);
    const adm = (await e.pedir('GET', '/api/catalogo-digital')).json.productos.find((p: any) => p.codigo === 'S1');
    expect(adm.motivos).toContain('sin fotos autorizadas');
    // Una foto subida pero no autorizada para el catálogo tampoco basta.
    const r = await e.subir('/api/productos/S1/fotos', [{ nombre: 'x.jpg', datos: await imagen('#aaa'), tipo: 'image/jpeg' }]);
    expect((await publico(e, '/api/publico/catalogo')).json().productos).toEqual([]);
    await e.pedir('PATCH', `/api/fotos/${r.json.creadas[0]}`, { visible_catalogo: true });
    expect((await publico(e, '/api/publico/catalogo')).json().productos.map((p: any) => p.codigo)).toEqual(['S1']);
  });

  it('nombre comercial público distinto del nombre interno, con el mismo código', async () => {
    const e = await entornoBase();
    await articulo(e, 'N1', 'TOPO ROSA ESMALTADA F:8/0.140', 70_000, 2);
    await e.pedir('PUT', '/api/productos/N1/catalogo', { nombre_comercial: 'Topos Rosa Larimar' });
    const r = await publico(e, '/api/publico/catalogo');
    expect(r.json().productos[0]).toMatchObject({ codigo: 'N1', nombre: 'Topos Rosa Larimar' });
    expect(r.body.includes('F:8/0.140')).toBe(false); // el nombre interno no sale
    expect((e.ctx.db.prepare("SELECT nombre FROM productos WHERE codigo='N1'").get() as { nombre: string }).nombre).toBe('TOPO ROSA ESMALTADA F:8/0.140');
  });

  it('cambiar categorías de uno o varios artículos; la sugerencia nunca se guarda sola', async () => {
    const e = await entornoBase();
    await articulo(e, 'C1', 'Aretes luna', 50_000, 1);
    await articulo(e, 'C2', 'Aretes sol', 60_000, 1);
    let adm = (await e.pedir('GET', '/api/catalogo-digital')).json.productos;
    expect(adm.find((p: any) => p.codigo === 'C1')).toMatchObject({ categoria: null, categoria_sugerida: 'Arete' });
    expect((e.ctx.db.prepare("SELECT categoria FROM productos WHERE codigo='C1'").get() as { categoria: string | null }).categoria).toBeNull();
    const r = await e.pedir('POST', '/api/catalogo-digital/categoria', { codigos: ['C1', 'C2'], categoria: 'Aretes' });
    expect(r.json.cambiados).toBe(2);
    adm = (await e.pedir('GET', '/api/catalogo-digital')).json.productos;
    expect(adm.filter((p: any) => p.categoria === 'Aretes')).toHaveLength(2);
    expect((await publico(e, '/api/publico/catalogo')).json().categorias).toEqual([{ slug: 'aretes', nombre: 'Aretes', productos: 2 }]);
  });

  it('colecciones con descripción, orden, visibilidad y portada; la inactiva no se publica', async () => {
    const e = await entornoBase();
    await articulo(e, 'K1', 'Collar luna', 90_000, 1);
    const b = (await e.pedir('POST', '/api/colecciones', { nombre: 'Brillo de Navidad', descripcion: 'Piezas para regalar.', orden: 2 })).json.id;
    const a = (await e.pedir('POST', '/api/colecciones', { nombre: 'Esenciales', orden: 1 })).json.id;
    await e.pedir('PUT', '/api/productos/K1/catalogo', { colecciones: [a, b] });
    expect((await e.subir(`/api/colecciones/${b}/portada`, [{ nombre: 'p.jpg', datos: await imagen('#e7dcc7'), tipo: 'image/jpeg' }])).status).toBe(200);
    let pub = (await publico(e, '/api/publico/catalogo')).json();
    expect(pub.colecciones.map((c: any) => c.slug)).toEqual(['esenciales', 'brillo-de-navidad']); // por orden
    const nav = pub.colecciones[1];
    expect(nav).toMatchObject({ descripcion: 'Piezas para regalar.' });
    const img = await publico(e, nav.portada.web);
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/webp');
    await e.pedir('PATCH', `/api/colecciones/${b}`, { nombre: 'Brillo de Navidad', activa: false });
    pub = (await publico(e, '/api/publico/catalogo')).json();
    expect(pub.colecciones.map((c: any) => c.slug)).toEqual(['esenciales']);
    expect((await publico(e, nav.portada.web)).statusCode).toBe(404);
  });

  it('enlaces del pie configurables y dominio público para compartir', async () => {
    const e = await entornoBase();
    await e.pedir('PUT', '/api/catalogo-digital/config', { instagram: '@lunettstudio', sitio_web: 'www.lunettstudio.com' });
    const pub = (await publico(e, '/api/publico/catalogo')).json();
    expect(pub.enlaces).toEqual({ instagram: 'https://www.instagram.com/lunettstudio', whatsapp: 'https://wa.me/18095550100', sitio_web: 'https://www.lunettstudio.com' });
    expect(pub.url_publica).toBe('https://gestion.lunett.test');
    expect(normalizarInstagram('https://instagram.com/lunett.studio/')).toBe('https://www.instagram.com/lunett.studio');
    expect(() => normalizarUrl('javascript:alert(1)')).toThrow();
    expect((await e.pedir('PUT', '/api/catalogo-digital/config', { instagram: 'no es válido!' })).status).toBe(400);
  });

  it('precios sin decimales cuando son enteros', () => {
    expect(precioPublico(70_000)).toBe('RD$700');
    expect(precioPublico(165_000)).toBe('RD$1,650');
    expect(precioPublico(70_050)).toBe('RD$700.50');
  });

  it('existencias de Invoice Manager: diferencias antes de confirmar, sin tocar fichas, fotos ni precios; alerta por antigüedad', async () => {
    const e = await entornoBase();
    await articulo(e, 'M1', 'Aretes M1', 50_000, 1);
    await articulo(e, 'M2', 'Aretes M2', 60_000, 1);
    await e.pedir('PUT', '/api/productos/M1/catalogo', { nombre_comercial: 'Nombre público M1' });
    await e.pedir('PATCH', '/api/productos/M1', { descripcion_web: 'Descripción comercial M1' });
    await e.pedir('PUT', '/api/catalogo-digital/config', { fuente_existencias: 'invoice_manager', alerta_dias: 7 });
    const db = e.ctx.db;
    // Importación anterior aplicada hace 10 días.
    const hace10 = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const ant = Number(db.prepare(`INSERT INTO importaciones (tipo, archivo_nombre, sha256, estado, fecha_corte, aplicada_en) VALUES ('im_existencias','a.xlsx','sha-a','aplicada',?,?)`).run(hace10, hace10).lastInsertRowid);
    db.prepare('INSERT INTO existencias (importacion_id, producto_codigo, cantidad) VALUES (?,?,?)').run(ant, 'M1', '3');
    db.prepare('INSERT INTO existencias (importacion_id, producto_codigo, cantidad) VALUES (?,?,?)').run(ant, 'M2', '0');
    let est = (await e.pedir('GET', '/api/catalogo-digital/existencias')).json;
    expect(est).toMatchObject({ fuente: 'invoice_manager', dias_sin_actualizar: 10, alerta: true });
    // Nueva importación en vista previa: M1 se agota, M2 se repone, X9 no existe en el inventario.
    const nueva = Number(db.prepare(`INSERT INTO importaciones (tipo, archivo_nombre, sha256, estado, fecha_corte, mapeo_json) VALUES ('im_existencias','b.xlsx','sha-b','vista_previa',?, '{}')`).run(new Date().toISOString()).lastInsertRowid);
    const fila = db.prepare(`INSERT INTO filas_importadas (importacion_id, archivo, hoja, fila, clasificacion, datos_json, conflictos_json) VALUES (?, 'b.xlsx', 'Hoja1', ?, 'existencia', ?, '[]')`);
    fila.run(nueva, 2, JSON.stringify({ codigo: 'M1', nombre: 'm1', cantidad: '0' }));
    fila.run(nueva, 3, JSON.stringify({ codigo: 'M2', nombre: 'm2', cantidad: '4' }));
    fila.run(nueva, 4, JSON.stringify({ codigo: 'X9', nombre: 'desconocido', cantidad: '1' }));
    const dif = (await e.pedir('GET', `/api/importaciones/${nueva}`)).json.diferencias;
    expect(dif).toMatchObject({ total_codigos: 3, se_agotan: 1, se_reponen: 2, desconocidos: 1, nuevos_en_archivo: 1 });
    expect(dif.filas.find((f: any) => f.codigo === 'M1')).toMatchObject({ antes: 3, despues: 0 });
    // Ver la vista previa no cambia nada en el catálogo.
    expect((await publico(e, '/api/publico/catalogo')).json().productos.map((p: any) => p.codigo)).toEqual(['M1']);
    const antes = JSON.stringify([db.prepare('SELECT * FROM productos').all(), db.prepare('SELECT * FROM fotos').all(), db.prepare('SELECT * FROM lineas_compra').all(), db.prepare('SELECT * FROM producto_colecciones').all()]);
    expect((await e.pedir('POST', `/api/importaciones/${nueva}/aplicar`)).status).toBe(200);
    // Productos, fotos, descripciones, nombres comerciales, precios y publicación intactos; no se crea el desconocido.
    expect(JSON.stringify([db.prepare('SELECT * FROM productos').all(), db.prepare('SELECT * FROM fotos').all(), db.prepare('SELECT * FROM lineas_compra').all(), db.prepare('SELECT * FROM producto_colecciones').all()])).toBe(antes);
    expect(db.prepare("SELECT 1 FROM productos WHERE codigo='X9'").get()).toBeUndefined();
    // El catálogo sigue las existencias nuevas: M1 agotado desaparece, M2 repuesto aparece.
    expect((await publico(e, '/api/publico/catalogo')).json().productos.map((p: any) => p.codigo)).toEqual(['M2']);
    est = (await e.pedir('GET', '/api/catalogo-digital/existencias')).json;
    expect(est).toMatchObject({ dias_sin_actualizar: 0, alerta: false });
  });
});

describe('Persistencia tras reiniciar o volver a desplegar', () => {
  it('fotos, logotipo y configuración siguen disponibles con la misma carpeta de datos', async () => {
    const config = configPrueba();
    const archivo = path.join(config.dirDatos, 'lunett.db');
    const arrancar = async () => {
      const db = abrirBD(archivo);
      if (!db.prepare('SELECT 1 FROM usuarios').get()) db.prepare('INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?)').run(EMAIL, 'Dueña', hashContrasena(CLAVE));
      const { app } = await construirApp({ config, db, dirWeb: '/no-existe' });
      await app.ready();
      const login = await app.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: EMAIL, contrasena: CLAVE } });
      const cookie = `lunett_sesion=${login.cookies.find((k) => k.name === 'lunett_sesion')!.value}`;
      return { app, db, cookie };
    };
    // Primer arranque: configurar, subir foto y logotipo.
    let s = await arrancar();
    const h = { 'x-lunett': '1', cookie: s.cookie };
    await s.app.inject({ method: 'PUT', url: '/api/catalogo-digital/config', headers: h, payload: { whatsapp: '8095550100', instagram: '@lunettstudio', fuente_existencias: 'lunett' } });
    s.db.prepare("INSERT INTO productos (codigo, nombre) VALUES ('P1', 'Pieza')").run();
    const limite = '----x';
    const cuerpo = (nombre: string, datos: Buffer) => Buffer.concat([Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="archivo"; filename="${nombre}"\r\nContent-Type: image/jpeg\r\n\r\n`), datos, Buffer.from(`\r\n--${limite}--\r\n`)]);
    const subida = await s.app.inject({ method: 'POST', url: '/api/productos/P1/fotos', headers: { ...h, 'content-type': `multipart/form-data; boundary=${limite}` }, payload: cuerpo('f.jpg', await imagen('#c5a46d')) });
    const idFoto = subida.json().creadas[0];
    await s.app.inject({ method: 'PATCH', url: `/api/fotos/${idFoto}`, headers: h, payload: { visible_catalogo: true } });
    await s.app.inject({ method: 'POST', url: '/api/catalogo-digital/logo', headers: { ...h, 'content-type': `multipart/form-data; boundary=${limite}` }, payload: cuerpo('logo.png', await sharp({ create: { width: 300, height: 80, channels: 4, background: '#0000' } }).png().toBuffer()) });
    const token = (s.db.prepare('SELECT token_catalogo t FROM fotos WHERE id = ?').get(idFoto) as { t: string }).t;
    await s.app.close();
    s.db.close();
    // Segundo arranque (como un nuevo despliegue con el mismo volumen).
    s = await arrancar();
    const cfg = (await s.app.inject({ method: 'GET', url: '/api/catalogo-digital', headers: { cookie: s.cookie } })).json().config;
    expect(cfg).toMatchObject({ whatsapp: '18095550100', instagram: 'https://www.instagram.com/lunettstudio', fuente_existencias: 'lunett', logo: '/publico/catalogo/logo' });
    expect(fs.existsSync(path.join(config.dirDatos, 'archivos'))).toBe(true);
    s.db.prepare("UPDATE productos SET catalogo_publicado = 1 WHERE codigo = 'P1'").run();
    const foto = await s.app.inject({ method: 'GET', url: `/publico/catalogo/fotos/${token}/web`, headers: { cookie: s.cookie } });
    expect(foto.statusCode).toBe(200);
    expect((await s.app.inject({ method: 'GET', url: '/publico/catalogo/logo' })).statusCode).toBe(200);
    await s.app.close();
  });
});
