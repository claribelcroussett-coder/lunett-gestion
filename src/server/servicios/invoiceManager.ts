import ExcelJS from 'exceljs';
import type { DB } from '../db.js';
import { ahora, auditar, guardarAjuste, leerAjuste } from '../db.js';
import { aDecimal, pesosACentavos, centavosAPesos } from '../dominio/dinero.js';
import { Hoja, texto, aFecha, letraColumna } from './tablas.js';
import { normalizarCodigo } from './compras.js';
import { precioVigente, costoVigente, Producto } from './productos.js';
import { ErrorUsuario, AlmacenDocumentos } from './documentos.js';
import { registrarOperacion } from './sync.js';

/**
 * Simple Invoice Manager (Tacktile Systems): no se encontró una API pública documentada.
 * Integración verificable por archivos:
 *   - Entrada: exportaciones del propio Invoice Manager (existencias / informe de productos y ventas) en Excel o CSV.
 *   - Salida: archivo de carga masiva de productos generado SOBRE la plantilla oficial que la propietaria
 *     descarga desde la app (la aplicación no inventa columnas: usa los encabezados de esa plantilla).
 *   - Registro de compras nuevas: paso manual guiado (no existe importación de compras verificada).
 */

export const CAMPOS_IM = {
  existencias: { codigo: 'Código del producto', nombre: 'Nombre', cantidad: 'Existencia actual' },
  ventas: { documento: 'N.º de factura / documento', fecha: 'Fecha', cliente: 'Cliente', codigo: 'Código del producto', descripcion: 'Descripción', cantidad: 'Cantidad', total: 'Importe de la línea' },
} as const;

export interface MapeoIM {
  hoja: string;
  fila_encabezado: number;
  columnas: Record<string, number>;
}

export interface FilaIM {
  hoja: string;
  fila: number;
  clasificacion: 'existencia' | 'venta' | 'excluida';
  motivo: string | null;
  datos: Record<string, unknown>;
  conflictos: string[];
}

export function clasificarIM(tipo: 'im_existencias' | 'im_ventas', hojas: Hoja[], m: MapeoIM): FilaIM[] {
  const h = hojas.find((x) => x.nombre === m.hoja);
  if (!h) throw new ErrorUsuario(`La hoja "${m.hoja}" no existe en el archivo.`);
  const res: FilaIM[] = [];
  const vistos = new Map<string, number>();
  const ocurrencias = new Map<string, number>();
  for (let r = m.fila_encabezado; r < h.filas.length; r++) {
    const fila = h.filas[r];
    const get = (k: string) => (m.columnas[k] !== undefined ? fila[m.columnas[k]] : undefined);
    const base = { hoja: h.nombre, fila: r + 1, conflictos: [] as string[] };
    if (fila.every((c) => !c || c.v === null)) {
      res.push({ ...base, clasificacion: 'excluida', motivo: 'Fila vacía', datos: {} });
      continue;
    }
    if (fila.some((c) => typeof c?.v === 'string' && /^(sub)?total/i.test(String(c.v)))) {
      res.push({ ...base, clasificacion: 'excluida', motivo: 'Total', datos: {} });
      continue;
    }
    const codigo = normalizarCodigo(texto(get('codigo')));
    if (tipo === 'im_existencias') {
      const cant = aDecimal(get('cantidad')?.v ?? null);
      if (!codigo) {
        res.push({ ...base, clasificacion: 'excluida', motivo: 'Sin código', datos: {} });
        continue;
      }
      if (cant === null) base.conflictos.push('Existencia ilegible.');
      if (vistos.has(codigo)) base.conflictos.push(`Código repetido (también en la fila ${vistos.get(codigo)}).`);
      vistos.set(codigo, r + 1);
      res.push({ ...base, clasificacion: cant === null ? 'excluida' : 'existencia', motivo: cant === null ? 'Existencia ilegible' : null, datos: { codigo, nombre: texto(get('nombre')) || null, cantidad: cant?.toString() ?? null } });
    } else {
      const documento = texto(get('documento'));
      if (!documento) {
        res.push({ ...base, clasificacion: 'excluida', motivo: 'Sin número de documento de venta', datos: {} });
        continue;
      }
      // Referencia estable de línea: documento + código/descr. + ocurrencia (no la fila).
      const clave = `${documento}|${codigo ?? texto(get('descripcion'))}`;
      const n = (ocurrencias.get(clave) ?? 0) + 1;
      ocurrencias.set(clave, n);
      if (!codigo) base.conflictos.push('Venta sin código de producto: no se podrá relacionar.');
      res.push({
        ...base,
        clasificacion: 'venta',
        motivo: null,
        datos: {
          documento,
          linea_ref: `${codigo ?? texto(get('descripcion'))}#${n}`,
          fecha: aFecha(get('fecha')),
          cliente: texto(get('cliente')) || null,
          codigo,
          descripcion: texto(get('descripcion')) || null,
          cantidad: aDecimal(get('cantidad')?.v ?? null)?.toString() ?? null,
          total_cent: pesosACentavos(get('total')?.v ?? null),
        },
      });
    }
  }
  return res;
}

/** Aplica existencias o ventas. Re-aplicar el mismo archivo no duplica ventas (clave única documento+línea). */
export function aplicarIM(db: DB, importacionId: number, usuarioId: number | null) {
  const imp = db.prepare('SELECT * FROM importaciones WHERE id=?').get(importacionId) as { tipo: string; estado: string; fecha_corte: string | null; resumen_json: string | null };
  if (imp.estado === 'aplicada') return JSON.parse(imp.resumen_json ?? '{}');
  if (imp.estado !== 'vista_previa') throw new ErrorUsuario('Esta importación fue descartada.', 409);
  const filas = db.prepare(`SELECT * FROM filas_importadas WHERE importacion_id=? AND clasificacion IN ('existencia','venta')`).all(importacionId) as { id: number; datos_json: string }[];
  const resumen = { existencias: 0, ventas_nuevas: 0, ventas_ya_registradas: 0, codigos_desconocidos: [] as string[] };
  if (imp.tipo === 'im_existencias' && !imp.fecha_corte) throw new ErrorUsuario('Indique la fecha y hora de corte de las existencias.');
  db.transaction(() => {
    for (const f of filas) {
      const d = JSON.parse(f.datos_json);
      if (imp.tipo === 'im_existencias') {
        db.prepare('INSERT OR REPLACE INTO existencias (importacion_id, producto_codigo, nombre_im, cantidad) VALUES (?,?,?,?)').run(importacionId, d.codigo, d.nombre, d.cantidad);
        resumen.existencias++;
        if (!db.prepare('SELECT 1 FROM productos WHERE codigo=?').get(d.codigo)) resumen.codigos_desconocidos.push(d.codigo);
      } else {
        const r = db
          .prepare(`INSERT INTO ventas (sistema_origen, documento_venta, linea_ref, fecha, cliente, producto_codigo, descripcion, cantidad, total_cent, importacion_id) VALUES ('invoice_manager',?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
          .run(d.documento, d.linea_ref, d.fecha, d.cliente, d.codigo, d.descripcion, d.cantidad, d.total_cent, importacionId);
        if (r.changes) resumen.ventas_nuevas++;
        else resumen.ventas_ya_registradas++;
      }
    }
    db.prepare(`UPDATE importaciones SET estado='aplicada', aplicada_en=?, resumen_json=? WHERE id=?`).run(ahora(), JSON.stringify(resumen), importacionId);
    db.prepare(`UPDATE conexiones SET ultima_sincronizacion=? WHERE sistema='invoice_manager'`).run(ahora());
  })();
  auditar(db, usuarioId, 'invoice_manager.importar', 'importacion', importacionId, resumen);
  return resumen;
}

// ------------------------------------------------------------------ Plantilla oficial de productos

export const CAMPOS_PLANTILLA = {
  codigo: 'Código Lunett',
  nombre: 'Nombre',
  descripcion: 'Descripción',
  precio_venta: 'Precio de venta aprobado',
  costo: 'Costo total unitario',
  categoria: 'Categoría',
  unidad: 'Unidad de venta',
} as const;

export interface PlantillaIM {
  documento_id: string;
  hoja: string;
  fila_encabezado: number;
  encabezados: { col: number; letra: string; texto: string }[];
  columnas: Partial<Record<keyof typeof CAMPOS_PLANTILLA, number>>;
  verificada_en: string | null;
}

export function leerPlantilla(db: DB): PlantillaIM | null {
  const v = leerAjuste(db, 'im_plantilla');
  return v ? (JSON.parse(v) as PlantillaIM) : null;
}

export function registrarPlantilla(db: DB, documentoId: string, hojas: Hoja[]): PlantillaIM {
  const h = hojas[0];
  if (!h) throw new ErrorUsuario('La plantilla no contiene hojas.');
  const fe = h.filas.findIndex((f) => f.filter((c) => typeof c?.v === 'string').length >= 2) + 1;
  if (fe <= 0) throw new ErrorUsuario('No se encontró una fila de encabezados en la plantilla.');
  const encabezados = h.filas[fe - 1].map((c, i) => ({ col: i, letra: letraColumna(i), texto: texto(c) })).filter((e) => e.texto);
  const sugerir = (re: RegExp) => encabezados.find((e) => re.test(e.texto))?.col;
  const columnas: PlantillaIM['columnas'] = {
    codigo: sugerir(/c[oó]d|sku|item\s*code|product\s*code/i),
    nombre: sugerir(/^(nombre|name|product\s*name|item\s*name)/i),
    descripcion: sugerir(/descrip/i),
    precio_venta: sugerir(/(precio|price|rate)(?!.*(compra|purchase|cost))/i),
    costo: sugerir(/(costo|cost|purchase)/i),
    categoria: sugerir(/categor/i),
    unidad: sugerir(/(unidad|unit)/i),
  };
  for (const k of Object.keys(columnas) as (keyof typeof columnas)[]) if (columnas[k] === undefined) delete columnas[k];
  const p: PlantillaIM = { documento_id: documentoId, hoja: h.nombre, fila_encabezado: fe, encabezados, columnas, verificada_en: null };
  guardarAjuste(db, 'im_plantilla', JSON.stringify(p));
  return p;
}

export function guardarMapeoPlantilla(db: DB, columnas: PlantillaIM['columnas']) {
  const p = leerPlantilla(db);
  if (!p) throw new ErrorUsuario('Primero cargue la plantilla oficial descargada desde Invoice Manager.');
  if (columnas.codigo === undefined || columnas.nombre === undefined) throw new ErrorUsuario('Indique al menos las columnas de código y nombre.');
  const validas = new Set(p.encabezados.map((e) => e.col));
  for (const v of Object.values(columnas)) if (v !== undefined && !validas.has(v)) throw new ErrorUsuario('Columna fuera de la plantilla.');
  p.columnas = columnas;
  p.verificada_en = ahora();
  guardarAjuste(db, 'im_plantilla', JSON.stringify(p));
  return p;
}

/**
 * Genera el archivo de carga masiva sobre la plantilla oficial (copia; la plantilla no se modifica).
 * Solo incluye productos con precio vigente aprobado. Registra un paso manual pendiente.
 */
export async function exportarProductos(db: DB, almacen: AlmacenDocumentos, codigos: string[] | null, usuarioId: number | null) {
  const p = leerPlantilla(db);
  if (!p || !p.verificada_en) throw new ErrorUsuario('Cargue y verifique la plantilla oficial de Invoice Manager antes de exportar.');
  const doc = almacen.obtener(p.documento_id);
  if (!doc) throw new ErrorUsuario('No se encuentra el archivo de la plantilla.');
  const productos = (codigos?.length
    ? db.prepare(`SELECT * FROM productos WHERE codigo IN (${codigos.map(() => '?').join(',')})`).all(...codigos)
    : db.prepare(`SELECT * FROM productos WHERE estado='aprobado' AND tipo IN ('venta','empaque') ORDER BY codigo`).all()) as Producto[];
  const filas: { producto: Producto; precio: number; costo: number | null }[] = [];
  const omitidos: { codigo: string; motivo: string }[] = [];
  for (const pr of productos) {
    const sel = precioVigente(db, pr.codigo);
    if (sel.estado !== 'vigente') {
      omitidos.push({ codigo: pr.codigo, motivo: sel.estado === 'pendiente_revision' ? sel.motivo : 'Sin compras confirmadas' });
      continue;
    }
    filas.push({ producto: pr, precio: sel.precio_cent, costo: costoVigente(db, pr.codigo) });
  }
  if (!filas.length) throw new ErrorUsuario('No hay productos con precio vigente aprobado para exportar.', 422, { omitidos });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(almacen.leer(doc) as unknown as ArrayBuffer);
  const ws = wb.getWorksheet(p.hoja);
  if (!ws) throw new ErrorUsuario('La hoja de la plantilla ya no existe.');
  // Limpia filas de ejemplo bajo el encabezado y escribe los productos.
  if (ws.rowCount > p.fila_encabezado) ws.spliceRows(p.fila_encabezado + 1, ws.rowCount - p.fila_encabezado);
  filas.forEach((f, i) => {
    const row = ws.getRow(p.fila_encabezado + 1 + i);
    const set = (campo: keyof typeof CAMPOS_PLANTILLA, v: string | number | null) => {
      const c = p.columnas[campo];
      if (c !== undefined && v !== null) row.getCell(c + 1).value = v;
    };
    set('codigo', f.producto.codigo);
    set('nombre', f.producto.nombre ?? f.producto.codigo);
    set('descripcion', f.producto.descripcion_web);
    set('precio_venta', Number(centavosAPesos(f.precio)));
    set('costo', f.costo != null ? Number(centavosAPesos(f.costo)) : null);
    set('categoria', f.producto.categoria);
    set('unidad', f.producto.unidad_venta);
    row.commit();
  });
  const salida = Buffer.from(await wb.xlsx.writeBuffer());
  const nombre = `Invoice Manager - carga de productos ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.xlsx`;
  const docSalida = almacen.guardar(salida, nombre, 'exportacion', ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], usuarioId);
  const op = registrarOperacion(db, {
    clave: `invoice_manager:cargar_productos:${docSalida.sha256}`,
    sistema: 'invoice_manager',
    tipo: 'cargar_productos',
    entidad: 'documento',
    entidad_id: docSalida.id,
    estado: 'pendiente_manual',
    payload: { codigos: filas.map((f) => f.producto.codigo) },
    vista_previa: { productos: filas.map((f) => ({ codigo: f.producto.codigo, nombre: f.producto.nombre, precio_cent: f.precio, costo_cent: f.costo })), omitidos, documento: docSalida.id, nombre },
  });
  auditar(db, usuarioId, 'invoice_manager.exportar', 'documento', docSalida.id, { productos: filas.length, omitidos: omitidos.length });
  return { documento: docSalida.id, nombre, productos: filas.length, omitidos, operacion: op.id };
}

/**
 * Diferencias entre las existencias de una importación (vista previa) y la última aplicada, por código.
 * Solo informa: no cambia nada. Los productos, fotos, descripciones, precios y publicación nunca se tocan al importar existencias.
 */
export function diferenciasExistencias(db: DB, importacionId: number) {
  const anterior = db
    .prepare(`SELECT id, fecha_corte, aplicada_en, archivo_nombre FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' AND id <> ? ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
    .get(importacionId) as { id: number; fecha_corte: string; aplicada_en: string | null; archivo_nombre: string } | undefined;
  const antes = new Map<string, number>();
  if (anterior) for (const r of db.prepare('SELECT producto_codigo, cantidad FROM existencias WHERE importacion_id = ?').all(anterior.id) as { producto_codigo: string; cantidad: string }[]) antes.set(r.producto_codigo, Number(r.cantidad) || 0);
  const nuevas = new Map<string, { cantidad: number; nombre: string | null }>();
  for (const f of db.prepare(`SELECT datos_json FROM filas_importadas WHERE importacion_id = ? AND clasificacion = 'existencia'`).all(importacionId) as { datos_json: string }[]) {
    const d = JSON.parse(f.datos_json) as { codigo: string; nombre?: string | null; cantidad: string | number };
    nuevas.set(d.codigo, { cantidad: Number(d.cantidad) || 0, nombre: d.nombre ?? null });
  }
  const nombreDe = db.prepare('SELECT nombre FROM productos WHERE codigo = ?');
  type Fila = { codigo: string; nombre: string | null; antes: number | null; despues: number | null; conocido: boolean };
  const filas: Fila[] = [];
  let sinCambio = 0;
  for (const [codigo, n] of nuevas) {
    const a = antes.has(codigo) ? antes.get(codigo)! : null;
    const p = nombreDe.get(codigo) as { nombre: string | null } | undefined;
    if (a === n.cantidad && p) {
      sinCambio++;
      continue;
    }
    filas.push({ codigo, nombre: p?.nombre ?? n.nombre, antes: a, despues: n.cantidad, conocido: !!p });
  }
  for (const [codigo, a] of antes) {
    if (nuevas.has(codigo)) continue;
    const p = nombreDe.get(codigo) as { nombre: string | null } | undefined;
    filas.push({ codigo, nombre: p?.nombre ?? null, antes: a, despues: null, conocido: !!p });
  }
  filas.sort((x, y) => x.codigo.localeCompare(y.codigo, 'es', { numeric: true }));
  return {
    anterior: anterior ?? null,
    total_codigos: nuevas.size,
    sin_cambio: sinCambio,
    cambian: filas.filter((f) => f.conocido && f.antes !== null && f.despues !== null).length,
    nuevos_en_archivo: filas.filter((f) => f.antes === null).length,
    ya_no_aparecen: filas.filter((f) => f.despues === null).length,
    desconocidos: filas.filter((f) => !f.conocido && f.despues !== null).length,
    se_agotan: filas.filter((f) => (f.antes ?? 0) > 0 && (f.despues ?? 0) <= 0).length,
    se_reponen: filas.filter((f) => (f.antes ?? 0) <= 0 && (f.despues ?? 0) > 0).length,
    filas,
  };
}
