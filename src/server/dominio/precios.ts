import { fechaDMA } from './fechas.js';

/**
 * Selección del precio vigente de un código Lunett.
 *
 * Reglas:
 *  - Manda el precio final aprobado de la compra confirmada MÁS RECIENTE que contiene el código.
 *  - "Más reciente" = mayor fecha_compra y, a igual fecha, mayor secuencia_compra. Nunca la posición de fila.
 *  - Si hay varias compras y alguna no tiene fecha, o hay empate sin secuencia que lo resuelva -> pendiente de revisión.
 *    (Con una sola compra no hay nada que elegir: vale su precio aprobado aunque no tenga fecha.)
 *  - Si la compra más reciente no tiene precio aprobado, NO se usa en silencio el de una compra anterior.
 *  - Si la compra más reciente tiene dos líneas del mismo código con precios distintos -> pendiente.
 */

export interface LineaCandidata {
  id_compra: number;
  id_linea_compra: number;
  fecha_compra: string | null;
  secuencia_compra: number | null;
  proveedor: string | null;
  numero_factura: string | null;
  precio_venta_final_cent: number | null;
  precio_estado: 'pendiente' | 'aprobado';
  origen: string; // 'excel' | 'factura' | 'manual'
  origen_hoja?: string | null;
  origen_fila?: number | null;
  origen_archivo?: string | null;
  precio_aprobado_en?: string | null;
  referencia_invoice_manager?: string | null;
}

export type SeleccionPrecio =
  | { estado: 'vigente'; precio_cent: number; compra: number; linea: number; procedencia: string; anterior_cent: number | null }
  | { estado: 'pendiente_revision'; motivo: string; compras: number[]; referencia_cent: number | null }
  | { estado: 'sin_compras' };

function describirProcedencia(l: LineaCandidata): string {
  const factura = l.numero_factura ? `factura ${l.numero_factura}` : 'sin número de factura';
  const im = l.referencia_invoice_manager ? `, Invoice Manager ${l.referencia_invoice_manager}` : '';
  const base = `Compra #${l.id_compra} (${l.proveedor ?? 'proveedor sin indicar'}, ${factura}${im}, ${fechaDMA(l.fecha_compra)}${l.secuencia_compra != null ? `, secuencia ${l.secuencia_compra}` : ''})`;
  if (l.origen === 'excel' && l.origen_hoja) return `${base} — Excel "${l.origen_archivo ?? ''}", hoja "${l.origen_hoja}", fila ${l.origen_fila}`;
  if (l.precio_aprobado_en) return `${base} — aprobado en la aplicación el ${fechaDMA(l.precio_aprobado_en)}`;
  return base;
}

export function seleccionarPrecioVigente(lineas: LineaCandidata[]): SeleccionPrecio {
  if (lineas.length === 0) return { estado: 'sin_compras' };

  // Agrupar por compra
  const porCompra = new Map<number, LineaCandidata[]>();
  for (const l of lineas) {
    const arr = porCompra.get(l.id_compra) ?? [];
    arr.push(l);
    porCompra.set(l.id_compra, arr);
  }
  const compras = [...porCompra.entries()].map(([id, ls]) => ({ id, ls, fecha: ls[0].fecha_compra, secuencia: ls[0].secuencia_compra }));

  const referencia = (): number | null => {
    const aprobadas = lineas.filter((l) => l.precio_estado === 'aprobado' && l.precio_venta_final_cent != null);
    return aprobadas.length ? (aprobadas[aprobadas.length - 1].precio_venta_final_cent as number) : null;
  };

  const sinFecha = compras.filter((c) => !c.fecha);
  // Con una sola compra no hay que elegir cuál es la más reciente: la fecha solo hace falta para comparar.
  if (sinFecha.length > 0 && compras.length > 1) {
    return {
      estado: 'pendiente_revision',
      motivo: `Hay ${sinFecha.length} compra(s) de este código sin fecha: no se puede determinar cuál es la más reciente.`,
      compras: sinFecha.map((c) => c.id),
      referencia_cent: referencia(),
    };
  }

  const fechaNorm = (f: string) => f.slice(0, 10);
  compras.sort((a, b) => {
    const fa = fechaNorm(a.fecha!), fb = fechaNorm(b.fecha!);
    if (fa !== fb) return fa < fb ? 1 : -1;
    return (b.secuencia ?? -Infinity) - (a.secuencia ?? -Infinity);
  });

  const [primera, segunda] = compras;
  if (segunda && fechaNorm(primera.fecha!) === fechaNorm(segunda.fecha!)) {
    if (primera.secuencia == null || segunda.secuencia == null || primera.secuencia === segunda.secuencia) {
      const empatadas = compras.filter((c) => fechaNorm(c.fecha!) === fechaNorm(primera.fecha!)).map((c) => c.id);
      return {
        estado: 'pendiente_revision',
        motivo: `Empate: ${empatadas.length} compras del ${fechaNorm(primera.fecha!)} sin secuencia que indique cuál es posterior. Asigne la secuencia de compra.`,
        compras: empatadas,
        referencia_cent: referencia(),
      };
    }
  }

  const precios = new Set(primera.ls.map((l) => (l.precio_estado === 'aprobado' ? l.precio_venta_final_cent : null)));
  if (precios.has(null)) {
    return {
      estado: 'pendiente_revision',
      motivo: 'La compra más reciente de este código no tiene precio final aprobado.',
      compras: [primera.id],
      referencia_cent: referencia(),
    };
  }
  if (precios.size > 1) {
    return {
      estado: 'pendiente_revision',
      motivo: 'La compra más reciente tiene varias líneas de este código con precios finales distintos.',
      compras: [primera.id],
      referencia_cent: null,
    };
  }
  const linea = primera.ls[0];
  const anterior = compras[1]?.ls.find((l) => l.precio_estado === 'aprobado')?.precio_venta_final_cent ?? null;
  return {
    estado: 'vigente',
    precio_cent: linea.precio_venta_final_cent as number,
    compra: primera.id,
    linea: linea.id_linea_compra,
    procedencia: describirProcedencia(linea),
    anterior_cent: anterior,
  };
}
