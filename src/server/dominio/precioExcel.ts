import { D, Dec, formatoRD } from './dinero.js';

/**
 * Precio sugerido reproducido de las fórmulas de «Inventario LUNETT.xlsx».
 *
 * Hojas de proveedores locales (MED CRYSTAL, ROEL SD 2, Valery Plata, Suplidora Piki, BELINOA):
 *   J  Precio unitario FINAL = Costo × 2
 *   L  Regalo                (valor escrito)
 *   M  Impuesto 18%          = J × 18 %            (solo si se confirma sumarlo)
 *   N  Tarjeta x %           = (J + L + M + K) × x % (K = envío por unidad)
 *   O  Precio final          = J + L + M + N
 *
 * Hojas de importación (ALIEXPRESS, FLORIPONDIA, AVE MARIA):
 *   Costo Final DOP = costo DOP + envío + regalo
 *   Impuesto        = Costo Final × 1,18          (solo si se confirma; varias filas usan × 1)
 *   Tarjeta         = Impuesto × (1 + x %)
 *   Precio final    = Tarjeta × 2
 *
 * Los porcentajes de tarjeta cambian entre filas del Excel (4,95 %, 5,5 %, 6 %, 7 %), así que no se fija
 * ninguno: cada proveedor tiene el suyo en Configuración. Nada de esto sustituye al precio final aprobado.
 */
export type ModeloPrecio = 'multiplicador' | 'excel_local' | 'excel_importacion';
export type BasePrecio = 'costo_factura' | 'costo_neto' | 'costo_total';
export type ItbisVenta = 'pendiente' | 'sumar' | 'no_sumar';

export interface EntradaPrecioExcel {
  modelo: 'excel_local' | 'excel_importacion';
  base: BasePrecio;
  multiplicador: Dec;
  regalo_cent: number;
  itbis: ItbisVenta;
  itbis_pct: Dec;
  tarjeta_pct: Dec | null;
  /** Costo unitario de la factura antes de descuentos, en DOP (columna «Costo» del Excel). */
  costo_factura_cent: number;
  costo_neto_cent: number;
  costo_total_cent: number;
  envio_unitario_cent: number;
}

export const NOMBRE_BASE: Record<BasePrecio, string> = {
  costo_factura: 'costo de factura (antes de descuento)',
  costo_neto: 'costo neto (con descuento, sin envío)',
  costo_total: 'costo total por unidad (con envío, sin empaque)',
};

const cent = (x: Dec) => x.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();

export function precioSugeridoExcel(e: EntradaPrecioExcel): { cent: number; traza: string[] } {
  const base = { costo_factura: e.costo_factura_cent, costo_neto: e.costo_neto_cent, costo_total: e.costo_total_cent }[e.base];
  const sumarItbis = e.itbis === 'sumar';
  const t = e.tarjeta_pct && e.tarjeta_pct.gt(0) ? e.tarjeta_pct : null;
  const traza: string[] = [];
  if (e.modelo === 'excel_local') {
    const J = new D(base).mul(e.multiplicador);
    const L = new D(e.regalo_cent);
    const M = sumarItbis ? J.mul(e.itbis_pct).div(100) : new D(0);
    const K = new D(e.envio_unitario_cent);
    const N = t ? J.add(L).add(M).add(K).mul(t).div(100) : new D(0);
    const total = J.add(L).add(M).add(N);
    traza.push(`Regla del Excel (proveedor local): ${NOMBRE_BASE[e.base]} ${formatoRD(base)} × ${e.multiplicador.toString()} = ${formatoRD(cent(J))}`);
    if (e.regalo_cent) traza.push(`+ regalo ${formatoRD(e.regalo_cent)}`);
    traza.push(sumarItbis ? `+ ITBIS ${e.itbis_pct.toString()} % de ${formatoRD(cent(J))} = ${formatoRD(cent(M))}` : e.itbis === 'no_sumar' ? 'ITBIS: no se suma al precio (confirmado en la regla).' : 'ITBIS: no se suma porque su tratamiento está sin confirmar.');
    if (t) traza.push(`+ tarjeta ${t.toString()} % de (precio ${formatoRD(cent(J))} + regalo + ITBIS + envío ${formatoRD(e.envio_unitario_cent)}) = ${formatoRD(cent(N))}`);
    traza.push(`Precio sugerido = ${formatoRD(cent(total))}`);
    return { cent: cent(total), traza };
  }
  const C = new D(base).add(e.regalo_cent);
  const I = sumarItbis ? C.mul(new D(1).add(e.itbis_pct.div(100))) : C;
  const T = t ? I.mul(new D(1).add(t.div(100))) : I;
  const total = T.mul(e.multiplicador);
  traza.push(`Regla del Excel (importación): ${NOMBRE_BASE[e.base]} ${formatoRD(base)}${e.regalo_cent ? ` + regalo ${formatoRD(e.regalo_cent)}` : ''} = ${formatoRD(cent(C))}`);
  traza.push(sumarItbis ? `× (1 + ${e.itbis_pct.toString()} % ITBIS) = ${formatoRD(cent(I))}` : e.itbis === 'no_sumar' ? 'ITBIS: no se suma (confirmado en la regla).' : 'ITBIS: no se suma porque su tratamiento está sin confirmar.');
  if (t) traza.push(`× (1 + ${t.toString()} % tarjeta) = ${formatoRD(cent(T))}`);
  traza.push(`× ${e.multiplicador.toString()} = precio sugerido ${formatoRD(cent(total))}`);
  return { cent: cent(total), traza };
}
