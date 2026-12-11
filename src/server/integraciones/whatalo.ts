import crypto from 'node:crypto';
import { WhataloClient, WhataloAPIError, RateLimitError, ValidationError, AuthenticationError, AuthorizationError, NotFoundError } from '@whatalo/plugin-sdk';
import type { Contexto } from '../contexto.js';
import { ahora, auditar, leerAjuste } from '../db.js';
import { centavosAPesos } from '../dominio/dinero.js';
import { ErrorUsuario } from '../servicios/documentos.js';
import { ErrorRemoto, Manejadores, Operacion, registrarOperacion } from '../servicios/sync.js';
import { estadoProducto, obtenerProducto, Producto } from '../servicios/productos.js';

/**
 * Integración con la tienda existente en WhatAlo (www.lunettstudio.com) mediante la API REST oficial,
 * usando el cliente oficial @whatalo/plugin-sdk (base https://api.whatalo.com/v1, cabecera X-API-Key).
 *  - Nunca crea otra tienda ni borra productos.
 *  - La API no admite claves de idempotencia: antes de crear se busca el SKU (= código Lunett) en remoto.
 *  - Una respuesta incierta (timeout, 5xx, red) deja la operación "incierta" y se verifica antes de repetirla.
 */

type ProductoRemoto = Awaited<ReturnType<WhataloClient['products']['get']>>['data'];

export function clienteWhatalo(ctx: Contexto): WhataloClient | null {
  if (!ctx.config.whatalo.apiKey) return null;
  return new WhataloClient({ apiKey: ctx.config.whatalo.apiKey, baseUrl: ctx.config.whatalo.baseUrl, timeout: 30_000, retries: 0, fetch: ctx.fetch });
}

function requerirCliente(ctx: Contexto) {
  const c = clienteWhatalo(ctx);
  if (!c) throw new ErrorUsuario('WhatAlo no está configurado: falta WHATALO_API_KEY en el servidor.', 409);
  return c;
}

/** Traduce errores del cliente oficial a errores de sincronización (incierto / definitivo). */
export function traducirError(e: unknown): ErrorRemoto {
  if (e instanceof RateLimitError) return new ErrorRemoto(`WhatAlo limitó las solicitudes: reintente en ${e.retryAfter} s.`);
  if (e instanceof ValidationError) return new ErrorRemoto(`WhatAlo rechazó los datos: ${e.fieldErrors.map((f) => `${f.field}: ${f.message}`).join('; ')}`);
  if (e instanceof AuthenticationError) return new ErrorRemoto('La clave de WhatAlo no es válida o fue revocada.');
  if (e instanceof AuthorizationError) return new ErrorRemoto(`La clave de WhatAlo no tiene el permiso necesario (${e.requiredScope}).`);
  if (e instanceof NotFoundError) return new ErrorRemoto('El producto ya no existe en WhatAlo.');
  if (e instanceof WhataloAPIError) {
    if (e.statusCode === 408 || e.statusCode >= 500) return new ErrorRemoto(`Respuesta incierta de WhatAlo (${e.statusCode}): se verificará antes de repetir.`, true);
    return new ErrorRemoto(`WhatAlo respondió ${e.statusCode}: ${e.message}`);
  }
  // Error de red: la solicitud pudo haber llegado.
  return new ErrorRemoto(`Sin respuesta de WhatAlo (${(e as Error)?.message ?? 'red'}): se verificará antes de repetir.`, true);
}

function guardarEstadoConexion(ctx: Contexto, datos: { cuenta?: unknown; error?: string | null; prueba?: boolean; sync?: boolean }) {
  ctx.db.prepare(`INSERT INTO conexiones (sistema) VALUES ('whatalo') ON CONFLICT DO NOTHING`).run();
  if (datos.cuenta !== undefined) ctx.db.prepare(`UPDATE conexiones SET cuenta_json=? WHERE sistema='whatalo'`).run(JSON.stringify(datos.cuenta));
  if (datos.error !== undefined) ctx.db.prepare(`UPDATE conexiones SET error=? WHERE sistema='whatalo'`).run(datos.error);
  if (datos.prueba) ctx.db.prepare(`UPDATE conexiones SET ultima_prueba=? WHERE sistema='whatalo'`).run(ahora());
  if (datos.sync) ctx.db.prepare(`UPDATE conexiones SET ultima_sincronizacion=? WHERE sistema='whatalo'`).run(ahora());
}

export async function probarWhatalo(ctx: Contexto) {
  const c = requerirCliente(ctx);
  try {
    const { data } = await c.store.get();
    const cuenta = { tienda: data.name, dominio: data.domain, moneda: data.currency, pais: data.country, activa: data.is_active };
    guardarEstadoConexion(ctx, { cuenta, error: null, prueba: true });
    return cuenta;
  } catch (e) {
    const err = traducirError(e);
    guardarEstadoConexion(ctx, { error: ctx.sanear(err.message), prueba: true });
    throw new ErrorUsuario(err.message, 502);
  }
}

/** Lee todos los productos y categorías (solo lectura) y los guarda como copia local. */
export async function leerCatalogo(ctx: Contexto) {
  const c = requerirCliente(ctx);
  const leido = ahora();
  let productos = 0, categorias = 0;
  try {
    for (let pagina = 1; ; pagina++) {
      const r = await c.products.list({ page: pagina, per_page: 100, status: 'all', sort: 'created_at', order: 'asc' });
      for (const p of r.data) {
        ctx.db
          .prepare(
            `INSERT INTO whatalo_productos (id, nombre, slug, sku, precio, activo, stock, imagen, actualizado_remoto, datos_json, leido_en) VALUES (?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, slug=excluded.slug, sku=excluded.sku, precio=excluded.precio, activo=excluded.activo, stock=excluded.stock, imagen=excluded.imagen, actualizado_remoto=excluded.actualizado_remoto, datos_json=excluded.datos_json, leido_en=excluded.leido_en`,
          )
          .run(p.id, p.name, p.slug, p.sku, String(p.price), p.is_active ? 1 : 0, p.stock_quantity, p.main_image, p.updated_at, JSON.stringify(p), leido);
        productos++;
      }
      if (pagina >= r.pagination.total_pages || r.data.length === 0) break;
    }
    for (let pagina = 1; ; pagina++) {
      const r = await c.categories.list({ page: pagina, per_page: 100, status: 'all' });
      for (const k of r.data) {
        ctx.db
          .prepare(`INSERT INTO whatalo_categorias (id, nombre, slug, datos_json, leido_en) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, slug=excluded.slug, datos_json=excluded.datos_json, leido_en=excluded.leido_en`)
          .run(k.id, k.name, k.slug, JSON.stringify(k), leido);
        categorias++;
      }
      if (pagina >= r.pagination.total_pages || r.data.length === 0) break;
    }
  } catch (e) {
    const err = traducirError(e);
    guardarEstadoConexion(ctx, { error: ctx.sanear(err.message) });
    throw new ErrorUsuario(err.message, 502);
  }
  // Los que ya no aparecen se marcan como no vistos (no se borran: conservar productos y URL existentes).
  const desaparecidos = (ctx.db.prepare('SELECT count(*) n FROM whatalo_productos WHERE leido_en <> ?').get(leido) as { n: number }).n;
  guardarEstadoConexion(ctx, { error: null, sync: true });
  return { productos, categorias, no_vistos_en_esta_lectura: desaparecidos, leido_en: leido };
}

export function urlProducto(ctx: Contexto, slug: string | null): string | null {
  const plantilla = leerAjuste(ctx.db, 'whatalo_url_plantilla');
  if (!plantilla || !slug) return null;
  return plantilla.replace('{slug}', encodeURIComponent(slug));
}

/** Sugerencias de vínculo: SKU remoto igual al código Lunett. La vinculación siempre la confirma la propietaria. */
export function sugerenciasVinculo(ctx: Contexto) {
  return ctx.db
    .prepare(
      `SELECT w.id, w.nombre, w.slug, w.sku, w.precio, w.activo, p.codigo, p.nombre AS nombre_lunett
       FROM whatalo_productos w LEFT JOIN identificadores_externos x ON x.sistema='whatalo' AND x.id_externo = w.id
       LEFT JOIN productos p ON upper(trim(w.sku)) = p.codigo
       WHERE x.id IS NULL ORDER BY w.nombre`,
    )
    .all();
}

export function vincular(ctx: Contexto, codigo: string, idExterno: string, usuarioId: number) {
  obtenerProducto(ctx.db, codigo);
  const remoto = ctx.db.prepare('SELECT * FROM whatalo_productos WHERE id = ?').get(idExterno) as { slug: string; datos_json: string } | undefined;
  if (!remoto) throw new ErrorUsuario('Ese producto de WhatAlo no está en la última lectura del catálogo. Lea el catálogo de nuevo.');
  const otro = ctx.db.prepare(`SELECT producto_codigo FROM identificadores_externos WHERE sistema='whatalo' AND id_externo=?`).get(idExterno) as { producto_codigo: string } | undefined;
  if (otro && otro.producto_codigo !== codigo) throw new ErrorUsuario(`Ese producto de WhatAlo ya está vinculado al código ${otro.producto_codigo}.`, 409);
  const propio = ctx.db.prepare(`SELECT id_externo FROM identificadores_externos WHERE sistema='whatalo' AND producto_codigo=?`).get(codigo) as { id_externo: string } | undefined;
  if (propio && propio.id_externo !== idExterno) throw new ErrorUsuario(`El código ${codigo} ya está vinculado a otro producto de WhatAlo (${propio.id_externo}). Desvincúlelo primero.`, 409);
  ctx.db
    .prepare(
      `INSERT INTO identificadores_externos (producto_codigo, sistema, id_externo, url, ultimo_estado_remoto, sincronizado_en) VALUES (?,?,?,?,?,?)
       ON CONFLICT(producto_codigo, sistema) DO UPDATE SET url=coalesce(identificadores_externos.url, excluded.url), ultimo_estado_remoto=excluded.ultimo_estado_remoto`,
    )
    .run(codigo, 'whatalo', idExterno, urlProducto(ctx, remoto.slug), remoto.datos_json, ahora());
  auditar(ctx.db, usuarioId, 'whatalo.vincular', 'producto', codigo, { id_externo: idExterno });
}

export function desvincular(ctx: Contexto, codigo: string, usuarioId: number) {
  ctx.db.prepare(`DELETE FROM identificadores_externos WHERE sistema='whatalo' AND producto_codigo=?`).run(codigo);
  auditar(ctx.db, usuarioId, 'whatalo.desvincular', 'producto', codigo);
}

// ------------------------------------------------------------------ Propuesta de cambios (vista previa)

interface Deseado {
  name: string;
  description?: string;
  price: number;
  sku: string;
  main_image?: string;
  gallery?: string[];
  category_id?: string;
}

function fotosPublicas(ctx: Contexto, codigo: string): { main?: string; gallery: string[]; nota?: string } {
  const fotos = ctx.db
    .prepare(`SELECT token_publico, principal FROM fotos WHERE producto_codigo=? AND aprobada=1 AND tipo='web' AND token_publico IS NOT NULL ORDER BY principal DESC, orden, id`)
    .all(codigo) as { token_publico: string; principal: number }[];
  if (!fotos.length) return { gallery: [] };
  if (!ctx.config.urlPublica) return { gallery: [], nota: 'Fotos no enviadas: configure APP_URL_PUBLICA para que WhatAlo pueda descargarlas.' };
  const url = (t: string) => `${ctx.config.urlPublica}/publico/fotos/${t}`;
  return { main: url(fotos[0].token_publico), gallery: fotos.slice(1).map((f) => url(f.token_publico)) };
}

function deseadoDe(ctx: Contexto, p: Producto, precioCent: number): { deseado: Deseado; notas: string[] } {
  const notas: string[] = [];
  const fotos = fotosPublicas(ctx, p.codigo);
  if (fotos.nota) notas.push(fotos.nota);
  const d: Deseado = { name: p.nombre ?? p.codigo, price: Number(centavosAPesos(precioCent)), sku: p.codigo };
  if (p.descripcion_web) d.description = p.descripcion_web;
  if (fotos.main) {
    d.main_image = fotos.main;
    d.gallery = fotos.gallery;
  }
  if (p.categoria) {
    const cat = ctx.db.prepare('SELECT id FROM whatalo_categorias WHERE lower(nombre) = lower(?)').get(p.categoria) as { id: string } | undefined;
    if (cat) d.category_id = cat.id;
    else notas.push(`La categoría "${p.categoria}" no existe en WhatAlo: créela allí o lea el catálogo de nuevo.`);
  }
  return { deseado: d, notas };
}

const hash = (o: unknown) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);

/**
 * Genera operaciones propuestas (vista previa) para productos aprobados:
 *  - crear_producto: listo para publicar y sin vínculo
 *  - actualizar_producto: vinculado y con diferencias respecto de la última lectura remota
 * Con automatización activada, las operaciones de productos aprobados nacen ya aprobadas.
 */
export function proponerCambios(ctx: Contexto, codigos: string[] | null) {
  const auto = leerAjuste(ctx.db, 'whatalo_automatico') === '1';
  const productos = (codigos?.length
    ? ctx.db.prepare(`SELECT * FROM productos WHERE codigo IN (${codigos.map(() => '?').join(',')})`).all(...codigos)
    : ctx.db.prepare(`SELECT * FROM productos WHERE tipo='venta' AND publicar_web=1 AND estado='aprobado'`).all()) as Producto[];
  const propuestas: { codigo: string; operacion: string | null; tipo: string | null; motivo?: string; cambios?: unknown; notas?: string[] }[] = [];
  for (const p of productos) {
    if (p.tipo !== 'venta' || !p.publicar_web) {
      propuestas.push({ codigo: p.codigo, operacion: null, tipo: null, motivo: 'No es un producto para vender marcado para la web (los componentes auxiliares no se publican).' });
      continue;
    }
    const est = estadoProducto(ctx.db, p);
    if (est.precio.estado !== 'vigente') {
      propuestas.push({ codigo: p.codigo, operacion: null, tipo: null, motivo: 'Sin precio vigente aprobado.' });
      continue;
    }
    const { deseado, notas } = deseadoDe(ctx, p, est.precio.precio_cent);
    const vinc = ctx.db.prepare(`SELECT * FROM identificadores_externos WHERE sistema='whatalo' AND producto_codigo=?`).get(p.codigo) as { id_externo: string; ultimo_estado_remoto: string | null } | undefined;
    if (!vinc) {
      if (!est.listo_para_publicar) {
        propuestas.push({ codigo: p.codigo, operacion: null, tipo: null, motivo: `Pendiente: ${est.pendientes.join(', ')}.` });
        continue;
      }
      const op = registrarOperacion(ctx.db, {
        clave: `whatalo:crear_producto:${p.codigo}`,
        sistema: 'whatalo',
        tipo: 'crear_producto',
        entidad: 'producto',
        entidad_id: p.codigo,
        estado: auto ? 'pendiente' : 'requiere_aprobacion',
        payload: { ...deseado, is_active: true, condition: 'new' },
        vista_previa: { accion: 'Crear producto nuevo en WhatAlo', datos: deseado, notas },
      });
      propuestas.push({ codigo: p.codigo, operacion: op.id, tipo: 'crear_producto', cambios: deseado, notas });
      continue;
    }
    const remoto = vinc.ultimo_estado_remoto ? (JSON.parse(vinc.ultimo_estado_remoto) as ProductoRemoto) : null;
    const cambios: Record<string, { antes: unknown; despues: unknown }> = {};
    const comparar = (k: keyof Deseado & keyof ProductoRemoto, a: unknown, b: unknown) => {
      if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) cambios[k] = { antes: a ?? null, despues: b };
    };
    comparar('name', remoto?.name, deseado.name);
    comparar('price', remoto?.price, deseado.price);
    if (deseado.description !== undefined) comparar('description', remoto?.description, deseado.description);
    if (deseado.main_image !== undefined) comparar('main_image', remoto?.main_image, deseado.main_image);
    if (deseado.gallery !== undefined) comparar('gallery', remoto?.gallery, deseado.gallery);
    comparar('sku', remoto?.sku, deseado.sku);
    if (deseado.category_id) notas.push('La API de WhatAlo no permite cambiar la categoría de un producto existente: cámbiela en el panel de WhatAlo si hace falta.');
    if (!Object.keys(cambios).length) {
      propuestas.push({ codigo: p.codigo, operacion: null, tipo: null, motivo: 'Sin diferencias con WhatAlo.' });
      continue;
    }
    const payload = Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, v.despues]));
    const op = registrarOperacion(ctx.db, {
      clave: `whatalo:actualizar_producto:${p.codigo}:${hash(payload)}`,
      sistema: 'whatalo',
      tipo: 'actualizar_producto',
      entidad: 'producto',
      entidad_id: p.codigo,
      estado: auto ? 'pendiente' : 'requiere_aprobacion',
      payload: { id: vinc.id_externo, cambios: payload, base_actualizado: remoto?.updated_at ?? null },
      vista_previa: { accion: 'Actualizar producto existente', cambios, notas },
    });
    propuestas.push({ codigo: p.codigo, operacion: op.id, tipo: 'actualizar_producto', cambios, notas });
  }
  return propuestas;
}

/** Existencias para WhatAlo SOLO desde la última instantánea confirmada de Invoice Manager. */
export function proponerExistencias(ctx: Contexto) {
  const corte = ctx.db
    .prepare(`SELECT id, fecha_corte FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
    .get() as { id: number; fecha_corte: string } | undefined;
  if (!corte) throw new ErrorUsuario('No hay existencias confirmadas: importe primero las existencias exportadas de Invoice Manager.');
  const filas = ctx.db
    .prepare(
      `SELECT x.producto_codigo, x.id_externo, x.ultimo_estado_remoto, e.cantidad FROM identificadores_externos x JOIN existencias e ON e.producto_codigo = x.producto_codigo AND e.importacion_id = ?
       WHERE x.sistema='whatalo'`,
    )
    .all(corte.id) as { producto_codigo: string; id_externo: string; ultimo_estado_remoto: string | null; cantidad: string }[];
  const res = [];
  for (const f of filas) {
    const cant = Math.max(0, Math.floor(Number(f.cantidad)));
    const remoto = f.ultimo_estado_remoto ? (JSON.parse(f.ultimo_estado_remoto) as ProductoRemoto) : null;
    if (remoto && remoto.stock_quantity === cant) continue;
    const op = registrarOperacion(ctx.db, {
      clave: `whatalo:actualizar_existencia:${f.producto_codigo}:${corte.id}`,
      sistema: 'whatalo',
      tipo: 'actualizar_existencia',
      entidad: 'producto',
      entidad_id: f.producto_codigo,
      estado: 'requiere_aprobacion',
      payload: { id: f.id_externo, stock_quantity: cant, corte: corte.fecha_corte, importacion: corte.id },
      vista_previa: { accion: 'Fijar existencia (valor absoluto, no descuenta dos veces)', antes: remoto?.stock_quantity ?? null, despues: cant, corte: corte.fecha_corte },
    });
    res.push({ codigo: f.producto_codigo, operacion: op.id, antes: remoto?.stock_quantity ?? null, despues: cant });
  }
  return { corte, propuestas: res };
}

// ------------------------------------------------------------------ Ejecución

function guardarRemoto(ctx: Contexto, codigo: string, p: ProductoRemoto, enviado?: unknown) {
  ctx.db
    .prepare(`UPDATE identificadores_externos SET ultimo_estado_remoto=?, ultimo_envio_hash=coalesce(?, ultimo_envio_hash), sincronizado_en=?, url=coalesce(url, ?) WHERE sistema='whatalo' AND producto_codigo=?`)
    .run(JSON.stringify(p), enviado ? hash(enviado) : null, ahora(), urlProducto(ctx, p.slug), codigo);
}

async function buscarPorSku(c: WhataloClient, sku: string): Promise<ProductoRemoto | null> {
  const r = await c.products.list({ search: sku, status: 'all', per_page: 50 });
  return r.data.find((p) => (p.sku ?? '').trim().toUpperCase() === sku.toUpperCase()) ?? null;
}

export function manejadoresWhatalo(ctx: Contexto): Manejadores {
  const vincularCreado = (codigo: string, p: ProductoRemoto) => {
    ctx.db
      .prepare(`INSERT INTO identificadores_externos (producto_codigo, sistema, id_externo, url) VALUES (?,?,?,?) ON CONFLICT(producto_codigo, sistema) DO NOTHING`)
      .run(codigo, 'whatalo', p.id, urlProducto(ctx, p.slug));
    guardarRemoto(ctx, codigo, p);
  };
  const conCliente = async <T>(fn: (c: WhataloClient) => Promise<T>) => {
    const c = clienteWhatalo(ctx);
    if (!c) throw new ErrorRemoto('WhatAlo no está configurado (falta WHATALO_API_KEY).');
    try {
      return await fn(c);
    } catch (e) {
      throw e instanceof ErrorRemoto ? e : traducirError(e);
    }
  };
  return {
    'whatalo:crear_producto': {
      verificar: (op) =>
        conCliente(async (c) => {
          const existente = await buscarPorSku(c, op.entidad_id!);
          if (existente) vincularCreado(op.entidad_id!, existente);
          return existente ? { id: existente.id, vinculado_por_sku: true } : null;
        }),
      ejecutar: (op) =>
        conCliente(async (c) => {
          // La API no admite idempotencia: comprobar siempre que no exista ya con este SKU.
          const existente = await buscarPorSku(c, op.entidad_id!);
          if (existente) {
            vincularCreado(op.entidad_id!, existente);
            return { id: existente.id, ya_existia: true };
          }
          const { data } = await c.products.create(JSON.parse(op.payload_json!));
          vincularCreado(op.entidad_id!, data);
          return { id: data.id, slug: data.slug };
        }),
    },
    'whatalo:actualizar_producto': {
      verificar: (op) =>
        conCliente(async (c) => {
          const { id, cambios } = JSON.parse(op.payload_json!);
          const { data } = await c.products.get(id);
          const aplicado = Object.entries(cambios).every(([k, v]) => JSON.stringify((data as unknown as Record<string, unknown>)[k] ?? null) === JSON.stringify(v));
          if (aplicado) guardarRemoto(ctx, op.entidad_id!, data, cambios);
          return aplicado ? { id, verificado: true } : null;
        }),
      ejecutar: (op) =>
        conCliente(async (c) => {
          const { id, cambios, base_actualizado, forzar } = JSON.parse(op.payload_json!);
          const { data: actual } = await c.products.get(id);
          // Conflicto: el producto cambió en WhatAlo después de la lectura en la que se basa la propuesta.
          if (!forzar && base_actualizado && actual.updated_at !== base_actualizado) {
            const tocados = Object.keys(cambios).filter((k) => {
              const ultimo = ctx.db.prepare(`SELECT ultimo_estado_remoto FROM identificadores_externos WHERE sistema='whatalo' AND id_externo=?`).get(id) as { ultimo_estado_remoto: string } | undefined;
              const base = ultimo ? JSON.parse(ultimo.ultimo_estado_remoto) : {};
              return JSON.stringify(base[k] ?? null) !== JSON.stringify((actual as unknown as Record<string, unknown>)[k] ?? null);
            });
            if (tocados.length) {
              guardarRemoto(ctx, op.entidad_id!, actual);
              throw new ErrorRemoto(`El producto se modificó en WhatAlo después de la última lectura (${tocados.join(', ')}). Revise antes de sobrescribir.`, false, true);
            }
          }
          const { data } = await c.products.update(id, cambios);
          guardarRemoto(ctx, op.entidad_id!, data, cambios);
          return { id, actualizado: Object.keys(cambios) };
        }),
    },
    'whatalo:actualizar_existencia': {
      verificar: (op) =>
        conCliente(async (c) => {
          const { id, stock_quantity } = JSON.parse(op.payload_json!);
          const { data } = await c.products.get(id);
          if (data.stock_quantity === stock_quantity) guardarRemoto(ctx, op.entidad_id!, data);
          return data.stock_quantity === stock_quantity ? { id, verificado: true } : null;
        }),
      ejecutar: (op) =>
        conCliente(async (c) => {
          const { id, stock_quantity, corte, forzar } = JSON.parse(op.payload_json!);
          const { data: actual } = await c.products.get(id);
          // Si la tienda cambió después del corte (p. ej. una venta web), no se pisa sin confirmación.
          if (!forzar && actual.updated_at && corte && actual.updated_at > new Date(corte).toISOString()) {
            guardarRemoto(ctx, op.entidad_id!, actual);
            throw new ErrorRemoto(`WhatAlo registró cambios después del corte de existencias (${corte}); existencia actual en la tienda: ${actual.stock_quantity}.`, false, true);
          }
          // Valor absoluto: repetirlo no descuenta dos veces.
          const { data } = await c.products.update(id, { stock_quantity, track_inventory: true });
          guardarRemoto(ctx, op.entidad_id!, data);
          return { id, stock_quantity };
        }),
    },
  };
}

/** Resolver un conflicto: forzar (se vuelve a proponer con la decisión explícita) o cancelar. */
export function resolverConflicto(ctx: Contexto, op: Operacion, accion: 'forzar' | 'cancelar', usuarioId: number) {
  if (op.estado !== 'conflicto') throw new ErrorUsuario('La operación no está en conflicto.', 409);
  if (accion === 'cancelar') {
    ctx.db.prepare(`UPDATE operaciones_sync SET estado='cancelada', actualizado_en=? WHERE id=?`).run(ahora(), op.id);
  } else {
    const payload = { ...JSON.parse(op.payload_json ?? '{}'), forzar: true };
    ctx.db.prepare(`UPDATE operaciones_sync SET estado='pendiente', payload_json=?, aprobada_en=?, actualizado_en=? WHERE id=?`).run(JSON.stringify(payload), ahora(), ahora(), op.id);
  }
  auditar(ctx.db, usuarioId, `sync.conflicto_${accion}`, 'operacion', op.id);
}
