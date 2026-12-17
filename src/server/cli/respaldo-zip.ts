/**
 * Crea un respaldo ZIP verificado a partir de una carpeta de datos de Lunett Gestión
 * (por ejemplo, la carpeta descargada del volumen de Railway con «railway volume files download»).
 *
 * Uso: npm run respaldo:zip -- --datos ./volumen-railway --salida ./respaldo-lunett.zip [--claves]
 *
 * - No modifica la carpeta indicada: la base se copia (con su -wal y -shm) a una carpeta temporal y se abre ahí.
 * - No aplica migraciones.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { crearRespaldoZip } from '../servicios/respaldo.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const datos = path.resolve(arg('--datos') ?? process.env.DATA_DIR ?? './datos');
const salida = path.resolve(arg('--salida') ?? `./respaldo-lunett-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.zip`);
const claves = process.argv.includes('--claves');

if (!fs.existsSync(path.join(datos, 'lunett.db'))) {
  console.error(`No se encontró ${path.join(datos, 'lunett.db')}. Indique la carpeta de datos con --datos.`);
  process.exit(1);
}
if (fs.existsSync(salida)) {
  console.error(`${salida} ya existe. Elija otro nombre con --salida.`);
  process.exit(1);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-copia-'));
try {
  for (const n of ['lunett.db', 'lunett.db-wal', 'lunett.db-shm']) if (fs.existsSync(path.join(datos, n))) fs.copyFileSync(path.join(datos, n), path.join(tmp, n));
  // Abrir la COPIA incorpora a la base los cambios pendientes del archivo -wal, sin tocar el original.
  const db = new Database(path.join(tmp, 'lunett.db'));
  const r = await crearRespaldoZip(db, datos, { incluirClaves: claves });
  db.close();
  fs.copyFileSync(r.ruta, salida);
  r.limpiar();
  const t = r.manifiesto.base.tablas;
  console.log(`Respaldo verificado: ${salida}`);
  console.log(`  ${(r.tamano / 1048576).toFixed(1)} MB · ${r.manifiesto.archivos.length} archivo(s) · integridad de la base: ${r.manifiesto.base.integridad}`);
  console.log(`  compras ${t.compras ?? 0} · líneas ${t.lineas_compra ?? 0} · productos ${t.productos ?? 0} · fotos ${t.fotos ?? 0} · movimientos de inventario ${t.movimientos_inventario ?? 0}`);
  if (r.manifiesto.documentos_sin_archivo.length) console.log(`  Aviso: ${r.manifiesto.documentos_sin_archivo.length} documento(s) registrado(s) sin archivo en la carpeta.`);
} catch (e) {
  console.error(`No se pudo crear el respaldo: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
