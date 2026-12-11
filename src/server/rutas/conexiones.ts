import { normalizarPUR } from '../dominio/fechas.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import Anthropic from '@anthropic-ai/sdk';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { ahora, auditar, guardarAjuste, leerAjuste } from '../db.js';
import { ErrorUsuario, TIPOS_FOTO } from '../servicios/documentos.js';
import { extraccionConfigurada } from '../servicios/extraccion.js';
import { leerPlantilla } from '../servicios/invoiceManager.js';
import { aprobarOperacion, cancelarOperacion, completarManual, ejecutarOperacion, obtenerOperacion, reintentarFallidas, Manejadores, Sistema, Operacion } from '../servicios/sync.js';
import { obtenerProducto } from '../servicios/productos.js';
import { crearImportacion } from './importaciones.js';
import {
  probarWhatalo, leerCatalogo, sugerenciasVinculo, vincular, desvincular, proponerCambios, proponerExistencias, manejadoresWhatalo, resolverConflicto,
} from '../integraciones/whatalo.js';
import {
  oauthConfigurado, iniciarAutorizacion, completarAutorizacion, tieneTokens, probarOAuth, desconectar, buscarExcelOneDrive, comprobarCambiosOneDrive,
  marcarVersionImportada, listarFotosCarpeta, descargarArchivoGoogle, urlRetorno, SistemaOAuth,
} from '../integraciones/oauth.js';

/** Operación lista para la interfaz: JSON internos ya decodificados. */
export function presentarOp(o: Operacion) {
  return {
    ...o,
    payload: o.payload_json ? JSON.parse(o.payload_json) : null,
    vista_previa: o.vista_previa_json ? JSON.parse(o.vista_previa_json) : null,
    resultado: o.resultado_json ? JSON.parse(o.resultado_json) : null,
    payload_json: undefined,
    vista_previa_json: undefined,
    resultado_json: undefined,
  };
}

type Estado = 'no_configurado' | 'conectado' | 'error' | 'requiere_autorizacion';

function filaConexion(ctx: Contexto, s: string) {
  return (ctx.db.prepare('SELECT * FROM conexiones WHERE sistema=?').get(s) ?? {}) as {
    cuenta_json?: string | null; error?: string | null; ultima_prueba?: string | null; ultima_sincronizacion?: string | null; estado_cursor?: string | null; tokens_cifrados?: string | null;
  };
}

function contarOps(ctx: Contexto, s: string) {
  const filas = ctx.db.prepare('SELECT estado, count(*) n FROM operaciones_sync WHERE sistema=? GROUP BY estado').all(s) as { estado: string; n: number }[];
  return Object.fromEntries(filas.map((f) => [f.estado, f.n]));
}

export function estadoConexiones(ctx: Contexto) {
  const res = [];
  // Lectura automática de facturas
  {
    const f = filaConexion(ctx, 'extraccion');
    const configurado = extraccionConfigurada(ctx.config);
    res.push({
      sistema: 'extraccion',
      nombre: 'Lectura automática de facturas',
      estado: (!configurado ? 'no_configurado' : f.error ? 'error' : 'conectado') as Estado,
      detalle: configurado ? `Proveedor: Anthropic (${ctx.config.extraccion.modelo}).` : 'Lectura automática pendiente de configuración: EXTRACCION_PROVEEDOR=anthropic y ANTHROPIC_API_KEY. Mientras tanto se usa la entrada manual.',
      error: f.error ?? null,
      cuenta: null,
      ultima_prueba: f.ultima_prueba ?? null,
      ultima_sincronizacion: null,
      operaciones: ['Leer PDF, JPG y PNG y proponer un borrador para revisar'],
      manuales: configurado ? [] : ['Escribir los datos de la factura a mano'],
      ops: {},
    });
  }
  // WhatAlo
  {
    const f = filaConexion(ctx, 'whatalo');
    const configurado = !!ctx.config.whatalo.apiKey;
    const authErr = f.error && /clave|permiso/i.test(f.error);
    res.push({
      sistema: 'whatalo',
      nombre: 'WhatAlo — www.lunettstudio.com',
      estado: (!configurado ? 'no_configurado' : authErr ? 'requiere_autorizacion' : f.error ? 'error' : f.ultima_prueba ? 'conectado' : 'requiere_autorizacion') as Estado,
      detalle: configurado ? 'API REST oficial (api.whatalo.com/v1) con la clave de la tienda.' : 'Falta WHATALO_API_KEY (clave de la tienda, wk_live_…) en el servidor.',
      error: f.error ?? null,
      cuenta: f.cuenta_json ? JSON.parse(f.cuenta_json) : null,
      ultima_prueba: f.ultima_prueba ?? null,
      ultima_sincronizacion: f.ultima_sincronizacion ?? null,
      operaciones: ['Leer productos y categorías', 'Vincular productos existentes con códigos Lunett', 'Crear productos aprobados', 'Actualizar nombre, precio, descripción y fotos', 'Fijar existencias desde Invoice Manager'],
      manuales: ['Cambiar la categoría de un producto ya existente (la API no lo permite)', 'Fotos: requieren APP_URL_PUBLICA para que WhatAlo las descargue'],
      automatico: leerAjuste(ctx.db, 'whatalo_automatico') === '1',
      url_plantilla: leerAjuste(ctx.db, 'whatalo_url_plantilla'),
      ops: contarOps(ctx, 'whatalo'),
    });
  }
  // Invoice Manager
  {
    const f = filaConexion(ctx, 'invoice_manager');
    const p = leerPlantilla(ctx.db);
    const ultima = ctx.db.prepare(`SELECT max(aplicada_en) m FROM importaciones WHERE tipo LIKE 'im_%' AND estado='aplicada'`).get() as { m: string | null };
    res.push({
      sistema: 'invoice_manager',
      nombre: 'Simple Invoice Manager (Tacktile)',
      estado: (p?.verificada_en ? 'conectado' : 'no_configurado') as Estado,
      detalle: 'Sin API pública documentada: integración por archivos. No hay sincronización continua.',
      error: f.error ?? null,
      cuenta: p ? { plantilla: p.hoja, verificada_en: p.verificada_en } : null,
      ultima_prueba: p?.verificada_en ?? null,
      ultima_sincronizacion: ultima.m,
      operaciones: ['Importar existencias exportadas (Excel/CSV)', 'Importar ventas exportadas (Excel/CSV) sin duplicarlas', 'Generar archivo de carga de productos con su plantilla oficial'],
      manuales: ['Exportar existencias y ventas desde Invoice Manager y subirlas aquí', 'Cargar en Invoice Manager el archivo de productos generado', 'Registrar en Invoice Manager cada compra nueva confirmada (se muestran los datos)'],
      ops: contarOps(ctx, 'invoice_manager'),
    });
  }
  // OneDrive / Google Drive
  for (const s of ['onedrive', 'google_drive'] as SistemaOAuth[]) {
    const f = filaConexion(ctx, s);
    const conf = oauthConfigurado(ctx, s);
    const tokens = conf && tieneTokens(ctx, s);
    res.push({
      sistema: s,
      nombre: s === 'onedrive' ? 'OneDrive — Inventario LUNETT.xlsx' : 'Google Drive — fotos de productos',
      estado: (!conf ? 'no_configurado' : !tokens ? 'requiere_autorizacion' : f.error ? 'error' : 'conectado') as Estado,
      detalle: conf
        ? `Autorización oficial (OAuth 2.0 + PKCE), solo lectura. URL de retorno a registrar: ${urlRetorno(ctx, s)}`
        : s === 'onedrive'
          ? 'Faltan MS_CLIENT_ID / MS_CLIENT_SECRET (registro de aplicación en Microsoft Entra), APP_URL_PUBLICA y APP_ENCRYPTION_KEY.'
          : 'Faltan GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (Google Cloud), APP_URL_PUBLICA y APP_ENCRYPTION_KEY.',
      error: f.error ?? null,
      cuenta: f.cuenta_json ? JSON.parse(f.cuenta_json) : null,
      archivo: s === 'onedrive' && f.estado_cursor ? JSON.parse(f.estado_cursor) : s === 'google_drive' ? leerAjuste(ctx.db, 'google_carpeta_fotos') : null,
      ultima_prueba: f.ultima_prueba ?? null,
      ultima_sincronizacion: f.ultima_sincronizacion ?? null,
      operaciones: s === 'onedrive' ? ['Elegir el Excel', 'Detectar cambios y abrir una nueva vista previa de importación (sin escribir en OneDrive)'] : ['Listar imágenes de una carpeta', 'Importar imágenes a la ficha de un producto'],
      manuales: s === 'onedrive' ? ['Anotar en el Excel los precios aprobados en la aplicación (se genera un archivo con la lista)'] : [],
      ops: contarOps(ctx, s),
    });
  }
  return res;
}

export function registrarRutasConexiones(app: FastifyInstance, ctx: Contexto) {
  const manejadores = (): Manejadores => ({ ...manejadoresWhatalo(ctx) });

  app.get('/api/conexiones', async () => estadoConexiones(ctx));

  app.post('/api/conexiones/:sistema/probar', async (req) => {
    const s = (req.params as { sistema: string }).sistema;
    if (s === 'whatalo') return { ok: true, cuenta: await probarWhatalo(ctx) };
    if (s === 'onedrive' || s === 'google_drive') return { ok: true, cuenta: await probarOAuth(ctx, s) };
    if (s === 'extraccion') {
      if (!extraccionConfigurada(ctx.config)) throw new ErrorUsuario('Lectura automática pendiente de configuración.', 409);
      ctx.db.prepare(`INSERT INTO conexiones (sistema) VALUES ('extraccion') ON CONFLICT DO NOTHING`).run();
      try {
        const cli = new Anthropic({ apiKey: ctx.config.extraccion.apiKey, fetch: ctx.fetch });
        const m = await cli.models.retrieve(ctx.config.extraccion.modelo);
        ctx.db.prepare(`UPDATE conexiones SET error=NULL, ultima_prueba=?, cuenta_json=? WHERE sistema='extraccion'`).run(ahora(), JSON.stringify({ modelo: m.id }));
        return { ok: true, cuenta: { modelo: m.id } };
      } catch (e) {
        const msg = e instanceof Anthropic.AuthenticationError ? 'Credencial no válida.' : 'No se pudo verificar el servicio de lectura.';
        ctx.db.prepare(`UPDATE conexiones SET error=?, ultima_prueba=? WHERE sistema='extraccion'`).run(msg, ahora());
        throw new ErrorUsuario(msg, 502);
      }
    }
    throw new ErrorUsuario('Este servicio no tiene prueba automática.', 400);
  });

  // ----- Operaciones de sincronización -----
  app.get('/api/sync/operaciones', async (req) => {
    const q = z.object({ sistema: z.string().optional(), estado: z.string().optional() }).parse(req.query);
    return (ctx.db
      .prepare(`SELECT * FROM operaciones_sync WHERE (? IS NULL OR sistema=?) AND (? IS NULL OR estado=?) ORDER BY CASE estado WHEN 'conflicto' THEN 0 WHEN 'fallida' THEN 1 WHEN 'incierta' THEN 2 WHEN 'requiere_aprobacion' THEN 3 WHEN 'pendiente_manual' THEN 4 ELSE 5 END, creado_en DESC LIMIT 500`)
      .all(q.sistema ?? null, q.sistema ?? null, q.estado ?? null, q.estado ?? null) as Operacion[]).map(presentarOp);
  });

  app.post('/api/sync/operaciones/:id/aprobar', async (req) => {
    const id = (req.params as { id: string }).id;
    aprobarOperacion(ctx.db, id, usuarioId(req));
    return presentarOp(await ejecutarOperacion(ctx.db, id, manejadores(), ctx.sanear));
  });
  app.post('/api/sync/operaciones/:id/ejecutar', async (req) => presentarOp(await ejecutarOperacion(ctx.db, (req.params as { id: string }).id, manejadores(), ctx.sanear)));
  app.post('/api/sync/operaciones/:id/cancelar', async (req) => {
    cancelarOperacion(ctx.db, (req.params as { id: string }).id, usuarioId(req));
    return { ok: true };
  });
  app.post('/api/sync/operaciones/:id/manual', async (req) => {
    const { nota } = z.object({ nota: z.string().max(500).nullable().optional() }).parse(req.body ?? {});
    const id = (req.params as { id: string }).id;
    const op = obtenerOperacion(ctx.db, id);
    completarManual(ctx.db, id, nota ?? null, usuarioId(req));
    // Al confirmar la carga en Invoice Manager se guarda la relación código -> artículo de IM.
    if (op.sistema === 'invoice_manager' && op.tipo === 'cargar_productos' && op.payload_json) {
      for (const codigo of JSON.parse(op.payload_json).codigos as string[]) {
        ctx.db.prepare(`INSERT INTO identificadores_externos (producto_codigo, sistema, id_externo, sincronizado_en) VALUES (?, 'invoice_manager', ?, ?) ON CONFLICT DO NOTHING`).run(codigo, codigo, ahora());
      }
    }
    if (op.sistema === 'invoice_manager' && op.tipo === 'registrar_compra' && nota) {
      // La nota es el número de factura que Invoice Manager generó al registrar la compra (PURnn).
      const pur = normalizarPUR(nota);
      ctx.db.prepare('UPDATE compras SET referencia_invoice_manager = coalesce(referencia_invoice_manager, ?) WHERE id_compra = ?').run(pur, Number(op.entidad_id));
    }
    return { ok: true };
  });
  app.post('/api/sync/operaciones/:id/conflicto', async (req) => {
    const { accion } = z.object({ accion: z.enum(['forzar', 'cancelar']) }).parse(req.body);
    const id = (req.params as { id: string }).id;
    resolverConflicto(ctx, obtenerOperacion(ctx.db, id), accion, usuarioId(req));
    return accion === 'forzar' ? presentarOp(await ejecutarOperacion(ctx.db, id, manejadores(), ctx.sanear)) : { ok: true };
  });
  app.post('/api/sync/:sistema/reintentar', async (req) => {
    const s = z.enum(['whatalo', 'invoice_manager', 'excel', 'onedrive', 'google_drive']).parse((req.params as { sistema: string }).sistema) as Sistema;
    return (await reintentarFallidas(ctx.db, s, manejadores(), ctx.sanear)).map(presentarOp);
  });
  /** Ejecuta las operaciones ya aprobadas (automatización para productos aprobados). */
  app.post('/api/sync/whatalo/ejecutar-aprobadas', async () => {
    const ops = ctx.db.prepare(`SELECT id FROM operaciones_sync WHERE sistema='whatalo' AND estado='pendiente' ORDER BY creado_en`).all() as { id: string }[];
    const res = [];
    for (const o of ops) res.push(presentarOp(await ejecutarOperacion(ctx.db, o.id, manejadores(), ctx.sanear)));
    return res;
  });

  // ----- WhatAlo -----
  app.post('/api/whatalo/catalogo', async () => leerCatalogo(ctx));
  app.get('/api/whatalo/catalogo', async () => ({
    productos: ctx.db
      .prepare(`SELECT w.id, w.nombre, w.slug, w.sku, w.precio, w.activo, w.stock, w.imagen, w.leido_en, x.producto_codigo, x.url FROM whatalo_productos w LEFT JOIN identificadores_externos x ON x.sistema='whatalo' AND x.id_externo=w.id ORDER BY w.nombre`)
      .all(),
    categorias: ctx.db.prepare('SELECT id, nombre, slug FROM whatalo_categorias ORDER BY nombre').all(),
    sugerencias: sugerenciasVinculo(ctx),
  }));
  app.post('/api/whatalo/vincular', async (req) => {
    const b = z.object({ codigo: z.string(), id_externo: z.string() }).parse(req.body);
    vincular(ctx, b.codigo, b.id_externo, usuarioId(req));
    return { ok: true };
  });
  app.post('/api/whatalo/desvincular', async (req) => {
    const b = z.object({ codigo: z.string() }).parse(req.body);
    desvincular(ctx, b.codigo, usuarioId(req));
    return { ok: true };
  });
  app.post('/api/whatalo/proponer', async (req) => {
    const { codigos } = z.object({ codigos: z.array(z.string()).nullable().optional() }).parse(req.body ?? {});
    return proponerCambios(ctx, codigos ?? null);
  });
  app.post('/api/whatalo/proponer-existencias', async () => proponerExistencias(ctx));
  app.put('/api/whatalo/ajustes', async (req) => {
    const b = z.object({ automatico: z.boolean().optional(), url_plantilla: z.string().max(300).nullable().optional() }).parse(req.body);
    if (b.automatico !== undefined) guardarAjuste(ctx.db, 'whatalo_automatico', b.automatico ? '1' : '0');
    if (b.url_plantilla !== undefined) {
      if (b.url_plantilla && (!/^https:\/\//.test(b.url_plantilla) || !b.url_plantilla.includes('{slug}'))) throw new ErrorUsuario('La plantilla de URL debe empezar por https:// e incluir {slug}.');
      guardarAjuste(ctx.db, 'whatalo_url_plantilla', b.url_plantilla ?? '');
    }
    auditar(ctx.db, usuarioId(req), 'whatalo.ajustes', undefined, undefined, b);
    return { ok: true };
  });
  app.put('/api/productos/:codigo/url-web', async (req) => {
    const codigo = (req.params as { codigo: string }).codigo;
    const { url } = z.object({ url: z.string().url().max(500) }).parse(req.body);
    obtenerProducto(ctx.db, codigo);
    const r = ctx.db.prepare(`UPDATE identificadores_externos SET url=? WHERE sistema='whatalo' AND producto_codigo=?`).run(url, codigo);
    if (!r.changes) throw new ErrorUsuario('Vincule primero el producto con WhatAlo.');
    return { ok: true };
  });

  // ----- OAuth (OneDrive / Google Drive) -----
  app.get('/api/oauth/:sistema/iniciar', async (req, rep) => {
    const s = z.enum(['onedrive', 'google_drive']).parse((req.params as { sistema: string }).sistema);
    return rep.redirect(iniciarAutorizacion(ctx, s));
  });
  app.get('/api/oauth/:sistema/callback', async (req, rep) => {
    const s = z.enum(['onedrive', 'google_drive']).parse((req.params as { sistema: string }).sistema);
    const q = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }).parse(req.query);
    if (q.error || !q.code || !q.state) return rep.redirect(`/conexiones?error=${encodeURIComponent('Autorización cancelada o rechazada.')}`);
    try {
      await completarAutorizacion(ctx, s, q.code, q.state, usuarioId(req));
      return rep.redirect('/conexiones?ok=1');
    } catch (e) {
      return rep.redirect(`/conexiones?error=${encodeURIComponent(ctx.sanear((e as Error).message))}`);
    }
  });
  app.post('/api/oauth/:sistema/desconectar', async (req) => {
    const s = z.enum(['onedrive', 'google_drive']).parse((req.params as { sistema: string }).sistema);
    desconectar(ctx, s, usuarioId(req));
    return { ok: true };
  });

  app.get('/api/onedrive/buscar', async (req) => {
    const { q } = z.object({ q: z.string().min(2).max(100) }).parse(req.query);
    return buscarExcelOneDrive(ctx, q);
  });
  app.post('/api/onedrive/archivo', async (req) => {
    const b = z.object({ drive_id: z.string(), item_id: z.string(), nombre: z.string() }).parse(req.body);
    ctx.db.prepare(`INSERT INTO conexiones (sistema) VALUES ('onedrive') ON CONFLICT DO NOTHING`).run();
    ctx.db.prepare(`UPDATE conexiones SET estado_cursor=? WHERE sistema='onedrive'`).run(JSON.stringify({ ...b, ultima_version: null }));
    auditar(ctx.db, usuarioId(req), 'onedrive.elegir_archivo', undefined, undefined, b);
    return { ok: true };
  });
  app.post('/api/onedrive/comprobar', async (req) => {
    const r = await comprobarCambiosOneDrive(ctx);
    if (!r.cambiado) return { cambiado: false, modificado: r.modificado };
    const imp = await crearImportacion(ctx.db, ctx.almacen, 'excel_inventario', r.contenido!, r.nombre, usuarioId(req), { origen: 'onedrive', ref: r.nombre, version: r.version });
    marcarVersionImportada(ctx, r.version);
    return { cambiado: true, modificado: r.modificado, importacion: imp.id };
  });

  app.put('/api/google-drive/carpeta', async (req) => {
    const { carpeta } = z.object({ carpeta: z.string().max(300) }).parse(req.body);
    const id = /folders\/([A-Za-z0-9_-]+)/.exec(carpeta)?.[1] ?? carpeta.trim();
    guardarAjuste(ctx.db, 'google_carpeta_fotos', id);
    return { carpeta: id };
  });
  app.get('/api/google-drive/fotos', async () => {
    const carpeta = leerAjuste(ctx.db, 'google_carpeta_fotos');
    if (!carpeta) throw new ErrorUsuario('Indique primero la carpeta de fotos de Google Drive.');
    const archivos = await listarFotosCarpeta(ctx, carpeta);
    const importadas = new Set((ctx.db.prepare(`SELECT origen_ref FROM fotos WHERE origen='google_drive'`).all() as { origen_ref: string }[]).map((f) => f.origen_ref));
    return archivos.map((a) => ({ ...a, importada: importadas.has(a.id) }));
  });
  app.post('/api/google-drive/importar', async (req) => {
    const b = z.object({ codigo: z.string(), archivos: z.array(z.object({ id: z.string(), nombre: z.string() })).max(50) }).parse(req.body);
    obtenerProducto(ctx.db, b.codigo);
    const uid = usuarioId(req);
    let nuevas = 0;
    for (const a of b.archivos) {
      if (ctx.db.prepare(`SELECT 1 FROM fotos WHERE producto_codigo=? AND origen='google_drive' AND origen_ref=?`).get(b.codigo, a.id)) continue;
      const buf = await descargarArchivoGoogle(ctx, a.id);
      const doc = ctx.almacen.guardar(buf, a.nombre, 'foto', TIPOS_FOTO, uid);
      const orden = (ctx.db.prepare(`SELECT coalesce(max(orden),-1)+1 o FROM fotos WHERE producto_codigo=? AND tipo='original'`).get(b.codigo) as { o: number }).o;
      ctx.db.prepare(`INSERT INTO fotos (producto_codigo, documento_id, tipo, orden, origen, origen_ref) VALUES (?,?, 'original', ?, 'google_drive', ?)`).run(b.codigo, doc.id, orden, a.id);
      nuevas++;
    }
    ctx.db.prepare(`UPDATE conexiones SET ultima_sincronizacion=? WHERE sistema='google_drive'`).run(ahora());
    return { nuevas };
  });
}
