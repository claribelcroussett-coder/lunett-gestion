/**
 * Respaldo completo y descargable en ZIP, con verificación de integridad.
 *
 * Contenido del ZIP:
 *  - lunett.db            copia consistente de la base (API de backup de SQLite, sin depender del WAL):
 *                         compras, productos, precios, inventario, catálogo, configuración, auditoría…
 *  - archivos/…           todos los documentos privados: facturas, fotos, logotipo, portadas, Excel, exportaciones
 *  - manifiesto.json      fecha, versión, migraciones, cantidad de filas por tabla y huella SHA-256 de cada archivo
 *  - LEEME.txt            cómo verificarlo y restaurarlo
 *  - claves-servidor.json (opcional) claves internas; solo hacen falta para conservar las conexiones
 *                         guardadas (OneDrive, Google Drive) al restaurar en el mismo alojamiento
 * No incluye: la caché de imágenes optimizadas (se regenera sola) ni las copias automáticas previas a migraciones
 * (se descargan aparte desde Configuración).
 *
 * El ZIP se arma y se verifica en una carpeta temporal del contenedor (no en el volumen de datos).
 */
import archiver from 'archiver';
import unzipper from 'unzipper';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DB } from '../db.js';

export const FORMATO_RESPALDO = 1;

export interface Manifiesto {
  formato: number;
  aplicacion: 'Lunett Gestión';
  version_aplicacion: string;
  creado_en: string;
  base: { archivo: 'lunett.db'; tamano: number; sha256: string; integridad: string; migraciones: string[]; tablas: Record<string, number> };
  archivos: { ruta: string; tamano: number; sha256: string }[];
  documentos_registrados: number;
  documentos_sin_archivo: string[];
  incluye_claves: boolean;
  total_bytes: number;
}

export interface ResultadoVerificacion {
  ok: boolean;
  errores: string[];
  avisos: string[];
  manifiesto: Manifiesto | null;
  resumen: { archivos_verificados: number; bytes: number; integridad_base: string | null; tablas: Record<string, number> };
}

const version = () => (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.LUNETT_VERSION || '').slice(0, 7) || 'desconocida';

async function sha256Archivo(ruta: string): Promise<string> {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(ruta), h);
  return h.digest('hex');
}

function listarArchivos(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const res: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) res.push(...listarArchivos(p, base));
    else if (e.isFile()) res.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return res.sort();
}

function contarTablas(db: Database.Database): Record<string, number> {
  const tablas = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
  return Object.fromEntries(tablas.map((t) => [t, (db.prepare(`SELECT count(*) AS n FROM "${t}"`).get() as { n: number }).n]));
}

/** Arma el ZIP en una carpeta temporal y lo verifica completo antes de entregarlo. */
export async function crearRespaldoZip(db: DB, dirDatos: string, opciones: { incluirClaves?: boolean } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-respaldo-'));
  try {
    // 1) Copia consistente de la base mientras la aplicación sigue funcionando.
    const copiaBase = path.join(tmp, 'lunett.db');
    await db.backup(copiaBase);
    const copia = new Database(copiaBase, { readonly: true });
    const integridad = copia.pragma('integrity_check', { simple: true }) as string;
    const tablas = contarTablas(copia);
    const migraciones = (copia.prepare('SELECT nombre FROM migraciones ORDER BY nombre').all() as { nombre: string }[]).map((m) => m.nombre);
    const documentos = copia.prepare('SELECT id, ruta_relativa FROM documentos').all() as { id: string; ruta_relativa: string }[];
    copia.close();
    if (integridad !== 'ok') throw new Error(`La copia de la base no pasó la comprobación de integridad: ${integridad}`);

    // 2) Archivos privados y comprobación de que cada documento registrado tiene su archivo.
    const dirArchivos = path.join(dirDatos, 'archivos');
    const rutas = listarArchivos(dirArchivos);
    const presentes = new Set(rutas);
    const sinArchivo = documentos.filter((d) => !presentes.has(d.ruta_relativa.split(path.sep).join('/'))).map((d) => d.id);
    const archivos: Manifiesto['archivos'] = [];
    for (const r of rutas) {
      const abs = path.join(dirArchivos, r);
      archivos.push({ ruta: `archivos/${r}`, tamano: fs.statSync(abs).size, sha256: await sha256Archivo(abs) });
    }
    const claves = path.join(dirDatos, 'claves-servidor.json');
    const incluirClaves = !!opciones.incluirClaves && fs.existsSync(claves);
    if (incluirClaves) archivos.push({ ruta: 'claves-servidor.json', tamano: fs.statSync(claves).size, sha256: await sha256Archivo(claves) });

    const manifiesto: Manifiesto = {
      formato: FORMATO_RESPALDO,
      aplicacion: 'Lunett Gestión',
      version_aplicacion: version(),
      creado_en: new Date().toISOString(),
      base: { archivo: 'lunett.db', tamano: fs.statSync(copiaBase).size, sha256: await sha256Archivo(copiaBase), integridad, migraciones, tablas },
      archivos,
      documentos_registrados: documentos.length,
      documentos_sin_archivo: sinArchivo,
      incluye_claves: incluirClaves,
      total_bytes: fs.statSync(copiaBase).size + archivos.reduce((a, f) => a + f.tamano, 0),
    };

    // 3) ZIP
    const sello = manifiesto.creado_en.slice(0, 16).replace(/[T:]/g, '-');
    const nombre = `respaldo-lunett-${sello}.zip`;
    const zip = path.join(tmp, nombre);
    const salida = fs.createWriteStream(zip);
    const a = archiver('zip', { zlib: { level: 6 } });
    const fin = new Promise<void>((ok, mal) => {
      salida.on('close', () => ok());
      a.on('error', mal);
      salida.on('error', mal);
    });
    a.pipe(salida);
    a.file(copiaBase, { name: 'lunett.db' });
    for (const f of archivos) a.file(f.ruta === 'claves-servidor.json' ? claves : path.join(dirArchivos, f.ruta.slice('archivos/'.length)), { name: f.ruta });
    a.append(JSON.stringify(manifiesto, null, 2), { name: 'manifiesto.json' });
    a.append(leeme(manifiesto), { name: 'LEEME.txt' });
    await a.finalize();
    await fin;

    // 4) Verificación completa del ZIP ya escrito, antes de entregarlo.
    const verificacion = await verificarRespaldoZip(zip);
    if (!verificacion.ok) throw new Error(`El respaldo generado no pasó la verificación: ${verificacion.errores.join('; ')}`);
    return { ruta: zip, nombre, tamano: fs.statSync(zip).size, manifiesto, verificacion, limpiar: () => fs.rmSync(tmp, { recursive: true, force: true }) };
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Verifica un ZIP de respaldo sin tocar la base en uso: comprueba cada archivo contra la huella del manifiesto,
 * abre la copia de la base, ejecuta integrity_check y compara la cantidad de filas por tabla.
 */
export async function verificarRespaldoZip(rutaZip: string): Promise<ResultadoVerificacion> {
  const errores: string[] = [];
  const avisos: string[] = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-verificar-'));
  const huellas = new Map<string, { tamano: number; sha256: string }>();
  let manifiesto: Manifiesto | null = null;
  let integridad: string | null = null;
  let tablas: Record<string, number> = {};
  let bytes = 0;
  try {
    const dir = await unzipper.Open.file(rutaZip);
    for (const e of dir.files) {
      if (e.type !== 'File') continue;
      if (e.path.includes('..') || path.isAbsolute(e.path)) {
        errores.push(`Ruta no permitida dentro del ZIP: ${e.path}`);
        continue;
      }
      const h = crypto.createHash('sha256');
      let tamano = 0;
      if (e.path === 'lunett.db') {
        await pipeline(e.stream(), fs.createWriteStream(path.join(tmp, 'lunett.db')));
        tamano = fs.statSync(path.join(tmp, 'lunett.db')).size;
        h.update(fs.readFileSync(path.join(tmp, 'lunett.db')));
      } else if (e.path === 'manifiesto.json') {
        const buf = await e.buffer();
        tamano = buf.length;
        try {
          manifiesto = JSON.parse(buf.toString('utf8')) as Manifiesto;
        } catch {
          errores.push('El manifiesto no se puede leer.');
        }
        continue;
      } else {
        await pipeline(e.stream(), async function* (src) {
          for await (const trozo of src) {
            tamano += trozo.length;
            h.update(trozo);
          }
        });
      }
      bytes += tamano;
      huellas.set(e.path, { tamano, sha256: h.digest('hex') });
    }
    if (!manifiesto) {
      errores.push('Falta manifiesto.json: no es un respaldo de Lunett Gestión o está incompleto.');
    } else {
      const m = manifiesto as Manifiesto;
      if (m.formato !== FORMATO_RESPALDO) avisos.push(`Formato de respaldo ${m.formato} (esta versión usa ${FORMATO_RESPALDO}).`);
      const base = huellas.get('lunett.db');
      if (!base) errores.push('Falta la base de datos (lunett.db).');
      else if (base.sha256 !== m.base.sha256) errores.push('La base de datos no coincide con su huella: el archivo está dañado o fue modificado.');
      for (const f of m.archivos) {
        const x = huellas.get(f.ruta);
        if (!x) errores.push(`Falta ${f.ruta}.`);
        else if (x.sha256 !== f.sha256 || x.tamano !== f.tamano) errores.push(`${f.ruta} no coincide con su huella.`);
      }
      const esperados = new Set(['lunett.db', 'LEEME.txt', ...m.archivos.map((f) => f.ruta)]);
      for (const p of huellas.keys()) if (!esperados.has(p)) avisos.push(`Archivo no listado en el manifiesto: ${p}.`);
      if (m.documentos_sin_archivo?.length) avisos.push(`${m.documentos_sin_archivo.length} documento(s) registrado(s) no tenían archivo en el servidor al crear el respaldo.`);
      if (base) {
        const copia = new Database(path.join(tmp, 'lunett.db'), { readonly: true });
        integridad = copia.pragma('integrity_check', { simple: true }) as string;
        tablas = contarTablas(copia);
        copia.close();
        if (integridad !== 'ok') errores.push(`La base de datos no pasó la comprobación de integridad: ${integridad}`);
        for (const [t, n] of Object.entries(m.base.tablas)) if (tablas[t] !== n) errores.push(`La tabla ${t} tiene ${tablas[t] ?? 0} filas; el manifiesto indica ${n}.`);
      }
    }
  } catch (e) {
    errores.push(`No se pudo leer el ZIP: ${(e as Error).message}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const archivosVerificados = [...huellas.keys()].length;
  return { ok: errores.length === 0, errores, avisos, manifiesto, resumen: { archivos_verificados: archivosVerificados, bytes, integridad_base: integridad, tablas } };
}

/**
 * Restaura un respaldo verificado en una carpeta de datos. Nunca sobrescribe en silencio:
 * si la carpeta ya tiene datos y se pide reemplazar, primero los mueve a «<carpeta>-antes-de-restaurar-<fecha>».
 * La aplicación debe estar detenida mientras se restaura.
 */
export async function restaurarRespaldoZip(rutaZip: string, destino: string, opciones: { reemplazar?: boolean } = {}) {
  const v = await verificarRespaldoZip(rutaZip);
  if (!v.ok) throw new Error(`El respaldo no pasó la verificación; no se restauró nada:\n- ${v.errores.join('\n- ')}`);
  let apartado: string | null = null;
  if (fs.existsSync(path.join(destino, 'lunett.db')) || fs.existsSync(path.join(destino, 'archivos'))) {
    if (!opciones.reemplazar) throw new Error(`${destino} ya tiene datos. Para reemplazarlos use --reemplazar (los actuales se guardan aparte, no se borran).`);
    apartado = `${destino.replace(/\/+$/, '')}-antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.renameSync(destino, apartado);
  }
  fs.mkdirSync(destino, { recursive: true, mode: 0o700 });
  const dir = await unzipper.Open.file(rutaZip);
  for (const e of dir.files) {
    if (e.type !== 'File' || e.path === 'manifiesto.json' || e.path === 'LEEME.txt') continue;
    const final = path.join(destino, e.path);
    if (!final.startsWith(path.resolve(destino) + path.sep)) throw new Error(`Ruta no permitida: ${e.path}`);
    fs.mkdirSync(path.dirname(final), { recursive: true });
    await pipeline(e.stream(), fs.createWriteStream(final, { mode: 0o600 }));
  }
  // Comprobación final de lo restaurado.
  const db = new Database(path.join(destino, 'lunett.db'), { readonly: true });
  const integridad = db.pragma('integrity_check', { simple: true }) as string;
  db.close();
  if (integridad !== 'ok') throw new Error(`La base restaurada no pasó la comprobación de integridad: ${integridad}`);
  return { verificacion: v, apartado };
}

function leeme(m: Manifiesto): string {
  return `RESPALDO DE LUNETT GESTIÓN
Creado: ${m.creado_en} (UTC) · versión de la aplicación: ${m.version_aplicacion}
Contenido: base de datos (lunett.db), ${m.archivos.filter((f) => f.ruta.startsWith('archivos/')).length} documento(s) en archivos/ (facturas, fotos, logotipo, Excel…)${m.incluye_claves ? ', claves del servidor' : ''}.

IMPORTANTE: contiene toda la información del negocio (costos, proveedores, facturas). Guárdelo en un lugar privado.

Verificar (en una computadora con el proyecto):
  npm run respaldo:verificar -- ruta/al/${'respaldo.zip'}

Restaurar en una carpeta nueva (con la aplicación detenida):
  npm run respaldo:restaurar -- ruta/al/respaldo.zip --destino /ruta/de/datos
  (si la carpeta ya tiene datos, agregue --reemplazar: los actuales se apartan, no se borran)

Procedimiento completo: docs/09-respaldos.md en el repositorio.
`;
}
