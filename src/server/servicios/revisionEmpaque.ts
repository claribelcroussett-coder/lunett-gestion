import type { DB } from '../db.js';
import { auditar } from '../db.js';
import { ErrorUsuario } from './documentos.js';

/**
 * Compras ya confirmadas (o importadas como referencia histórica) cuyo costo por unidad incluye el empaque.
 * Desde ahora el empaque es solo una referencia para el precio de venta, pero estas compras quedaron
 * congeladas con el criterio anterior. Se identifican y solo se corrigen cuando la propietaria lo pide.
 */
const SQL_AFECTADAS = `
  FROM lineas_compra l JOIN compras c ON c.id_compra = l.id_compra
  WHERE c.estado_compra IN ('confirmada','referencia_historica')
    AND COALESCE(l.empaque_unitario_cent, 0) <> 0
    AND l.costo_unitario_total_cent IS NOT NULL
    AND l.costo_unitario_total_cent = COALESCE(l.costo_unitario_neto_cent,0) + COALESCE(l.envio_unitario_cent,0)
        + COALESCE(l.otros_costos_unitarios_cent,0) + COALESCE(l.impuesto_unitario_cent,0) + l.empaque_unitario_cent`;

export interface CompraConEmpaque {
  id_compra: number;
  proveedor: string | null;
  fecha_compra: string | null;
  numero_factura: string | null;
  referencia_invoice_manager: string | null;
  origen: string;
  estado_compra: string;
  lineas: number;
  empaque_min_cent: number;
  empaque_max_cent: number;
}

export function comprasConEmpaqueEnCosto(db: DB): CompraConEmpaque[] {
  return db
    .prepare(
      `SELECT c.id_compra, c.proveedor, c.fecha_compra, c.numero_factura, c.referencia_invoice_manager, c.origen, c.estado_compra,
              COUNT(*) AS lineas, MIN(l.empaque_unitario_cent) AS empaque_min_cent, MAX(l.empaque_unitario_cent) AS empaque_max_cent
       ${SQL_AFECTADAS}
       GROUP BY c.id_compra ORDER BY c.proveedor, c.fecha_compra`,
    )
    .all() as CompraConEmpaque[];
}

/** Quita el empaque del costo por unidad de las compras indicadas. No toca precios, cantidades, inventario ni totales. */
export function quitarEmpaqueDelCosto(db: DB, ids: number[], usuarioId: number | null) {
  if (!ids.length) throw new ErrorUsuario('Indique las compras que quiere corregir.');
  let lineas = 0;
  const compras: number[] = [];
  db.transaction(() => {
    for (const id of ids) {
      const filas = db
        .prepare(`SELECT l.id_linea_compra, l.costo_unitario_total_cent, l.empaque_unitario_cent, l.calculo_traza ${SQL_AFECTADAS} AND c.id_compra = ?`)
        .all(id) as { id_linea_compra: number; costo_unitario_total_cent: number; empaque_unitario_cent: number; calculo_traza: string | null }[];
      if (!filas.length) continue;
      const cambios = filas.map((f) => {
        const nuevo = f.costo_unitario_total_cent - f.empaque_unitario_cent;
        const traza = [...(f.calculo_traza ? (JSON.parse(f.calculo_traza) as string[]) : []), `Corrección: el empaque/regalo (${(f.empaque_unitario_cent / 100).toFixed(2)} DOP) se quitó del costo por unidad; queda solo como referencia del precio. Costo ${(f.costo_unitario_total_cent / 100).toFixed(2)} → ${(nuevo / 100).toFixed(2)} DOP.`];
        db.prepare('UPDATE lineas_compra SET costo_unitario_total_cent = ?, calculo_traza = ? WHERE id_linea_compra = ?').run(nuevo, JSON.stringify(traza), f.id_linea_compra);
        return { id_linea_compra: f.id_linea_compra, antes: f.costo_unitario_total_cent, despues: nuevo };
      });
      auditar(db, usuarioId, 'compra.quitar_empaque_del_costo', 'compra', id, { lineas: cambios });
      lineas += filas.length;
      compras.push(id);
    }
  })();
  return { compras: compras.length, lineas };
}
