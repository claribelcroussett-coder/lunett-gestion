import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Contexto } from '../contexto.js';
import { auditar } from '../db.js';
import { sha256, tokenAleatorio, verificarContrasena } from '../servicios/seguridad.js';
import { ErrorUsuario } from '../servicios/documentos.js';

export const COOKIE = 'lunett_sesion';
const DURACION_MS = 7 * 24 * 3600 * 1000;
const intentos = new Map<string, { n: number; desde: number }>();

/** Rutas sin sesión. Todo lo demás bajo /api exige sesión válida. */
// Versión publicada: Railway informa el commit desplegado en RAILWAY_GIT_COMMIT_SHA. Solo se muestra con sesión iniciada.
const version = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.LUNETT_VERSION || '').slice(0, 7) || 'desconocida';
const PUBLICAS = new Set(['POST /api/sesion', 'GET /api/salud']);

/** Usuario de la sesión de la petición, o null. También lo usan las rutas públicas para la vista previa de la propietaria. */
export function usuarioDeSesion(ctx: Contexto, req: FastifyRequest): { id: number; email: string; nombre: string } | null {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  const fila = ctx.db
    .prepare(`SELECT u.id, u.email, u.nombre, s.expira_en FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ? AND u.activo = 1`)
    .get(sha256(token)) as { id: number; email: string; nombre: string; expira_en: string } | undefined;
  if (fila && fila.expira_en > new Date().toISOString() && accesoPermitido(ctx, fila.email)) return { id: fila.id, email: fila.email, nombre: fila.nombre };
  return null;
}

export function registrarAuth(app: FastifyInstance, ctx: Contexto) {
  app.decorateRequest('usuario', null);

  app.addHook('onRequest', async (req, rep) => {
    const ruta = req.routeOptions.url ?? req.url.split('?')[0];
    if (!ruta.startsWith('/api/')) return;
    // Protección CSRF: las peticiones que modifican datos deben venir de la propia aplicación.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers['x-lunett'] !== '1') return rep.code(403).send({ error: 'Solicitud no permitida.' });
      const origen = req.headers.origin;
      if (origen && ctx.config.urlPublica && origen !== new URL(ctx.config.urlPublica).origin) return rep.code(403).send({ error: 'Origen no permitido.' });
    }
    if (PUBLICAS.has(`${req.method} ${ruta}`)) return;
    // Catálogo público: solo lectura de datos comerciales autorizados (ver rutas/catalogoDigital.ts).
    if (ruta.startsWith('/api/publico/')) return;
    const u = usuarioDeSesion(ctx, req);
    if (u) {
      req.usuario = u;
      return;
    }
    return rep.code(401).send({ error: 'Inicie sesión para continuar.' });
  });

  app.get('/api/salud', async () => ({ ok: true }));

  app.post('/api/sesion', async (req, rep) => {
    const ip = req.ip;
    const reg = intentos.get(ip);
    const ventana = 15 * 60 * 1000;
    if (reg && Date.now() - reg.desde < ventana && reg.n >= 5) throw new ErrorUsuario('Demasiados intentos. Espere 15 minutos.', 429);
    const { email, contrasena } = z.object({ email: z.string().email(), contrasena: z.string().min(1).max(500) }).parse(req.body);
    const u = ctx.db.prepare('SELECT * FROM usuarios WHERE email = ? AND activo = 1').get(email.toLowerCase()) as
      | { id: number; email: string; nombre: string; password_hash: string }
      | undefined;
    const ok = u && accesoPermitido(ctx, u.email) && verificarContrasena(contrasena, u.password_hash);
    if (!ok) {
      const r = reg && Date.now() - reg.desde < ventana ? reg : { n: 0, desde: Date.now() };
      r.n++;
      intentos.set(ip, r);
      auditar(ctx.db, null, 'sesion.fallida', 'usuario', email.toLowerCase());
      throw new ErrorUsuario('Correo o contraseña incorrectos.', 401);
    }
    intentos.delete(ip);
    const token = tokenAleatorio();
    ctx.db.prepare('INSERT INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?,?,?)').run(sha256(token), u!.id, new Date(Date.now() + DURACION_MS).toISOString());
    ctx.db.prepare('DELETE FROM sesiones WHERE expira_en < ?').run(new Date().toISOString());
    auditar(ctx.db, u!.id, 'sesion.inicio');
    ponerCookie(rep, ctx, token);
    return { id: u!.id, email: u!.email, nombre: u!.nombre, version };
  });

  app.get('/api/sesion', async (req) => (req.usuario ? { ...req.usuario, version } : req.usuario));

  app.delete('/api/sesion', async (req, rep) => {
    const token = req.cookies[COOKIE];
    if (token) ctx.db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(sha256(token));
    rep.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
}

/** Acceso inicial exclusivo: solo la cuenta OWNER_EMAIL (si está definida). */
function accesoPermitido(ctx: Contexto, email: string) {
  return !ctx.config.emailPropietaria || ctx.config.emailPropietaria === email.toLowerCase();
}

function ponerCookie(rep: FastifyReply, ctx: Contexto, token: string) {
  rep.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax', // lax: necesario para volver de la autorización OAuth; las escrituras exigen cabecera propia
    secure: ctx.config.entorno === 'production',
    maxAge: DURACION_MS / 1000,
  });
}

export function usuarioId(req: FastifyRequest): number {
  if (!req.usuario) throw new ErrorUsuario('Inicie sesión para continuar.', 401);
  return req.usuario.id;
}
