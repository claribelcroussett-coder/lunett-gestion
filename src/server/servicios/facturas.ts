import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { aDecimal, pesosACentavos } from '../dominio/dinero.js';
import { AlmacenDocumentos, TIPOS_FACTURA } from './documentos.js';
import { crearCompra, guardarLineas, buscarDuplicados, obtenerCompra, DatosLinea, asegurarProveedor } from './compras.js';
import { sha256 } from './seguridad.js';
import type { Extractor, FacturaExtraida } from './extraccion.js';

export interface ResultadoRecepcion {
  id_compra: number;
  reutilizada: boolean;
  extraccion: 'completada' | 'pendiente_configuracion' | 'fallida' | 'manual';
  mensaje: string;
  duplicados: ReturnType<typeof buscarDuplicados>;
}

/**
 * Recibe una factura (PDF/JPG/PNG): guarda el original en almacenamiento privado, crea un borrador
 * y, si hay proveedor de lectura configurado, propone los datos extraídos.
 * Reintentar la subida del MISMO archivo no crea otra compra: devuelve la existente.
 */
export async function recibirFactura(
  db: DB,
  almacen: AlmacenDocumentos,
  extractor: Extractor,
  buf: Buffer,
  nombre: string,
  usuarioId: number | null,
  lectura: Buffer | null = null,
): Promise<ResultadoRecepcion> {
  const huella = sha256(buf);
  const previa = db
    .prepare(`SELECT id_compra FROM compras WHERE huella_archivo = ? AND estado_compra IN ('borrador','en_revision') ORDER BY id_compra LIMIT 1`)
    .get(huella) as { id_compra: number } | undefined;
  if (previa) {
    return {
      id_compra: previa.id_compra,
      reutilizada: true,
      extraccion: 'manual',
      mensaje: 'Este archivo ya estaba cargado en un borrador: se abre el existente en lugar de duplicarlo.',
      duplicados: [],
    };
  }
  const doc = almacen.guardar(buf, nombre, 'factura', TIPOS_FACTURA, usuarioId);
  const id = crearCompra(db, { origen: 'factura', documento_original: doc.id, huella_archivo: huella, extraccion_estado: 'manual' }, usuarioId);
  // Foto grande: el celular envía además una copia reducida (JPEG) solo para leerla. El original queda intacto.
  let paraLeer = { buf, mime: doc.mime };
  if (lectura && doc.mime.startsWith('image/')) {
    const dl = almacen.guardar(lectura, `lectura-${nombre}`.replace(/\.[a-z0-9]+$/i, '') + '.jpg', 'otro', ['image/jpeg'], usuarioId);
    db.prepare('UPDATE compras SET documento_lectura = ? WHERE id_compra = ?').run(dl.id, id);
    paraLeer = { buf: lectura, mime: dl.mime };
  }
  const res = await extraerEnCompra(db, extractor, id, paraLeer.buf, paraLeer.mime, usuarioId);
  const dups = buscarDuplicados(db, obtenerCompra(db, id));
  return { id_compra: id, reutilizada: false, extraccion: res.estado, mensaje: res.mensaje, duplicados: dups };
}

export async function extraerEnCompra(db: DB, extractor: Extractor, id: number, buf: Buffer, mime: string, usuarioId: number | null) {
  const r = await extractor(buf, mime);
  if (r.estado === 'pendiente_configuracion') {
    db.prepare(`UPDATE compras SET extraccion_estado='pendiente_configuracion', actualizado_en=? WHERE id_compra=?`).run(ahora(), id);
    return { estado: 'pendiente_configuracion' as const, mensaje: 'Lectura automática pendiente de configuración. Complete los datos manualmente.' };
  }
  if (r.estado === 'fallida') {
    db.prepare(`UPDATE compras SET extraccion_estado='fallida', extraccion_alertas=?, actualizado_en=? WHERE id_compra=?`).run(JSON.stringify([r.error]), ahora(), id);
    return { estado: 'fallida' as const, mensaje: `${r.error} Complete los datos manualmente.` };
  }
  aplicarExtraccion(db, id, r.datos, usuarioId);
  auditar(db, usuarioId, 'compra.extraccion', 'compra', id, { modelo: r.modelo });
  return { estado: 'completada' as const, mensaje: 'Datos leídos automáticamente. Revise cada valor antes de confirmar: los marcados en ámbar son dudosos.' };
}

const fechaValida = (f: string | null) => (f && /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f)) ? f : null);

/** Convierte lo extraído a borrador. Lo ilegible queda vacío y marcado; nada se inventa. */
export function aplicarExtraccion(db: DB, id: number, f: FacturaExtraida, usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  if (!['borrador', 'en_revision'].includes(c.estado_compra)) return;
  const alertas: string[] = [...f.observaciones];
  const inciertosCab = new Set(f.campos_inciertos);
  const fecha = fechaValida(f.fecha);
  if (f.fecha && !fecha) {
    alertas.push(`Fecha leída "${f.fecha}" no válida: queda pendiente.`);
    inciertosCab.add('fecha');
  }
  const moneda = (f.moneda ?? '').toUpperCase().match(/^[A-Z]{3}$/) ? f.moneda!.toUpperCase() : null;
  if (!moneda) {
    alertas.push('No se pudo determinar la moneda: se asume DOP hasta que la confirme.');
    inciertosCab.add('moneda');
  }
  let tratamiento: 'incluido' | 'pendiente' = 'pendiente';
  if (f.impuestos_incluidos_en_precios === 'si') {
    tratamiento = 'incluido';
    alertas.push('El documento indica impuestos incluidos en los precios: confírmelo antes de aprobar.');
  } else alertas.push('Confirme el tratamiento del impuesto (incluido, no aplica o agregar como costo).');

  const cent = (v: string | null, campo: string) => {
    if (v === null) return null;
    const c = pesosACentavos(v);
    if (c === null) {
      alertas.push(`Valor ilegible en ${campo}: "${v}".`);
      inciertosCab.add(campo);
    }
    return c;
  };

  db.prepare(
    `UPDATE compras SET proveedor=?, proveedor_id=?, numero_factura=?, fecha_compra=?, moneda=?, subtotal_mercancia_cent=?, descuento_general_cent=?,
     impuestos_factura_cent=?, envio_total_cent=?, total_pagado_cent=?, impuesto_tratamiento=?, impuesto_pct=?, extraccion_estado='completada',
     extraccion_json=?, extraccion_alertas=?, estado_compra='en_revision', actualizado_en=? WHERE id_compra=?`,
  ).run(
    f.proveedor,
    asegurarProveedor(db, f.proveedor),
    f.numero_factura,
    fecha,
    moneda ?? 'DOP',
    cent(f.subtotal, 'subtotal'),
    cent(f.descuento_general, 'descuento_general') ?? 0,
    cent(f.impuestos, 'impuestos'),
    cent(f.envio, 'envio') ?? 0,
    cent(f.total, 'total'),
    tratamiento,
    aDecimal(f.impuesto_pct)?.toString() ?? null,
    JSON.stringify({ ...f, campos_inciertos: [...inciertosCab] }),
    JSON.stringify(alertas),
    ahora(),
    id,
  );

  const lineas: DatosLinea[] = f.lineas.map((l, i) => {
    const inciertos = new Set(l.campos_inciertos.map(mapearCampo));
    const cantD = aDecimal(l.cantidad);
    let cantidad: number | null = null;
    if (cantD && cantD.isInteger() && cantD.gt(0)) cantidad = cantD.toNumber();
    else {
      inciertos.add('cantidad_comprada');
      if (l.cantidad) alertas.push(`Línea ${i + 1}: cantidad "${l.cantidad}" no es un entero positivo; queda pendiente.`);
    }
    const unit = aDecimal(l.costo_unitario);
    if (!unit) inciertos.add('costo_unitario_origen');
    return {
      codigo_producto: null, // el código Lunett nunca se deduce de la factura
      codigo_proveedor: l.referencia,
      descripcion_original: l.descripcion,
      unidad_compra: l.unidad ?? 'unidad',
      cantidad_comprada: cantidad,
      costo_unitario_origen: unit?.toString() ?? null,
      importe_linea_origen: aDecimal(l.importe_linea)?.toString() ?? null,
      descuento_pct: aDecimal(l.descuento_pct)?.toString() ?? null,
      campos_inciertos: [...inciertos],
    };
  });
  guardarLineas(db, id, lineas, usuarioId);
  db.prepare('UPDATE compras SET extraccion_alertas=? WHERE id_compra=?').run(JSON.stringify(alertas), id);
}

function mapearCampo(c: string): string {
  const m: Record<string, string> = {
    cantidad: 'cantidad_comprada',
    costo_unitario: 'costo_unitario_origen',
    referencia: 'codigo_proveedor',
    descripcion: 'descripcion_original',
    importe_linea: 'importe_linea_origen',
    descuento_pct: 'descuento_pct',
  };
  return m[c] ?? c;
}
