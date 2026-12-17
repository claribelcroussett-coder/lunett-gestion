/**
 * Catálogo Digital Lunett: vista pública, de solo lectura, del inventario existente.
 *
 * - No hay una segunda base de productos: todo sale de `productos`, `fotos`, del precio vigente
 *   (compras confirmadas) y de las existencias de la fuente elegida.
 * - El público recibe SOLO los campos de `ProductoPublico`, armados campo por campo (lista blanca).
 *   Nunca costos, proveedores, facturas, márgenes ni cantidades exactas: la disponibilidad es sí/no.
 * - Se calcula en cada consulta: un cambio de precio, foto, descripción, existencia o publicación
 *   se ve en el catálogo en cuanto se guarda, sin sincronizar nada.
 */
import type { DB } from '../db.js';
import { leerAjuste, guardarAjuste, auditar, ahora } from '../db.js';
import { ErrorUsuario } from './documentos.js';
import { existencias as existenciasLibro } from './inventario.js';
import { precioVigente } from './productos.js';
import { tokenAleatorio } from './seguridad.js';
import { categoriaDeDescripcion } from './codigos.js';

export type FuenteExistencias = 'lunett' | 'invoice_manager';

export interface ConfigCatalogo {
  habilitado: boolean;
  whatsapp: string | null;
  fuente_existencias: FuenteExistencias | null;
  titulo: string;
  logo_documento: string | null;
  instagram: string | null;
  sitio_web: string | null;
  /** Días sin importar existencias tras los que se avisa en la administración. */
  alerta_dias: number;
}

export function leerConfigCatalogo(db: DB): ConfigCatalogo {
  const f = leerAjuste(db, 'catalogo_fuente_existencias');
  return {
    habilitado: leerAjuste(db, 'catalogo_habilitado') === '1',
    whatsapp: leerAjuste(db, 'catalogo_whatsapp'),
    fuente_existencias: f === 'lunett' || f === 'invoice_manager' ? f : null,
    titulo: leerAjuste(db, 'catalogo_titulo') || 'Catálogo',
    logo_documento: leerAjuste(db, 'catalogo_logo_documento') || null,
    instagram: leerAjuste(db, 'catalogo_instagram') || null,
    sitio_web: leerAjuste(db, 'catalogo_sitio_web') ?? 'https://www.lunettstudio.com',
    alerta_dias: Number(leerAjuste(db, 'catalogo_alerta_dias') ?? 7) || 7,
  };
}

/** Número de WhatsApp en formato internacional, solo dígitos (wa.me/<número>). República Dominicana: 10 dígitos → 1 + número. */
export function normalizarWhatsapp(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length === 10 && /^(809|829|849)/.test(d)) d = '1' + d;
  if (d.length < 8 || d.length > 15) throw new ErrorUsuario('Escriba el número de WhatsApp con código de país, por ejemplo 1 809 555 0100.');
  return d;
}

export function guardarConfigCatalogo(
  db: DB,
  c: { habilitado?: boolean; whatsapp?: string | null; fuente_existencias?: FuenteExistencias; titulo?: string | null; instagram?: string | null; sitio_web?: string | null; alerta_dias?: number },
  usuarioId: number | null,
) {
  const actual = leerConfigCatalogo(db);
  if (c.whatsapp !== undefined) guardarAjuste(db, 'catalogo_whatsapp', c.whatsapp ? normalizarWhatsapp(c.whatsapp) : '');
  if (c.fuente_existencias !== undefined) guardarAjuste(db, 'catalogo_fuente_existencias', c.fuente_existencias);
  if (c.titulo !== undefined) guardarAjuste(db, 'catalogo_titulo', (c.titulo ?? '').trim().slice(0, 80));
  if (c.instagram !== undefined) guardarAjuste(db, 'catalogo_instagram', c.instagram ? normalizarInstagram(c.instagram) : '');
  if (c.sitio_web !== undefined) guardarAjuste(db, 'catalogo_sitio_web', c.sitio_web ? normalizarUrl(c.sitio_web) : '');
  if (c.alerta_dias !== undefined) {
    if (!Number.isInteger(c.alerta_dias) || c.alerta_dias < 1 || c.alerta_dias > 365) throw new ErrorUsuario('Indique entre 1 y 365 días para la alerta de inventario.');
    guardarAjuste(db, 'catalogo_alerta_dias', String(c.alerta_dias));
  }
  if (c.habilitado !== undefined) {
    const nueva = leerConfigCatalogo(db);
    if (c.habilitado && !nueva.fuente_existencias) throw new ErrorUsuario('Antes de habilitar el catálogo, elija de dónde salen las existencias.', 422);
    if (c.habilitado && !nueva.whatsapp) throw new ErrorUsuario('Antes de habilitar el catálogo, indique el WhatsApp comercial.', 422);
    guardarAjuste(db, 'catalogo_habilitado', c.habilitado ? '1' : '0');
  }
  auditar(db, usuarioId, 'catalogo.config', 'catalogo', 'config', { antes: actual, cambios: c });
  return leerConfigCatalogo(db);
}

/** Instagram: acepta @usuario, usuario o el enlace completo; guarda el enlace https://www.instagram.com/usuario. */
export function normalizarInstagram(v: string): string {
  const t = v.trim();
  const m = /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9._]{1,30})\/?/i.exec(t) ?? /^@?([A-Za-z0-9._]{1,30})$/.exec(t);
  if (!m) throw new ErrorUsuario('Escriba el usuario de Instagram (por ejemplo @lunettstudio) o el enlace del perfil.');
  return `https://www.instagram.com/${m[1]}`;
}

/** Enlace web público (solo https/http), por ejemplo www.lunettstudio.com. */
export function normalizarUrl(v: string): string {
  const t = v.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    throw new ErrorUsuario('Escriba una dirección web válida, por ejemplo www.lunettstudio.com.');
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new ErrorUsuario('Escriba una dirección web válida, por ejemplo www.lunettstudio.com.');
  return u.toString().replace(/\/$/, '');
}

/** Estado de la fuente de existencias: fecha de la última actualización y si está desactualizada. */
export function estadoExistencias(db: DB) {
  const cfg = leerConfigCatalogo(db);
  const { fecha } = disponibilidad(db, cfg.fuente_existencias);
  type Imp = { fecha_corte: string; aplicada_en: string | null; archivo_nombre: string };
  const ultimaImportacion: Imp | null =
    cfg.fuente_existencias === 'invoice_manager'
      ? ((db
          .prepare(`SELECT fecha_corte, aplicada_en, archivo_nombre FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
          .get() as Imp | undefined) ?? null)
      : null;
  const referencia = ultimaImportacion?.aplicada_en ?? fecha;
  const dias = referencia ? Math.floor((Date.now() - new Date(referencia).getTime()) / 86_400_000) : null;
  return {
    fuente: cfg.fuente_existencias,
    fecha_existencias: fecha,
    ultima_importacion: ultimaImportacion,
    dias_sin_actualizar: dias,
    alerta_dias: cfg.alerta_dias,
    alerta: !!cfg.fuente_existencias && (dias === null || dias >= cfg.alerta_dias),
  };
}

/**
 * Cantidad disponible por código según la fuente elegida. Solo para uso interno:
 * al público solo se le dice si hay o no hay.
 * - lunett: libro de inventario de Lunett Gestión (inventario inicial + compras confirmadas + ajustes).
 * - invoice_manager: último archivo de existencias de Invoice Manager aplicado.
 */
export function disponibilidad(db: DB, fuente: FuenteExistencias | null): { cantidades: Map<string, number>; fecha: string | null } {
  const cantidades = new Map<string, number>();
  if (fuente === 'lunett') {
    let fecha: string | null = null;
    for (const e of existenciasLibro(db)) {
      cantidades.set(e.codigo, e.cantidad);
      if (e.ultimo_movimiento && (!fecha || e.ultimo_movimiento > fecha)) fecha = e.ultimo_movimiento;
    }
    return { cantidades, fecha };
  }
  if (fuente === 'invoice_manager') {
    const imp = db
      .prepare(`SELECT id, fecha_corte FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
      .get() as { id: number; fecha_corte: string } | undefined;
    if (!imp) return { cantidades, fecha: null };
    for (const r of db.prepare('SELECT producto_codigo, cantidad FROM existencias WHERE importacion_id = ?').all(imp.id) as { producto_codigo: string; cantidad: string }[]) {
      cantidades.set(r.producto_codigo, Number(r.cantidad) || 0);
    }
    return { cantidades, fecha: imp.fecha_corte };
  }
  return { cantidades, fecha: null };
}

/** Lo ÚNICO que se entrega al público por producto. */
export interface ProductoPublico {
  codigo: string;
  /** Nombre comercial si lo hay; si no, el nombre de la ficha. */
  nombre: string;
  descripcion: string | null;
  material: string | null;
  categoria: string | null;
  categoria_slug: string | null;
  colecciones: { nombre: string; slug: string }[];
  temporada: string | null;
  precio_cent: number;
  disponible: boolean;
  destacado: boolean;
  novedad: boolean;
  publicado_en: string | null;
  fotos: { mini: string; web: string }[];
}

export function slug(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

interface FilaProducto {
  codigo: string;
  nombre: string | null;
  nombre_comercial: string | null;
  categoria: string | null;
  material: string | null;
  descripcion_web: string | null;
  tipo: string;
  estado: string;
  catalogo_publicado: number;
  catalogo_publicado_en: string | null;
  catalogo_destacado: number;
  catalogo_novedad: number;
  temporada: string | null;
}

const SQL_PRODUCTOS = `SELECT codigo, nombre, nombre_comercial, categoria, material, descripcion_web, tipo, estado, catalogo_publicado, catalogo_publicado_en,
  catalogo_destacado, catalogo_novedad, temporada FROM productos`;

function fotosCatalogo(db: DB): Map<string, { id: number; token: string; principal: number }[]> {
  const m = new Map<string, { id: number; token: string; principal: number }[]>();
  const filas = db
    .prepare(`SELECT id, producto_codigo, token_catalogo AS token, principal FROM fotos WHERE visible_catalogo = 1 AND token_catalogo IS NOT NULL ORDER BY principal DESC, orden, id`)
    .all() as { id: number; producto_codigo: string; token: string; principal: number }[];
  for (const f of filas) m.set(f.producto_codigo, [...(m.get(f.producto_codigo) ?? []), f]);
  return m;
}

function coleccionesPorProducto(db: DB): Map<string, { nombre: string; slug: string }[]> {
  const m = new Map<string, { nombre: string; slug: string }[]>();
  const filas = db
    .prepare(`SELECT pc.producto_codigo, c.nombre, c.slug FROM producto_colecciones pc JOIN colecciones c ON c.id = pc.coleccion_id WHERE c.activa = 1 ORDER BY c.orden, c.nombre`)
    .all() as { producto_codigo: string; nombre: string; slug: string }[];
  for (const f of filas) m.set(f.producto_codigo, [...(m.get(f.producto_codigo) ?? []), { nombre: f.nombre, slug: f.slug }]);
  return m;
}

/** Motivos por los que un producto no aparece en el catálogo (vacío = aparece). Uso interno. */
const nombrePublico = (p: FilaProducto) => p.nombre_comercial?.trim() || p.nombre?.trim() || '';

export function motivosNoVisible(p: FilaProducto, precioOk: boolean, cantidad: number, fotosVisibles: number): string[] {
  const m: string[] = [];
  if (!p.catalogo_publicado) m.push('no publicado');
  if (p.tipo !== 'venta') m.push('no es producto para vender');
  if (p.estado === 'archivado') m.push('archivado');
  if (!nombrePublico(p)) m.push('sin nombre');
  if (fotosVisibles < 1) m.push('sin fotos autorizadas');
  if (!precioOk) m.push('sin precio final vigente');
  if (!(cantidad > 0)) m.push('agotado');
  return m;
}

/** Arma el objeto público campo por campo. Ningún otro dato sale del servidor. */
function aPublico(p: FilaProducto, precioCent: number, disponible: boolean, fotos: { token: string }[], colecciones: { nombre: string; slug: string }[]): ProductoPublico {
  return {
    codigo: p.codigo,
    nombre: nombrePublico(p),
    descripcion: p.descripcion_web?.trim() || null,
    material: p.material?.trim() || null,
    categoria: p.categoria?.trim() || null,
    categoria_slug: p.categoria?.trim() ? slug(p.categoria) : null,
    colecciones,
    temporada: p.temporada?.trim() || null,
    precio_cent: precioCent,
    disponible,
    destacado: !!p.catalogo_destacado,
    novedad: !!p.catalogo_novedad,
    publicado_en: p.catalogo_publicado_en,
    fotos: fotos.map((f) => ({ mini: `/publico/catalogo/fotos/${f.token}/mini`, web: `/publico/catalogo/fotos/${f.token}/web` })),
  };
}

/** Productos visibles para el público: publicados, para vender, con nombre, precio final vigente y existencia. */
export function catalogoPublico(db: DB): ProductoPublico[] {
  const cfg = leerConfigCatalogo(db);
  const { cantidades } = disponibilidad(db, cfg.fuente_existencias);
  const fotos = fotosCatalogo(db);
  const cols = coleccionesPorProducto(db);
  const filas = db.prepare(SQL_PRODUCTOS + ' WHERE catalogo_publicado = 1').all() as FilaProducto[];
  const res: ProductoPublico[] = [];
  for (const p of filas) {
    const precio = precioVigente(db, p.codigo);
    const precioOk = precio.estado === 'vigente';
    const cant = cantidades.get(p.codigo) ?? 0;
    if (motivosNoVisible(p, precioOk, cant, (fotos.get(p.codigo) ?? []).length).length) continue;
    res.push(aPublico(p, (precio as { precio_cent: number }).precio_cent, true, fotos.get(p.codigo) ?? [], cols.get(p.codigo) ?? []));
  }
  return res;
}

/** Un producto por su código, solo si es visible. Si no, null (no se dice por qué). */
export function productoPublico(db: DB, codigo: string): ProductoPublico | null {
  return catalogoPublico(db).find((p) => p.codigo === codigo) ?? null;
}

export function coleccionesActivas(db: DB) {
  return (db.prepare('SELECT nombre, slug, descripcion, portada_documento FROM colecciones WHERE activa = 1 ORDER BY orden, nombre').all() as { nombre: string; slug: string; descripcion: string | null; portada_documento: string | null }[]).map(
    (c) => ({ nombre: c.nombre, slug: c.slug, descripcion: c.descripcion, portada: c.portada_documento ? { mini: `/publico/catalogo/colecciones/${c.slug}/portada/mini`, web: `/publico/catalogo/colecciones/${c.slug}/portada/web` } : null }),
  );
}

/**
 * Verifica una selección del cliente: por cada artículo dice si sigue disponible y si hay
 * suficientes unidades para la cantidad pedida, y devuelve el precio vigente. Nunca dice cuántas hay.
 */
export function verificarSeleccion(db: DB, items: { codigo: string; cantidad: number }[]) {
  const cfg = leerConfigCatalogo(db);
  const { cantidades } = disponibilidad(db, cfg.fuente_existencias);
  const visibles = new Map(catalogoPublico(db).map((p) => [p.codigo, p]));
  return items.map((i) => {
    const p = visibles.get(i.codigo);
    if (!p) return { codigo: i.codigo, disponible: false, cantidad_ok: false, precio_cent: null as number | null };
    return { codigo: i.codigo, disponible: true, cantidad_ok: (cantidades.get(i.codigo) ?? 0) >= i.cantidad, precio_cent: p.precio_cent };
  });
}

// ---------- Administración ----------

export interface ProductoAdmin {
  codigo: string;
  nombre: string | null;
  nombre_comercial: string | null;
  categoria_sugerida: string | null;
  categoria: string | null;
  material: string | null;
  tipo: string;
  estado: string;
  publicado: boolean;
  destacado: boolean;
  novedad: boolean;
  temporada: string | null;
  colecciones: string[];
  precio_cent: number | null;
  precio_estado: string;
  cantidad: number | null;
  fotos_visibles: number;
  fotos_total: number;
  tiene_descripcion: boolean;
  visible: boolean;
  motivos: string[];
}

export function productosAdmin(db: DB): { productos: ProductoAdmin[]; fecha_existencias: string | null } {
  const cfg = leerConfigCatalogo(db);
  const { cantidades, fecha } = disponibilidad(db, cfg.fuente_existencias);
  const fotos = fotosCatalogo(db);
  const totalFotos = new Map((db.prepare('SELECT producto_codigo, count(*) n FROM fotos GROUP BY producto_codigo').all() as { producto_codigo: string; n: number }[]).map((r) => [r.producto_codigo, r.n]));
  const cols = coleccionesPorProducto(db);
  const filas = db.prepare(SQL_PRODUCTOS + " WHERE tipo = 'venta' ORDER BY codigo").all() as FilaProducto[];
  const productos = filas.map((p) => {
    const precio = precioVigente(db, p.codigo);
    const precioOk = precio.estado === 'vigente';
    const cant = cfg.fuente_existencias ? (cantidades.get(p.codigo) ?? 0) : null;
    let motivos = motivosNoVisible(p, precioOk, cant ?? 0, (fotos.get(p.codigo) ?? []).length);
    if (!cfg.fuente_existencias) motivos = [...motivos.filter((m) => m !== 'agotado'), 'fuente de existencias sin elegir'];
    return {
      codigo: p.codigo,
      nombre: p.nombre,
      nombre_comercial: p.nombre_comercial,
      // Solo una sugerencia para corregir a mano: nunca se guarda sola.
      categoria_sugerida: p.categoria ? null : categoriaDeDescripcion(p.nombre_comercial || p.nombre),
      categoria: p.categoria,
      material: p.material,
      tipo: p.tipo,
      estado: p.estado,
      publicado: !!p.catalogo_publicado,
      destacado: !!p.catalogo_destacado,
      novedad: !!p.catalogo_novedad,
      temporada: p.temporada,
      colecciones: (cols.get(p.codigo) ?? []).map((c) => c.nombre),
      precio_cent: precioOk ? (precio as { precio_cent: number }).precio_cent : null,
      precio_estado: precio.estado,
      cantidad: cant,
      fotos_visibles: (fotos.get(p.codigo) ?? []).length,
      fotos_total: totalFotos.get(p.codigo) ?? 0,
      tiene_descripcion: !!p.descripcion_web?.trim(),
      visible: motivos.length === 0,
      motivos,
    };
  });
  return { productos, fecha_existencias: fecha };
}

/** Publica u oculta varios productos. Solo cambia la marca de publicación: nada de precios, costos ni existencias. */
export function publicarProductos(db: DB, codigos: string[], publicar: boolean, usuarioId: number | null) {
  let cambiados = 0;
  db.transaction(() => {
    for (const c of codigos) {
      const p = db.prepare('SELECT tipo, catalogo_publicado FROM productos WHERE codigo = ?').get(c) as { tipo: string; catalogo_publicado: number } | undefined;
      if (!p) throw new ErrorUsuario(`El producto ${c} no existe.`, 404);
      if (publicar && p.tipo !== 'venta') throw new ErrorUsuario(`${c} no es un producto para vender: no se publica en el catálogo.`, 422);
      if (!!p.catalogo_publicado === publicar) continue;
      db.prepare(`UPDATE productos SET catalogo_publicado = ?, catalogo_publicado_en = CASE WHEN ? = 1 THEN coalesce(catalogo_publicado_en, ?) ELSE catalogo_publicado_en END, actualizado_en = ? WHERE codigo = ?`).run(
        publicar ? 1 : 0,
        publicar ? 1 : 0,
        ahora(),
        ahora(),
        c,
      );
      cambiados++;
    }
  })();
  auditar(db, usuarioId, publicar ? 'catalogo.publicar' : 'catalogo.ocultar', 'producto', codigos.length === 1 ? codigos[0] : `${codigos.length} productos`, { codigos });
  return cambiados;
}

export function guardarCatalogoProducto(
  db: DB,
  codigo: string,
  d: { publicado?: boolean; destacado?: boolean; novedad?: boolean; temporada?: string | null; colecciones?: number[]; nombre_comercial?: string | null },
  usuarioId: number | null,
) {
  const p = db.prepare('SELECT codigo FROM productos WHERE codigo = ?').get(codigo);
  if (!p) throw new ErrorUsuario('El producto no existe.', 404);
  db.transaction(() => {
    if (d.publicado !== undefined) publicarProductos(db, [codigo], d.publicado, usuarioId);
    if (d.destacado !== undefined) db.prepare('UPDATE productos SET catalogo_destacado = ? WHERE codigo = ?').run(d.destacado ? 1 : 0, codigo);
    if (d.novedad !== undefined) db.prepare('UPDATE productos SET catalogo_novedad = ? WHERE codigo = ?').run(d.novedad ? 1 : 0, codigo);
    if (d.temporada !== undefined) db.prepare('UPDATE productos SET temporada = ? WHERE codigo = ?').run(d.temporada?.trim() || null, codigo);
    if (d.nombre_comercial !== undefined) db.prepare('UPDATE productos SET nombre_comercial = ? WHERE codigo = ?').run(d.nombre_comercial?.trim().slice(0, 200) || null, codigo);
    if (d.colecciones) {
      db.prepare('DELETE FROM producto_colecciones WHERE producto_codigo = ?').run(codigo);
      for (const id of d.colecciones) {
        if (!db.prepare('SELECT 1 FROM colecciones WHERE id = ?').get(id)) throw new ErrorUsuario('La colección no existe.', 404);
        db.prepare('INSERT INTO producto_colecciones (producto_codigo, coleccion_id) VALUES (?, ?)').run(codigo, id);
      }
    }
  })();
  auditar(db, usuarioId, 'catalogo.producto', 'producto', codigo, d);
}

export function datosCatalogoProducto(db: DB, codigo: string) {
  const p = db.prepare('SELECT catalogo_publicado, catalogo_destacado, catalogo_novedad, temporada, catalogo_publicado_en, nombre_comercial FROM productos WHERE codigo = ?').get(codigo) as
    | { catalogo_publicado: number; catalogo_destacado: number; catalogo_novedad: number; temporada: string | null; catalogo_publicado_en: string | null; nombre_comercial: string | null }
    | undefined;
  if (!p) throw new ErrorUsuario('El producto no existe.', 404);
  const admin = productosAdmin(db).productos.find((x) => x.codigo === codigo);
  return {
    publicado: !!p.catalogo_publicado,
    destacado: !!p.catalogo_destacado,
    novedad: !!p.catalogo_novedad,
    temporada: p.temporada,
    nombre_comercial: p.nombre_comercial,
    publicado_en: p.catalogo_publicado_en,
    colecciones: (db.prepare('SELECT coleccion_id FROM producto_colecciones WHERE producto_codigo = ?').all(codigo) as { coleccion_id: number }[]).map((r) => r.coleccion_id),
    visible: admin?.visible ?? false,
    motivos: admin?.motivos ?? [],
  };
}

export function listarColecciones(db: DB) {
  return db
    .prepare(`SELECT c.*, (SELECT count(*) FROM producto_colecciones pc WHERE pc.coleccion_id = c.id) AS productos FROM colecciones c ORDER BY c.orden, c.nombre`)
    .all() as { id: number; nombre: string; slug: string; descripcion: string | null; activa: number; orden: number; productos: number; portada_documento: string | null }[];
}

export function guardarColeccion(db: DB, d: { id?: number; nombre: string; descripcion?: string | null; activa?: boolean; orden?: number }, usuarioId: number | null) {
  const nombre = d.nombre.trim();
  if (!nombre) throw new ErrorUsuario('Escriba el nombre de la colección.');
  const s = slug(nombre);
  if (!s) throw new ErrorUsuario('El nombre debe tener letras o números.');
  const choque = db.prepare('SELECT id FROM colecciones WHERE (slug = ? OR nombre = ? COLLATE NOCASE) AND id <> ?').get(s, nombre, d.id ?? -1);
  if (choque) throw new ErrorUsuario('Ya existe una colección con ese nombre.', 409);
  let id = d.id;
  if (id) {
    db.prepare('UPDATE colecciones SET nombre = ?, slug = ?, descripcion = ?, activa = coalesce(?, activa), orden = coalesce(?, orden) WHERE id = ?').run(
      nombre,
      s,
      d.descripcion?.trim() || null,
      d.activa === undefined ? null : d.activa ? 1 : 0,
      d.orden ?? null,
      id,
    );
  } else {
    id = Number(db.prepare('INSERT INTO colecciones (nombre, slug, descripcion, activa, orden) VALUES (?,?,?,?,?)').run(nombre, s, d.descripcion?.trim() || null, d.activa === false ? 0 : 1, d.orden ?? 0).lastInsertRowid);
  }
  auditar(db, usuarioId, 'catalogo.coleccion', 'coleccion', id, d);
  return id;
}

/** Marca una foto como visible u oculta en el catálogo. La visible recibe un enlace público propio. */
export function visibilidadFoto(db: DB, id: number, visible: boolean) {
  const f = db.prepare('SELECT token_catalogo FROM fotos WHERE id = ?').get(id) as { token_catalogo: string | null } | undefined;
  if (!f) throw new ErrorUsuario('La foto no existe.', 404);
  // Al ocultarla se retira el enlace: una foto oculta deja de ser accesible aunque alguien guardara la dirección.
  db.prepare('UPDATE fotos SET visible_catalogo = ?, token_catalogo = ? WHERE id = ?').run(visible ? 1 : 0, visible ? (f.token_catalogo ?? tokenAleatorio(24)) : null, id);
}

/** Cambia la categoría de uno o varios productos (acción expresa de la propietaria, con auditoría). */
export function cambiarCategoria(db: DB, codigos: string[], categoria: string | null, usuarioId: number | null) {
  const nueva = categoria?.trim().slice(0, 100) || null;
  const antes: Record<string, string | null> = {};
  db.transaction(() => {
    for (const c of codigos) {
      const p = db.prepare('SELECT categoria FROM productos WHERE codigo = ?').get(c) as { categoria: string | null } | undefined;
      if (!p) throw new ErrorUsuario(`El producto ${c} no existe.`, 404);
      antes[c] = p.categoria;
      db.prepare('UPDATE productos SET categoria = ?, actualizado_en = ? WHERE codigo = ?').run(nueva, ahora(), c);
    }
  })();
  auditar(db, usuarioId, 'catalogo.categoria', 'producto', codigos.length === 1 ? codigos[0] : `${codigos.length} productos`, { categoria: nueva, antes });
  return codigos.length;
}

export function portadaColeccion(db: DB, id: number, documentoId: string | null, usuarioId: number | null) {
  if (!db.prepare('SELECT 1 FROM colecciones WHERE id = ?').get(id)) throw new ErrorUsuario('La colección no existe.', 404);
  db.prepare('UPDATE colecciones SET portada_documento = ? WHERE id = ?').run(documentoId, id);
  auditar(db, usuarioId, 'catalogo.coleccion_portada', 'coleccion', id, { documento: documentoId });
}
