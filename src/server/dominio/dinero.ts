import Decimal from 'decimal.js';

/**
 * Aritmética monetaria exacta.
 * - Los importes se guardan en centavos enteros (number seguro, < 2^53).
 * - Las tasas, porcentajes y costos de origen se manejan como Decimal.
 * - Nunca se usa coma flotante para dinero.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

/** Convierte un texto ("11,610.00", "RD$ 387", "0.15") a Decimal. Devuelve null si está vacío o es ilegible. */
export function aDecimal(valor: unknown): Dec | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return null;
    return new D(String(valor));
  }
  if (valor instanceof D) return valor;
  let s = String(valor).trim();
  if (s === '') return null;
  s = s.replace(/RD\$|US\$|\$|DOP|USD|EUR|€|\s/gi, '');
  // Paréntesis contables = negativo
  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  // Formato con coma de miles y punto decimal (convención en RD): "11,610.50"
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  // Coma decimal sin punto ("387,50") solo si hay 1-2 decimales
  else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const d = new D(s);
  return negativo ? d.neg() : d;
}

/** Decimal en pesos -> centavos enteros (redondeo comercial a la mitad hacia arriba). */
export function pesosACentavos(valor: unknown): number | null {
  const d = aDecimal(valor);
  if (d === null) return null;
  return d.mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function decimalACentavos(d: Dec): number {
  return d.mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function centavosAPesos(cent: number | null | undefined): string | null {
  if (cent === null || cent === undefined) return null;
  return new D(cent).div(100).toFixed(2);
}

export function formatoRD(cent: number | null | undefined): string {
  if (cent === null || cent === undefined) return '—';
  const neg = cent < 0;
  const abs = Math.abs(cent);
  const pesos = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cts = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}RD$${pesos}.${cts}`;
}

/**
 * Reparte `totalCent` en partes proporcionales a `pesos` con el método del mayor residuo.
 * La suma del resultado es SIEMPRE exactamente `totalCent`.
 * Los empates en el residuo se resuelven por orden de línea (determinista).
 */
export function repartirCentavos(totalCent: number, pesos: Dec[]): number[] {
  if (!Number.isInteger(totalCent)) throw new Error('El total a repartir debe estar en centavos enteros.');
  if (pesos.length === 0) {
    if (totalCent !== 0) throw new Error('No hay líneas para repartir el importe.');
    return [];
  }
  if (pesos.some((p) => p.isNeg())) throw new Error('Los pesos del reparto no pueden ser negativos.');
  const suma = pesos.reduce((a, p) => a.add(p), new D(0));
  if (suma.isZero()) {
    if (totalCent === 0) return pesos.map(() => 0);
    throw new Error('No se puede repartir: todas las líneas tienen peso cero.');
  }
  const signo = totalCent < 0 ? -1 : 1;
  const total = Math.abs(totalCent);
  const exactos = pesos.map((p) => p.mul(total).div(suma));
  const bases = exactos.map((e) => e.floor().toNumber());
  let restante = total - bases.reduce((a, b) => a + b, 0);
  const orden = exactos
    .map((e, i) => ({ i, resto: e.sub(e.floor()) }))
    .sort((a, b) => b.resto.comparedTo(a.resto) || a.i - b.i);
  for (let k = 0; restante > 0; k++, restante--) bases[orden[k % orden.length].i] += 1;
  return bases.map((b) => b * signo);
}

/** Redondeo comercial configurable para precios sugeridos (centavos -> centavos). */
export type Redondeo = 'ninguno' | 'arriba_1' | 'arriba_5' | 'arriba_10' | 'arriba_50' | 'arriba_100';
export const REDONDEOS: Redondeo[] = ['ninguno', 'arriba_1', 'arriba_5', 'arriba_10', 'arriba_50', 'arriba_100'];

export function redondeoComercial(cent: number, regla: Redondeo | string | null | undefined): number {
  const paso: Record<string, number> = { arriba_1: 100, arriba_5: 500, arriba_10: 1000, arriba_50: 5000, arriba_100: 10000 };
  const p = regla ? paso[regla] : undefined;
  if (!p) return cent;
  return Math.ceil(cent / p) * p;
}
