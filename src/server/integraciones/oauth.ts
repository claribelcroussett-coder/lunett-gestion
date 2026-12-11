import crypto from 'node:crypto';
import type { Contexto } from '../contexto.js';
import { ahora, auditar } from '../db.js';
import { ErrorUsuario } from '../servicios/documentos.js';
import { tokenAleatorio } from '../servicios/seguridad.js';

/**
 * OAuth 2.0 con código de autorización + PKCE (S256) para:
 *  - OneDrive (Microsoft identity platform / Microsoft Graph). Permisos: User.Read Files.Read offline_access (solo lectura).
 *  - Google Drive. Permiso: drive.readonly (solo lectura, para importar fotos de una carpeta).
 * Los tokens se guardan cifrados (AES-256-GCM) en la base de datos; nunca llegan al navegador.
 */

export type SistemaOAuth = 'onedrive' | 'google_drive';

const PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'; // cuentas Microsoft personales

interface Proveedor {
  clientId?: string;
  clientSecret?: string;
  autorizar: string;
  token: string;
  scopes: string;
  extra: Record<string, string>;
}

function proveedor(ctx: Contexto, s: SistemaOAuth): Proveedor {
  if (s === 'onedrive') {
    const t = ctx.config.microsoft.tenant;
    return {
      clientId: ctx.config.microsoft.clientId,
      clientSecret: ctx.config.microsoft.clientSecret,
      autorizar: `https://login.microsoftonline.com/${t}/oauth2/v2.0/authorize`,
      token: `https://login.microsoftonline.com/${t}/oauth2/v2.0/token`,
      scopes: 'openid offline_access User.Read Files.Read',
      extra: { response_mode: 'query', prompt: 'select_account' },
    };
  }
  return {
    clientId: ctx.config.google.clientId,
    clientSecret: ctx.config.google.clientSecret,
    autorizar: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scopes: 'https://www.googleapis.com/auth/drive.readonly',
    extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' },
  };
}

export function oauthConfigurado(ctx: Contexto, s: SistemaOAuth) {
  const p = proveedor(ctx, s);
  return !!(p.clientId && p.clientSecret && ctx.config.urlPublica && ctx.cifrador.disponible);
}

export const urlRetorno = (ctx: Contexto, s: SistemaOAuth) => `${ctx.config.urlPublica}/api/oauth/${s}/callback`;

export function iniciarAutorizacion(ctx: Contexto, s: SistemaOAuth): string {
  if (!oauthConfigurado(ctx, s)) {
    throw new ErrorUsuario(
      s === 'onedrive'
        ? 'Faltan MS_CLIENT_ID, MS_CLIENT_SECRET, APP_URL_PUBLICA o APP_ENCRYPTION_KEY en el servidor.'
        : 'Faltan GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APP_URL_PUBLICA o APP_ENCRYPTION_KEY en el servidor.',
      409,
    );
  }
  const p = proveedor(ctx, s);
  const estado = tokenAleatorio(24);
  const verificador = tokenAleatorio(48);
  const reto = crypto.createHash('sha256').update(verificador).digest('base64url');
  ctx.db.prepare('DELETE FROM oauth_estados WHERE expira_en < ?').run(ahora());
  ctx.db.prepare('INSERT INTO oauth_estados (estado, sistema, verificador, expira_en) VALUES (?,?,?,?)').run(estado, s, verificador, new Date(Date.now() + 10 * 60_000).toISOString());
  const q = new URLSearchParams({
    client_id: p.clientId!,
    response_type: 'code',
    redirect_uri: urlRetorno(ctx, s),
    scope: p.scopes,
    state: estado,
    code_challenge: reto,
    code_challenge_method: 'S256',
    ...p.extra,
  });
  return `${p.autorizar}?${q}`;
}

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expira_en: number;
  id_token?: string;
}

async function pedirToken(ctx: Contexto, s: SistemaOAuth, cuerpo: Record<string, string>): Promise<Tokens> {
  const p = proveedor(ctx, s);
  const r = await ctx.fetch(p.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: p.clientId!, client_secret: p.clientSecret!, ...cuerpo }),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || !j.access_token) throw new Error(`Autorización rechazada (${r.status}): ${String(j.error_description ?? j.error ?? 'sin detalle')}`);
  return {
    access_token: String(j.access_token),
    refresh_token: j.refresh_token ? String(j.refresh_token) : undefined,
    expira_en: Date.now() + Number(j.expires_in ?? 3600) * 1000,
    id_token: j.id_token ? String(j.id_token) : undefined,
  };
}

function guardarTokens(ctx: Contexto, s: SistemaOAuth, t: Tokens) {
  const previo = leerTokens(ctx, s);
  const guardar = { ...t, refresh_token: t.refresh_token ?? previo?.refresh_token };
  ctx.db.prepare(`INSERT INTO conexiones (sistema) VALUES (?) ON CONFLICT DO NOTHING`).run(s);
  ctx.db.prepare(`UPDATE conexiones SET tokens_cifrados=?, error=NULL, actualizado_en=? WHERE sistema=?`).run(ctx.cifrador.cifrar(JSON.stringify(guardar)), ahora(), s);
}

function leerTokens(ctx: Contexto, s: SistemaOAuth): Tokens | null {
  const f = ctx.db.prepare('SELECT tokens_cifrados FROM conexiones WHERE sistema=?').get(s) as { tokens_cifrados: string | null } | undefined;
  if (!f?.tokens_cifrados) return null;
  try {
    return JSON.parse(ctx.cifrador.descifrar(f.tokens_cifrados));
  } catch {
    return null;
  }
}

export function tieneTokens(ctx: Contexto, s: SistemaOAuth) {
  return leerTokens(ctx, s) !== null;
}

export async function completarAutorizacion(ctx: Contexto, s: SistemaOAuth, code: string, estado: string, usuarioId: number) {
  const f = ctx.db.prepare('SELECT * FROM oauth_estados WHERE estado=? AND sistema=?').get(estado, s) as { verificador: string; expira_en: string } | undefined;
  ctx.db.prepare('DELETE FROM oauth_estados WHERE estado=?').run(estado);
  if (!f || f.expira_en < ahora()) throw new ErrorUsuario('La autorización caducó o no es válida. Vuelva a intentarlo.', 400);
  const t = await pedirToken(ctx, s, { grant_type: 'authorization_code', code, redirect_uri: urlRetorno(ctx, s), code_verifier: f.verificador });
  guardarTokens(ctx, s, t);
  auditar(ctx.db, usuarioId, `${s}.autorizar`);
  await probarOAuth(ctx, s, t.id_token);
}

export async function tokenVigente(ctx: Contexto, s: SistemaOAuth): Promise<string> {
  const t = leerTokens(ctx, s);
  if (!t) throw new ErrorUsuario('Requiere autorización: conecte la cuenta desde Conexiones.', 409);
  if (t.expira_en - 60_000 > Date.now()) return t.access_token;
  if (!t.refresh_token) throw new ErrorUsuario('La autorización caducó: vuelva a conectar la cuenta.', 409);
  try {
    const nuevo = await pedirToken(ctx, s, { grant_type: 'refresh_token', refresh_token: t.refresh_token, ...(s === 'onedrive' ? { scope: proveedor(ctx, s).scopes } : {}) });
    guardarTokens(ctx, s, nuevo);
    return nuevo.access_token;
  } catch (e) {
    ctx.db.prepare('UPDATE conexiones SET error=? WHERE sistema=?').run(ctx.sanear((e as Error).message), s);
    throw new ErrorUsuario('La autorización caducó o fue revocada: vuelva a conectar la cuenta.', 409);
  }
}

export async function llamarApi(ctx: Contexto, s: SistemaOAuth, url: string, binario = false): Promise<unknown> {
  const token = await tokenVigente(ctx, s);
  const r = await ctx.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) throw new ErrorUsuario('Requiere autorización: vuelva a conectar la cuenta.', 409);
  if (!r.ok) throw new ErrorUsuario(`El servicio respondió ${r.status}.`, 502);
  return binario ? Buffer.from(await r.arrayBuffer()) : r.json();
}

function decodificarJwt(t?: string): Record<string, unknown> | null {
  if (!t) return null;
  try {
    return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/** Prueba de conexión; en OneDrive identifica si la cuenta es personal o empresarial. */
export async function probarOAuth(ctx: Contexto, s: SistemaOAuth, idToken?: string) {
  try {
    let cuenta: Record<string, unknown>;
    if (s === 'onedrive') {
      const drive = (await llamarApi(ctx, s, 'https://graph.microsoft.com/v1.0/me/drive')) as { driveType: string; owner?: { user?: { displayName?: string; email?: string } } };
      const claims = decodificarJwt(idToken);
      const tipo = drive.driveType === 'personal' || claims?.tid === PERSONAL_TENANT ? 'personal' : 'empresarial (Microsoft 365)';
      cuenta = { tipo_cuenta: tipo, drive_type: drive.driveType, nombre: drive.owner?.user?.displayName ?? null };
    } else {
      const about = (await llamarApi(ctx, s, 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)')) as { user: { displayName: string } };
      cuenta = { nombre: about.user.displayName };
    }
    ctx.db.prepare('UPDATE conexiones SET cuenta_json=?, error=NULL, ultima_prueba=? WHERE sistema=?').run(JSON.stringify(cuenta), ahora(), s);
    return cuenta;
  } catch (e) {
    ctx.db.prepare('UPDATE conexiones SET error=?, ultima_prueba=? WHERE sistema=?').run(ctx.sanear((e as Error).message), ahora(), s);
    throw e;
  }
}

export function desconectar(ctx: Contexto, s: SistemaOAuth, usuarioId: number) {
  ctx.db.prepare('UPDATE conexiones SET tokens_cifrados=NULL, cuenta_json=NULL, error=NULL, estado_cursor=NULL WHERE sistema=?').run(s);
  auditar(ctx.db, usuarioId, `${s}.desconectar`);
}

// ------------------------------------------------------------------ OneDrive: archivo de Excel

export async function buscarExcelOneDrive(ctx: Contexto, texto: string) {
  const q = encodeURIComponent(texto.replace(/'/g, "''"));
  const r = (await llamarApi(ctx, 'onedrive', `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${q}')?$select=id,name,size,lastModifiedDateTime,parentReference,file,cTag,eTag&$top=25`)) as {
    value: { id: string; name: string; size: number; lastModifiedDateTime: string; file?: { mimeType: string }; parentReference?: { driveId: string; path?: string } }[];
  };
  return r.value.filter((f) => f.file && /\.xlsx$/i.test(f.name)).map((f) => ({ id: f.id, nombre: f.name, tamano: f.size, modificado: f.lastModifiedDateTime, drive_id: f.parentReference?.driveId, ruta: f.parentReference?.path ?? null }));
}

export interface ArchivoVigilado {
  drive_id: string;
  item_id: string;
  nombre: string;
  ultima_version: string | null; // cTag de la última versión importada
}

/**
 * Comprueba si el Excel cambió (por cTag: cambia solo con el contenido). Si cambió, descarga una copia
 * para una NUEVA vista previa. Nunca escribe en OneDrive, así que no puede generar ciclos de sincronización.
 */
export async function comprobarCambiosOneDrive(ctx: Contexto): Promise<{ cambiado: boolean; version: string; modificado: string; contenido?: Buffer; nombre: string }> {
  const f = ctx.db.prepare(`SELECT estado_cursor FROM conexiones WHERE sistema='onedrive'`).get() as { estado_cursor: string | null } | undefined;
  if (!f?.estado_cursor) throw new ErrorUsuario('Elija primero el archivo de Excel en OneDrive.');
  const a = JSON.parse(f.estado_cursor) as ArchivoVigilado;
  const base = `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(a.drive_id)}/items/${encodeURIComponent(a.item_id)}`;
  const meta = (await llamarApi(ctx, 'onedrive', `${base}?$select=id,name,cTag,eTag,lastModifiedDateTime`)) as { cTag: string; name: string; lastModifiedDateTime: string };
  const cambiado = meta.cTag !== a.ultima_version;
  if (!cambiado) return { cambiado, version: meta.cTag, modificado: meta.lastModifiedDateTime, nombre: meta.name };
  const contenido = (await llamarApi(ctx, 'onedrive', `${base}/content`, true)) as Buffer;
  return { cambiado, version: meta.cTag, modificado: meta.lastModifiedDateTime, contenido, nombre: meta.name };
}

export function marcarVersionImportada(ctx: Contexto, version: string) {
  const f = ctx.db.prepare(`SELECT estado_cursor FROM conexiones WHERE sistema='onedrive'`).get() as { estado_cursor: string };
  const a = JSON.parse(f.estado_cursor) as ArchivoVigilado;
  a.ultima_version = version;
  ctx.db.prepare(`UPDATE conexiones SET estado_cursor=?, ultima_sincronizacion=? WHERE sistema='onedrive'`).run(JSON.stringify(a), ahora());
}

// ------------------------------------------------------------------ Google Drive: fotos

export async function listarFotosCarpeta(ctx: Contexto, carpetaId: string) {
  if (!/^[A-Za-z0-9_-]{10,}$/.test(carpetaId)) throw new ErrorUsuario('Identificador de carpeta no válido.');
  const q = encodeURIComponent(`'${carpetaId}' in parents and mimeType contains 'image/' and trashed = false`);
  const r = (await llamarApi(ctx, 'google_drive', `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,md5Checksum,modifiedTime,thumbnailLink)&pageSize=200&orderBy=name`)) as {
    files: { id: string; name: string; mimeType: string; md5Checksum?: string; modifiedTime: string }[];
  };
  return r.files;
}

export async function descargarArchivoGoogle(ctx: Contexto, id: string): Promise<Buffer> {
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new ErrorUsuario('Identificador de archivo no válido.');
  return (await llamarApi(ctx, 'google_drive', `https://www.googleapis.com/drive/v3/files/${id}?alt=media`, true)) as Buffer;
}
