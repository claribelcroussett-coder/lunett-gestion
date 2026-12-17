import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { leerArchivo } from './compras.js';
import { auditar, guardarAjuste, leerAjuste, DB } from '../db.js';
import { ErrorUsuario, TIPOS_HOJA, AlmacenDocumentos } from '../servicios/documentos.js';
import { leerTabla } from '../servicios/tablas.js';
import { analizarLibro, clasificarFilas, resumenVistaPrevia, aplicarImportacion, CAMPOS, Mapeo } from '../servicios/excel.js';
import { diferenciasExistencias, clasificarIM, aplicarIM, CAMPOS_IM, CAMPOS_PLANTILLA, leerPlantilla, registrarPlantilla, guardarMapeoPlantilla, exportarProductos, MapeoIM } from '../servicios/invoiceManager.js';
import { registrarOperacion } from '../servicios/sync.js';

type TipoImp = 'excel_inventario' | 'im_existencias' | 'im_ventas';

/** Crea una importación en vista previa a partir de un archivo. El original nunca se modifica. */
export async function crearImportacion(db: DB, almacen: AlmacenDocumentos, tipo: TipoImp, buf: Buffer, nombre: string, usuario: number | null, origen: { origen?: 'subida' | 'onedrive'; ref?: string; version?: string } = {}) {
  const doc = almacen.guardar(buf, nombre, 'excel', TIPOS_HOJA, usuario);
  const hojas = await leerTabla(buf, doc.mime);
  const analisis = analizarLibro(hojas);
  const previas = db
    .prepare(`SELECT id, estado, aplicada_en, creado_en FROM importaciones WHERE sha256 = ? AND tipo = ? ORDER BY id DESC`)
    .all(doc.sha256, tipo) as { id: number; estado: string; aplicada_en: string | null }[];
  const r = db
    .prepare('INSERT INTO importaciones (tipo, archivo_nombre, sha256, documento_id, origen, origen_ref, origen_version, analisis_json) VALUES (?,?,?,?,?,?,?,?)')
    .run(tipo, doc.nombre_original, doc.sha256, doc.id, origen.origen ?? 'subida', origen.ref ?? null, origen.version ?? null, JSON.stringify(analisis));
  const id = Number(r.lastInsertRowid);
  auditar(db, usuario, 'importacion.crear', 'importacion', id, { tipo, archivo: doc.nombre_original });
  return { id, previas };
}

function obtenerImp(ctx: Contexto, id: number) {
  const imp = ctx.db.prepare('SELECT * FROM importaciones WHERE id = ?').get(id) as
    | { id: number; tipo: TipoImp; documento_id: string; estado: string; archivo_nombre: string; mapeo_json: string | null; analisis_json: string; resumen_json: string | null; fecha_corte: string | null; sha256: string; creado_en: string; aplicada_en: string | null; origen: string }
    | undefined;
  if (!imp) throw new ErrorUsuario('La importación no existe.', 404);
  return imp;
}

function detalle(ctx: Contexto, id: number, q: { clasificacion?: string; conflictos?: boolean; pagina?: number } = {}) {
  const imp = obtenerImp(ctx, id);
  const cond = ['importacion_id = ?'];
  const vals: unknown[] = [id];
  if (q.clasificacion) {
    cond.push('clasificacion = ?');
    vals.push(q.clasificacion);
  }
  if (q.conflictos) cond.push(`conflictos_json IS NOT NULL AND conflictos_json <> '[]'`);
  const total = (ctx.db.prepare(`SELECT count(*) n FROM filas_importadas WHERE ${cond.join(' AND ')}`).get(...vals) as { n: number }).n;
  const pagina = q.pagina ?? 0;
  const filas = (ctx.db.prepare(`SELECT * FROM filas_importadas WHERE ${cond.join(' AND ')} ORDER BY hoja, fila LIMIT 200 OFFSET ?`).all(...vals, pagina * 200) as {
    datos_json: string; celdas_json: string | null; conflictos_json: string | null;
  }[]).map((f) => ({ ...f, datos: JSON.parse(f.datos_json), celdas: f.celdas_json ? JSON.parse(f.celdas_json) : null, conflictos: f.conflictos_json ? JSON.parse(f.conflictos_json) : [], datos_json: undefined, celdas_json: undefined, conflictos_json: undefined }));
  return {
    importacion: { ...imp, analisis_json: undefined, mapeo_json: undefined, resumen_json: undefined },
    analisis: JSON.parse(imp.analisis_json),
    mapeo: imp.mapeo_json ? JSON.parse(imp.mapeo_json) : null,
    resumen: imp.resumen_json ? JSON.parse(imp.resumen_json) : null,
    filas,
    total_filas: total,
    campos: imp.tipo === 'excel_inventario' ? CAMPOS : imp.tipo === 'im_existencias' ? CAMPOS_IM.existencias : CAMPOS_IM.ventas,
    mapeo_recordado: imp.tipo === 'excel_inventario' ? JSON.parse(leerAjuste(ctx.db, 'mapeo_excel') ?? '{}') : JSON.parse(leerAjuste(ctx.db, `mapeo_${imp.tipo}`) ?? 'null'),
    // Existencias de Invoice Manager: qué cambia respecto de la última importación aplicada, antes de confirmar.
    diferencias: imp.tipo === 'im_existencias' && imp.estado === 'vista_previa' && imp.mapeo_json ? diferenciasExistencias(ctx.db, id) : null,
  };
}

const EsquemaMapeoExcel = z.record(
  z.string(),
  z.object({
    tipo: z.enum(['compras', 'productos', 'ventas', 'gastos', 'componentes', 'ignorar']),
    fila_encabezado: z.number().int().min(1),
    proveedor: z.string().max(200).nullable().optional(),
    moneda: z.enum(['DOP', 'COP', 'USD']).nullable().optional(),
    fechas_dudosas: z.enum(['pendiente', 'aceptar_sugeridas']).nullable().optional(),
    fechas_invertidas: z.enum(['leer_dma', 'pendiente']).nullable().optional(),
    columnas: z.partialRecord(z.enum(Object.keys(CAMPOS) as [keyof typeof CAMPOS, ...(keyof typeof CAMPOS)[]]), z.number().int().min(0)),
  }),
);

export function registrarRutasImportacion(app: FastifyInstance, ctx: Contexto) {
  app.get('/api/importaciones', async () =>
    ctx.db.prepare('SELECT id, tipo, archivo_nombre, sha256, origen, estado, fecha_corte, resumen_json, creado_en, aplicada_en FROM importaciones ORDER BY id DESC LIMIT 200').all(),
  );

  app.post('/api/importaciones/:tipo', async (req) => {
    const tipo = z.enum(['excel_inventario', 'im_existencias', 'im_ventas']).parse((req.params as { tipo: string }).tipo);
    const { buf, nombre } = await leerArchivo(req);
    const r = await crearImportacion(ctx.db, ctx.almacen, tipo, buf, nombre, usuarioId(req));
    return { ...detalle(ctx, r.id), importaciones_previas_mismo_archivo: r.previas };
  });

  app.get('/api/importaciones/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const q = z.object({ clasificacion: z.string().optional(), conflictos: z.coerce.boolean().optional(), pagina: z.coerce.number().int().min(0).optional() }).parse(req.query);
    return detalle(ctx, id, q);
  });

  /** Guarda el mapeo de columnas y genera la vista previa (clasificación de filas y conflictos). */
  app.put('/api/importaciones/:id/mapeo', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const imp = obtenerImp(ctx, id);
    if (imp.estado !== 'vista_previa') throw new ErrorUsuario('Esta importación ya no admite cambios.', 409);
    const doc = ctx.almacen.obtener(imp.documento_id)!;
    const hojas = await leerTabla(ctx.almacen.leer(doc), doc.mime);
    let filas: { hoja: string; fila: number; clasificacion: string; motivo: string | null; datos: unknown; celdas?: unknown; conflictos: string[] }[];
    let resumen: unknown;
    let fechaCorte: string | null = null;
    let mapeoGuardado: unknown;
    if (imp.tipo === 'excel_inventario') {
      const mapeo = EsquemaMapeoExcel.parse((req.body as { mapeo: unknown }).mapeo) as Mapeo;
      filas = clasificarFilas(hojas, mapeo);
      resumen = resumenVistaPrevia(filas as ReturnType<typeof clasificarFilas>);
      mapeoGuardado = mapeo;
      const recordado = JSON.parse(leerAjuste(ctx.db, 'mapeo_excel') ?? '{}');
      guardarAjuste(ctx.db, 'mapeo_excel', JSON.stringify({ ...recordado, ...mapeo }));
    } else {
      const b = z
        .object({
          mapeo: z.object({ hoja: z.string(), fila_encabezado: z.number().int().min(1), columnas: z.record(z.string(), z.number().int().min(0)) }),
          fecha_corte: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/).optional(),
        })
        .parse(req.body);
      if (imp.tipo === 'im_existencias' && !b.fecha_corte) throw new ErrorUsuario('Indique la fecha (y hora) de corte de las existencias exportadas.');
      if (b.mapeo.columnas.codigo === undefined) throw new ErrorUsuario('Indique la columna del código del producto.');
      const f = clasificarIM(imp.tipo, hojas, b.mapeo as MapeoIM);
      filas = f;
      resumen = {
        filas: f.length,
        existencias: f.filter((x) => x.clasificacion === 'existencia').length,
        ventas: f.filter((x) => x.clasificacion === 'venta').length,
        excluidas: f.filter((x) => x.clasificacion === 'excluida').length,
        con_conflictos: f.filter((x) => x.conflictos.length).length,
      };
      fechaCorte = b.fecha_corte ?? null;
      mapeoGuardado = b.mapeo;
      guardarAjuste(ctx.db, `mapeo_${imp.tipo}`, JSON.stringify(b.mapeo));
    }
    ctx.db.transaction(() => {
      ctx.db.prepare('DELETE FROM filas_importadas WHERE importacion_id = ?').run(id);
      const ins = ctx.db.prepare('INSERT INTO filas_importadas (importacion_id, archivo, hoja, fila, clasificacion, motivo, datos_json, celdas_json, conflictos_json) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const f of filas) ins.run(id, imp.archivo_nombre, f.hoja, f.fila, f.clasificacion, f.motivo, JSON.stringify(f.datos), f.celdas ? JSON.stringify(f.celdas) : null, JSON.stringify(f.conflictos));
      ctx.db.prepare('UPDATE importaciones SET mapeo_json = ?, fecha_corte = ?, resumen_json = NULL WHERE id = ?').run(JSON.stringify(mapeoGuardado), fechaCorte, id);
    })();
    return { ...detalle(ctx, id), vista_previa: resumen };
  });

  app.post('/api/importaciones/:id/aplicar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const imp = obtenerImp(ctx, id);
    if (!imp.mapeo_json) throw new ErrorUsuario('Revise el mapeo de columnas y la vista previa antes de aplicar.');
    const resumen = imp.tipo === 'excel_inventario' ? aplicarImportacion(ctx.db, id, usuarioId(req)) : aplicarIM(ctx.db, id, usuarioId(req));
    return { ...detalle(ctx, id), resumen };
  });

  app.post('/api/importaciones/:id/descartar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const r = ctx.db.prepare(`UPDATE importaciones SET estado='descartada' WHERE id=? AND estado='vista_previa'`).run(id);
    if (!r.changes) throw new ErrorUsuario('Solo se pueden descartar importaciones en vista previa.', 409);
    return { ok: true };
  });

  // ----- Inventario y ventas (Invoice Manager es la fuente) -----
  app.get('/api/inventario', async () => {
    const ultima = ctx.db
      .prepare(`SELECT id, fecha_corte, archivo_nombre, aplicada_en FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
      .get() as { id: number } | undefined;
    const existencias = ultima
      ? ctx.db.prepare(`SELECT e.producto_codigo, e.nombre_im, e.cantidad, p.nombre, p.tipo FROM existencias e LEFT JOIN productos p ON p.codigo = e.producto_codigo WHERE e.importacion_id = ? ORDER BY e.producto_codigo`).all(ultima.id)
      : [];
    const ventas = ctx.db.prepare(`SELECT * FROM ventas ORDER BY fecha DESC, id DESC LIMIT 500`).all();
    const resumenVentas = ctx.db
      .prepare(`SELECT producto_codigo, sum(CAST(cantidad AS REAL)) AS unidades, sum(total_cent) AS total_cent, max(fecha) AS ultima FROM ventas WHERE sistema_origen='invoice_manager' GROUP BY producto_codigo ORDER BY unidades DESC LIMIT 100`)
      .all();
    return { corte: ultima ?? null, existencias, ventas, resumen_ventas: resumenVentas };
  });

  app.get('/api/invoice-manager/plantilla', async () => ({ plantilla: leerPlantilla(ctx.db), campos: CAMPOS_PLANTILLA }));

  app.post('/api/invoice-manager/plantilla', async (req) => {
    const { buf, nombre } = await leerArchivo(req);
    const doc = ctx.almacen.guardar(buf, nombre, 'plantilla', TIPOS_HOJA.slice(0, 1), usuarioId(req));
    const p = registrarPlantilla(ctx.db, doc.id, await leerTabla(buf, doc.mime));
    auditar(ctx.db, usuarioId(req), 'invoice_manager.plantilla', 'documento', doc.id);
    return { plantilla: p, campos: CAMPOS_PLANTILLA };
  });

  app.put('/api/invoice-manager/plantilla/mapeo', async (req) => {
    const { columnas } = z.object({ columnas: z.record(z.string(), z.number().int().min(0)) }).parse(req.body);
    return { plantilla: guardarMapeoPlantilla(ctx.db, columnas), campos: CAMPOS_PLANTILLA };
  });

  app.post('/api/invoice-manager/exportar-productos', async (req) => {
    const { codigos } = z.object({ codigos: z.array(z.string()).max(2000).nullable().optional() }).parse(req.body ?? {});
    return exportarProductos(ctx.db, ctx.almacen, codigos ?? null, usuarioId(req));
  });

  /** Exportación de precios aprobados para pasarlos al Excel oficial (archivo aparte; el original no se toca). */
  app.post('/api/excel/exportar-precios', async (req) => {
    const ops = ctx.db.prepare(`SELECT * FROM operaciones_sync WHERE sistema='excel' AND estado='pendiente_manual' ORDER BY creado_en`).all() as { id: string; vista_previa_json: string }[];
    if (!ops.length) throw new ErrorUsuario('No hay precios aprobados pendientes de anotar en el Excel.');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Precios aprobados');
    ws.addRow(['Código Lunett', 'Proveedor', 'Factura', 'Fecha compra', 'Costo unitario registrado', 'Envío por unidad', 'Empaque por unidad (referencia de precio)', 'Precio sugerido', 'Precio anterior', 'Precio final aprobado', 'Hoja / fila de origen']);
    for (const o of ops) {
      const v = JSON.parse(o.vista_previa_json);
      const linea = ctx.db
        .prepare(`SELECT l.origen_hoja, l.origen_fila FROM lineas_compra l WHERE l.codigo_producto = ? AND l.origen_hoja IS NOT NULL ORDER BY l.id_linea_compra DESC LIMIT 1`)
        .get(v.codigo) as { origen_hoja: string; origen_fila: number } | undefined;
      const pesos = (x: number | null | undefined) => (x != null ? x / 100 : null);
      ws.addRow([v.codigo, v.proveedor, v.factura, v.fecha, pesos(v.costo_unitario_cent), pesos(v.envio_unitario_cent), pesos(v.empaque_cent), pesos(v.precio_sugerido_cent), v.precio_anterior_cent != null ? v.precio_anterior_cent / 100 : null, v.precio_nuevo_cent / 100, linea ? `${linea.origen_hoja} / ${linea.origen_fila}` : 'compra nueva']);
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const doc = ctx.almacen.guardar(buf, `Precios aprobados para el Excel ${new Date().toISOString().slice(0, 10)}.xlsx`, 'exportacion', TIPOS_HOJA.slice(0, 1), usuarioId(req));
    registrarOperacion(ctx.db, { clave: `excel:exportacion:${doc.sha256}`, sistema: 'excel', tipo: 'exportacion_precios', entidad: 'documento', entidad_id: doc.id, estado: 'exitosa', vista_previa: { operaciones: ops.map((o) => o.id) } });
    return { documento: doc.id, nombre: doc.nombre_original, precios: ops.length };
  });
}
