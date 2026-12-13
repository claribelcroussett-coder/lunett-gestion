/**
 * PDF interno de una compra, pensado para PROBAR su lectura en «Purchase Auto-Entry» de Simple Invoice Manager.
 *
 * - Es un documento interno de Lunett Studio: no es ni imita la factura original del proveedor.
 * - Solo lee: no guarda cálculos, no cambia estados ni registra operaciones, y no usa servicios externos.
 * - Separa el costo de compra (que sí suma en los totales) del precio de venta aprobado (que no suma).
 * - La compatibilidad con Invoice Manager NO está verificada hasta probar el archivo real.
 */
import PDFDocument from 'pdfkit';
import type { DB } from '../db.js';
import { obtenerCompra, lineasDe, recalcular } from './compras.js';
import { ErrorUsuario } from './documentos.js';
import { formatoRD } from '../dominio/dinero.js';
import { fechaDMA } from '../dominio/fechas.js';

export interface FilaPdfCompra {
  codigo: string | null;
  descripcion: string;
  codigo_proveedor: string | null;
  cantidad: number | null;
  unidad: string;
  costo_unitario_cent: number | null;
  importe_compra_cent: number | null;
  precio_venta_aprobado_cent: number | null;
}

export interface DatosPdfCompra {
  id_compra: number;
  estado: string;
  borrador: boolean;
  proveedor: string | null;
  numero_factura: string | null;
  fecha_compra: string | null;
  referencia_invoice_manager: string | null;
  moneda: string;
  filas: FilaPdfCompra[];
  totales: {
    unidades: number;
    suma_lineas_cent: number;
    envio_cent: number;
    impuesto_compra_aparte_cent: number;
    otros_cargos_cent: number;
    ajuste_redondeo_cent: number;
    total_compra_cent: number;
    total_pagado_factura_cent: number | null;
  };
  avisos: string[];
}

const ESTADOS_PERMITIDOS = ['borrador', 'en_revision', 'confirmada'];

/** Reúne los datos del PDF. No escribe nada en la base de datos. */
export function datosPdfCompra(db: DB, id: number): DatosPdfCompra {
  const c = obtenerCompra(db, id);
  if (c.estado_compra === 'anulada') throw new ErrorUsuario('La compra está anulada: no se genera el PDF.', 422);
  if (c.estado_compra === 'referencia_historica') {
    throw new ErrorUsuario(
      'Es una compra histórica importada del Excel: ya está registrada en Invoice Manager. No se genera el PDF para evitar registrarla dos veces.',
      422,
    );
  }
  if (!ESTADOS_PERMITIDOS.includes(c.estado_compra)) throw new ErrorUsuario('Estado de compra no admitido para el PDF.', 422);

  const borrador = c.estado_compra !== 'confirmada';
  const calculo = recalcular(db, id, false); // solo calcula: persistir = false
  const lineas = lineasDe(db, id);
  const avisos: string[] = [];

  const filas: FilaPdfCompra[] = lineas.map((l, i) => {
    // En un borrador se muestra el cálculo al momento (igual que la pantalla); en una compra confirmada, lo guardado.
    const neto = borrador ? (calculo.lineas[i]?.costo_unitario_neto_cent ?? null) : l.costo_unitario_neto_cent;
    const cant = l.cantidad_comprada;
    const aprobado = l.precio_estado === 'aprobado' ? l.precio_venta_final_cent : null;
    return {
      codigo: l.codigo_producto || null,
      descripcion: l.descripcion_original || '(sin descripción)',
      codigo_proveedor: l.codigo_proveedor || null,
      cantidad: cant,
      unidad: l.unidad_compra || 'unidad',
      costo_unitario_cent: neto,
      importe_compra_cent: neto != null && cant != null ? neto * cant : null,
      precio_venta_aprobado_cent: aprobado ?? null,
    };
  });

  if (filas.some((f) => !f.codigo)) avisos.push('Hay líneas sin código Lunett asignado.');
  if (filas.some((f) => f.precio_venta_aprobado_cent == null)) avisos.push('Hay líneas sin precio de venta final aprobado.');
  if (filas.some((f) => f.costo_unitario_cent == null || f.cantidad == null)) avisos.push('Hay líneas sin cantidad o sin costo calculado.');
  if (borrador) avisos.push('La compra no está confirmada: los datos pueden cambiar.');

  const t = calculo.totales;
  const sumaLineas = filas.reduce((a, f) => a + (f.importe_compra_cent ?? 0), 0);
  const envio = t.envio_repartido_cent;
  const impuesto = t.impuestos_agregados_cent;
  const otros = t.otros_repartidos_cent;
  const total = t.total_calculado_dop_cent;
  // Diferencia de centavos entre la suma de (cantidad × costo unitario redondeado) y el total calculado.
  const ajuste = total - (sumaLineas + envio + impuesto + otros);

  return {
    id_compra: c.id_compra,
    estado: c.estado_compra,
    borrador,
    proveedor: c.proveedor,
    numero_factura: c.numero_factura,
    fecha_compra: c.fecha_compra,
    referencia_invoice_manager: c.referencia_invoice_manager,
    moneda: c.moneda,
    filas,
    totales: {
      unidades: t.unidades,
      suma_lineas_cent: sumaLineas,
      envio_cent: envio,
      impuesto_compra_aparte_cent: impuesto,
      otros_cargos_cent: otros,
      ajuste_redondeo_cent: ajuste,
      total_compra_cent: total,
      total_pagado_factura_cent: t.total_pagado_dop_cent,
    },
    avisos,
  };
}

const ESTADO_TEXTO: Record<string, string> = { borrador: 'Borrador (sin confirmar)', en_revision: 'En revisión (sin confirmar)', confirmada: 'Confirmada' };

function ahoraRD(): string {
  const f = new Intl.DateTimeFormat('es-DO', {
    timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const p = (t: string) => f.find((x) => x.type === t)?.value ?? '';
  return `${p('day')}/${p('month')}/${p('year')} ${p('hour')}:${p('minute')}`;
}

/** Genera el PDF en memoria. */
export function pdfCompra(d: DatosPdfCompra): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margins: { top: 40, bottom: 50, left: 40, right: 40 },
    bufferPages: true,
    info: {
      Title: `Lunett Studio - Documento interno de compra #${d.id_compra}`,
      Author: 'Lunett Gestión',
      Subject: 'Documento interno de Lunett Studio. No es la factura original del proveedor.',
    },
  });
  const trozos: Buffer[] = [];
  doc.on('data', (b: Buffer) => trozos.push(b));
  const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));

  const X = 40;
  const ANCHO = 532;
  const negro = '#111111';
  const gris = '#555555';
  const linea = '#999999';

  // Encabezado
  doc.fillColor(negro).font('Helvetica-Bold').fontSize(15).text('LUNETT STUDIO — DOCUMENTO INTERNO DE COMPRA', X, 40, { width: ANCHO });
  doc.font('Helvetica').fontSize(9).fillColor(gris)
    .text('Generado por Lunett Gestión a partir de la compra revisada. NO es la factura original del proveedor ni la sustituye.', { width: ANCHO });
  doc.moveDown(0.6);

  const dato = (etq: string, val: string) => {
    doc.font('Helvetica-Bold').fontSize(10).fillColor(negro).text(`${etq}: `, { continued: true });
    doc.font('Helvetica').text(val);
  };
  dato('Proveedor', d.proveedor || 'Pendiente');
  dato('Factura del proveedor N.º', d.numero_factura || 'Pendiente');
  dato('Fecha de compra (día/mes/año)', d.fecha_compra ? fechaDMA(d.fecha_compra) : 'Pendiente');
  dato('Compra interna Lunett', `#${d.id_compra} — ${ESTADO_TEXTO[d.estado] ?? d.estado}`);
  if (d.referencia_invoice_manager) dato('Referencia Invoice Manager', d.referencia_invoice_manager);
  dato('Moneda de los importes', 'Pesos dominicanos (RD$)' + (d.moneda.toUpperCase() !== 'DOP' ? `, convertidos desde ${d.moneda.toUpperCase()}` : ''));
  dato('Generado el', ahoraRD());
  if (d.borrador) {
    doc.moveDown(0.3).font('Helvetica-Bold').fontSize(10).fillColor('#8a1c1c').text('BORRADOR: compra sin confirmar. Los datos pueden cambiar.');
  }
  doc.moveDown(0.8);

  // Tabla: columnas de compra y, aparte, el precio de venta (que no suma).
  const cols = [
    { t: 'Código Lunett', w: 62, a: 'left' as const },
    { t: 'Descripción', w: 170, a: 'left' as const },
    { t: 'Cantidad', w: 48, a: 'right' as const },
    { t: 'Costo unitario de compra', w: 78, a: 'right' as const },
    { t: 'Importe de compra', w: 82, a: 'right' as const },
    { t: 'Precio de venta final aprobado (no suma)', w: 92, a: 'right' as const },
  ];
  const PAD = 4;
  const xDe = (i: number) => X + cols.slice(0, i).reduce((a, c) => a + c.w, 0);
  const xVenta = xDe(5);

  const encabezado = () => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8.5);
    const h = Math.max(...cols.map((c) => doc.heightOfString(c.t, { width: c.w - 2 * PAD }))) + 2 * PAD;
    doc.rect(X, y, xVenta - X, h).fill('#e9e4da');
    doc.rect(xVenta, y, cols[5].w, h).fill('#f5efe0');
    doc.fillColor(negro);
    cols.forEach((c, i) => doc.text(c.t, xDe(i) + PAD, y + PAD, { width: c.w - 2 * PAD, align: c.a }));
    doc.moveTo(xVenta, y).lineTo(xVenta, y + h).lineWidth(1.2).strokeColor(negro).stroke();
    doc.y = y + h;
  };

  encabezado();
  doc.font('Helvetica').fontSize(9);
  for (const f of d.filas) {
    const desc = f.descripcion + (f.codigo_proveedor ? `\nRef. proveedor: ${f.codigo_proveedor}` : '');
    const cant = f.cantidad != null ? `${f.cantidad}${f.unidad && f.unidad !== 'unidad' ? ` ${f.unidad}` : ''}` : 'Pendiente';
    const celdas = [
      f.codigo || 'Pendiente',
      desc,
      cant,
      f.costo_unitario_cent != null ? formatoRD(f.costo_unitario_cent) : 'Pendiente',
      f.importe_compra_cent != null ? formatoRD(f.importe_compra_cent) : 'Pendiente',
      f.precio_venta_aprobado_cent != null ? formatoRD(f.precio_venta_aprobado_cent) : 'Pendiente',
    ];
    doc.font('Helvetica').fontSize(9);
    const h = Math.max(...celdas.map((t, i) => doc.heightOfString(t, { width: cols[i].w - 2 * PAD }))) + 2 * PAD;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom - 10) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      encabezado();
      doc.font('Helvetica').fontSize(9);
    }
    const y = doc.y;
    celdas.forEach((t, i) => doc.fillColor(negro).text(t, xDe(i) + PAD, y + PAD, { width: cols[i].w - 2 * PAD, align: cols[i].a }));
    doc.moveTo(X, y + h).lineTo(X + ANCHO, y + h).lineWidth(0.4).strokeColor(linea).stroke();
    doc.moveTo(xVenta, y).lineTo(xVenta, y + h).lineWidth(1.2).strokeColor(negro).stroke();
    doc.y = y + h;
  }

  // Totales de compra (sin precios de venta)
  const t = d.totales;
  const filasTot: [string, number, boolean?][] = [[`Suma de líneas (cantidad × costo unitario) — ${t.unidades} unidades`, t.suma_lineas_cent]];
  if (t.envio_cent) filasTot.push(['Envío', t.envio_cent]);
  if (t.impuesto_compra_aparte_cent) filasTot.push(['Impuesto de compra cobrado aparte por el proveedor', t.impuesto_compra_aparte_cent]);
  if (t.otros_cargos_cent) filasTot.push(['Otros cargos', t.otros_cargos_cent]);
  if (t.ajuste_redondeo_cent) filasTot.push(['Ajuste de centavos por redondeo', t.ajuste_redondeo_cent]);
  filasTot.push(['TOTAL DE LA COMPRA', t.total_compra_cent, true]);

  const altoTot = filasTot.length * 15 + 60;
  if (doc.y + altoTot > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    doc.y = doc.page.margins.top;
  }
  doc.moveDown(1);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(negro).text('Totales de la compra (no incluyen precios de venta)', X, doc.y, { width: ANCHO });
  doc.moveDown(0.3);
  for (const [etq, val, fuerte] of filasTot) {
    const y = doc.y;
    doc.font(fuerte ? 'Helvetica-Bold' : 'Helvetica').fontSize(fuerte ? 10.5 : 9.5);
    doc.text(etq, X + 150, y, { width: 270 });
    doc.text(formatoRD(val), X + 420, y, { width: 112, align: 'right' });
    doc.y = Math.max(doc.y, y + 14);
  }
  if (t.total_pagado_factura_cent != null) {
    doc.moveDown(0.3).font('Helvetica').fontSize(9).fillColor(gris)
      .text(`Total pagado según la factura del proveedor: ${formatoRD(t.total_pagado_factura_cent)}`, X + 150, doc.y, { width: 382 });
  }

  // Notas
  doc.moveDown(1).font('Helvetica').fontSize(8).fillColor(gris);
  const notas = [
    'Costo unitario de compra: costo neto por unidad en pesos, después de los descuentos de la factura. No incluye el envío, el empaque ni el impuesto cobrado aparte, que se muestran en los totales.',
    'El precio de venta final aprobado es un dato interno de Lunett por unidad. No forma parte del costo ni de los totales de la compra.',
    'Las cantidades respetan las unidades de la factura del proveedor.',
    'Documento de prueba para la lectura automática de compras («Purchase Auto-Entry») de Invoice Manager. La compatibilidad no está verificada.',
    ...d.avisos.map((a) => `Aviso: ${a}`),
  ];
  for (const n of notas) doc.text(`• ${n}`, X, doc.y, { width: ANCHO });

  // Pie en cada página
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // el pie va bajo el margen: evita que pdfkit abra otra página
    const yPie = doc.page.height - 35;
    doc.font('Helvetica').fontSize(7.5).fillColor(gris)
      .text(`Lunett Studio — documento interno, no es la factura del proveedor — compra #${d.id_compra} — página ${i - rango.start + 1} de ${rango.count}`,
        X, yPie, { width: ANCHO, align: 'center', lineBreak: false });
  }
  doc.end();
  return fin;
}
