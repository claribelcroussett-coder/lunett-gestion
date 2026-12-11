import fs from 'node:fs';
import path from 'node:path';

/** Carga un archivo .env sencillo (CLAVE=valor) sin sobrescribir variables ya definidas. */
function cargarEnv(archivo: string) {
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linea);
    if (!m || linea.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
if (process.env.NODE_ENV !== 'test') cargarEnv(path.resolve(process.cwd(), '.env'));

const env = (k: string) => {
  const v = process.env[k];
  return v && v.trim() !== '' ? v.trim() : undefined;
};

export interface Config {
  entorno: 'production' | 'development' | 'test';
  puerto: number;
  host: string;
  urlPublica: string | undefined;
  dirDatos: string;
  claveSesion: string | undefined;
  claveCifrado: string | undefined;
  emailPropietaria: string | undefined;
  extraccion: { proveedor: string | undefined; apiKey: string | undefined; modelo: string };
  whatalo: { apiKey: string | undefined; baseUrl: string };
  microsoft: { clientId: string | undefined; clientSecret: string | undefined; tenant: string };
  google: { clientId: string | undefined; clientSecret: string | undefined };
}

export function leerConfig(): Config {
  const entorno = (env('NODE_ENV') as Config['entorno']) ?? 'development';
  return {
    entorno,
    puerto: Number(env('PORT') ?? 3000),
    host: env('HOST') ?? '127.0.0.1',
    urlPublica: env('APP_URL_PUBLICA')?.replace(/\/$/, ''),
    dirDatos: path.resolve(env('DATA_DIR') ?? './datos'),
    claveSesion: env('SESSION_SECRET'),
    claveCifrado: env('APP_ENCRYPTION_KEY'),
    emailPropietaria: env('OWNER_EMAIL')?.toLowerCase(),
    extraccion: {
      proveedor: env('EXTRACCION_PROVEEDOR'),
      apiKey: env('ANTHROPIC_API_KEY'),
      modelo: env('EXTRACCION_MODELO') ?? 'claude-opus-5-5',
    },
    whatalo: { apiKey: env('WHATALO_API_KEY'), baseUrl: env('WHATALO_API_URL') ?? 'https://api.whatalo.com/v1' },
    microsoft: { clientId: env('MS_CLIENT_ID'), clientSecret: env('MS_CLIENT_SECRET'), tenant: env('MS_TENANT') ?? 'common' },
    google: { clientId: env('GOOGLE_CLIENT_ID'), clientSecret: env('GOOGLE_CLIENT_SECRET') },
  };
}

/** Valida lo imprescindible para arrancar en producción. */
export function validarConfigProduccion(c: Config): string[] {
  const errores: string[] = [];
  if (!c.claveSesion || c.claveSesion.length < 32) errores.push('SESSION_SECRET debe tener al menos 32 caracteres.');
  if (!c.claveCifrado || Buffer.from(c.claveCifrado, 'base64').length !== 32) errores.push('APP_ENCRYPTION_KEY debe ser 32 bytes en base64 (openssl rand -base64 32).');
  if (!c.emailPropietaria) errores.push('OWNER_EMAIL es obligatorio: solo esa cuenta puede entrar.');
  return errores;
}

/**
 * Si SESSION_SECRET o APP_ENCRYPTION_KEY no están definidas como variables del alojamiento, las genera
 * una sola vez y las guarda en DATA_DIR/claves-servidor.json (solo legible por la aplicación). Así se
 * puede publicar desde el celular sin crear claves a mano. Las variables, si existen, siempre mandan.
 * El archivo vive en el disco persistente: un respaldo de DATA_DIR incluye la clave para descifrar.
 */
export function completarClavesServidor(c: Config, crypto: typeof import('node:crypto')): string[] {
  if (c.claveSesion && c.claveCifrado) return [];
  const archivo = path.join(c.dirDatos, 'claves-servidor.json');
  let guardadas: { session_secret?: string; app_encryption_key?: string } = {};
  if (fs.existsSync(archivo)) guardadas = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  const avisos: string[] = [];
  let cambio = false;
  if (!c.claveSesion) {
    if (!guardadas.session_secret) { guardadas.session_secret = crypto.randomBytes(48).toString('base64url'); cambio = true; avisos.push('SESSION_SECRET generada'); }
    c.claveSesion = guardadas.session_secret;
  }
  if (!c.claveCifrado) {
    if (!guardadas.app_encryption_key) { guardadas.app_encryption_key = crypto.randomBytes(32).toString('base64'); cambio = true; avisos.push('APP_ENCRYPTION_KEY generada'); }
    c.claveCifrado = guardadas.app_encryption_key;
  }
  if (cambio) {
    fs.mkdirSync(c.dirDatos, { recursive: true });
    fs.writeFileSync(archivo, JSON.stringify(guardadas, null, 2), { mode: 0o600 });
  }
  return avisos;
}
