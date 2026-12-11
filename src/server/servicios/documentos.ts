import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { sha256 } from './seguridad.js';

export type CategoriaDoc = 'factura' | 'foto' | 'excel' | 'plantilla' | 'exportacion' | 'otro';

export interface Documento {
  id: string;
  nombre_original: string;
  mime: string;
  tamano: number;
  sha256: string;
  ruta_relativa: string;
  categoria: CategoriaDoc;
  creado_en: string;
}

const FIRMAS: { mime: string; ext: string; prueba: (b: Buffer) => boolean }[] = [
  { mime: 'application/pdf', ext: 'pdf', prueba: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/jpeg', ext: 'jpg', prueba: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', prueba: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', prueba: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', prueba: (b) => b[0] === 0x50 && b[1] === 0x4b },
];

/** Detecta el tipo real por su contenido (no por la extensión que envía el navegador). */
export function detectarTipo(buf: Buffer, nombre: string): { mime: string; ext: string } | null {
  for (const f of FIRMAS) if (f.prueba(buf)) return { mime: f.mime, ext: f.ext };
  if (/\.(csv|txt)$/i.test(nombre) && !buf.subarray(0, 4096).includes(0)) return { mime: 'text/csv', ext: 'csv' };
  return null;
}

export const TIPOS_FACTURA = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
export const TIPOS_HOJA = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'];

export class AlmacenDocumentos {
  constructor(private db: DB, private dirBase: string) {
    fs.mkdirSync(dirBase, { recursive: true, mode: 0o700 });
  }

  guardar(buf: Buffer, nombre: string, categoria: CategoriaDoc, permitidos: string[], usuarioId: number | null): Documento {
    const tipo = detectarTipo(buf, nombre);
    if (!tipo || !permitidos.includes(tipo.mime)) {
      throw new ErrorUsuario(`Tipo de archivo no permitido. Se aceptan: ${permitidos.map(nombreTipo).join(', ')}.`);
    }
    const id = crypto.randomUUID();
    const huella = sha256(buf);
    const sub = path.join(categoria, id.slice(0, 2));
    fs.mkdirSync(path.join(this.dirBase, sub), { recursive: true, mode: 0o700 });
    const rel = path.join(sub, `${id}.${tipo.ext}`);
    const tmp = path.join(this.dirBase, `${rel}.tmp`);
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, path.join(this.dirBase, rel)); // escritura atómica
    const nombreLimpio = path.basename(nombre).replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 200) || `archivo.${tipo.ext}`;
    this.db
      .prepare('INSERT INTO documentos (id, nombre_original, mime, tamano, sha256, ruta_relativa, categoria, subido_por) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, nombreLimpio, tipo.mime, buf.length, huella, rel, categoria, usuarioId);
    return this.obtener(id)!;
  }

  obtener(id: string): Documento | null {
    return (this.db.prepare('SELECT * FROM documentos WHERE id = ?').get(id) as Documento | undefined) ?? null;
  }

  rutaAbsoluta(doc: Documento): string {
    const abs = path.resolve(this.dirBase, doc.ruta_relativa);
    if (!abs.startsWith(path.resolve(this.dirBase) + path.sep)) throw new Error('Ruta de documento inválida.');
    return abs;
  }

  leer(doc: Documento): Buffer {
    return fs.readFileSync(this.rutaAbsoluta(doc));
  }

  buscarPorHuella(huella: string, categoria?: CategoriaDoc): Documento[] {
    return this.db
      .prepare(`SELECT * FROM documentos WHERE sha256 = ? ${categoria ? 'AND categoria = ?' : ''} ORDER BY creado_en`)
      .all(...(categoria ? [huella, categoria] : [huella])) as Documento[];
  }
}

function nombreTipo(m: string) {
  return ({ 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WEBP', 'text/csv': 'CSV' } as Record<string, string>)[m] ?? 'Excel (.xlsx)';
}

/** Error con mensaje apto para mostrar a la usuaria (400). */
export class ErrorUsuario extends Error {
  constructor(mensaje: string, public estado = 400, public detalle?: unknown) {
    super(mensaje);
  }
}
