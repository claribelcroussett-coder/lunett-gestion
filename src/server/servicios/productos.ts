import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { seleccionarPrecioVigente, LineaCandidata, SeleccionPrecio } from '../dominio/precios.js';
import { creaCiclo, costoCompuesto, Relacion } from '../dominio/componentes.js';
import { ErrorUsuario } from './documentos.js';

export interface Producto {
  codigo: string;
  nombre: string | null;
  categoria: string | null;
  material: string | null;
  descripcion_web: string | null;
  unidad_venta: string;
  tipo: 'venta' | 'empaque' | 'uso_interno';
  estado: 'borrador' | 'aprobado' | 'archivado';
  publicar_web: number;
  notas: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** Crea el producto si no existe (un código Lunett = un producto). Nunca duplica ni modifica una ficha existente. */
export function asegurarProducto(db: DB, codigo: string, nombreSugerido: string | null, categoria: string | null = null) {
  db.prepare('INSERT INTO productos (codigo, nombre, categoria) VALUES (?, ?, ?) ON CONFLICT(codigo) DO NOTHING').run(codigo, nombreSugerido?.slice(0, 200) ?? null, categoria?.trim() || null);
}

export function obtenerProducto(db: DB, codigo: string): Producto {
  const p = db.prepare('SELECT * FROM productos WHERE codigo = ?').get(codigo) as Producto | undefined;
  if (!p) throw new ErrorUsuario('El producto no existe.', 404);
  return p;
}

const SQL_CANDIDATAS = `
  SELECT l.id_linea_compra, l.id_compra, c.fecha_compra, c.secuencia_compra, c.proveedor, c.numero_factura, c.referencia_invoice_manager,
         l.precio_venta_final_cent, l.precio_estado, c.origen, l.origen_hoja, l.origen_fila, l.origen_archivo, l.precio_aprobado_en,
         l.costo_unitario_total_cent, l.cantidad_comprada, l.unidad_compra, c.estado_compra
  FROM lineas_compra l JOIN compras c ON c.id_compra = l.id_compra
  WHERE l.codigo_producto = ? AND c.estado_compra IN ('confirmada','referencia_historica')`;

export type Candidata = LineaCandidata & { costo_unitario_total_cent: number | null; cantidad_comprada: number | null; unidad_compra: string; estado_compra: string };

export function historialCompras(db: DB, codigo: string): Candidata[] {
  return db.prepare(SQL_CANDIDATAS + ' ORDER BY c.fecha_compra DESC, c.secuencia_compra DESC').all(codigo) as Candidata[];
}

export function precioVigente(db: DB, codigo: string): SeleccionPrecio {
  return seleccionarPrecioVigente(historialCompras(db, codigo));
}

/** Costo total unitario de la compra vigente (misma regla de selección que el precio, sin exigir precio). */
export function costoVigente(db: DB, codigo: string): number | null {
  const h = historialCompras(db, codigo).filter((x) => x.fecha_compra);
  if (!h.length) return null;
  h.sort((a, b) => (a.fecha_compra! < b.fecha_compra! ? 1 : a.fecha_compra! > b.fecha_compra! ? -1 : (b.secuencia_compra ?? -1) - (a.secuencia_compra ?? -1)));
  return h[0].costo_unitario_total_cent;
}

export interface EstadoProducto {
  precio: SeleccionPrecio;
  foto_principal_aprobada: boolean;
  fotos: number;
  pendientes: string[];
  listo_para_publicar: boolean;
  whatalo: { id_externo: string; url: string | null; sincronizado_en: string | null } | null;
  es_componente_de: string[];
}

export function estadoProducto(db: DB, p: Producto): EstadoProducto {
  const precio = precioVigente(db, p.codigo);
  const fotos = db.prepare('SELECT principal, aprobada, tipo FROM fotos WHERE producto_codigo = ?').all(p.codigo) as { principal: number; aprobada: number; tipo: string }[];
  const fotoOk = fotos.some((f) => f.principal && f.aprobada && f.tipo !== 'redes');
  const wa = db.prepare(`SELECT id_externo, url, sincronizado_en FROM identificadores_externos WHERE producto_codigo = ? AND sistema='whatalo'`).get(p.codigo) as EstadoProducto['whatalo'] | undefined;
  const padres = (db.prepare('SELECT producto_codigo FROM componentes WHERE componente_codigo = ?').all(p.codigo) as { producto_codigo: string }[]).map((r) => r.producto_codigo);
  const pendientes: string[] = [];
  if (!p.nombre) pendientes.push('nombre');
  if (precio.estado !== 'vigente' && p.tipo === 'venta') pendientes.push('precio');
  if (p.tipo === 'venta' && !fotoOk) pendientes.push('fotos');
  if (p.tipo === 'venta' && !p.categoria) pendientes.push('categoría');
  if (p.tipo === 'venta' && !p.descripcion_web) pendientes.push('descripción web');
  if (p.estado !== 'aprobado') pendientes.push('aprobación de la ficha');
  const listo = p.tipo === 'venta' && p.publicar_web === 1 && pendientes.length === 0;
  return { precio, foto_principal_aprobada: fotoOk, fotos: fotos.length, pendientes, listo_para_publicar: listo, whatalo: wa ?? null, es_componente_de: padres };
}

export const CAMPOS_FICHA = ['nombre', 'categoria', 'material', 'descripcion_web', 'unidad_venta', 'tipo', 'estado', 'publicar_web', 'notas'] as const;
export type DatosFicha = Partial<Pick<Producto, (typeof CAMPOS_FICHA)[number]>>;

export function actualizarFicha(db: DB, codigo: string, datos: DatosFicha, usuarioId: number | null) {
  const p = obtenerProducto(db, codigo);
  const tipo = datos.tipo ?? p.tipo;
  // Empaques y artículos de uso interno nunca se publican.
  if (tipo !== 'venta' && (datos.publicar_web ?? p.publicar_web) === 1) {
    throw new ErrorUsuario('Solo los productos para vender pueden publicarse en la web.');
  }
  if (datos.estado === 'aprobado') {
    const nombre = datos.nombre ?? p.nombre;
    if (!nombre) throw new ErrorUsuario('Para aprobar la ficha indique al menos el nombre.');
  }
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const k of CAMPOS_FICHA) {
    if (!(k in datos)) continue;
    let v = datos[k] as unknown;
    if (typeof v === 'string') v = v.trim() === '' ? null : v.trim();
    if (k === 'publicar_web') v = v ? 1 : 0;
    if (k === 'unidad_venta' && !v) v = 'unidad';
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  if (!sets.length) return;
  sets.push('actualizado_en = ?');
  vals.push(ahora());
  db.prepare(`UPDATE productos SET ${sets.join(', ')} WHERE codigo = ?`).run(...vals, codigo);
  auditar(db, usuarioId, 'producto.editar', 'producto', codigo, datos);
}

export function crearProducto(db: DB, codigo: string, datos: DatosFicha, usuarioId: number | null) {
  const existe = db.prepare('SELECT 1 FROM productos WHERE codigo = ?').get(codigo);
  if (existe) throw new ErrorUsuario(`El código ${codigo} ya existe: las reposiciones se agregan como compras a su historial.`, 409);
  db.prepare('INSERT INTO productos (codigo) VALUES (?)').run(codigo);
  actualizarFicha(db, codigo, datos, usuarioId);
}

// ----- Componentes -----

export function relaciones(db: DB): Relacion[] {
  return db.prepare('SELECT * FROM componentes').all() as Relacion[];
}

export function guardarComponentes(db: DB, producto: string, comps: { componente_codigo: string; cantidad: string }[], usuarioId: number | null) {
  obtenerProducto(db, producto);
  const otras = relaciones(db).filter((r) => r.producto_codigo !== producto);
  for (const c of comps) {
    obtenerProducto(db, c.componente_codigo);
    if (!/^\d+(\.\d+)?$/.test(c.cantidad) || Number(c.cantidad) <= 0) throw new ErrorUsuario(`Cantidad inválida para ${c.componente_codigo}.`);
    if (creaCiclo([...otras, ...comps.map((x) => ({ producto_codigo: producto, componente_codigo: x.componente_codigo, cantidad: x.cantidad }))].filter((r) => !(r.producto_codigo === producto && r.componente_codigo === c.componente_codigo)), producto, c.componente_codigo)) {
      throw new ErrorUsuario(`${c.componente_codigo} no puede ser componente de ${producto}: crearía una relación circular.`);
    }
  }
  const codigos = comps.map((c) => c.componente_codigo);
  if (new Set(codigos).size !== codigos.length) throw new ErrorUsuario('Un componente aparece repetido: indique la cantidad en una sola fila.');
  db.transaction(() => {
    db.prepare('DELETE FROM componentes WHERE producto_codigo = ?').run(producto);
    for (const c of comps) db.prepare('INSERT INTO componentes (producto_codigo, componente_codigo, cantidad) VALUES (?,?,?)').run(producto, c.componente_codigo, c.cantidad);
  })();
  auditar(db, usuarioId, 'producto.componentes', 'producto', producto, comps);
}

export function detalleComponentes(db: DB, producto: string) {
  const comps = db.prepare('SELECT componente_codigo AS codigo, cantidad FROM componentes WHERE producto_codigo = ?').all(producto) as { codigo: string; cantidad: string }[];
  const conCosto = comps.map((c) => ({ ...c, costo_unitario_cent: costoVigente(db, c.codigo) }));
  return costoCompuesto(conCosto, comps.length ? costoVigente(db, producto) : null);
}
