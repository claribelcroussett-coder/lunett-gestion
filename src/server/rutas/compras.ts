import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { ErrorUsuario } from '../servicios/documentos.js';
import {
  obtenerCompra, lineasDe, actualizarCabecera, guardarLineas, recalcular, confirmarCompra, aprobarPrecios,
  anularCompra, buscarDuplicados, crearCompra, reglaDeProveedor,
  usarFormulaVigente, guardarAjustesPrecio,
} from '../servicios/compras.js';
import { recibirFactura, extraerEnCompra } from '../servicios/facturas.js';
import { extraccionConfigurada } from '../servicios/extraccion.js';
import { datosPdfCompra, pdfCompra } from '../servicios/pdfCompra.js';
import { buscarCodigos, secuenciaProveedor, categoriasConocidas } from '../servicios/codigos.js';

export async function leerArchivo(req: FastifyRequest): Promise<{ buf: Buffer; nombre: string; campos: Record<string, string> }> {
  const parte = await req.file({ limits: { fileSize: 25 * 1024 * 1024 } });
  if (!parte) throw new ErrorUsuario('No se recibió ningún archivo.');
  const buf = await parte.toBuffer();
  if (parte.file.truncated) throw new ErrorUsuario('El archivo supera el máximo de 25 MB.');
  const campos: Record<string, string> = {};
  for (const [k, v] of Object.entries(parte.fields)) {
    const f = v as { type?: string; value?: unknown };
    if (f && f.type === 'field' && typeof f.value === 'string') campos[k] = f.value;
  }
  return { buf, nombre: parte.filename || 'archivo', campos };
}

const opcionalTexto = z.string().max(500).nullable().optional();
const cent = z.number().int().nullable().optional();
const decimalTxt = z.string().regex(/^-?\d+(\.\d+)?$/, 'Número con punto decimal').nullable().optional();

const EsquemaCabecera = z
  .object({
    proveedor: opcionalTexto,
    numero_factura: opcionalTexto,
    fecha_compra: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    secuencia_compra: z.number().int().positive().nullable().optional(),
    moneda: z.string().regex(/^[A-Za-z]{3}$/).optional(),
    tasa_cambio_dop: decimalTxt,
    subtotal_mercancia_cent: cent,
    descuento_general_cent: z.number().int().min(0).optional(),
    envio_total_cent: z.number().int().min(0).optional(),
    otros_cargos_cent: z.number().int().min(0).optional(),
    impuestos_factura_cent: cent,
    total_pagado_cent: cent,
    metodo_prorrateo: z.enum(['cantidad', 'valor', 'manual']).optional(),
    impuesto_tratamiento: z.enum(['incluido', 'no_aplica', 'agregar', 'pendiente']).optional(),
    impuesto_pct: decimalTxt,
    empaque_unitario_cent: z.number().int().min(0).nullable().optional(),
    tarjeta_pct: z.string().regex(/^\d+(\.\d+)?$/, 'Porcentaje con punto decimal').nullable().optional(),
    impuesto_venta_pct: z.string().regex(/^\d+(\.\d+)?$/, 'Porcentaje con punto decimal').nullable().optional(),
    referencia_invoice_manager: opcionalTexto,
    notas: z.string().max(5000).nullable().optional(),
  })
  .strict();

const EsquemaLinea = z
  .object({
    id_linea_compra: z.number().int().optional(),
    codigo_producto: z.string().max(60).nullable().optional(),
    codigo_proveedor: z.string().max(100).nullable().optional(),
    descripcion_original: z.string().max(1000).nullable().optional(),
    unidad_compra: z.string().max(40).optional(),
    cantidad_comprada: z.number().int().positive().nullable().optional(),
    costo_unitario_origen: decimalTxt,
    importe_linea_origen: decimalTxt,
    descuento_pct: decimalTxt,
    envio_manual_cent: cent,
    campos_inciertos: z.array(z.string()).nullable().optional(),
    categoria_propuesta: z.string().max(80).nullable().optional(),
    codigo_pendiente_motivo: z.string().max(200).nullable().optional(),
  })
  .strict();

/**
 * Detalle de una compra. Consultar no guarda nada: en un borrador se muestran los costos calculados al momento
 * (y se avisa si difieren de lo guardado); en una compra confirmada se muestran los valores guardados.
 */
function detalleCompra(ctx: Contexto, id: number, persistir = false) {
  const compra = obtenerCompra(ctx.db, id);
  const calculo = recalcular(ctx.db, id, persistir);
  const enBorrador = ['borrador', 'en_revision'].includes(compra.estado_compra);
  let calculoSinGuardar = false;
  return {
    compra: { ...obtenerCompra(ctx.db, id), extraccion_json: undefined },
    extraccion: compra.extraccion_json ? JSON.parse(compra.extraccion_json) : null,
    alertas_extraccion: compra.extraccion_alertas ? JSON.parse(compra.extraccion_alertas) : [],
    lineas: lineasDe(ctx.db, id).map((l, i) => {
      const r = calculo.lineas[i];
      const vista = { ...l } as typeof l & Record<string, unknown>;
      if (enBorrador && r) {
        const nuevos = {
          costo_unitario_neto_cent: r.costo_unitario_neto_cent, envio_linea_cent: r.envio_linea_cent, envio_unitario_cent: r.envio_unitario_cent,
          empaque_unitario_cent: r.empaque_unitario_cent, otros_costos_unitarios_cent: r.otros_costos_unitarios_cent, impuesto_unitario_cent: r.impuesto_unitario_cent,
          costo_unitario_total_cent: r.costo_unitario_total_cent, ajuste_redondeo_cent: r.ajuste_redondeo_cent, precio_sugerido_cent: r.precio_sugerido_cent,
        };
        for (const [k, v] of Object.entries(nuevos)) if ((vista as Record<string, unknown>)[k] !== v) calculoSinGuardar = true;
        Object.assign(vista, nuevos, { calculo_traza: JSON.stringify(r.traza) });
      }
      // Desglose del precio sugerido (fórmula de la factura); solo si coincide con el sugerido mostrado.
      const dg = r?.desglose_precio ?? null;
      const l2 = vista;
      return {
        ...l2,
        campos_inciertos: l2.campos_inciertos ? JSON.parse(l2.campos_inciertos as string) : [],
        calculo_traza: l2.calculo_traza ? JSON.parse(l2.calculo_traza as string) : [],
        desglose_precio: dg && dg.sugerido_cent === l2.precio_sugerido_cent ? dg : null,
      };
    }),
    calculo_sin_guardar: calculoSinGuardar && !persistir,
    calculo: { ...calculo, lineas: undefined },
    duplicados: buscarDuplicados(ctx.db, compra),
    regla_proveedor: reglaDeProveedor(ctx.db, compra.proveedor),
    lectura_automatica: extraccionConfigurada(ctx.config),
  };
}

export function registrarRutasCompras(app: FastifyInstance, ctx: Contexto) {
  app.get('/api/compras', async (req) => {
    const q = z.object({ estado: z.string().optional(), buscar: z.string().optional() }).parse(req.query);
    const cond: string[] = [];
    const vals: unknown[] = [];
    if (q.estado) {
      cond.push('c.estado_compra = ?');
      vals.push(q.estado);
    }
    if (q.buscar) {
      cond.push('(c.proveedor LIKE ? OR c.numero_factura LIKE ? OR EXISTS (SELECT 1 FROM lineas_compra x WHERE x.id_compra=c.id_compra AND (x.codigo_producto LIKE ? OR x.codigo_proveedor LIKE ? OR x.descripcion_original LIKE ?)))');
      const b = `%${q.buscar}%`;
      vals.push(b, b, b, b, b);
    }
    return ctx.db
      .prepare(
        `SELECT c.id_compra, c.proveedor, c.numero_factura, c.fecha_compra, c.secuencia_compra, c.moneda, c.total_pagado_cent, c.estado_compra, c.origen,
          c.extraccion_estado, c.creado_en, c.referencia_invoice_manager,
          (SELECT count(*) FROM lineas_compra l WHERE l.id_compra=c.id_compra) AS lineas,
          (SELECT coalesce(sum(cantidad_comprada),0) FROM lineas_compra l WHERE l.id_compra=c.id_compra) AS unidades,
          (SELECT count(*) FROM lineas_compra l WHERE l.id_compra=c.id_compra AND l.codigo_producto IS NULL) AS sin_codigo,
          (SELECT count(*) FROM lineas_compra l WHERE l.id_compra=c.id_compra AND l.precio_estado='pendiente') AS sin_precio
         FROM compras c ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
         ORDER BY CASE c.estado_compra WHEN 'en_revision' THEN 0 WHEN 'borrador' THEN 1 ELSE 2 END, coalesce(c.fecha_compra, c.creado_en) DESC, c.id_compra DESC LIMIT 500`,
      )
      .all(...vals);
  });

  /** Subida de factura (PDF/JPG/PNG o foto desde el celular), con copia reducida opcional para la lectura. */
  app.post('/api/compras/factura', async (req) => {
    let original: { buf: Buffer; nombre: string } | null = null;
    let lectura: Buffer | null = null;
    for await (const parte of req.parts({ limits: { fileSize: 25 * 1024 * 1024, files: 2 } })) {
      if (parte.type !== 'file') continue;
      const buf = await parte.toBuffer();
      if (parte.file.truncated) throw new ErrorUsuario('El archivo supera el máximo de 25 MB.');
      if (parte.fieldname === 'lectura') lectura = buf;
      else if (!original) original = { buf, nombre: parte.filename || 'factura' };
    }
    if (!original) throw new ErrorUsuario('No se recibió ningún archivo.');
    return recibirFactura(ctx.db, ctx.almacen, ctx.extractor, original.buf, original.nombre, usuarioId(req), lectura);
  });

  /** Compra manual sin documento. */
  app.post('/api/compras', async (req) => {
    const datos = EsquemaCabecera.parse(req.body ?? {});
    const id = crearCompra(ctx.db, { origen: 'manual', extraccion_estado: 'manual', proveedor: datos.proveedor ?? null }, usuarioId(req));
    const { proveedor: _p, ...resto } = datos;
    if (Object.keys(resto).length) actualizarCabecera(ctx.db, id, resto, usuarioId(req));
    return { id_compra: id };
  });

  app.get('/api/compras/:id', async (req) => detalleCompra(ctx, Number((req.params as { id: string }).id)));

  app.patch('/api/compras/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    actualizarCabecera(ctx.db, id, EsquemaCabecera.parse(req.body), usuarioId(req));
    return detalleCompra(ctx, id, true);
  });

  app.put('/api/compras/:id/lineas', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const { lineas } = z.object({ lineas: z.array(EsquemaLinea).max(500) }).parse(req.body);
    guardarLineas(ctx.db, id, lineas, usuarioId(req));
    return detalleCompra(ctx, id, true);
  });

  /**
   * PDF interno de la compra para probar la lectura en Invoice Manager («Purchase Auto-Entry»).
   * Solo lee: no guarda cálculos, no cambia estados, no registra operaciones ni llama servicios externos.
   */
  app.get('/api/compras/:id/pdf-interno', async (req, rep) => {
    const id = Number((req.params as { id: string }).id);
    const buf = await pdfCompra(datosPdfCompra(ctx.db, id));
    rep
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="Lunett - documento interno de compra ${id}.pdf"`)
      .header('Cache-Control', 'no-store');
    return rep.send(buf);
  });

  app.post('/api/compras/:id/extraer', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const c = obtenerCompra(ctx.db, id);
    if (!c.documento_original) throw new ErrorUsuario('Esta compra no tiene documento original.');
    if (!['borrador', 'en_revision'].includes(c.estado_compra)) throw new ErrorUsuario('Solo se puede leer de nuevo una compra en revisión.', 409);
    const lecturaId = (ctx.db.prepare('SELECT documento_lectura FROM compras WHERE id_compra = ?').get(id) as { documento_lectura: string | null }).documento_lectura;
    const doc = ctx.almacen.obtener(lecturaId ?? c.documento_original)!;
    const r = await extraerEnCompra(ctx.db, ctx.extractor, id, ctx.almacen.leer(doc), doc.mime, usuarioId(req));
    return { ...detalleCompra(ctx, id, true), mensaje: r.mensaje };
  });

  /** Guarda el cálculo actual de un borrador, solo cuando la propietaria lo pide. */
  app.post('/api/compras/:id/recalcular', async (req) => {
    const id = Number((req.params as { id: string }).id);
    return detalleCompra(ctx, id, true);
  });

  /** Aplica la fórmula vigente a un borrador anterior, solo a pedido de la propietaria. */
  app.post('/api/compras/:id/formula-vigente', async (req) => {
    const id = Number((req.params as { id: string }).id);
    usarFormulaVigente(ctx.db, id, usuarioId(req));
    return { ...detalleCompra(ctx, id), mensaje: 'Esta compra usa ahora la fórmula vigente. Los precios finales no cambiaron.' };
  });

  app.post('/api/compras/:id/confirmar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const op = z.object({ aceptarDiferencia: z.boolean().optional(), aceptarDuplicado: z.boolean().optional() }).parse(req.body ?? {});
    const r = confirmarCompra(ctx.db, id, op, usuarioId(req));
    return { ...detalleCompra(ctx, id), ya_confirmada: r.ya_confirmada };
  });

  /** Guarda sugeridos ajustados y precios finales propuestos, sin aprobarlos ni recalcular costos. */
  app.post('/api/compras/:id/ajustes-precio', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const precio = z.number().int().positive().nullable().optional();
    const { ajustes } = z
      .object({ ajustes: z.array(z.object({ id_linea_compra: z.number().int(), precio_sugerido_ajustado_cent: precio, precio_final_propuesto_cent: precio }).strict()).max(500) })
      .strict()
      .parse(req.body);
    const cambios = guardarAjustesPrecio(ctx.db, id, ajustes, usuarioId(req));
    return { ...detalleCompra(ctx, id), cambios };
  });

  app.post('/api/compras/:id/precios', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const { precios } = z
      .object({ precios: z.array(z.object({ id_linea_compra: z.number().int(), precio_venta_final_cent: z.number().int().positive().nullable() })) })
      .parse(req.body);
    const cambios = aprobarPrecios(ctx.db, id, precios, usuarioId(req));
    return { ...detalleCompra(ctx, id), cambios };
  });

  app.post('/api/compras/:id/anular', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const { motivo } = z.object({ motivo: z.string().min(3).max(500) }).parse(req.body);
    anularCompra(ctx.db, id, motivo, usuarioId(req));
    return detalleCompra(ctx, id);
  });

  // ----- Proveedores y reglas -----
  // ----- Asignación de códigos Lunett (solo consulta: no asigna ni modifica productos) -----
  app.get('/api/codigos/buscar', async (req) => {
    const opcCent = z.preprocess((v) => (v === '' || v === undefined ? undefined : Number(v)), z.number().int().optional());
    const q = z
      .object({
        texto: z.string().max(100).optional(),
        proveedor: z.string().max(200).optional(),
        solo_proveedor: z.enum(['0', '1']).optional(),
        categoria: z.string().max(80).optional(),
        solo_categoria: z.enum(['0', '1']).optional(),
        costo_total_cent: opcCent,
        costo_neto_cent: opcCent,
        precio_cent: opcCent,
      })
      .parse(req.query);
    return buscarCodigos(ctx.db, { ...q, solo_proveedor: q.solo_proveedor === '1', solo_categoria: q.solo_categoria === '1' });
  });

  app.get('/api/codigos/secuencia', async (req) => {
    const q = z.object({ proveedor: z.string().max(200), reservados: z.string().max(2000).optional() }).parse(req.query);
    return secuenciaProveedor(ctx.db, q.proveedor, (q.reservados ?? '').split(',').map((x) => x.trim()).filter(Boolean));
  });

  app.get('/api/codigos/categorias', async () => categoriasConocidas(ctx.db));

  app.get('/api/proveedores', async () =>
    ctx.db.prepare('SELECT p.*, r.descuento_pct, r.tasa_cambio_dop, r.metodo_envio, r.empaque_unitario_cent, r.otros_unitarios_cent, r.impuesto_tratamiento, r.impuesto_pct, r.comision_tarjeta_pct, r.multiplicador, r.redondeo, r.modelo_precio, r.base_precio, r.regalo_precio_cent, r.itbis_venta, r.itbis_venta_pct FROM proveedores p LEFT JOIN reglas_proveedor r ON r.proveedor_id = p.id ORDER BY p.nombre').all(),
  );

  app.put('/api/proveedores/:id/reglas', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const r = z
      .object({
        descuento_pct: decimalTxt,
        tasa_cambio_dop: decimalTxt,
        metodo_envio: z.enum(['cantidad', 'valor', 'manual']).nullable().optional(),
        empaque_unitario_cent: cent,
        otros_unitarios_cent: cent,
        impuesto_tratamiento: z.enum(['incluido', 'no_aplica', 'agregar', 'pendiente']).nullable().optional(),
        impuesto_pct: decimalTxt,
        comision_tarjeta_pct: decimalTxt,
        multiplicador: decimalTxt,
        redondeo: z.enum(['ninguno', 'arriba_1', 'arriba_5', 'arriba_10', 'arriba_50', 'arriba_100']).optional(),
        modelo_precio: z.enum(['multiplicador', 'excel_local', 'excel_importacion']).nullable().optional(),
        base_precio: z.enum(['costo_factura', 'costo_neto', 'costo_total']).nullable().optional(),
        regalo_precio_cent: cent,
        itbis_venta: z.enum(['pendiente', 'sumar', 'no_sumar']).nullable().optional(),
        itbis_venta_pct: decimalTxt,
        moneda_defecto: z.string().regex(/^[A-Za-z]{3}$/).optional(),
      })
      .strict()
      .parse(req.body);
    if (!ctx.db.prepare('SELECT 1 FROM proveedores WHERE id = ?').get(id)) throw new ErrorUsuario('El proveedor no existe.', 404);
    const { moneda_defecto, ...regla } = r;
    if (moneda_defecto) ctx.db.prepare('UPDATE proveedores SET moneda_defecto = ? WHERE id = ?').run(moneda_defecto.toUpperCase(), id);
    ctx.db
      .prepare(
        `INSERT INTO reglas_proveedor (proveedor_id, descuento_pct, tasa_cambio_dop, metodo_envio, empaque_unitario_cent, otros_unitarios_cent, impuesto_tratamiento, impuesto_pct, comision_tarjeta_pct, multiplicador, redondeo, modelo_precio, base_precio, regalo_precio_cent, itbis_venta, itbis_venta_pct, actualizado_en)
         VALUES (@id, @descuento_pct, @tasa_cambio_dop, @metodo_envio, @empaque_unitario_cent, @otros_unitarios_cent, @impuesto_tratamiento, @impuesto_pct, @comision_tarjeta_pct, @multiplicador, @redondeo, @modelo_precio, @base_precio, @regalo_precio_cent, @itbis_venta, @itbis_venta_pct, @ahora)
         ON CONFLICT(proveedor_id) DO UPDATE SET descuento_pct=@descuento_pct, tasa_cambio_dop=@tasa_cambio_dop, metodo_envio=@metodo_envio, empaque_unitario_cent=@empaque_unitario_cent,
         otros_unitarios_cent=@otros_unitarios_cent, impuesto_tratamiento=@impuesto_tratamiento, impuesto_pct=@impuesto_pct, comision_tarjeta_pct=@comision_tarjeta_pct, multiplicador=@multiplicador, redondeo=@redondeo,
         modelo_precio=@modelo_precio, base_precio=@base_precio, regalo_precio_cent=@regalo_precio_cent, itbis_venta=@itbis_venta, itbis_venta_pct=@itbis_venta_pct, actualizado_en=@ahora`,
      )
      .run({
        id,
        descuento_pct: regla.descuento_pct ?? null,
        tasa_cambio_dop: regla.tasa_cambio_dop ?? null,
        metodo_envio: regla.metodo_envio ?? null,
        empaque_unitario_cent: regla.empaque_unitario_cent ?? null,
        otros_unitarios_cent: regla.otros_unitarios_cent ?? null,
        impuesto_tratamiento: regla.impuesto_tratamiento ?? null,
        impuesto_pct: regla.impuesto_pct ?? null,
        comision_tarjeta_pct: regla.comision_tarjeta_pct ?? null,
        multiplicador: regla.multiplicador ?? null,
        redondeo: regla.redondeo ?? 'ninguno',
        modelo_precio: regla.modelo_precio ?? null,
        base_precio: regla.base_precio ?? null,
        regalo_precio_cent: regla.regalo_precio_cent ?? null,
        itbis_venta: regla.itbis_venta ?? null,
        itbis_venta_pct: regla.itbis_venta_pct ?? null,
        ahora: new Date().toISOString(),
      });
    return { ok: true };
  });

  app.post('/api/proveedores', async (req) => {
    const { nombre } = z.object({ nombre: z.string().min(1).max(200) }).parse(req.body);
    ctx.db.prepare('INSERT INTO proveedores (nombre) VALUES (?) ON CONFLICT(nombre) DO NOTHING').run(nombre.trim());
    return ctx.db.prepare('SELECT * FROM proveedores WHERE nombre = ? COLLATE NOCASE').get(nombre.trim());
  });
}
