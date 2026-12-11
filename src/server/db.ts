import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = Database.Database;

const dirMigraciones = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migraciones');

export function abrirBD(archivo: string): DB {
  if (archivo !== ':memory:') fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const db = new Database(archivo);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrar(db);
  return db;
}

/** Aplica, en orden y una sola vez, los archivos NNN_*.sql de la carpeta de migraciones. */
export function migrar(db: DB): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS migraciones (nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);
  const aplicadas = new Set((db.prepare('SELECT nombre FROM migraciones').all() as { nombre: string }[]).map((r) => r.nombre));
  const archivos = fs.readdirSync(dirMigraciones).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const nuevas: string[] = [];
  for (const f of archivos) {
    if (aplicadas.has(f)) continue;
    const sql = fs.readFileSync(path.join(dirMigraciones, f), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO migraciones (nombre) VALUES (?)').run(f);
    })();
    nuevas.push(f);
  }
  return nuevas;
}

export const ahora = () => new Date().toISOString();

export function auditar(db: DB, usuarioId: number | null, accion: string, entidad?: string, entidadId?: string | number, detalle?: unknown) {
  db.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json) VALUES (?,?,?,?,?)').run(
    usuarioId,
    accion,
    entidad ?? null,
    entidadId != null ? String(entidadId) : null,
    detalle !== undefined ? JSON.stringify(detalle) : null,
  );
}

export function leerAjuste(db: DB, clave: string): string | null {
  const r = db.prepare('SELECT valor FROM configuracion WHERE clave = ?').get(clave) as { valor: string } | undefined;
  return r?.valor ?? null;
}
export function guardarAjuste(db: DB, clave: string, valor: string) {
  db.prepare(`INSERT INTO configuracion (clave, valor, actualizado_en) VALUES (?,?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor, actualizado_en=excluded.actualizado_en`).run(clave, valor, ahora());
}
