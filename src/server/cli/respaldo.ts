/**
 * Respaldo consistente: copia en caliente de la base de datos (API de backup de SQLite)
 * más los archivos privados, en DATA_DIR/respaldos/AAAA-MM-DD_HH-MM/.
 * Uso: npm run respaldo  (o --destino /ruta/externa)
 */
import fs from 'node:fs';
import path from 'node:path';
import { leerConfig } from '../config.js';
import { abrirBD } from '../db.js';

const config = leerConfig();
const i = process.argv.indexOf('--destino');
const base = i >= 0 ? path.resolve(process.argv[i + 1]) : path.join(config.dirDatos, 'respaldos');
const sello = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
const destino = path.join(base, sello);
fs.mkdirSync(destino, { recursive: true, mode: 0o700 });
const db = abrirBD(path.join(config.dirDatos, 'lunett.db'));
await db.backup(path.join(destino, 'lunett.db'));
const archivos = path.join(config.dirDatos, 'archivos');
if (fs.existsSync(archivos)) fs.cpSync(archivos, path.join(destino, 'archivos'), { recursive: true });
// Sin esta clave no se pueden descifrar las conexiones guardadas (OneDrive, Google Drive).
const claves = path.join(config.dirDatos, 'claves-servidor.json');
if (fs.existsSync(claves)) fs.copyFileSync(claves, path.join(destino, 'claves-servidor.json'));
const verif = abrirBD(path.join(destino, 'lunett.db'));
const ok = (verif.pragma('integrity_check', { simple: true }) as string) === 'ok';
console.log(`Respaldo en ${destino} — integridad: ${ok ? 'correcta' : 'ERROR'}`);
if (!ok) process.exit(1);
