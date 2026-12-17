import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { auditar } from '../db.js';
import { ErrorUsuario, TIPOS_FOTO } from '../servicios/documentos.js';
import { tokenAleatorio } from '../servicios/seguridad.js';
import { visibilidadFoto } from '../servicios/catalogoDigital.js';
import { esVariante, pregenerar, rutaVariante, validarImagen } from '../servicios/imagenes.js';
import path from 'node:path';
import { normalizarCodigo } from '../servicios/compras.js';
import {
  obtenerProducto, estadoProducto, actualizarFicha, crearProducto, historialCompras, guardarComponentes, detalleComponentes, Producto, CAMPOS_FICHA,
} from '../servicios/productos.js';

const EsquemaFicha = z
  .object({
    nombre: z.string().max(200).nullable().optional(),
    categoria: z.string().max(100).nullable().optional(),
    material: z.string().max(200).nullable().optional(),
    descripcion_web: z.string().max(5000).nullable().optional(),
    unidad_venta: z.string().max(40).optional(),
    tipo: z.enum(['venta', 'empaque', 'uso_interno']).optional(),
    estado: z.enum(['borrador', 'aprobado', 'archivado']).optional(),
    publicar_web: z.union([z.boolean(), z.number()]).transform((v) => (v ? 1 : 0)).optional(),
    notas: z.string().max(5000).nullable().optional(),
  })
  .strict();

export function registrarRutasCatalogo(app: FastifyInstance, ctx: Contexto) {
  const dirCache = path.join(ctx.config.dirDatos, 'cache-imagenes');
  // ----- Documentos privados: enlaces temporales firmados -----
  app.get('/api/documentos/:id/enlace', async (req) => {
    const id = (req.params as { id: string }).id;
    if (!ctx.almacen.obtener(id)) throw new ErrorUsuario('El documento no existe.', 404);
    const exp = Math.floor(Date.now() / 1000) + 300;
    const f = ctx.firmador.firmar(id, exp, usuarioId(req));
    return { url: `/api/archivos/${id}?e=${exp}&f=${f}`, expira_en: new Date(exp * 1000).toISOString() };
  });

  app.get('/api/archivos/:id', async (req, rep) => {
    const id = (req.params as { id: string }).id;
    const q = z.object({ e: z.coerce.number(), f: z.string(), v: z.string().optional() }).parse(req.query);
    // Requiere sesión (hook) Y firma vigente ligada a la usuaria.
    if (!ctx.firmador.verificar(id, q.e, usuarioId(req), q.f)) throw new ErrorUsuario('Enlace caducado o no válido.', 403);
    const doc = ctx.almacen.obtener(id);
    if (!doc) throw new ErrorUsuario('El documento no existe.', 404);
    // Miniatura optimizada para la administración (fotos): carga rápida sin tocar el original.
    if (q.v && esVariante(q.v) && doc.categoria === 'foto') {
      const ruta = await rutaVariante(dirCache, doc.id, ctx.almacen.rutaAbsoluta(doc), q.v);
      rep.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=300').header('X-Content-Type-Options', 'nosniff');
      return rep.send(fs.createReadStream(ruta));
    }
    rep
      .header('Content-Type', doc.mime)
      .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.nombre_original)}`)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      // Imágenes: aisladas con sandbox. PDF: el visor del navegador no funciona en un documento con sandbox;
      // se limita a ser incrustado solo por esta aplicación.
      .header(
        'Content-Security-Policy',
        doc.mime === 'application/pdf' ? "frame-ancestors 'self'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      );
    return rep.send(fs.createReadStream(ctx.almacen.rutaAbsoluta(doc)));
  });

  // ----- Productos -----
  app.get('/api/productos', async (req) => {
    const q = z.object({ filtro: z.string().optional(), buscar: z.string().optional(), tipo: z.string().optional() }).parse(req.query);
    let filas = ctx.db.prepare('SELECT * FROM productos ORDER BY codigo').all() as Producto[];
    if (q.buscar) {
      const b = q.buscar.toLowerCase();
      filas = filas.filter((p) => [p.codigo, p.nombre, p.categoria, p.material].some((x) => x?.toLowerCase().includes(b)));
    }
    if (q.tipo) filas = filas.filter((p) => p.tipo === q.tipo);
    let res = filas.map((p) => ({ ...p, estado_calculado: estadoProducto(ctx.db, p) }));
    if (q.filtro === 'pendiente_precio') res = res.filter((p) => p.estado_calculado.pendientes.includes('precio'));
    if (q.filtro === 'pendiente_fotos') res = res.filter((p) => p.estado_calculado.pendientes.includes('fotos'));
    if (q.filtro === 'listos') res = res.filter((p) => p.estado_calculado.listo_para_publicar);
    if (q.filtro === 'publicados') res = res.filter((p) => p.estado_calculado.whatalo);
    return res;
  });

  app.post('/api/productos', async (req) => {
    const b = z.object({ codigo: z.string().min(1).max(60) }).and(EsquemaFicha).parse(req.body);
    const codigo = normalizarCodigo(b.codigo)!;
    const { codigo: _c, ...ficha } = b;
    crearProducto(ctx.db, codigo, ficha, usuarioId(req));
    return { codigo };
  });

  app.get('/api/productos/:codigo', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    const p = obtenerProducto(ctx.db, codigo);
    return {
      producto: p,
      estado: estadoProducto(ctx.db, p),
      historial: historialCompras(ctx.db, codigo),
      componentes: detalleComponentes(ctx.db, codigo),
      fotos: ctx.db.prepare('SELECT * FROM fotos WHERE producto_codigo = ? ORDER BY tipo, orden, id').all(codigo),
      externos: ctx.db.prepare('SELECT * FROM identificadores_externos WHERE producto_codigo = ?').all(codigo),
      existencia: ctx.db
        .prepare(`SELECT e.cantidad, i.fecha_corte, i.archivo_nombre FROM existencias e JOIN importaciones i ON i.id=e.importacion_id WHERE e.producto_codigo=? AND i.estado='aplicada' ORDER BY i.fecha_corte DESC, i.id DESC LIMIT 1`)
        .get(codigo) ?? null,
      lineas_sin_compra_confirmada: ctx.db
        .prepare(`SELECT l.id_compra, c.estado_compra FROM lineas_compra l JOIN compras c ON c.id_compra=l.id_compra WHERE l.codigo_producto=? AND c.estado_compra IN ('borrador','en_revision')`)
        .all(codigo),
    };
  });

  app.patch('/api/productos/:codigo', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    actualizarFicha(ctx.db, codigo, EsquemaFicha.parse(req.body) as Partial<Pick<Producto, (typeof CAMPOS_FICHA)[number]>>, usuarioId(req));
    return { ok: true };
  });

  // ----- Componentes -----
  app.get('/api/componentes', async () => {
    const padres = ctx.db.prepare('SELECT DISTINCT producto_codigo FROM componentes ORDER BY producto_codigo').all() as { producto_codigo: string }[];
    return padres.map((p) => ({
      producto: ctx.db.prepare('SELECT codigo, nombre, tipo FROM productos WHERE codigo = ?').get(p.producto_codigo),
      ...detalleComponentes(ctx.db, p.producto_codigo),
    }));
  });

  app.put('/api/productos/:codigo/componentes', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    const { componentes } = z
      .object({ componentes: z.array(z.object({ componente_codigo: z.string().min(1), cantidad: z.string().regex(/^\d+(\.\d+)?$/) })).max(50) })
      .parse(req.body);
    guardarComponentes(ctx.db, codigo, componentes.map((c) => ({ ...c, componente_codigo: normalizarCodigo(c.componente_codigo)! })), usuarioId(req));
    return detalleComponentes(ctx.db, codigo);
  });

  // ----- Fotos -----
  app.get('/api/fotos', async (req) => {
    const q = z.object({ producto: z.string().optional(), estado: z.string().optional() }).parse(req.query);
    return ctx.db
      .prepare(
        `SELECT f.*, p.nombre AS producto_nombre FROM fotos f JOIN productos p ON p.codigo=f.producto_codigo
         WHERE (? IS NULL OR f.producto_codigo = ?) AND (? IS NULL OR (? = 'pendientes' AND f.aprobada = 0) OR (? = 'aprobadas' AND f.aprobada = 1))
         ORDER BY f.producto_codigo, f.tipo, f.orden, f.id LIMIT 1000`,
      )
      .all(q.producto ?? null, q.producto ?? null, q.estado ?? null, q.estado ?? null, q.estado ?? null);
  });

  app.post('/api/productos/:codigo/fotos', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    obtenerProducto(ctx.db, codigo);
    const uid = usuarioId(req);
    const creadas: number[] = [];
    for await (const parte of req.files({ limits: { fileSize: 25 * 1024 * 1024, files: 30 } })) {
      const buf = await parte.toBuffer();
      if (parte.file.truncated) throw new ErrorUsuario(`La imagen ${parte.filename} supera 25 MB.`);
      const tipoCampo = (parte.fields.tipo as { value?: string } | undefined)?.value;
      const tipo = ['original', 'web', 'redes'].includes(tipoCampo ?? '') ? tipoCampo : 'original';
      try {
        await validarImagen(buf);
      } catch {
        throw new ErrorUsuario(`No se pudo leer la imagen ${parte.filename}. Use JPG, PNG o WebP.`);
      }
      const doc = ctx.almacen.guardar(buf, parte.filename, 'foto', TIPOS_FOTO, uid);
      pregenerar(dirCache, doc.id, ctx.almacen.rutaAbsoluta(doc));
      // Reintentar la misma imagen para el mismo producto no la duplica.
      const existente = ctx.db
        .prepare(`SELECT f.id FROM fotos f JOIN documentos d ON d.id=f.documento_id WHERE f.producto_codigo=? AND d.sha256=? AND f.tipo=?`)
        .get(codigo, doc.sha256, tipo) as { id: number } | undefined;
      if (existente) {
        creadas.push(existente.id);
        continue;
      }
      const orden = (ctx.db.prepare('SELECT coalesce(max(orden),-1)+1 AS o FROM fotos WHERE producto_codigo=? AND tipo=?').get(codigo, tipo) as { o: number }).o;
      const r = ctx.db
        .prepare('INSERT INTO fotos (producto_codigo, documento_id, tipo, orden, origen, origen_ref) VALUES (?,?,?,?,?,?)')
        .run(codigo, doc.id, tipo, orden, 'subida', doc.sha256);
      creadas.push(Number(r.lastInsertRowid));
    }
    auditar(ctx.db, uid, 'fotos.subir', 'producto', codigo, { fotos: creadas.length });
    return { creadas };
  });

  app.patch('/api/fotos/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z.object({ tipo: z.enum(['original', 'web', 'redes']).optional(), aprobada: z.boolean().optional(), principal: z.boolean().optional(), visible_catalogo: z.boolean().optional() }).strict().parse(req.body);
    const f = ctx.db.prepare('SELECT * FROM fotos WHERE id = ?').get(id) as { producto_codigo: string; tipo: string; aprobada: number } | undefined;
    if (!f) throw new ErrorUsuario('La foto no existe.', 404);
    ctx.db.transaction(() => {
      if (b.tipo) ctx.db.prepare('UPDATE fotos SET tipo = ? WHERE id = ?').run(b.tipo, id);
      if (b.aprobada !== undefined) {
        ctx.db.prepare('UPDATE fotos SET aprobada = ? WHERE id = ?').run(b.aprobada ? 1 : 0, id);
        // Token público solo para fotos aprobadas (se usa para publicarlas en la tienda).
        ctx.db.prepare('UPDATE fotos SET token_publico = ? WHERE id = ?').run(b.aprobada ? tokenAleatorio(24) : null, id);
      }
      if (b.principal) {
        ctx.db.prepare('UPDATE fotos SET principal = 0 WHERE producto_codigo = ?').run(f.producto_codigo);
        ctx.db.prepare('UPDATE fotos SET principal = 1 WHERE id = ?').run(id);
      } else if (b.principal === false) ctx.db.prepare('UPDATE fotos SET principal = 0 WHERE id = ?').run(id);
      if (b.visible_catalogo !== undefined) visibilidadFoto(ctx.db, id, b.visible_catalogo);
    })();
    auditar(ctx.db, usuarioId(req), 'foto.editar', 'foto', id, b);
    return ctx.db.prepare('SELECT * FROM fotos WHERE id = ?').get(id);
  });

  /** Reemplaza la imagen de una foto conservando su lugar, principal, visibilidad y aprobación. */
  app.post('/api/fotos/:id/reemplazar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const f = ctx.db.prepare('SELECT * FROM fotos WHERE id = ?').get(id) as { producto_codigo: string; visible_catalogo: number } | undefined;
    if (!f) throw new ErrorUsuario('La foto no existe.', 404);
    const parte = await req.file({ limits: { fileSize: 25 * 1024 * 1024 } });
    if (!parte) throw new ErrorUsuario('No se recibió ninguna imagen.');
    const buf = await parte.toBuffer();
    if (parte.file.truncated) throw new ErrorUsuario('La imagen supera 25 MB.');
    try {
      await validarImagen(buf);
    } catch {
      throw new ErrorUsuario('No se pudo leer la imagen. Use JPG, PNG o WebP.');
    }
    const doc = ctx.almacen.guardar(buf, parte.filename, 'foto', TIPOS_FOTO, usuarioId(req));
    pregenerar(dirCache, doc.id, ctx.almacen.rutaAbsoluta(doc));
    // Enlace público nuevo para que nadie vea la imagen anterior guardada en caché.
    try {
      ctx.db
        .prepare('UPDATE fotos SET documento_id = ?, origen = ?, origen_ref = ?, token_catalogo = CASE WHEN visible_catalogo = 1 THEN ? ELSE NULL END, token_publico = CASE WHEN aprobada = 1 THEN ? ELSE NULL END WHERE id = ?')
        .run(doc.id, 'subida', doc.sha256, tokenAleatorio(24), tokenAleatorio(24), id);
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Esa imagen ya está en la ficha de este producto.', 409);
      throw e;
    }
    auditar(ctx.db, usuarioId(req), 'foto.reemplazar', 'foto', id, { documento: doc.id });
    return ctx.db.prepare('SELECT * FROM fotos WHERE id = ?').get(id);
  });

  app.put('/api/productos/:codigo/fotos/orden', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    const { ids } = z.object({ ids: z.array(z.number().int()) }).parse(req.body);
    ctx.db.transaction(() => ids.forEach((id, i) => ctx.db.prepare('UPDATE fotos SET orden = ? WHERE id = ? AND producto_codigo = ?').run(i, id, codigo)))();
    return { ok: true };
  });

  app.delete('/api/fotos/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    ctx.db.prepare('DELETE FROM fotos WHERE id = ?').run(id);
    auditar(ctx.db, usuarioId(req), 'foto.eliminar', 'foto', id);
    return { ok: true };
  });

  /** Foto pública (solo aprobadas, de productos para vender marcados para la web): necesaria para que WhatAlo descargue la imagen. */
  app.get('/publico/fotos/:token', async (req, rep) => {
    const token = (req.params as { token: string }).token;
    const f = ctx.db
      .prepare(
        `SELECT d.* FROM fotos f JOIN documentos d ON d.id=f.documento_id JOIN productos p ON p.codigo=f.producto_codigo
         WHERE f.token_publico = ? AND f.aprobada = 1 AND f.tipo <> 'original' AND p.tipo='venta' AND p.publicar_web=1`,
      )
      .get(token) as Parameters<typeof ctx.almacen.rutaAbsoluta>[0] | undefined;
    if (!f) return rep.code(404).send('No encontrado');
    rep.header('Content-Type', f.mime).header('Cache-Control', 'public, max-age=86400').header('X-Content-Type-Options', 'nosniff');
    return rep.send(fs.createReadStream(ctx.almacen.rutaAbsoluta(f)));
  });

}
