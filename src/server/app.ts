import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import fs from 'node:fs';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { abrirBD, DB } from './db.js';
import type { Contexto } from './contexto.js';
import { AlmacenDocumentos, ErrorUsuario } from './servicios/documentos.js';
import { Cifrador, FirmadorEnlaces, sanearError, tokenAleatorio } from './servicios/seguridad.js';
import { crearExtractor, Extractor } from './servicios/extraccion.js';
import { registrarAuth } from './rutas/auth.js';
import { registrarRutasCompras } from './rutas/compras.js';
import { registrarRutasInventario } from './rutas/inventario.js';
import { registrarRutasCatalogo } from './rutas/catalogo.js';
import { registrarRutasPanel } from './rutas/panel.js';
import { registrarRutasImportacion } from './rutas/importaciones.js';
import { registrarRutasConexiones } from './rutas/conexiones.js';
import { registrarRutasCatalogoDigital, registrarPaginaCatalogo } from './rutas/catalogoDigital.js';
import { registrarRutasRespaldos } from './rutas/respaldos.js';

export interface OpcionesApp {
  config: Config;
  db?: DB;
  extractor?: Extractor;
  fetch?: typeof globalThis.fetch;
  dirWeb?: string;
}

export async function construirApp(o: OpcionesApp): Promise<{ app: FastifyInstance; ctx: Contexto }> {
  const { config } = o;
  const db = o.db ?? abrirBD(path.join(config.dirDatos, 'lunett.db'));
  const secretos = [config.claveSesion, config.claveCifrado, config.extraccion.apiKey, config.whatalo.apiKey, config.microsoft.clientSecret, config.google.clientSecret];
  const ctx: Contexto = {
    config,
    db,
    almacen: new AlmacenDocumentos(db, path.join(config.dirDatos, 'archivos')),
    cifrador: new Cifrador(config.claveCifrado),
    firmador: new FirmadorEnlaces(config.claveSesion ?? tokenAleatorio()),
    extractor: o.extractor ?? crearExtractor(config),
    fetch: o.fetch ?? globalThis.fetch,
    sanear: (t) => sanearError(t, secretos),
  };

  const app = Fastify({
    logger: config.entorno === 'test' ? false : { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-api-key"]'] },
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });

  app.addHook('onSend', async (_req, rep) => {
    rep.header('X-Frame-Options', 'SAMEORIGIN');
    rep.header('Referrer-Policy', 'same-origin');
    rep.header('X-Content-Type-Options', 'nosniff');
  });

  app.setErrorHandler((err, req, rep) => {
    if (err instanceof ErrorUsuario) return rep.code(err.estado).send({ error: err.message, detalle: err.detalle });
    if (err instanceof ZodError) {
      return rep.code(400).send({ error: 'Datos no válidos.', detalle: err.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message })) });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE') return rep.code(413).send({ error: 'El archivo es demasiado grande.' });
    if (e.statusCode && e.statusCode < 500) return rep.code(e.statusCode).send({ error: e.message });
    req.log.error({ err: ctx.sanear(String(e.message ?? err)) }, 'error interno');
    return rep.code(500).send({ error: 'Error interno. Intente de nuevo; si persiste, revise el registro del servidor.' });
  });

  registrarAuth(app, ctx);
  registrarRutasPanel(app, ctx);
  registrarRutasCompras(app, ctx);
  registrarRutasInventario(app, ctx);
  registrarRutasCatalogo(app, ctx);
  registrarRutasImportacion(app, ctx);
  registrarRutasConexiones(app, ctx);
  registrarRutasCatalogoDigital(app, ctx);
  registrarRutasRespaldos(app, ctx);

  // Interfaz web compilada (npm run build). En desarrollo la sirve Vite.
  const dirWeb = o.dirWeb ?? path.resolve('dist/web');
  if (fs.existsSync(path.join(dirWeb, 'index.html'))) {
    // wildcard: los archivos se buscan en disco en cada petición, así una nueva compilación se sirve sin reiniciar.
    await app.register(fastifyStatic, { root: dirWeb, wildcard: true, index: false });
    app.get('/', (_req, rep) => rep.header('Cache-Control', 'no-cache').sendFile('index.html'));
    registrarPaginaCatalogo(app, ctx, dirWeb);
    app.setNotFoundHandler((req, rep) => {
      if (/^\/(api|publico|assets)\//.test(req.url)) return rep.code(404).send({ error: 'No encontrado.' });
      // La página de la aplicación no se guarda en caché para que siempre apunte a los recursos vigentes.
      return rep.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }
  return { app, ctx };
}
