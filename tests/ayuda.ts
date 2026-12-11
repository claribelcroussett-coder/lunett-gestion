import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { construirApp } from '../src/server/app.js';
import { abrirBD } from '../src/server/db.js';
import type { Config } from '../src/server/config.js';
import { hashContrasena } from '../src/server/servicios/seguridad.js';
import type { Extractor } from '../src/server/servicios/extraccion.js';
import type { Contexto } from '../src/server/contexto.js';

export const EMAIL = 'duena@lunett.test';
export const CLAVE = 'una-contraseña-larga-de-prueba';

export function configPrueba(o: Partial<Config> = {}): Config {
  return {
    entorno: 'test',
    puerto: 0,
    host: '127.0.0.1',
    urlPublica: 'https://gestion.lunett.test',
    dirDatos: fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-')),
    claveSesion: crypto.randomBytes(32).toString('hex'),
    claveCifrado: crypto.randomBytes(32).toString('base64'),
    emailPropietaria: EMAIL,
    extraccion: { proveedor: undefined, apiKey: undefined, modelo: 'claude-opus-5-5' },
    whatalo: { apiKey: undefined, baseUrl: 'https://api.whatalo.test/v1' },
    microsoft: { clientId: undefined, clientSecret: undefined, tenant: 'common' },
    google: { clientId: undefined, clientSecret: undefined },
    ...o,
  };
}

const hashCache = hashContrasena(CLAVE);

export interface Entorno {
  app: FastifyInstance;
  ctx: Contexto;
  cookie: string;
  pedir: (metodo: string, url: string, cuerpo?: unknown, extra?: { sinCsrf?: boolean; sinCookie?: boolean }) => Promise<{ status: number; json: any; headers: Record<string, unknown>; body: string }>;
  subir: (url: string, archivos: { nombre: string; datos: Buffer; tipo?: string; campo?: string }[], campos?: Record<string, string>) => Promise<{ status: number; json: any }>;
}

export async function crearEntorno(o: { config?: Partial<Config>; extractor?: Extractor; fetch?: typeof fetch } = {}): Promise<Entorno> {
  const config = configPrueba(o.config);
  const db = abrirBD(':memory:');
  db.prepare('INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?)').run(EMAIL, 'Dueña', hashCache);
  const { app, ctx } = await construirApp({ config, db, extractor: o.extractor, fetch: o.fetch, dirWeb: '/no-existe' });
  await app.ready();
  const login = await app.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: EMAIL, contrasena: CLAVE } });
  if (login.statusCode !== 200) throw new Error('login fallido: ' + login.body);
  const c = login.cookies.find((k) => k.name === 'lunett_sesion')!;
  const cookie = `lunett_sesion=${c.value}`;
  const pedir: Entorno['pedir'] = async (metodo, url, cuerpo, extra = {}) => {
    const headers: Record<string, string> = {};
    if (!extra.sinCsrf) headers['x-lunett'] = '1';
    if (!extra.sinCookie) headers.cookie = cookie;
    const r = await app.inject({ method: metodo as 'GET', url, headers, payload: cuerpo as object | undefined });
    let json: unknown = null;
    try {
      json = r.json();
    } catch {
      /* no json */
    }
    return { status: r.statusCode, json, headers: r.headers, body: r.body };
  };
  const subir: Entorno['subir'] = async (url, archivos, campos = {}) => {
    const limite = '----lunett' + crypto.randomBytes(8).toString('hex');
    const partes: Buffer[] = [];
    for (const [k, v] of Object.entries(campos)) partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    for (const a of archivos) {
      partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${a.campo ?? 'archivo'}"; filename="${a.nombre}"\r\nContent-Type: ${a.tipo ?? 'application/octet-stream'}\r\n\r\n`));
      partes.push(a.datos, Buffer.from('\r\n'));
    }
    partes.push(Buffer.from(`--${limite}--\r\n`));
    const r = await app.inject({ method: 'POST', url, headers: { cookie, 'x-lunett': '1', 'content-type': `multipart/form-data; boundary=${limite}` }, payload: Buffer.concat(partes) });
    return { status: r.statusCode, json: r.json() };
  };
  return { app, ctx, cookie, pedir, subir };
}

/** PNG válido de 1×1 (contenido variable para obtener huellas distintas). */
export function png(semilla = 0): Buffer {
  const base = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  return Buffer.concat([base, Buffer.from([semilla])]);
}
export const pdf = (texto = 'factura') => Buffer.from(`%PDF-1.4\n% ${texto}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
