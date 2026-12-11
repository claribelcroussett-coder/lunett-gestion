/**
 * Fechas en Lunett: siempre día/mes/año (convención de República Dominicana).
 * Internamente se guardan como AAAA-MM-DD; al mostrarlas o escribirlas en mensajes, DD/MM/AAAA.
 */
export function fechaDMA(iso: string | null | undefined): string {
  if (!iso) return 'sin fecha';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Lee «d/m/aa», «d/m/aaaa», «d-m-aaaa» o «d.m.aaaa» como día/mes/año. Devuelve AAAA-MM-DD o null. */
export function leerDMA(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const s = texto.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  const d = Number(m[1]), mes = Number(m[2]), a = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const f = new Date(Date.UTC(a, mes - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== d) return null;
  return `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Número de factura de Invoice Manager: «pur 53», «#PUR-53» → «PUR53». Otro texto se devuelve tal cual. */
export function normalizarPUR(t: string | null | undefined): string | null {
  if (t == null) return null;
  const s = t.trim();
  if (!s) return null;
  const m = /^#?\s*PUR\s*-?\s*(\d+)$/i.exec(s);
  return m ? `PUR${Number(m[1])}` : s;
}
export const numeroPUR = (t: string | null | undefined) => {
  const m = /^PUR(\d+)$/.exec(normalizarPUR(t) ?? '');
  return m ? Number(m[1]) : null;
};
