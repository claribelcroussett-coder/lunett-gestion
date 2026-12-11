import { D, decimalACentavos } from './dinero.js';

export interface Relacion {
  producto_codigo: string;
  componente_codigo: string;
  cantidad: string;
}

/** Detecta si agregar (producto -> componente) crearía un ciclo. */
export function creaCiclo(relaciones: Relacion[], producto: string, componente: string): boolean {
  if (producto === componente) return true;
  const hijos = new Map<string, string[]>();
  for (const r of relaciones) hijos.set(r.producto_codigo, [...(hijos.get(r.producto_codigo) ?? []), r.componente_codigo]);
  // ¿Se puede llegar de `componente` a `producto`?
  const pila = [componente];
  const vistos = new Set<string>();
  while (pila.length) {
    const c = pila.pop()!;
    if (c === producto) return true;
    if (vistos.has(c)) continue;
    vistos.add(c);
    pila.push(...(hijos.get(c) ?? []));
  }
  return false;
}

export interface CostoComponente {
  codigo: string;
  cantidad: string;
  costo_unitario_cent: number | null;
  subtotal_cent: number | null;
}

/**
 * Costo de referencia de una pieza armada: Σ cantidad × costo total unitario del componente.
 * Si el producto final también tiene compras propias (se compró ya armado) se avisa para no duplicar el costo.
 */
export function costoCompuesto(
  componentes: { codigo: string; cantidad: string; costo_unitario_cent: number | null }[],
  costoPropioCent: number | null,
): { total_cent: number | null; detalle: CostoComponente[]; avisos: string[] } {
  const avisos: string[] = [];
  let total = new D(0);
  let completo = true;
  const detalle = componentes.map((c) => {
    const cant = new D(c.cantidad);
    if (c.costo_unitario_cent == null) {
      completo = false;
      avisos.push(`El componente ${c.codigo} no tiene costo confirmado.`);
      return { ...c, subtotal_cent: null };
    }
    const sub = decimalACentavos(cant.mul(c.costo_unitario_cent).div(100));
    total = total.add(sub);
    return { ...c, subtotal_cent: sub };
  });
  if (costoPropioCent != null && componentes.length > 0) {
    avisos.push('Este producto tiene costo de compra propio y además componentes: use solo uno para no duplicar el costo.');
  }
  return { total_cent: completo ? total.toNumber() : null, detalle, avisos };
}
