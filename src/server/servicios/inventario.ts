import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { ErrorUsuario, AlmacenDocumentos, TIPOS_HOJA } from './documentos.js';
import { Hoja, texto, leerTabla } from './tablas.js';
import { normalizarCodigo } from './compras.js';

/**
 * Inventario por movimientos.
 *
 *   inicial           Existencia contada o exportada de Invoice Manager en una fecha de corte.
 *   entrada_compra    Al confirmar una compra nueva (una vez por línea con código).
 *   anulacion_compra  Movimiento inverso al anular una compra confirmada.
 *   ajuste            Corrección manual con su motivo.
 *
 * Existencia de un código = último inventario inicial + movimientos que ese corte no incluye:
 *   - ajustes posteriores a la fecha de corte;
 *   - movimientos de compras NO conciliadas con el corte (el archivo no las incluía);
 *   - movimientos de compras conciliadas, solo si son posteriores al corte (p. ej., su anulación).
 * Sin inventario inicial, la existencia es la suma de todos sus movimientos.
 *
 * La clave única de cada movimiento impide duplicarlo al repetir una operación.
 * Las compras históricas del Excel nunca generan movimientos.
 */

export type TipoMovimiento = 'inicial' | 'entrada_compra' | 'anulacion_compra' | 'ajuste';

interface Movimiento {
  id: number;
  clave: string;
  producto_codigo: string;
  tipo: TipoMovimiento;
  cantidad: number;
  fecha: string;
  corte_id: number | null;
  id_compra: number | null;
  id_linea_compra: number | null;
  nota: string | null;
  creado_en: string;
}

function insertarMovimiento(db: DB, m: Omit<Movimiento, 'id' | 'creado_en'>, usuarioId: number | null): boolean {
  const r = db
    .prepare(
      `INSERT INTO movimientos_inventario (clave, producto_codigo, tipo, cantidad, fecha, corte_id, id_compra, id_linea_compra, nota, usuario_id)
       VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(clave) DO NOTHING`,
    )
    .run(m.clave, m.producto_codigo, m.tipo, m.cantidad, m.fecha, m.corte_id, m.id_compra, m.id_linea_compra, m.nota, usuarioId);
  return r.changes > 0;
}

// ---------- Compras ----------

/** Suma al inventario las líneas con código y cantidad de una compra confirmada. Repetirlo no duplica. */
export function registrarEntradasCompra(db: DB, idCompra: number, usuarioId: number | null): number {
  const lineas = db
    .prepare('SELECT id_linea_compra, codigo_producto, cantidad_comprada FROM lineas_compra WHERE id_compra = ? ORDER BY orden, id_linea_compra')
    .all(idCompra) as { id_linea_compra: number; codigo_producto: string | null; cantidad_comprada: number | null }[];
  let n = 0;
  const fecha = ahora();
  for (const l of lineas) {
    if (!l.codigo_producto || !l.cantidad_comprada || l.cantidad_comprada <= 0) continue;
    if (
      insertarMovimiento(
        db,
        { clave: `compra:${idCompra}:linea:${l.id_linea_compra}:entrada`, producto_codigo: l.codigo_producto, tipo: 'entrada_compra', cantidad: l.cantidad_comprada, fecha, corte_id: null, id_compra: idCompra, id_linea_compra: l.id_linea_compra, nota: null },
        usuarioId,
      )
    )
      n++;
  }
  return n;
}

/** Entrada registrada para una línea (si la hay). */
export function entradaDeLinea(db: DB, idLinea: number): { producto_codigo: string; cantidad: number } | undefined {
  return db.prepare(`SELECT producto_codigo, cantidad FROM movimientos_inventario WHERE id_linea_compra = ? AND tipo = 'entrada_compra'`).get(idLinea) as
    | { producto_codigo: string; cantidad: number }
    | undefined;
}

/** Movimiento inverso de cada entrada de la compra. Repetirlo no duplica. */
export function revertirEntradasCompra(db: DB, idCompra: number, motivo: string, usuarioId: number | null): number {
  const entradas = db.prepare(`SELECT * FROM movimientos_inventario WHERE id_compra = ? AND tipo = 'entrada_compra'`).all(idCompra) as Movimiento[];
  let n = 0;
  const fecha = ahora();
  for (const e of entradas) {
    if (
      insertarMovimiento(
        db,
        { clave: `compra:${idCompra}:linea:${e.id_linea_compra}:anulacion`, producto_codigo: e.producto_codigo, tipo: 'anulacion_compra', cantidad: -e.cantidad, fecha, corte_id: null, id_compra: idCompra, id_linea_compra: e.id_linea_compra, nota: `Anulación: ${motivo}` },
        usuarioId,
      )
    )
      n++;
  }
  return n;
}

// ---------- Ajustes ----------

export function registrarAjuste(db: DB, a: { codigo: string; cantidad: number; fecha?: string | null; nota: string; clave: string }, usuarioId: number | null) {
  const codigo = normalizarCodigo(a.codigo);
  if (!codigo) throw new ErrorUsuario('Indique el código Lunett.');
  if (!db.prepare('SELECT 1 FROM productos WHERE codigo = ?').get(codigo)) throw new ErrorUsuario(`El código ${codigo} no existe.`);
  if (!Number.isInteger(a.cantidad) || a.cantidad === 0) throw new ErrorUsuario('La cantidad del ajuste debe ser un número entero distinto de cero (positivo suma, negativo resta).');
  const creado = insertarMovimiento(
    db,
    { clave: `ajuste:${a.clave}`, producto_codigo: codigo, tipo: 'ajuste', cantidad: a.cantidad, fecha: a.fecha || ahora(), corte_id: null, id_compra: null, id_linea_compra: null, nota: a.nota.trim() },
    usuarioId,
  );
  if (creado) auditar(db, usuarioId, 'inventario.ajuste', 'producto', codigo, { cantidad: a.cantidad, nota: a.nota });
  return { creado };
}

// ---------- Existencias ----------

interface Base {
  corte_id: number;
  fecha: string;
  cantidad: number;
}

function cargar(db: DB, codigo?: string) {
  const movs = (codigo
    ? db.prepare('SELECT * FROM movimientos_inventario WHERE producto_codigo = ? ORDER BY fecha, id').all(codigo)
    : db.prepare('SELECT * FROM movimientos_inventario ORDER BY fecha, id').all()) as Movimiento[];
  const incluidas = new Map<number, Set<number>>();
  for (const r of db.prepare(`SELECT cc.corte_id, cc.id_compra FROM inventario_corte_compras cc JOIN inventario_cortes c ON c.id = cc.corte_id WHERE c.estado = 'aplicado'`).all() as { corte_id: number; id_compra: number }[]) {
    if (!incluidas.has(r.corte_id)) incluidas.set(r.corte_id, new Set());
    incluidas.get(r.corte_id)!.add(r.id_compra);
  }
  return { movs, incluidas };
}

/** ¿El movimiento suma a la existencia actual, dado el último corte del código? */
function cuenta(m: Movimiento, base: Base | null, incluidas: Map<number, Set<number>>): { cuenta: boolean; motivo: string | null } {
  if (m.tipo === 'inicial') return base && m.corte_id === base.corte_id ? { cuenta: true, motivo: null } : { cuenta: false, motivo: 'Reemplazado por un inventario inicial más reciente' };
  if (!base) return { cuenta: true, motivo: null };
  const posterior = m.fecha > base.fecha;
  if (m.tipo === 'ajuste') return posterior ? { cuenta: true, motivo: null } : { cuenta: false, motivo: 'Anterior al último inventario inicial' };
  const conciliada = m.id_compra != null && (incluidas.get(base.corte_id)?.has(m.id_compra) ?? false);
  if (!conciliada) return { cuenta: true, motivo: null };
  return posterior ? { cuenta: true, motivo: null } : { cuenta: false, motivo: 'Ya incluida en el inventario inicial (conciliada)' };
}

function basesPorCodigo(movs: Movimiento[]): Map<string, Base> {
  const bases = new Map<string, Base>();
  for (const m of movs) {
    if (m.tipo !== 'inicial' || m.corte_id == null) continue;
    const b = bases.get(m.producto_codigo);
    // El más reciente por fecha de corte; a igual fecha, el aplicado después.
    if (!b || m.fecha > b.fecha || (m.fecha === b.fecha && m.corte_id > b.corte_id)) bases.set(m.producto_codigo, { corte_id: m.corte_id, fecha: m.fecha, cantidad: m.cantidad });
  }
  return bases;
}

export interface Existencia {
  codigo: string;
  cantidad: number;
  inicial: number | null;
  fecha_corte: string | null;
  entradas: number;
  anulaciones: number;
  ajustes: number;
  ultimo_movimiento: string | null;
}

export function existencias(db: DB): Existencia[] {
  const { movs, incluidas } = cargar(db);
  const bases = basesPorCodigo(movs);
  const res = new Map<string, Existencia>();
  for (const m of movs) {
    const base = bases.get(m.producto_codigo) ?? null;
    let e = res.get(m.producto_codigo);
    if (!e) {
      e = { codigo: m.producto_codigo, cantidad: 0, inicial: base?.cantidad ?? null, fecha_corte: base?.fecha ?? null, entradas: 0, anulaciones: 0, ajustes: 0, ultimo_movimiento: null };
      res.set(m.producto_codigo, e);
    }
    e.ultimo_movimiento = !e.ultimo_movimiento || m.fecha > e.ultimo_movimiento ? m.fecha : e.ultimo_movimiento;
    if (!cuenta(m, base, incluidas).cuenta) continue;
    e.cantidad += m.cantidad;
    if (m.tipo === 'entrada_compra') e.entradas += m.cantidad;
    else if (m.tipo === 'anulacion_compra') e.anulaciones += m.cantidad;
    else if (m.tipo === 'ajuste') e.ajustes += m.cantidad;
  }
  return [...res.values()].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
}

/** Historial de un código: cada movimiento con su origen y si cuenta en la existencia actual. */
export function historialInventario(db: DB, codigo: string) {
  const cod = normalizarCodigo(codigo);
  if (!cod) throw new ErrorUsuario('Indique el código.');
  const { movs, incluidas } = cargar(db, cod);
  const base = basesPorCodigo(movs).get(cod) ?? null;
  let total = 0;
  const filas = movs.map((m) => {
    const c = cuenta(m, base, incluidas);
    if (c.cuenta) total += m.cantidad;
    let origen = '';
    if (m.tipo === 'inicial') {
      const corte = db.prepare('SELECT origen, archivo_nombre FROM inventario_cortes WHERE id = ?').get(m.corte_id) as { origen: string; archivo_nombre: string | null } | undefined;
      origen = corte?.origen === 'invoice_manager' ? `Invoice Manager${corte.archivo_nombre ? ` (${corte.archivo_nombre})` : ''}, corte #${m.corte_id}` : `Conteo manual, corte #${m.corte_id}`;
    } else if (m.id_compra != null) {
      const comp = db.prepare('SELECT proveedor, numero_factura, referencia_invoice_manager FROM compras WHERE id_compra = ?').get(m.id_compra) as
        | { proveedor: string | null; numero_factura: string | null; referencia_invoice_manager: string | null }
        | undefined;
      origen = `Compra #${m.id_compra}${comp?.proveedor ? ` · ${comp.proveedor}` : ''}${comp?.numero_factura ? ` · factura ${comp.numero_factura}` : ''}${comp?.referencia_invoice_manager ? ` · ${comp.referencia_invoice_manager}` : ''}`;
    } else origen = 'Ajuste manual';
    return { id: m.id, tipo: m.tipo, fecha: m.fecha, cantidad: m.cantidad, origen, nota: m.nota, id_compra: m.id_compra, corte_id: m.corte_id, cuenta: c.cuenta, motivo_no_cuenta: c.motivo };
  });
  return { codigo: cod, cantidad: total, base, movimientos: filas.reverse() };
}

// ---------- Inventario inicial (cortes) ----------

export interface MapeoCorte {
  hoja: string;
  fila_encabezado: number; // 1 = primera fila
  codigo: number;
  descripcion: number | null;
  cantidad: number;
}

const RE = {
  codigo: /c[oó]d|sku|ref|art[ií]culo|item\s*(no|#|code)|product\s*code|code/i,
  descripcion: /descrip|nombre|producto|name|art[ií]culo/i,
  cantidad: /existen|cantidad|stock|disponible|inventario|qty|quantity|on\s*hand|unidades/i,
};

/** Detecta la fila de encabezados y las columnas de código, descripción y cantidad. */
export function detectarMapeo(hojas: Hoja[]): MapeoCorte | null {
  for (const h of hojas) {
    for (let r = 0; r < Math.min(h.filas.length, 30); r++) {
      const enc = h.filas[r].map((c) => (c ? texto(c) : ''));
      const idx = (re: RegExp, excluir: number[] = []) => enc.findIndex((t, i) => !!t && re.test(t) && !excluir.includes(i));
      const cantidad = idx(RE.cantidad);
      const codigo = idx(RE.codigo, [cantidad]);
      if (codigo < 0 || cantidad < 0) continue;
      const descripcion = idx(RE.descripcion, [codigo, cantidad]);
      return { hoja: h.nombre, fila_encabezado: r + 1, codigo, descripcion: descripcion >= 0 ? descripcion : null, cantidad };
    }
  }
  return null;
}

function lineasDeArchivo(hojas: Hoja[], m: MapeoCorte) {
  const h = hojas.find((x) => x.nombre === m.hoja);
  if (!h) throw new ErrorUsuario(`La hoja "${m.hoja}" no existe en el archivo.`);
  const res: { fila_origen: number; codigo: string | null; descripcion: string | null; cantidad: string | null }[] = [];
  for (let r = m.fila_encabezado; r < h.filas.length; r++) {
    const fila = h.filas[r];
    if (fila.every((c) => !c || c.v === null || c.v === '')) continue; // fila vacía
    if (fila.some((c) => typeof c?.v === 'string' && /^(sub)?total/i.test(String(c.v)))) continue; // totales
    const cel = (i: number | null) => (i == null ? null : fila[i]);
    const cant = cel(m.cantidad);
    res.push({
      fila_origen: r + 1,
      codigo: normalizarCodigo(texto(cel(m.codigo) ?? { v: null })),
      descripcion: texto(cel(m.descripcion) ?? { v: null }) || null,
      cantidad: cant && cant.v !== null && cant.v !== '' ? String(cant.v).trim() : null,
    });
  }
  return res;
}

function encabezados(hojas: Hoja[]) {
  return hojas.map((h) => ({ nombre: h.nombre, filas: h.filas.slice(0, 15).map((f) => f.map((c) => (c ? texto(c) : ''))) }));
}

export function crearCorteManual(db: DB, d: { fecha_corte: string; notas?: string | null }, usuarioId: number | null): number {
  const r = db.prepare(`INSERT INTO inventario_cortes (origen, fecha_corte, notas, usuario_id) VALUES ('manual', ?, ?, ?)`).run(d.fecha_corte, d.notas ?? null, usuarioId);
  const id = Number(r.lastInsertRowid);
  sugerirConciliacion(db, id);
  auditar(db, usuarioId, 'inventario.corte_crear', 'corte', id, { origen: 'manual' });
  return id;
}

export async function crearCorteDesdeArchivo(db: DB, almacen: AlmacenDocumentos, buf: Buffer, nombre: string, fechaCorte: string, usuarioId: number | null) {
  const doc = almacen.guardar(buf, nombre, 'excel', TIPOS_HOJA, usuarioId);
  const aplicado = db.prepare(`SELECT id, aplicado_en FROM inventario_cortes WHERE huella_archivo = ? AND estado = 'aplicado'`).get(doc.sha256) as { id: number; aplicado_en: string } | undefined;
  if (aplicado) throw new ErrorUsuario(`Este mismo archivo ya se aplicó como inventario inicial (corte #${aplicado.id}). No se vuelve a sumar.`, 409, { corte_id: aplicado.id });
  const borrador = db.prepare(`SELECT id FROM inventario_cortes WHERE huella_archivo = ? AND estado = 'borrador'`).get(doc.sha256) as { id: number } | undefined;
  if (borrador) return { id: borrador.id, existente: true };
  const hojas = await leerTabla(buf, doc.mime);
  const mapeo = detectarMapeo(hojas);
  const r = db
    .prepare(`INSERT INTO inventario_cortes (origen, fecha_corte, documento_id, huella_archivo, archivo_nombre, usuario_id) VALUES ('invoice_manager', ?, ?, ?, ?, ?)`)
    .run(fechaCorte, doc.id, doc.sha256, nombre, usuarioId);
  const id = Number(r.lastInsertRowid);
  if (mapeo) reemplazarLineas(db, id, lineasDeArchivo(hojas, mapeo));
  db.prepare('UPDATE inventario_cortes SET notas = ? WHERE id = ?').run(mapeo ? JSON.stringify({ mapeo }) : null, id);
  sugerirConciliacion(db, id);
  auditar(db, usuarioId, 'inventario.corte_crear', 'corte', id, { origen: 'invoice_manager', archivo: nombre });
  return { id, existente: false };
}

export async function cambiarMapeoCorte(db: DB, almacen: AlmacenDocumentos, id: number, mapeo: MapeoCorte) {
  const c = corteBorrador(db, id);
  if (!c.documento_id) throw new ErrorUsuario('Este inventario no viene de un archivo.');
  const doc = almacen.obtener(c.documento_id)!;
  const hojas = await leerTabla(almacen.leer(doc), doc.mime);
  reemplazarLineas(db, id, lineasDeArchivo(hojas, mapeo));
  db.prepare('UPDATE inventario_cortes SET notas = ? WHERE id = ?').run(JSON.stringify({ mapeo }), id);
}

function reemplazarLineas(db: DB, id: number, lineas: { fila_origen?: number | null; codigo: string | null; descripcion: string | null; cantidad: string | null; incluir?: boolean }[]) {
  db.transaction(() => {
    db.prepare('DELETE FROM inventario_corte_lineas WHERE corte_id = ?').run(id);
    const ins = db.prepare('INSERT INTO inventario_corte_lineas (corte_id, orden, fila_origen, codigo, descripcion, cantidad, incluir) VALUES (?,?,?,?,?,?,?)');
    lineas.forEach((l, i) => ins.run(id, i, l.fila_origen ?? null, normalizarCodigo(l.codigo), l.descripcion?.trim() || null, l.cantidad?.toString().trim() || null, l.incluir === false ? 0 : 1));
  })();
}

function corteBorrador(db: DB, id: number) {
  const c = db.prepare('SELECT * FROM inventario_cortes WHERE id = ?').get(id) as CorteFila | undefined;
  if (!c) throw new ErrorUsuario('Inventario inicial no encontrado.', 404);
  if (c.estado !== 'borrador') throw new ErrorUsuario(`Este inventario inicial ya está ${c.estado}: no admite cambios.`, 409);
  return c;
}

interface CorteFila {
  id: number;
  origen: 'manual' | 'invoice_manager';
  fecha_corte: string;
  estado: 'borrador' | 'aplicado' | 'descartado';
  documento_id: string | null;
  huella_archivo: string | null;
  archivo_nombre: string | null;
  notas: string | null;
  creado_en: string;
  aplicado_en: string | null;
}

/** Sugerencia editable: compras confirmadas antes de la fecha de corte con entradas registradas. */
function sugerirConciliacion(db: DB, id: number) {
  const c = db.prepare('SELECT fecha_corte FROM inventario_cortes WHERE id = ?').get(id) as { fecha_corte: string };
  db.prepare(
    `INSERT OR IGNORE INTO inventario_corte_compras (corte_id, id_compra)
     SELECT DISTINCT ?, m.id_compra FROM movimientos_inventario m WHERE m.tipo = 'entrada_compra' AND m.fecha <= ?`,
  ).run(id, finDeDia(c.fecha_corte));
}

const finDeDia = (f: string) => (f.length === 10 ? `${f}T23:59:59.999Z` : f);

export function guardarCorte(
  db: DB,
  id: number,
  d: { fecha_corte?: string; notas?: string | null; lineas?: { codigo: string | null; descripcion: string | null; cantidad: string | null; incluir?: boolean; fila_origen?: number | null }[]; compras_incluidas?: number[] },
  usuarioId: number | null,
) {
  corteBorrador(db, id);
  db.transaction(() => {
    if (d.fecha_corte) db.prepare('UPDATE inventario_cortes SET fecha_corte = ? WHERE id = ?').run(d.fecha_corte, id);
    if (d.notas !== undefined && d.notas !== null) {
      const actual = db.prepare('SELECT notas FROM inventario_cortes WHERE id = ?').get(id) as { notas: string | null };
      const obj = actual.notas ? (JSON.parse(actual.notas) as Record<string, unknown>) : {};
      db.prepare('UPDATE inventario_cortes SET notas = ? WHERE id = ?').run(JSON.stringify({ ...obj, texto: d.notas }), id);
    }
    if (d.lineas) reemplazarLineas(db, id, d.lineas);
    if (d.compras_incluidas) {
      db.prepare('DELETE FROM inventario_corte_compras WHERE corte_id = ?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO inventario_corte_compras (corte_id, id_compra) VALUES (?, ?)');
      for (const c of d.compras_incluidas) ins.run(id, c);
    }
  })();
  auditar(db, usuarioId, 'inventario.corte_editar', 'corte', id);
}

export type Revision = 'vacio' | 'desconocido' | 'duplicado' | 'negativo' | 'cantidad_invalida';
export const TEXTO_REVISION: Record<Revision, string> = {
  vacio: 'Código vacío',
  desconocido: 'Código desconocido',
  duplicado: 'Código repetido',
  negativo: 'Cantidad negativa',
  cantidad_invalida: 'Cantidad vacía o no entera',
};

export function detalleCorte(db: DB, id: number) {
  const c = db.prepare('SELECT * FROM inventario_cortes WHERE id = ?').get(id) as CorteFila | undefined;
  if (!c) throw new ErrorUsuario('Inventario inicial no encontrado.', 404);
  const lineas = db.prepare('SELECT * FROM inventario_corte_lineas WHERE corte_id = ? ORDER BY orden').all(id) as {
    id: number; orden: number; fila_origen: number | null; codigo: string | null; descripcion: string | null; cantidad: string | null; incluir: number;
  }[];
  const conocidos = new Set((db.prepare('SELECT codigo FROM productos').all() as { codigo: string }[]).map((p) => p.codigo));
  const veces = new Map<string, number>();
  for (const l of lineas) if (l.incluir && l.codigo) veces.set(l.codigo, (veces.get(l.codigo) ?? 0) + 1);
  const conRevision = lineas.map((l) => {
    const rev: Revision[] = [];
    if (!l.codigo) rev.push('vacio');
    else {
      if (!conocidos.has(l.codigo)) rev.push('desconocido');
      if (l.incluir && (veces.get(l.codigo) ?? 0) > 1) rev.push('duplicado');
    }
    const n = l.cantidad == null ? NaN : Number(l.cantidad.replace(',', '.'));
    if (!Number.isFinite(n) || !Number.isInteger(n)) rev.push('cantidad_invalida');
    else if (n < 0) rev.push('negativo');
    const nombre = l.codigo ? (db.prepare('SELECT nombre FROM productos WHERE codigo = ?').get(l.codigo) as { nombre: string | null } | undefined)?.nombre ?? null : null;
    return { ...l, incluir: !!l.incluir, revision: rev, nombre_lunett: nombre };
  });
  const incluidas = new Set((db.prepare('SELECT id_compra FROM inventario_corte_compras WHERE corte_id = ?').all(id) as { id_compra: number }[]).map((x) => x.id_compra));
  const compras = (
    db
      .prepare(
        `SELECT c.id_compra, c.proveedor, c.numero_factura, c.referencia_invoice_manager, c.fecha_compra, c.confirmada_en, c.estado_compra,
                COUNT(m.id) AS lineas, SUM(m.cantidad) AS unidades
         FROM movimientos_inventario m JOIN compras c ON c.id_compra = m.id_compra
         WHERE m.tipo = 'entrada_compra' GROUP BY c.id_compra ORDER BY c.confirmada_en DESC`,
      )
      .all() as { id_compra: number; confirmada_en: string | null }[]
  ).map((x) => ({ ...x, incluida: incluidas.has(x.id_compra), antes_del_corte: !!x.confirmada_en && x.confirmada_en <= finDeDia(c.fecha_corte) }));
  const notas = c.notas ? (JSON.parse(c.notas) as { mapeo?: MapeoCorte; texto?: string }) : {};
  return {
    corte: { ...c, notas: notas.texto ?? null, mapeo: notas.mapeo ?? null },
    lineas: conRevision,
    compras,
    resumen: {
      lineas: conRevision.length,
      incluidas: conRevision.filter((l) => l.incluir).length,
      por_revisar: conRevision.filter((l) => l.incluir && l.revision.length).length,
      unidades: conRevision.filter((l) => l.incluir && !l.revision.length).reduce((a, l) => a + Number(l.cantidad), 0),
    },
  };
}

export async function hojasDeCorte(db: DB, almacen: AlmacenDocumentos, id: number) {
  const c = db.prepare('SELECT documento_id FROM inventario_cortes WHERE id = ?').get(id) as { documento_id: string | null } | undefined;
  if (!c?.documento_id) return null;
  const doc = almacen.obtener(c.documento_id)!;
  return encabezados(await leerTabla(almacen.leer(doc), doc.mime));
}

/** Aplica el inventario inicial. Exige resolver o excluir las líneas marcadas; no las resuelve solo. */
export function aplicarCorte(db: DB, id: number, usuarioId: number | null) {
  const c = db.prepare('SELECT * FROM inventario_cortes WHERE id = ?').get(id) as CorteFila | undefined;
  if (!c) throw new ErrorUsuario('Inventario inicial no encontrado.', 404);
  if (c.estado === 'aplicado') return { ya_aplicado: true, movimientos: 0 };
  if (c.estado !== 'borrador') throw new ErrorUsuario('Este inventario inicial fue descartado.', 409);
  const det = detalleCorte(db, id);
  const pendientes = det.lineas.filter((l) => l.incluir && l.revision.length);
  if (pendientes.length)
    throw new ErrorUsuario(`Hay ${pendientes.length} línea(s) por revisar: corríjalas o exclúyalas antes de aplicar.`, 422, {
      lineas: pendientes.map((l) => ({ orden: l.orden, fila_origen: l.fila_origen, codigo: l.codigo, revision: l.revision.map((r) => TEXTO_REVISION[r]) })),
    });
  const incluidas = det.lineas.filter((l) => l.incluir);
  if (!incluidas.length) throw new ErrorUsuario('No hay líneas para aplicar.');
  if (c.huella_archivo && db.prepare(`SELECT 1 FROM inventario_cortes WHERE huella_archivo = ? AND estado = 'aplicado'`).get(c.huella_archivo))
    throw new ErrorUsuario('Este mismo archivo ya se aplicó como inventario inicial. No se vuelve a sumar.', 409);
  let n = 0;
  db.transaction(() => {
    for (const l of incluidas)
      if (
        insertarMovimiento(
          db,
          { clave: `corte:${id}:${l.codigo}`, producto_codigo: l.codigo!, tipo: 'inicial', cantidad: Number(l.cantidad), fecha: finDeDia(c.fecha_corte), corte_id: id, id_compra: null, id_linea_compra: null, nota: l.descripcion },
          usuarioId,
        )
      )
        n++;
    db.prepare(`UPDATE inventario_cortes SET estado = 'aplicado', aplicado_en = ? WHERE id = ?`).run(ahora(), id);
  })();
  auditar(db, usuarioId, 'inventario.corte_aplicar', 'corte', id, { movimientos: n });
  return { ya_aplicado: false, movimientos: n };
}

export function descartarCorte(db: DB, id: number, usuarioId: number | null) {
  corteBorrador(db, id);
  db.prepare(`UPDATE inventario_cortes SET estado = 'descartado' WHERE id = ?`).run(id);
  auditar(db, usuarioId, 'inventario.corte_descartar', 'corte', id);
}

export function listarCortes(db: DB) {
  return db
    .prepare(
      `SELECT c.id, c.origen, c.fecha_corte, c.estado, c.archivo_nombre, c.creado_en, c.aplicado_en,
              (SELECT COUNT(*) FROM inventario_corte_lineas l WHERE l.corte_id = c.id) AS lineas
       FROM inventario_cortes c ORDER BY c.id DESC LIMIT 100`,
    )
    .all();
}
