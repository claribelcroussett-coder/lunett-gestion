import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import type { Contexto } from '../contexto.js';
import { usuarioId, usuarioDeSesion } from './auth.js';
import { auditar, guardarAjuste } from '../db.js';
import { ErrorUsuario, TIPOS_FOTO } from '../servicios/documentos.js';
import {
  catalogoPublico, productoPublico, coleccionesActivas, verificarSeleccion, leerConfigCatalogo, guardarConfigCatalogo, productosAdmin,
  publicarProductos, guardarCatalogoProducto, datosCatalogoProducto, listarColecciones, guardarColeccion, slug, ProductoPublico,
  estadoExistencias, cambiarCategoria, portadaColeccion,
} from '../servicios/catalogoDigital.js';
import { validarImagen, pregenerar } from '../servicios/imagenes.js';
import { esVariante, rutaVariante } from '../servicios/imagenes.js';
import { centavosAPesos } from '../dominio/dinero.js';

/** El catálogo público responde si está habilitado, o a la propietaria con sesión (vista previa). */
function accesoPublico(ctx: Contexto, req: FastifyRequest): { permitido: boolean; vista_previa: boolean } {
  const cfg = leerConfigCatalogo(ctx.db);
  if (cfg.habilitado) return { permitido: true, vista_previa: false };
  return usuarioDeSesion(ctx, req) ? { permitido: true, vista_previa: true } : { permitido: false, vista_previa: false };
}

function noDisponible(rep: FastifyReply) {
  return rep.code(404).send({ error: 'El catálogo no está disponible por ahora.', deshabilitado: true });
}

// Límite simple por dirección para las rutas públicas (evita abusos sin afectar a los clientes).
const visitas = new Map<string, { n: number; desde: number }>();
function limitar(req: FastifyRequest, max = 240): boolean {
  const ip = req.ip ?? 'x';
  const ahora = Date.now();
  const v = visitas.get(ip);
  if (!v || ahora - v.desde > 60_000) {
    visitas.set(ip, { n: 1, desde: ahora });
    if (visitas.size > 5000) visitas.clear();
    return true;
  }
  v.n++;
  return v.n <= max;
}

export function registrarRutasCatalogoDigital(app: FastifyInstance, ctx: Contexto) {
  const dirCache = path.join(ctx.config.dirDatos, 'cache-imagenes');

  // ================= Público (solo lectura) =================
  app.get('/api/publico/catalogo', async (req, rep) => {
    if (!limitar(req)) return rep.code(429).send({ error: 'Demasiadas solicitudes. Espere un momento.' });
    const a = accesoPublico(ctx, req);
    if (!a.permitido) return noDisponible(rep);
    const cfg = leerConfigCatalogo(ctx.db);
    const productos = catalogoPublico(ctx.db);
    const cuenta = (f: (p: ProductoPublico) => string | null) => {
      const m = new Map<string, { nombre: string; n: number }>();
      for (const p of productos) {
        const v = f(p);
        if (!v) continue;
        const k = slug(v);
        m.set(k, { nombre: m.get(k)?.nombre ?? v, n: (m.get(k)?.n ?? 0) + 1 });
      }
      return [...m.entries()].map(([s, x]) => ({ slug: s, nombre: x.nombre, productos: x.n })).sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
    };
    const enUso = new Set(productos.flatMap((p) => p.colecciones.map((c) => c.slug)));
    rep.header('Cache-Control', 'no-store');
    return {
      titulo: cfg.titulo,
      whatsapp: cfg.whatsapp || null,
      logo: cfg.logo_documento ? '/publico/catalogo/logo' : null,
      // Dominio público para los enlaces que se comparten (APP_URL_PUBLICA); si no está configurado, el de la página.
      url_publica: ctx.config.urlPublica ?? null,
      enlaces: { instagram: cfg.instagram, whatsapp: cfg.whatsapp ? `https://wa.me/${cfg.whatsapp}` : null, sitio_web: cfg.sitio_web },
      vista_previa: a.vista_previa,
      categorias: cuenta((p) => p.categoria),
      materiales: cuenta((p) => p.material),
      colecciones: coleccionesActivas(ctx.db).filter((c) => enUso.has(c.slug)),
      productos,
    };
  });

  app.get('/api/publico/catalogo/productos/:codigo', async (req, rep) => {
    if (!limitar(req)) return rep.code(429).send({ error: 'Demasiadas solicitudes. Espere un momento.' });
    if (!accesoPublico(ctx, req).permitido) return noDisponible(rep);
    const p = productoPublico(ctx.db, decodeURIComponent((req.params as { codigo: string }).codigo));
    rep.header('Cache-Control', 'no-store');
    if (!p) return rep.code(404).send({ error: 'Este artículo no está disponible por ahora.' });
    return p;
  });

  app.post('/api/publico/catalogo/verificar', async (req, rep) => {
    if (!limitar(req, 60)) return rep.code(429).send({ error: 'Demasiadas solicitudes. Espere un momento.' });
    if (!accesoPublico(ctx, req).permitido) return noDisponible(rep);
    const { items } = z
      .object({ items: z.array(z.object({ codigo: z.string().min(1).max(60), cantidad: z.number().int().min(1).max(99) }).strict()).min(1).max(50) })
      .strict()
      .parse(req.body);
    rep.header('Cache-Control', 'no-store');
    return { items: verificarSeleccion(ctx.db, items) };
  });

  app.get('/publico/catalogo/fotos/:token/:variante', async (req, rep) => {
    const { token, variante } = req.params as { token: string; variante: string };
    if (!esVariante(variante) || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return rep.code(404).send('No encontrado');
    if (!accesoPublico(ctx, req).permitido) return rep.code(404).send('No encontrado');
    const f = ctx.db
      .prepare(
        `SELECT d.* FROM fotos f JOIN documentos d ON d.id = f.documento_id JOIN productos p ON p.codigo = f.producto_codigo
         WHERE f.token_catalogo = ? AND f.visible_catalogo = 1 AND p.catalogo_publicado = 1 AND p.tipo = 'venta' AND p.estado <> 'archivado'`,
      )
      .get(token) as (Parameters<typeof ctx.almacen.rutaAbsoluta>[0] & { id: string }) | undefined;
    if (!f) return rep.code(404).send('No encontrado');
    const ruta = await rutaVariante(dirCache, f.id, ctx.almacen.rutaAbsoluta(f), variante);
    rep.header('Content-Type', 'image/webp').header('Cache-Control', 'public, max-age=86400').header('X-Content-Type-Options', 'nosniff');
    return rep.send(fs.createReadStream(ruta));
  });

  app.get('/publico/catalogo/colecciones/:slug/portada/:variante', async (req, rep) => {
    const { slug: s, variante } = req.params as { slug: string; variante: string };
    if (!esVariante(variante) || !accesoPublico(ctx, req).permitido) return rep.code(404).send('No encontrado');
    const c = ctx.db.prepare('SELECT portada_documento FROM colecciones WHERE slug = ? AND activa = 1').get(s) as { portada_documento: string | null } | undefined;
    const doc = c?.portada_documento ? ctx.almacen.obtener(c.portada_documento) : null;
    if (!doc) return rep.code(404).send('No encontrado');
    const ruta = await rutaVariante(dirCache, doc.id, ctx.almacen.rutaAbsoluta(doc), variante);
    rep.header('Content-Type', 'image/webp').header('Cache-Control', 'public, max-age=3600').header('X-Content-Type-Options', 'nosniff');
    return rep.send(fs.createReadStream(ruta));
  });

  app.get('/publico/catalogo/logo', async (_req, rep) => {
    const cfg = leerConfigCatalogo(ctx.db);
    const doc = cfg.logo_documento ? ctx.almacen.obtener(cfg.logo_documento) : null;
    if (!doc) return rep.code(404).send('No encontrado');
    // Se sirve tal cual se subió: sin recortar, recolorear ni cambiar proporciones.
    rep.header('Content-Type', doc.mime).header('Cache-Control', 'public, max-age=3600').header('X-Content-Type-Options', 'nosniff');
    return rep.send(fs.createReadStream(ctx.almacen.rutaAbsoluta(doc)));
  });

  // ================= Administración (requiere sesión) =================
  app.get('/api/catalogo-digital', async () => {
    const cfg = leerConfigCatalogo(ctx.db);
    const { productos, fecha_existencias } = productosAdmin(ctx.db);
    return {
      config: { ...cfg, logo: cfg.logo_documento ? '/publico/catalogo/logo' : null },
      enlace_base: ctx.config.urlPublica ? `${ctx.config.urlPublica}/catalogo` : null,
      existencias: estadoExistencias(ctx.db),
      fecha_existencias,
      productos,
      colecciones: listarColecciones(ctx.db),
      categorias: [...new Set(productos.map((p) => p.categoria?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'es')).map((n) => ({ nombre: n, slug: slug(n) })),
    };
  });

  app.put('/api/catalogo-digital/config', async (req) => {
    const b = z
      .object({
        habilitado: z.boolean().optional(),
        whatsapp: z.string().max(30).nullable().optional(),
        fuente_existencias: z.enum(['lunett', 'invoice_manager']).optional(),
        titulo: z.string().max(80).nullable().optional(),
        instagram: z.string().max(200).nullable().optional(),
        sitio_web: z.string().max(200).nullable().optional(),
        alerta_dias: z.number().int().optional(),
      })
      .strict()
      .parse(req.body);
    return guardarConfigCatalogo(ctx.db, b, usuarioId(req));
  });

  app.post('/api/catalogo-digital/logo', async (req) => {
    const parte = await req.file({ limits: { fileSize: 5 * 1024 * 1024 } });
    if (!parte) throw new ErrorUsuario('No se recibió ningún archivo.');
    const buf = await parte.toBuffer();
    if (parte.file.truncated) throw new ErrorUsuario('El logotipo supera 5 MB.');
    const doc = ctx.almacen.guardar(buf, parte.filename || 'logo', 'otro', TIPOS_FOTO, usuarioId(req));
    guardarAjuste(ctx.db, 'catalogo_logo_documento', doc.id);
    auditar(ctx.db, usuarioId(req), 'catalogo.logo', 'catalogo', 'logo', { documento: doc.id });
    return { ok: true };
  });

  app.delete('/api/catalogo-digital/logo', async (req) => {
    guardarAjuste(ctx.db, 'catalogo_logo_documento', '');
    auditar(ctx.db, usuarioId(req), 'catalogo.logo_quitar', 'catalogo', 'logo');
    return { ok: true };
  });

  app.post('/api/catalogo-digital/publicar', async (req) => {
    const b = z.object({ codigos: z.array(z.string().min(1).max(60)).min(1).max(2000), publicar: z.boolean() }).strict().parse(req.body);
    return { cambiados: publicarProductos(ctx.db, b.codigos, b.publicar, usuarioId(req)) };
  });

  app.post('/api/catalogo-digital/categoria', async (req) => {
    const b = z.object({ codigos: z.array(z.string().min(1).max(60)).min(1).max(2000), categoria: z.string().max(100).nullable() }).strict().parse(req.body);
    return { cambiados: cambiarCategoria(ctx.db, b.codigos, b.categoria, usuarioId(req)) };
  });

  app.get('/api/catalogo-digital/existencias', async () => estadoExistencias(ctx.db));

  app.get('/api/productos/:codigo/catalogo', async (req) => datosCatalogoProducto(ctx.db, decodeURIComponent((req.params as { codigo: string }).codigo)));

  app.put('/api/productos/:codigo/catalogo', async (req) => {
    const codigo = decodeURIComponent((req.params as { codigo: string }).codigo);
    const b = z
      .object({
        publicado: z.boolean().optional(),
        destacado: z.boolean().optional(),
        novedad: z.boolean().optional(),
        temporada: z.string().max(80).nullable().optional(),
        colecciones: z.array(z.number().int()).max(50).optional(),
        nombre_comercial: z.string().max(200).nullable().optional(),
      })
      .strict()
      .parse(req.body);
    guardarCatalogoProducto(ctx.db, codigo, b, usuarioId(req));
    return datosCatalogoProducto(ctx.db, codigo);
  });

  app.get('/api/colecciones', async () => listarColecciones(ctx.db));
  const EsquemaColeccion = z.object({ nombre: z.string().min(1).max(80), descripcion: z.string().max(500).nullable().optional(), activa: z.boolean().optional(), orden: z.number().int().optional() }).strict();
  app.post('/api/colecciones', async (req) => ({ id: guardarColeccion(ctx.db, EsquemaColeccion.parse(req.body), usuarioId(req)) }));
  app.patch('/api/colecciones/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    return { id: guardarColeccion(ctx.db, { ...EsquemaColeccion.parse(req.body), id }, usuarioId(req)) };
  });

  app.post('/api/colecciones/:id/portada', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const parte = await req.file({ limits: { fileSize: 25 * 1024 * 1024 } });
    if (!parte) throw new ErrorUsuario('No se recibió ninguna imagen.');
    const buf = await parte.toBuffer();
    if (parte.file.truncated) throw new ErrorUsuario('La imagen supera 25 MB.');
    try {
      await validarImagen(buf);
    } catch {
      throw new ErrorUsuario('No se pudo leer la imagen. Use JPG, PNG o WebP.');
    }
    const doc = ctx.almacen.guardar(buf, parte.filename || 'portada', 'foto', TIPOS_FOTO, usuarioId(req));
    pregenerar(dirCache, doc.id, ctx.almacen.rutaAbsoluta(doc));
    portadaColeccion(ctx.db, id, doc.id, usuarioId(req));
    return { ok: true };
  });

  app.delete('/api/colecciones/:id/portada', async (req) => {
    portadaColeccion(ctx.db, Number((req.params as { id: string }).id), null, usuarioId(req));
    return { ok: true };
  });
}

/** Precio para el público: sin decimales cuando es un número entero (RD$700), con dos si no (RD$700.50). */
export function precioPublico(cent: number): string {
  const entero = cent % 100 === 0;
  const n = Number(centavosAPesos(cent));
  return `RD$${n.toLocaleString('en-US', { minimumFractionDigits: entero ? 0 : 2, maximumFractionDigits: entero ? 0 : 2 })}`;
}

/** Página pública del catálogo con su vista previa para compartir (título, descripción e imagen del artículo). */
export function registrarPaginaCatalogo(app: FastifyInstance, ctx: Contexto, dirWeb: string) {
  const archivo = path.join(dirWeb, 'catalogo.html');
  if (!fs.existsSync(archivo)) return;
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const responder = (req: FastifyRequest, rep: FastifyReply) => {
    const base = ctx.config.urlPublica || `${req.protocol}://${req.headers.host}`;
    const cfg = leerConfigCatalogo(ctx.db);
    let titulo = cfg.titulo === 'Catálogo' ? 'Catálogo Lunett' : cfg.titulo;
    let descripcion = 'Accesorios y joyería Lunett. Elija sus piezas y envíe su selección por WhatsApp.';
    let imagen: string | null = null;
    const m = /^\/catalogo\/p\/([^/?#]+)/.exec(req.url);
    if (m && accesoPublico(ctx, req).permitido) {
      const p = productoPublico(ctx.db, decodeURIComponent(m[1]));
      if (p) {
        titulo = `${p.nombre} · ${precioPublico(p.precio_cent)}`;
        descripcion = p.descripcion?.slice(0, 200) || descripcion;
        imagen = p.fotos[0] ? base + p.fotos[0].web : null;
      }
    }
    const meta = [
      `<title>${esc(titulo)}</title>`,
      `<meta name="description" content="${esc(descripcion)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:title" content="${esc(titulo)}" />`,
      `<meta property="og:description" content="${esc(descripcion)}" />`,
      `<meta property="og:url" content="${esc(base + req.url.split('?')[0])}" />`,
      imagen ? `<meta property="og:image" content="${esc(imagen)}" />` : '',
      `<meta name="robots" content="${cfg.habilitado ? 'index, follow' : 'noindex, nofollow'}" />`,
    ].join('\n    ');
    const html = fs.readFileSync(archivo, 'utf8').replace(/<title>.*?<\/title>/, meta);
    return rep.header('Content-Type', 'text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(html);
  };
  app.get('/catalogo', responder);
  app.get('/catalogo/*', responder);
}
