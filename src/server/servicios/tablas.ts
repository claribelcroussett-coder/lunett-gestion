import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';

/**
 * Lectura de hojas de cálculo SIN modificar el original.
 * Cada celda distingue:
 *   - valor guardado (constante escrita a mano)
 *   - resultado calculado por fórmula (el que Excel guardó la última vez: puede estar desactualizado)
 *   - fórmula sin resultado guardado (no se inventa un valor)
 */
export interface Celda {
  v: string | number | boolean | null; // fechas como 'AAAA-MM-DD'
  f?: string; // fórmula, si la hay
  sinResultado?: boolean; // fórmula sin valor calculado guardado
  error?: string; // #DIV/0!, #REF!...
}
export interface Hoja {
  nombre: string;
  filas: Celda[][]; // filas[0] = fila 1 de Excel
  columnas: number;
}

const fechaISO = (d: Date) => (Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10));

function valorSimple(v: unknown): Celda['v'] {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return fechaISO(v);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('').trim() || null;
    if ('text' in o) return valorSimple(o.text);
    if ('result' in o) return valorSimple(o.result);
  }
  return String(v);
}

export async function leerTabla(buf: Buffer, mime: string): Promise<Hoja[]> {
  if (mime === 'text/csv') return [leerCsv(buf)];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const hojas: Hoja[] = [];
  wb.eachSheet((ws) => {
    const filas: Celda[][] = [];
    let columnas = 0;
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const fila: Celda[] = [];
      const n = row.cellCount;
      for (let c = 1; c <= n; c++) {
        const cell = row.getCell(c);
        if (cell.isMerged && cell.master !== cell) {
          fila.push({ v: null });
          continue;
        }
        const raw = cell.value as unknown;
        const formula = (cell as unknown as { formula?: string }).formula;
        if (formula) {
          const res = (cell as unknown as { result?: unknown }).result;
          const err = res && typeof res === 'object' && 'error' in (res as object) ? String((res as { error: string }).error) : undefined;
          if (res === undefined || res === null) fila.push({ v: null, f: `=${formula}`, sinResultado: res === undefined });
          else if (err) fila.push({ v: null, f: `=${formula}`, error: err });
          else fila.push({ v: valorSimple(res), f: `=${formula}` });
        } else if (raw && typeof raw === 'object' && 'error' in (raw as object)) {
          fila.push({ v: null, error: String((raw as { error: string }).error) });
        } else fila.push({ v: valorSimple(raw) });
      }
      while (fila.length && fila[fila.length - 1].v === null && !fila[fila.length - 1].f) fila.pop();
      columnas = Math.max(columnas, fila.length);
      filas.push(fila);
    }
    hojas.push({ nombre: ws.name, filas, columnas });
  });
  return hojas;
}

function leerCsv(buf: Buffer): Hoja {
  let texto = buf.toString('utf8');
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  const primera = texto.split(/\r?\n/, 1)[0] ?? '';
  const delimitador = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : primera.includes('\t') ? '\t' : ',';
  const registros = parseCsv(texto, { delimiter: delimitador, relax_column_count: true, skip_empty_lines: false, bom: true }) as string[][];
  const filas = registros.map((r) => r.map((v) => ({ v: v.trim() === '' ? null : v.trim() })));
  return { nombre: 'CSV', filas, columnas: Math.max(0, ...filas.map((f) => f.length)) };
}

export function letraColumna(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Normaliza una fórmula a un patrón relativo a su fila para agruparlas: "=C5*D5" en fila 5 -> "=C{f}*D{f}". */
export function patronFormula(f: string, fila: number): string {
  return f.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g, (_m, d1, col, d2, num) => {
    if (d2) return `${d1}${col}$${num}`;
    const delta = Number(num) - fila;
    return `${d1}${col}{f${delta === 0 ? '' : delta > 0 ? '+' + delta : delta}}`;
  });
}

export const texto = (c: Celda | undefined) => (c && c.v !== null && c.v !== undefined ? String(c.v).trim() : '');

/** Interpreta una celda como fecha ISO. Acepta Date (ya convertida), AAAA-MM-DD, DD/MM/AAAA y número de serie de Excel. */
export function aFecha(c: Celda | undefined): string | null {
  if (!c || c.v === null) return null;
  if (typeof c.v === 'number') {
    if (c.v > 20000 && c.v < 80000) return fechaISO(new Date(Math.round((c.v - 25569) * 86400 * 1000)));
    return null;
  }
  const s = String(c.v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) {
    const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
    const d = Number(m[1]), mes = Number(m[2]);
    if (mes < 1 || mes > 12 || d < 1 || d > 31) return null;
    return `${anio}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
