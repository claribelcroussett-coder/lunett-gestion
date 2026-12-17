import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { configPrueba, EMAIL, CLAVE, png } from './ayuda.js';
import { construirApp } from '../src/server/app.js';
import { abrirBD } from '../src/server/db.js';
import { hashContrasena } from '../src/server/servicios/seguridad.js';
import { verificarRespaldoZip, restaurarRespaldoZip } from '../src/server/servicios/respaldo.js';

/** Aplicación con base en archivo (como en Railway), con datos reales de ejemplo: compra, foto, factura y logotipo. */
async function entornoConArchivos() {
  const config = configPrueba();
  const db = abrirBD(path.join(config.dirDatos, 'lunett.db'));
  db.prepare('INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?)').run(EMAIL, 'Dueña', hashContrasena(CLAVE));
  fs.writeFileSync(path.join(config.dirDatos, 'claves-servidor.json'), JSON.stringify({ SESSION_SECRET: 'x'.repeat(64) }));
  const { app } = await construirApp({ config, db, dirWeb: '/no-existe' });
  await app.ready();
  const login = await app.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: EMAIL, contrasena: CLAVE } });
  const cookie = `lunett_sesion=${login.cookies.find((k) => k.name === 'lunett_sesion')!.value}`;
  const h = { 'x-lunett': '1', cookie };
  const multipart = (nombre: string, tipo: string, datos: Buffer, campo = 'archivo') => {
    const l = '----resp';
    return {
      headers: { ...h, 'content-type': `multipart/form-data; boundary=${l}` },
      payload: Buffer.concat([Buffer.from(`--${l}\r\nContent-Disposition: form-data; name="${campo}"; filename="${nombre}"\r\nContent-Type: ${tipo}\r\n\r\n`), datos, Buffer.from(`\r\n--${l}--\r\n`)]),
    };
  };
  // Compra con factura (documento), producto, foto y logotipo.
  const fact = await app.inject({ method: 'POST', url: '/api/compras/factura', ...multipart('factura.png', 'image/png', png(7)) });
  const idCompra = fact.json().id_compra;
  await app.inject({ method: 'PUT', url: `/api/compras/${idCompra}/lineas`, headers: h, payload: { lineas: [{ codigo_producto: 'R1', descripcion_original: 'Aretes', cantidad_comprada: 2, costo_unitario_origen: '300', campos_inciertos: [] }] } });
  await app.inject({ method: 'POST', url: '/api/productos', headers: h, payload: { codigo: 'R1', nombre: 'Aretes R1' } });
  const foto = await sharp({ create: { width: 600, height: 700, channels: 3, background: '#c8a978' } }).jpeg().toBuffer();
  await app.inject({ method: 'POST', url: '/api/productos/R1/fotos', ...multipart('r1.jpg', 'image/jpeg', foto) });
  await app.inject({ method: 'POST', url: '/api/catalogo-digital/logo', ...multipart('logo.png', 'image/png', await sharp({ create: { width: 400, height: 100, channels: 4, background: '#0000' } }).png().toBuffer()) });
  await app.inject({ method: 'PUT', url: '/api/catalogo-digital/config', headers: h, payload: { whatsapp: '8095550100', instagram: '@lunettstudio' } });
  return { app, db, config, h, cookie, multipart };
}

const tablasNegocio = (db: Database.Database) =>
  JSON.stringify(['compras', 'lineas_compra', 'productos', 'fotos', 'documentos', 'movimientos_inventario', 'existencias', 'colecciones'].map((t) => db.prepare(`SELECT * FROM ${t}`).all()));

describe('Respaldo completo descargable', () => {
  it('descarga un ZIP verificado con la base, las facturas, las fotos y el logotipo, sin cambiar datos', async () => {
    const e = await entornoConArchivos();
    const antes = tablasNegocio(e.db);
    const r = await e.app.inject({ method: 'GET', url: '/api/respaldos/descargar', headers: { cookie: e.cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/zip');
    expect(r.headers['x-lunett-verificacion']).toBe('ok');
    expect(tablasNegocio(e.db)).toBe(antes); // crear el respaldo no cambia el negocio
    const zip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-t-')), 'r.zip');
    fs.writeFileSync(zip, r.rawPayload);
    const v = await verificarRespaldoZip(zip);
    expect(v.ok).toBe(true);
    expect(v.resumen.integridad_base).toBe('ok');
    const docs = (e.db.prepare('SELECT count(*) n FROM documentos').get() as { n: number }).n;
    expect(docs).toBe(3); // factura, foto y logotipo
    expect(v.manifiesto!.archivos.filter((f) => f.ruta.startsWith('archivos/'))).toHaveLength(docs);
    expect(v.manifiesto!.documentos_sin_archivo).toEqual([]);
    expect(v.manifiesto!.incluye_claves).toBe(false); // sin claves por defecto
    expect(v.resumen.tablas).toMatchObject({ compras: 1, lineas_compra: 1, productos: 1, fotos: 1, documentos: 3 });
    // Con claves, si se pide.
    const r2 = await e.app.inject({ method: 'GET', url: '/api/respaldos/descargar?claves=1', headers: { cookie: e.cookie } });
    fs.writeFileSync(zip, r2.rawPayload);
    expect((await verificarRespaldoZip(zip)).manifiesto!.incluye_claves).toBe(true);
    // Queda registrado el último respaldo.
    const st = (await e.app.inject({ method: 'GET', url: '/api/respaldos', headers: { cookie: e.cookie } })).json();
    expect(st.ultimo).toMatchObject({ verificado: true });
    expect(st.uso.archivos).toBeGreaterThan(0);
  });

  it('solo con sesión: el público no puede descargar ni listar respaldos', async () => {
    const e = await entornoConArchivos();
    for (const url of ['/api/respaldos', '/api/respaldos/descargar', '/api/respaldos/automaticos/antes-de-migrar_x_009.db']) expect((await e.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    // Nombres con rutas no permitidas.
    for (const n of ['..%2Flunett.db', 'lunett.db', 'antes-de-migrar_..%2F..%2Fx.db']) expect([400, 404]).toContain((await e.app.inject({ method: 'GET', url: `/api/respaldos/automaticos/${n}`, headers: { cookie: e.cookie } })).statusCode);
  });

  it('comprobar un ZIP subido: correcto, alterado o que no es un respaldo', async () => {
    const e = await entornoConArchivos();
    const zip = (await e.app.inject({ method: 'GET', url: '/api/respaldos/descargar', headers: { cookie: e.cookie } })).rawPayload;
    const ok = await e.app.inject({ method: 'POST', url: '/api/respaldos/verificar', ...e.multipart('r.zip', 'application/zip', zip) });
    expect(ok.json()).toMatchObject({ ok: true, errores: [] });
    // Alterar un byte de la foto dentro del ZIP (sin comprimir no; se reescribe el ZIP con un archivo cambiado).
    const unzipper = (await import('unzipper')).default;
    const archiver = (await import('archiver')).default;
    const dir = await unzipper.Open.buffer(zip);
    const a = archiver('zip');
    const trozos: Buffer[] = [];
    a.on('data', (b: Buffer) => trozos.push(b));
    let cambiado = false;
    for (const f of dir.files) {
      let b = await f.buffer();
      if (!cambiado && f.path.startsWith('archivos/foto/')) {
        b = Buffer.concat([b, Buffer.from('x')]);
        cambiado = true;
      }
      a.append(b, { name: f.path });
    }
    await a.finalize();
    const malo = await e.app.inject({ method: 'POST', url: '/api/respaldos/verificar', ...e.multipart('m.zip', 'application/zip', Buffer.concat(trozos)) });
    expect(malo.json().ok).toBe(false);
    expect(malo.json().errores.join(' ')).toMatch(/no coincide con su huella/);
    const nada = await e.app.inject({ method: 'POST', url: '/api/respaldos/verificar', ...e.multipart('n.zip', 'application/zip', Buffer.from('no es un zip')) });
    expect(nada.json().ok).toBe(false);
  });

  it('restaurar en una carpeta nueva da una aplicación con los mismos datos y fotos; nunca sobrescribe en silencio', async () => {
    const e = await entornoConArchivos();
    const antes = tablasNegocio(e.db);
    const zip = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-t-')), 'r.zip');
    fs.writeFileSync(zip, (await e.app.inject({ method: 'GET', url: '/api/respaldos/descargar?claves=1', headers: { cookie: e.cookie } })).rawPayload);
    const destino = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-rest-')), 'datos');
    await restaurarRespaldoZip(zip, destino);
    // Arrancar la aplicación sobre lo restaurado.
    const config2 = { ...configPrueba(), dirDatos: destino };
    const db2 = abrirBD(path.join(destino, 'lunett.db'));
    expect(tablasNegocio(db2)).toBe(antes);
    const { app: app2 } = await construirApp({ config: config2, db: db2, dirWeb: '/no-existe' });
    await app2.ready();
    const login = await app2.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: EMAIL, contrasena: CLAVE } });
    const cookie = `lunett_sesion=${login.cookies.find((k) => k.name === 'lunett_sesion')!.value}`;
    const doc = (db2.prepare('SELECT documento_id d FROM fotos').get() as { d: string }).d;
    const enlace = (await app2.inject({ method: 'GET', url: `/api/documentos/${doc}/enlace`, headers: { cookie } })).json().url;
    expect((await app2.inject({ method: 'GET', url: enlace, headers: { cookie } })).statusCode).toBe(200);
    expect((await app2.inject({ method: 'GET', url: '/publico/catalogo/logo' })).statusCode).toBe(200);
    expect((await app2.inject({ method: 'GET', url: '/api/catalogo-digital', headers: { cookie } })).json().config).toMatchObject({ whatsapp: '18095550100' });
    await app2.close();
    db2.close();
    // Sin --reemplazar no toca una carpeta con datos; con --reemplazar aparta los datos actuales.
    await expect(restaurarRespaldoZip(zip, destino)).rejects.toThrow(/ya tiene datos/);
    const r = await restaurarRespaldoZip(zip, destino, { reemplazar: true });
    expect(r.apartado && fs.existsSync(path.join(r.apartado, 'lunett.db'))).toBe(true);
  });

  it('no restaura un respaldo dañado', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-t-'));
    fs.writeFileSync(path.join(dir, 'malo.zip'), 'no es un zip');
    await expect(restaurarRespaldoZip(path.join(dir, 'malo.zip'), path.join(dir, 'destino'))).rejects.toThrow(/no pasó la verificación/);
    expect(fs.existsSync(path.join(dir, 'destino'))).toBe(false);
  });
});

describe('Respaldo automático antes de migrar (al arrancar)', () => {
  /** Base con datos a la que le falta la última migración (como una versión anterior en Railway). */
  function baseConMigracionPendiente() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-mig-'));
    const archivo = path.join(dir, 'lunett.db');
    const db = abrirBD(archivo);
    db.prepare("INSERT INTO productos (codigo, nombre) VALUES ('Z1','Existente')").run();
    db.exec('ALTER TABLE productos DROP COLUMN nombre_comercial; ALTER TABLE colecciones DROP COLUMN portada_documento;');
    db.prepare("DELETE FROM migraciones WHERE nombre = '010_catalogo_ajustes.sql'").run();
    db.close();
    return { dir, archivo };
  }

  it('al arrancar con una migración pendiente, primero copia la base y luego migra', () => {
    const { dir, archivo } = baseConMigracionPendiente();
    const db = abrirBD(archivo); // lo mismo que hace el servidor al iniciar
    const copias = fs.readdirSync(path.join(dir, 'respaldos'));
    expect(copias).toHaveLength(1);
    expect(copias[0]).toMatch(/^antes-de-migrar_.*_010_catalogo_ajustes\.db$/);
    const copia = new Database(path.join(dir, 'respaldos', copias[0]), { readonly: true });
    expect((copia.prepare("SELECT nombre FROM productos WHERE codigo='Z1'").get() as { nombre: string }).nombre).toBe('Existente');
    expect(copia.prepare("SELECT 1 FROM migraciones WHERE nombre='010_catalogo_ajustes.sql'").get()).toBeUndefined(); // copia de ANTES
    copia.close();
    expect(db.prepare("SELECT 1 FROM migraciones WHERE nombre='010_catalogo_ajustes.sql'").get()).toBeTruthy();
    db.close();
    // Un segundo arranque sin migraciones pendientes no hace otra copia.
    abrirBD(archivo).close();
    expect(fs.readdirSync(path.join(dir, 'respaldos'))).toHaveLength(1);
  });

  it('si la copia no se puede hacer, no migra y la aplicación no arranca', () => {
    const { dir, archivo } = baseConMigracionPendiente();
    fs.writeFileSync(path.join(dir, 'respaldos'), 'esto ocupa el lugar de la carpeta'); // impide crear la copia
    expect(() => abrirBD(archivo)).toThrow();
    const db = new Database(archivo, { readonly: true });
    expect(db.prepare("SELECT 1 FROM migraciones WHERE nombre='010_catalogo_ajustes.sql'").get()).toBeUndefined();
    db.close();
  });
});
