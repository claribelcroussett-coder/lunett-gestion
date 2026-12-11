import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { aDecimal, pesosACentavos } from '../dominio/dinero.js';
import { seleccionarPrecioVigente, LineaCandidata } from '../dominio/precios.js';
import { Hoja, Celda, letraColumna, patronFormula, texto, aFecha } from './tablas.js';
import { asegurarProducto } from './productos.js';
import { asegurarProveedor, normalizarCodigo } from './compras.js';
import { ErrorUsuario } from './documentos.js';
import { fechaDMA } from '../dominio/fechas.js';

// ---------------------------------------------------------------- Análisis

export const CAMPOS = {
  codigo_producto: 'Código Lunett',
  codigo_proveedor: 'Código / referencia del proveedor',
  descripcion: 'Descripción',
  cantidad: 'Cantidad comprada',
  costo_unitario: 'Costo unitario de factura (antes de descuento, en la moneda de la hoja)',
  descuento_pct: 'Descuento',
  costo_neto_unitario: 'Costo unitario después de descuento (en la moneda de la hoja)',
  costo_unitario_dop: 'Costo unitario convertido a DOP (hojas en otra moneda)',
  importe_linea: 'Importe de la línea',
  envio_unitario: 'Envío unitario (DOP)',
  empaque_unitario: 'Empaque / regalo unitario (DOP)',
  costo_total_unitario: 'Costo total unitario (DOP; el empaque/regalo no se cuenta como costo)',
  precio_sugerido: 'Precio sugerido (cálculo del Excel)',
  precio_venta_final: 'Precio de venta final',
  fecha: 'Fecha de compra',
  numero_factura: 'Número de factura del proveedor',
  referencia_im: 'Referencia de Invoice Manager (PUR…)',
  proveedor: 'Proveedor / Suplidor',
  categoria: 'Categoría',
  material: 'Material',
  concepto: 'Concepto (gastos)',
  importe: 'Importe (gastos / ventas)',
  componente: 'Código del componente',
  cantidad_componente: 'Cantidad del componente',
  notas: 'Notas',
} as const;
export type Campo = keyof typeof CAMPOS;

/**
 * Sugerencias por encabezado. El orden importa: cada columna toma el primer campo libre cuyo patrón coincide.
 * Aprendido del Excel real de Lunett:
 *  - «Precio unitario FINAL» es costo × 2 (una sugerencia), NO el precio final: el precio final es «Precio final».
 *  - «Costo final» / «Costo unitario final» / «Costo c/desc» ya tienen el descuento aplicado: no se vuelve a descontar.
 *  - «Costo Total…» son importes de la línea (cantidad × costo): no son unitarios.
 *  - «Cantidad actual» no es la cantidad comprada ni el inventario (el inventario viene de Invoice Manager).
 */
const PALABRAS: [Campo, RegExp][] = [
  ['codigo_proveedor', /(c[oó]d(igo)?\.?\s*(del\s*)?prov|^ref(erencia)?\b(?!.*(invoice|im\b))|^ref\.)/i],
  ['codigo_producto', /^(c[oó]d(igo)?\.?|sku)\s*(lunett)?$/i],
  ['descripcion', /(descrip|art[ií]culo|^producto|^nombre)/i],
  ['cantidad_componente', /cant.*compon/i],
  ['componente', /componente/i],
  ['cantidad', /^(?!.*actual)(cant(idad)?\b.*|qty|unidades)$/i],
  ['precio_sugerido', /(precio\s*unit(ario)?\s*final|precio\s*sugerido)/i],
  ['precio_venta_final', /(precio\s*(de\s*)?venta|pvp|^precio\s*final$|p\.?\s*venta)/i],
  ['costo_total_unitario', /(costo\s*final\s*dop|costo\s*unit(ario)?\s*\+\s*costos?\s*adic|costo\s*total\s*unit|costo\s*c\/?\s*env)/i],
  ['costo_unitario_dop', /costo\s*unit(ario)?\b.*\bdop\b/i],
  ['costo_neto_unitario', /(^costo\s*(unit(ario)?\s*)?final$|costo\s*c\/\s*desc|costo\s*neto)/i],
  ['envio_unitario', /(env[ií]o|flete|courier)/i],
  ['empaque_unitario', /(regalo|empaque|embalaje)/i],
  ['descuento_pct', /^(desc(\.|uento)?|dscto)(\s*%)?$/i],
  ['costo_unitario', /^(costo|precio\s*(de\s*)?compra|precio\s*unit(ario)?|p\.?\s*unit\.?)(\s*unit(ario)?)?(\s*\(?(cop|col|usd|dop|us\$|rd\$)\)?)?\.?$/i],
  ['importe_linea', /(^importe$|total\s*l[ií]nea|^subtotal$|^total$)/i],
  ['importe', /(monto|^importe\s*total$)/i],
  ['fecha', /fecha/i],
  ['numero_factura', /(factura|no\.?\s*fact|n[uú]m.*fact|invoice)/i],
  ['proveedor', /proveedor|suplidor/i],
  ['categoria', /categor/i],
  ['material', /material/i],
  ['concepto', /concepto|gasto/i],
  ['notas', /nota|observ|coment|estatus/i],
];

export type Moneda = 'DOP' | 'COP' | 'USD';

export interface AnalisisHoja {
  nombre: string;
  filas: number;
  columnas: number;
  fila_encabezado: number; // 1-based
  encabezados: { col: number; letra: string; texto: string; sugerido: Campo | null }[];
  formulas: { col: number; letra: string; encabezado: string; patrones: { patron: string; ejemplo: string; filas: number }[]; sin_resultado: number; con_error: number }[];
  muestra: Celda[][];
  tipo_sugerido: TipoHoja;
  moneda_sugerida: Moneda;
  referencias_im: number; // celdas PUR… encontradas
  avisos: string[];
}

export type TipoHoja = 'compras' | 'productos' | 'ventas' | 'gastos' | 'componentes' | 'ignorar';

const RE_PUR = /^#?\s*(PUR)\s*-?\s*(\d+)$/i;
const RE_EXP = /^#?\s*(EXP)\s*-?\s*(\d+)$/i;

function detectarEncabezado(h: Hoja): number {
  for (let i = 0; i < Math.min(h.filas.length, 20); i++) {
    const textos = h.filas[i].filter((c) => typeof c.v === 'string' && !c.f);
    const coincidencias = textos.filter((c) => PALABRAS.some(([, re]) => re.test(String(c.v).trim()))).length;
    if (coincidencias >= 2) return i + 1;
  }
  const primera = h.filas.findIndex((f) => f.some((c) => c.v !== null));
  return primera >= 0 ? primera + 1 : 1;
}

function contarPUR(h: Hoja) {
  let n = 0;
  for (const f of h.filas) for (const c of f) if (typeof c?.v === 'string' && RE_PUR.test(c.v.trim())) n++;
  return n;
}

function sugerirTipo(nombre: string, encabezados: { sugerido: Campo | null }[], pur: number, avisos: string[]): TipoHoja {
  const n = nombre.toLowerCase();
  const s = new Set(encabezados.map((e) => e.sugerido));
  if (/venta/.test(n)) return 'ventas';
  if (/gasto/.test(n)) {
    if (pur >= 3) {
      avisos.push(`Esta hoja tiene ${pur} referencias PUR: son totales de compras que ya están en las hojas de cada proveedor. Se sugiere ignorarla para no contar dos veces; sus fechas se usan igualmente para revisar el orden de las compras.`);
      return 'ignorar';
    }
    return 'gastos';
  }
  if (/compon|armad/.test(n) || s.has('componente')) return 'componentes';
  if (/resumen|instruc|tabla|lista|config/.test(n)) return 'ignorar';
  if (s.has('cantidad') && (s.has('costo_unitario') || s.has('costo_total_unitario') || s.has('costo_neto_unitario'))) return 'compras';
  if (s.has('codigo_producto') && s.has('descripcion')) return 'productos';
  return 'ignorar';
}

function sugerirMoneda(encabezados: { texto: string; sugerido: Campo | null }[]): Moneda {
  const t = encabezados.find((e) => e.sugerido === 'costo_unitario')?.texto ?? '';
  if (/\b(cop|col)\b/i.test(t)) return 'COP';
  if (/\b(usd|us\$)\b/i.test(t)) return 'USD';
  return 'DOP';
}

export function analizarLibro(hojas: Hoja[]): AnalisisHoja[] {
  return hojas.map((h) => {
    const fe = detectarEncabezado(h);
    const filaEnc = h.filas[fe - 1] ?? [];
    const usados = new Set<Campo>();
    const encabezados = Array.from({ length: h.columnas }, (_, c) => {
      const t = typeof filaEnc[c]?.v === 'number' ? '' : texto(filaEnc[c]);
      let sugerido: Campo | null = null;
      for (const [campo, re] of PALABRAS) {
        if (t && re.test(t) && !usados.has(campo)) {
          sugerido = campo;
          usados.add(campo);
          break;
        }
      }
      return { col: c, letra: letraColumna(c), texto: t, sugerido };
    });
    // Segunda columna de "Código" (p. ej. «Codigo Roel», «COD AV» o un segundo «Codigo»): es el código del proveedor.
    if (!usados.has('codigo_proveedor') && usados.has('codigo_producto')) {
      const otra = encabezados.find((e) => !e.sugerido && /^c[oó]d(igo)?\b/i.test(e.texto));
      if (otra) otra.sugerido = 'codigo_proveedor';
    }
    const formulas: AnalisisHoja['formulas'] = [];
    for (let c = 0; c < h.columnas; c++) {
      const pats = new Map<string, { ejemplo: string; filas: number }>();
      let sinRes = 0, conErr = 0;
      for (let r = fe; r < h.filas.length; r++) {
        const cel = h.filas[r][c];
        if (!cel?.f) continue;
        const p = patronFormula(cel.f, r + 1);
        const e = pats.get(p) ?? { ejemplo: `${letraColumna(c)}${r + 1}: ${cel.f}`, filas: 0 };
        e.filas++;
        pats.set(p, e);
        if (cel.sinResultado) sinRes++;
        if (cel.error) conErr++;
      }
      if (pats.size) {
        formulas.push({
          col: c,
          letra: letraColumna(c),
          encabezado: encabezados[c]?.texto ?? '',
          patrones: [...pats.entries()].map(([patron, x]) => ({ patron, ...x })).sort((a, b) => b.filas - a.filas),
          sin_resultado: sinRes,
          con_error: conErr,
        });
      }
    }
    const avisos: string[] = [];
    const pur = contarPUR(h);
    const tipo = sugerirTipo(h.nombre, encabezados, pur, avisos);
    const moneda = sugerirMoneda(encabezados);
    if (tipo === 'compras') {
      const ps = encabezados.find((e) => e.sugerido === 'precio_sugerido');
      if (ps) avisos.push(`La columna ${ps.letra} «${ps.texto}» se trata como precio sugerido, no como precio final.`);
      if (moneda !== 'DOP' && !encabezados.some((e) => e.sugerido === 'costo_unitario_dop'))
        avisos.push(`La hoja parece estar en ${moneda} y no se encontró una columna de costo unitario en DOP: indíquela para guardar costos en pesos.`);
      const dobles = formulas.filter((f) => f.patrones.length > 1 && /^(impuesto|tarjeta)/i.test(f.encabezado));
      for (const f of dobles) avisos.push(`La columna ${f.letra} «${f.encabezado}» usa ${f.patrones.length} fórmulas distintas según la fila: no se importa como costo; revise si el impuesto o la comisión se suman dos veces.`);
    }
    return {
      nombre: h.nombre,
      filas: h.filas.length,
      columnas: h.columnas,
      fila_encabezado: fe,
      encabezados,
      formulas,
      muestra: h.filas.slice(fe, fe + 12),
      tipo_sugerido: tipo,
      moneda_sugerida: moneda,
      referencias_im: pur,
      avisos,
    };
  });
}

// ---------------------------------------------------------------- Mapeo y vista previa

export interface MapeoHoja {
  tipo: TipoHoja;
  fila_encabezado: number;
  proveedor?: string | null; // por defecto: nombre de la hoja
  moneda?: Moneda | null; // moneda de los costos de factura de la hoja (por defecto DOP)
  /**
   * Celdas de fecha que Excel guardó con día y mes invertidos (las compras vecinas lo confirman):
   * 'leer_dma' (por defecto: las fechas de Lunett son siempre día/mes/año) o 'pendiente'.
   */
  fechas_invertidas?: 'leer_dma' | 'pendiente' | null;
  /** Filas sin fecha dentro de un bloque: 'pendiente' (por defecto) o usar la fecha de la fila anterior. */
  fechas_dudosas?: 'pendiente' | 'aceptar_sugeridas' | null;
  columnas: Partial<Record<Campo, number>>;
}
export type Mapeo = Record<string, MapeoHoja>;

export interface FilaClasificada {
  hoja: string;
  fila: number;
  clasificacion: 'compra' | 'producto' | 'venta' | 'gasto' | 'componente' | 'excluida';
  motivo: string | null;
  datos: Record<string, unknown>;
  celdas: Record<string, { valor: unknown; formula?: string; origen: 'guardado' | 'calculado' | 'sin_resultado' | 'error' }>;
  conflictos: string[];
}

const RE_SUBTOTAL = /^(sub\s*-?\s*)?total(es)?\b|^suma\b|^totales\b|^gran total/i;

function celdaInfo(c: Celda | undefined) {
  if (!c) return { valor: null, origen: 'guardado' as const };
  if (c.error) return { valor: null, formula: c.f, origen: 'error' as const };
  if (c.f) return { valor: c.v, formula: c.f, origen: c.sinResultado ? ('sin_resultado' as const) : ('calculado' as const) };
  return { valor: c.v, origen: 'guardado' as const };
}

// ----- Fechas

/** Fecha leída del Excel. 'fecha' = celda con formato de fecha; 'texto' = escrita como texto (día/mes/año). */
interface FechaLeida {
  iso: string;
  tipo: 'fecha' | 'texto';
  crudo: string;
}

function leerFecha(c: Celda | undefined): FechaLeida | null {
  if (!c || c.v === null || c.error) return null;
  if (typeof c.v === 'number') {
    const iso = aFecha(c);
    return iso ? { iso, tipo: 'fecha', crudo: iso } : null;
  }
  if (typeof c.v !== 'string') return null;
  const s = c.v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { iso: s, tipo: 'fecha', crudo: s };
  const m = /(?:^|\s)(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:$|\s)/.exec(s);
  if (!m) return null;
  const iso = aFecha({ v: `${m[1]}/${m[2]}/${m[3]}` });
  return iso ? { iso, tipo: 'texto', crudo: s } : null;
}

const invertir = (iso: string) => `${iso.slice(0, 4)}-${iso.slice(8, 10)}-${iso.slice(5, 7)}`;
const dia = (iso: string) => Number(iso.slice(8, 10));
const mes = (iso: string) => Number(iso.slice(5, 7));
const dias = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
const fechaLegible = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Una celda de fecha con día ≤ 12 puede haber sido escrita como día/mes y guardada por Excel como mes/día. */
const puedeEstarInvertida = (f: FechaLeida) => f.tipo === 'fecha' && dia(f.iso) <= 12 && dia(f.iso) !== mes(f.iso);

// ----- Celdas de la zona "Suplidor" (fecha, proveedor, PUR, EXP, totales del grupo, notas)

interface Extras {
  fecha: FechaLeida | null;
  proveedor: string | null;
  ref: string | null;
  secuencia: number | null;
  exps: string[];
  notas: string[];
}

function columnasDeExtras(h: Hoja, m: MapeoHoja): number[] {
  const enc = h.filas[m.fila_encabezado - 1] ?? [];
  const mapeadas = new Set(Object.values(m.columnas));
  const inicio = m.columnas.proveedor ?? m.columnas.referencia_im ?? (mapeadas.size ? Math.max(...mapeadas) + 1 : h.columnas);
  const cols: number[] = [];
  for (let c = inicio; c < Math.min(h.columnas, inicio + 8); c++) {
    if (c === m.columnas.proveedor) {
      cols.push(c);
      continue;
    }
    if (mapeadas.has(c)) continue;
    const t = typeof enc[c]?.v === 'number' ? '' : texto(enc[c]);
    if (!t || /suplidor|proveedor|cantidad\s*actual|fecha|factura|nota|ref|pur/i.test(t)) cols.push(c);
  }
  return cols;
}

function leerExtras(fila: Celda[], cols: number[], colProveedor: number | undefined): Extras {
  const x: Extras = { fecha: null, proveedor: null, ref: null, secuencia: null, exps: [], notas: [] };
  for (const c of cols) {
    const cel = fila[c];
    if (!cel || cel.v === null || cel.error) continue;
    if (typeof cel.v === 'number') continue; // totales del grupo (p. ej. 13750): informativos
    const s = String(cel.v).trim();
    let m: RegExpExecArray | null;
    if ((m = RE_PUR.exec(s))) {
      if (!x.ref) {
        x.ref = `PUR${m[2]}`;
        x.secuencia = Number(m[2]);
      } else if (x.ref !== `PUR${m[2]}`) x.notas.push(`También dice ${s}`);
      continue;
    }
    if ((m = RE_EXP.exec(s))) {
      x.exps.push(`EXP${m[2]}`);
      continue;
    }
    const f = leerFecha(cel);
    if (f) {
      if (!x.fecha) x.fecha = f;
      continue;
    }
    if (/^(rd\$|\$|us\$)?\s*[\d.,]+$/i.test(s)) continue; // "RD$1,020": total del grupo
    if (c === colProveedor && !x.proveedor) x.proveedor = s;
    else x.notas.push(s);
  }
  return x;
}

// ----- Clasificación

export function clasificarFilas(hojas: Hoja[], mapeo: Mapeo): FilaClasificada[] {
  const res: FilaClasificada[] = [];
  /** Fecha leída de cada fila de compra, para resolverla después con el contexto de todo el libro. */
  const fechas = new Map<FilaClasificada, FechaLeida | null>();
  for (const h of hojas) {
    const m = mapeo[h.nombre];
    if (!m || m.tipo === 'ignorar') continue;
    const cols = m.columnas;
    const moneda: Moneda = m.moneda ?? 'DOP';
    const colsExtras = columnasDeExtras(h, m);
    const enc = h.filas[m.fila_encabezado - 1] ?? [];
    for (let r = m.fila_encabezado; r < h.filas.length; r++) {
      const fila = h.filas[r];
      const num = r + 1;
      const get = (campo: Campo) => (cols[campo] !== undefined ? fila[cols[campo]!] : undefined);
      const celdas: FilaClasificada['celdas'] = {};
      for (const k of Object.keys(cols) as Campo[]) celdas[k] = celdaInfo(get(k));
      const base = { hoja: h.nombre, fila: num, celdas, conflictos: [] as string[] };

      const mapeadas = (Object.keys(cols) as Campo[]).filter((k) => k !== 'proveedor').map(get);
      const conDatos = mapeadas.filter((c) => c && c.v !== null && !(c.f && (c.v === 0 || c.v === '')));
      const todas = fila.filter((c) => c && c.v !== null);
      if (conDatos.length === 0) {
        res.push({ ...base, clasificacion: 'excluida', motivo: fila.some((c) => c?.f) ? 'Fila vacía con fórmulas' : todas.length ? 'Fila sin datos de producto (solo referencias o totales)' : 'Fila vacía', datos: {} });
        continue;
      }
      if (todas.some((c) => typeof c.v === 'string' && RE_SUBTOTAL.test(String(c.v)))) {
        res.push({ ...base, clasificacion: 'excluida', motivo: 'Subtotal o total', datos: {} });
        continue;
      }
      // Una fecha en la columna de código (p. ej. una fila de envío o de compra suelta) no es un código Lunett
      const celCodigo = get('codigo_producto');
      const codigoEsFecha = typeof celCodigo?.v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(celCodigo.v);
      if (codigoEsFecha) base.conflictos.push(`La columna de código tiene una fecha (${fechaDMA(String(celCodigo!.v))}): no se usa como código Lunett.`);
      const codigo = codigoEsFecha ? null : normalizarCodigo(texto(celCodigo));
      const desc = texto(get('descripcion')) || null;
      const numerico = (campo: Campo) => {
        const c = get(campo);
        if (!c) return null;
        if (c.error) {
          base.conflictos.push(`${CAMPOS[campo]}: la fórmula da error (${c.error}).`);
          return null;
        }
        if (c.sinResultado) {
          base.conflictos.push(`${CAMPOS[campo]}: fórmula sin resultado guardado; ábralo y guárdelo en Excel para obtener el valor.`);
          return null;
        }
        if (c.v === null || c.v === '') return null;
        const d = aDecimal(c.v);
        if (d === null) base.conflictos.push(`${CAMPOS[campo]}: "${c.v}" no es un número.`);
        return d;
      };

      if (m.tipo === 'compras' || m.tipo === 'productos') {
        if (!codigo && !desc) {
          res.push({ ...base, clasificacion: 'excluida', motivo: todas.length <= 2 ? 'Nota' : 'Sin código ni descripción', datos: {} });
          continue;
        }
      }

      if (m.tipo === 'compras') {
        const cantidad = numerico('cantidad');
        const costo = numerico('costo_unitario');
        const neto = numerico('costo_neto_unitario');
        const costoDop = numerico('costo_unitario_dop');
        const totalU = numerico('costo_total_unitario');
        if (!cantidad && !costo && !neto && !costoDop && !totalU) {
          res.push({ ...base, clasificacion: 'producto', motivo: 'Fila sin cantidad ni costo: se toma como ficha de producto', datos: { codigo_producto: codigo, descripcion: desc, categoria: texto(get('categoria')) || null, material: texto(get('material')) || null } });
          continue;
        }
        const cantInt = cantidad && cantidad.isInteger() && cantidad.gt(0) ? cantidad.toNumber() : null;
        if (cantidad && !cantInt) base.conflictos.push(`Cantidad "${cantidad.toString()}" no es un entero positivo.`);
        if (!cantidad) base.conflictos.push('Sin cantidad comprada.');

        // Costos: el descuento se toma UNA sola vez. Si hay costo después de descuento, ese manda y el % se deduce.
        const traza: string[] = [];
        let descPct: string | null = null;
        const netoOrigen = neto ?? null;
        if (costo && netoOrigen && costo.gt(0)) {
          const pct = netoOrigen.div(costo).sub(1).neg().mul(100).toDecimalPlaces(2);
          if (pct.lt(0)) base.conflictos.push(`El costo después de descuento (${netoOrigen}) es mayor que el costo de factura (${costo}): revise.`);
          else descPct = pct.toString();
          traza.push(`Costo de factura ${costo} ${moneda}; costo después de descuento ${netoOrigen} ${moneda} (descuento deducido: ${descPct ?? '—'} %). El descuento no se vuelve a aplicar.`);
        } else if (costo) {
          const d = numerico('descuento_pct');
          if (d && !d.isZero()) {
            // «Desc» puede ser fracción (0.2) o porcentaje (20)
            const pct = d.abs().lte(1) ? d.abs().mul(100) : d.abs();
            if (pct.gt(100)) base.conflictos.push(`Descuento "${d}" no válido.`);
            else descPct = pct.toDecimalPlaces(2).toString();
          }
          traza.push(`Costo de factura ${costo} ${moneda}${descPct ? `, descuento ${descPct} %` : ''}.`);
        }
        // Costo neto en DOP (centavos)
        let netoDopCent: number | null = null;
        if (moneda === 'DOP') {
          const n = netoOrigen ?? (costo && descPct ? costo.mul(aDecimal(100)!.sub(aDecimal(descPct)!)).div(100) : costo);
          netoDopCent = pesosACentavos(n?.toString());
        } else if (costoDop) {
          netoDopCent = pesosACentavos(costoDop.toString());
          traza.push(`Costo unitario en DOP según la columna «${texto(enc[cols.costo_unitario_dop!])}» del Excel: ${costoDop.toDecimalPlaces(2)} (conversión de la hoja, no recalculada).`);
        } else base.conflictos.push(`La hoja está en ${moneda} y la fila no tiene costo unitario en DOP: el costo en pesos queda pendiente.`);
        const envioCent = pesosACentavos(numerico('envio_unitario')?.toString());
        const empaqueCent = pesosACentavos(numerico('empaque_unitario')?.toString());
        // El empaque/regalo es una referencia para el precio de venta: no se suma al costo del producto.
        const totalExcel = pesosACentavos(totalU?.toString());
        let totalCent: number | null = null;
        if (netoDopCent != null) {
          totalCent = netoDopCent + (envioCent ?? 0);
          traza.push(`Costo unitario del producto = neto ${(netoDopCent / 100).toFixed(2)} + envío ${((envioCent ?? 0) / 100).toFixed(2)} = ${(totalCent / 100).toFixed(2)} DOP.` + (empaqueCent ? ` Empaque/regalo ${(empaqueCent / 100).toFixed(2)} aparte, solo para el precio.` : '') + ' Impuesto y comisión de tarjeta del Excel no se suman al costo (son gastos de venta).');
          if (totalExcel != null && totalExcel !== totalCent) traza.push(`El Excel muestra un costo total de ${(totalExcel / 100).toFixed(2)} DOP${empaqueCent && totalExcel === totalCent + empaqueCent ? ' (incluye el empaque/regalo)' : ''}.`);
        } else if (totalExcel != null) {
          totalCent = empaqueCent ? totalExcel - empaqueCent : totalExcel;
          traza.push(`Costo total unitario según el Excel: ${(totalExcel / 100).toFixed(2)} DOP` + (empaqueCent ? ` − empaque/regalo ${(empaqueCent / 100).toFixed(2)} = ${(totalCent / 100).toFixed(2)} DOP (el empaque no es costo).` : '.'));
        }
        const precioCel = get('precio_venta_final');
        const precio = numerico('precio_venta_final');
        if (precioCel?.f && precio) base.conflictos.push(`Precio final calculado por fórmula (${precioCel.f}): se usa el valor que Excel guardó (verifique que esté actualizado).`);
        const sugerido = numerico('precio_sugerido');

        const x = leerExtras(fila, colsExtras, cols.proveedor);
        const refMapeada = texto(get('referencia_im'));
        const pur = RE_PUR.exec(refMapeada);
        const ref = pur ? `PUR${pur[2]}` : refMapeada || x.ref;
        const secuencia = pur ? Number(pur[2]) : x.secuencia;
        const fechaCol = cols.fecha !== undefined ? leerFecha(get('fecha')) : null;
        if (cols.fecha !== undefined && get('fecha')?.v != null && !fechaCol) base.conflictos.push(`Fecha "${get('fecha')!.v}" no reconocida.`);
        const fecha = fechaCol ?? (cols.fecha === undefined ? x.fecha : null);
        const notas = [...x.notas, ...x.exps.map((e) => `Gasto relacionado ${e}`)];
        if (texto(get('notas'))) notas.unshift(texto(get('notas')));
        const fc: FilaClasificada = {
          ...base,
          clasificacion: 'compra',
          motivo: null,
          datos: {
            codigo_producto: codigo,
            codigo_proveedor: texto(get('codigo_proveedor')) || null,
            descripcion: desc,
            cantidad: cantInt,
            moneda_origen: moneda,
            costo_unitario: costo?.toString() ?? null,
            costo_neto_unitario: netoOrigen?.toString() ?? null,
            descuento_pct: descPct,
            costo_neto_cent: netoDopCent,
            importe_linea: numerico('importe_linea')?.toString() ?? null,
            envio_unitario_cent: envioCent,
            empaque_unitario_cent: empaqueCent,
            costo_total_unitario_cent: totalCent,
            precio_sugerido_cent: pesosACentavos(sugerido?.toString()),
            precio_venta_final_cent: pesosACentavos(precio?.toString()),
            precio_es_formula: !!precioCel?.f,
            fecha: null,
            fecha_excel: fecha?.crudo ?? null,
            fecha_sugerida: null,
            fecha_estado: null,
            numero_factura: texto(get('numero_factura')) || null,
            referencia_im: ref || null,
            secuencia: secuencia ?? null,
            proveedor: x.proveedor || m.proveedor || h.nombre,
            categoria: texto(get('categoria')) || null,
            material: texto(get('material')) || null,
            notas: notas.length ? notas.join(' · ') : null,
            traza,
          },
        };
        fechas.set(fc, fecha);
        res.push(fc);
      } else if (m.tipo === 'productos') {
        res.push({ ...base, clasificacion: 'producto', motivo: null, datos: { codigo_producto: codigo, descripcion: desc, categoria: texto(get('categoria')) || null, material: texto(get('material')) || null } });
      } else if (m.tipo === 'ventas') {
        const cant = numerico('cantidad');
        let importe = numerico('importe');
        if (!importe) {
          const p = numerico('precio_venta_final');
          if (p) importe = p.mul(cant ?? 1);
        }
        res.push({
          ...base,
          clasificacion: 'venta',
          motivo: null,
          datos: { codigo_producto: codigo, descripcion: desc, fecha: aFecha(get('fecha')), documento: texto(get('numero_factura')) || null, cantidad: cant?.toString() ?? null, importe_cent: pesosACentavos(importe?.toString()) },
        });
      } else if (m.tipo === 'gastos') {
        const pur = fila.map((c) => (typeof c?.v === 'string' ? RE_PUR.exec(c.v.trim()) : null)).find(Boolean);
        if (pur) {
          res.push({ ...base, clasificacion: 'excluida', motivo: `Total de la compra PUR${pur[2]}: ya está en la hoja del proveedor, no es un gasto`, datos: {} });
          continue;
        }
        const imp = numerico('importe');
        if (!imp) {
          res.push({ ...base, clasificacion: 'excluida', motivo: 'Gasto sin importe', datos: {} });
          continue;
        }
        res.push({ ...base, clasificacion: 'gasto', motivo: null, datos: { fecha: aFecha(get('fecha')), concepto: texto(get('concepto')) || desc || texto(get('proveedor')) || null, importe_cent: pesosACentavos(imp.toString()) } });
      } else if (m.tipo === 'componentes') {
        const comp = normalizarCodigo(texto(get('componente')));
        const cant = numerico('cantidad_componente') ?? numerico('cantidad');
        if (!codigo || !comp) {
          res.push({ ...base, clasificacion: 'excluida', motivo: 'Falta el producto o el componente', datos: {} });
          continue;
        }
        res.push({ ...base, clasificacion: 'componente', motivo: null, datos: { producto: codigo, componente: comp, cantidad: cant?.toString() ?? '1' } });
      }
    }
    detectarPiezasCompuestas(h, m, res);
  }
  resolverFechas(hojas, mapeo, res, fechas);
  detectarConflictos(res);
  return res;
}

/**
 * Piezas armadas en el Excel: una fila sin código justo debajo de un producto cuyas fórmulas de ganancia
 * suman también esa fila (p. ej. R2 = P2 − (I2 + I3)). Es un componente (cadena, argolla…) de la pieza de arriba.
 */
function detectarPiezasCompuestas(h: Hoja, m: MapeoHoja, filas: FilaClasificada[]) {
  const limite = m.columnas.proveedor ?? h.columnas;
  const porFila = new Map(filas.filter((f) => f.hoja === h.nombre && f.clasificacion === 'compra').map((f) => [f.fila, f]));
  for (const [num, f] of porFila) {
    const sig = porFila.get(num + 1);
    if (!sig || !f.datos.codigo_producto) continue;
    const cel = (h.filas[num - 1] ?? []).slice(0, limite);
    const ref = cel.find((c) => c?.f && patronFormula(c.f, num).includes('{f+1}'));
    if (!ref) continue;
    const padre = f.datos.codigo_producto as string;
    const hijo = (sig.datos.codigo_producto as string | null) ?? null;
    sig.datos.componente_de = padre;
    f.datos.pieza_compuesta = true;
    f.conflictos.push(`Pieza compuesta: las fórmulas de ganancia de esta fila (${ref.f}) incluyen la fila ${num + 1} (${hijo ?? sig.datos.descripcion ?? 'sin código'}). El costo total de la pieza es la suma de ambas.`);
    sig.conflictos.push(`Componente de ${padre} (fila ${num}): ${hijo ? 'tiene su propio código' : 'no tiene código Lunett'}. Se importa como línea de costo de la misma compra; relaciónelo en Componentes si se vende armado.`);
  }
}

/**
 * Fechas de compra. Nunca se corrige en silencio:
 *  - Texto «d/m/aa» → día/mes (como se escribe en República Dominicana).
 *  - Celda de fecha con día > 12 o día = mes → sin ambigüedad.
 *  - Celda de fecha con día ≤ 12 en un libro que también tiene fechas escritas como texto: Excel pudo leer «3/12/25»
 *    como 12 de marzo. Se compara con las fechas seguras de las compras vecinas (por número PUR o, sin PUR, por las
 *    filas de alrededor). Si solo la versión invertida encaja → se sugiere; si ninguna o ambas → pendiente.
 *  - Fila sin fecha dentro de un bloque continuo (misma referencia) → se sugiere la de la fila anterior.
 *  - Fecha muy fuera del orden de los números PUR → pendiente (posible error de escritura).
 * Como en Lunett las fechas son siempre día/mes/año, una inversión confirmada por las vecinas se corrige (y se avisa);
 * la hoja puede configurarse para dejarlas pendientes. Las ambiguas y las heredadas nunca se deciden solas
 * (las heredadas solo si se elige «usar la fecha de la fila anterior»).
 */
function resolverFechas(hojas: Hoja[], mapeo: Mapeo, filas: FilaClasificada[], leidas: Map<FilaClasificada, FechaLeida | null>) {
  const compras = filas.filter((f) => f.clasificacion === 'compra');
  // ¿Hay indicios de que el libro mezcla fechas escritas como texto (d/m) con celdas de fecha?
  const hayTexto = [...leidas.values()].some((f) => f?.tipo === 'texto');
  const hayFecha = [...leidas.values()].some((f) => f?.tipo === 'fecha');
  const mezcla = hayTexto && hayFecha;

  // Anclas seguras por número PUR, de todas las hojas (incluidas las ignoradas, como «Gastos»).
  const anclas = new Map<number, string>();
  const segura = (f: FechaLeida | null) => !!f && !(mezcla && puedeEstarInvertida(f));
  for (const f of compras) {
    const l = leidas.get(f) ?? null;
    if (segura(l) && f.datos.secuencia != null && !anclas.has(f.datos.secuencia as number)) anclas.set(f.datos.secuencia as number, l!.iso);
  }
  for (const h of hojas) {
    if (mapeo[h.nombre] && mapeo[h.nombre].tipo === 'compras') continue;
    for (const fila of h.filas) {
      let pur: number | null = null;
      let fecha: FechaLeida | null = null;
      for (const c of fila) {
        if (typeof c?.v !== 'string') continue;
        const p = RE_PUR.exec(c.v.trim());
        if (p && pur === null) pur = Number(p[2]);
        else if (!fecha) fecha = leerFecha(c);
      }
      if (pur !== null && segura(fecha) && !anclas.has(pur)) anclas.set(pur, fecha!.iso);
    }
  }
  // Vecinas: hasta 4 fechas seguras antes y 4 después (por número PUR o, sin PUR, por bloques de filas de la hoja).
  // Se usan varias porque el orden PUR no es perfectamente cronológico: una sola vecina errónea no debe decidir.
  const K = 4, TOLERANCIA = 45;
  const purs = [...anclas.entries()].sort((a, b) => a[0] - b[0]);
  const vecinasPUR = (p: number) => ({
    antes: purs.filter(([q]) => q < p).slice(-K).map(([, f]) => f),
    despues: purs.filter(([q]) => q > p).slice(0, K).map(([, f]) => f),
  });
  const porHoja = new Map<string, FilaClasificada[]>();
  for (const f of compras) porHoja.set(f.hoja, [...(porHoja.get(f.hoja) ?? []), f]);
  for (const fs of porHoja.values()) fs.sort((a, b) => a.fila - b.fila);
  const bloques = new Map<string, { fila: number; iso: string }[]>();
  for (const [hoja, fs] of porHoja) {
    const b: { fila: number; iso: string }[] = [];
    for (const f of fs) {
      const l = leidas.get(f) ?? null;
      if (segura(l) && b[b.length - 1]?.iso !== l!.iso) b.push({ fila: f.fila, iso: l!.iso });
    }
    bloques.set(hoja, b);
  }
  const vecinasFilas = (f: FilaClasificada) => {
    const b = bloques.get(f.hoja)!;
    return { antes: b.filter((x) => x.fila < f.fila).slice(-K).map((x) => x.iso), despues: b.filter((x) => x.fila > f.fila).slice(0, K).map((x) => x.iso) };
  };
  /** Cuántas vecinas contradicen la fecha x por más de 45 días. */
  const contradicciones = (x: string, v: { antes: string[]; despues: string[] }) =>
    v.antes.filter((a) => dias(a, x) > TOLERANCIA).length + v.despues.filter((b) => dias(x, b) > TOLERANCIA).length;

  for (const fs of porHoja.values()) {
    let anterior: FilaClasificada | null = null;
    for (const f of fs) {
      const l = leidas.get(f) ?? null;
      const d = f.datos;
      const sec = d.secuencia as number | null;
      if (l) {
        if (mezcla && puedeEstarInvertida(l)) {
          const alt = invertir(l.iso);
          const v = sec != null ? vecinasPUR(sec) : vecinasFilas(f);
          const cS = contradicciones(l.iso, v), cA = contradicciones(alt, v);
          const ctx = sec != null ? 'las compras PUR vecinas' : 'las filas vecinas';
          if (cS < cA) {
            d.fecha = l.iso;
            d.fecha_estado = 'excel';
          } else if (cA < cS) {
            d.fecha_estado = 'invertida';
            d.fecha_sugerida = alt;
            f.conflictos.push(`Fecha dudosa: Excel guardó ${fechaLegible(l.iso)}, pero por ${ctx} parece ${fechaLegible(alt)} (día y mes invertidos).`);
          } else {
            d.fecha_estado = 'ambigua';
            f.conflictos.push(`Fecha ambigua: ${fechaLegible(l.iso)} o ${fechaLegible(alt)}; ${ctx} no permiten decidir. Queda pendiente: corríjala en el Excel o en la compra.`);
          }
        } else {
          d.fecha = l.iso;
          d.fecha_estado = 'excel';
          if (sec != null) {
            const v = vecinasPUR(sec);
            if (contradicciones(l.iso, v) >= 3) {
              d.fecha = null;
              d.fecha_estado = 'fuera_de_orden';
              f.conflictos.push(`Fecha ${fechaLegible(l.iso)} fuera del orden de las compras PUR vecinas (${[...v.antes, ...v.despues].map(fechaLegible).join(', ')}): posible error de escritura. Queda pendiente.`);
            }
          }
        }
      } else {
        const a = anterior;
        const contiguo = a && a.fila === f.fila - 1 && (a.datos.referencia_im ?? null) === (d.referencia_im ?? null);
        const fa = contiguo ? ((a!.datos.fecha as string | null) ?? (a!.datos.fecha_sugerida as string | null)) : null;
        if (fa) {
          d.fecha_estado = 'heredada';
          d.fecha_sugerida = fa;
          // Pertenece a la misma compra que la fila anterior
          d.fecha_excel_grupo = a!.datos.fecha_excel_grupo ?? a!.datos.fecha_excel;
          f.conflictos.push(`Sin fecha en la fila: por estar en el mismo bloque que la fila ${a!.fila}, se sugiere ${fechaLegible(fa)}.`);
        } else {
          d.fecha_estado = 'sin_fecha';
          f.conflictos.push('Sin fecha de compra: el precio quedará pendiente de revisión.');
        }
      }
      const mh = mapeo[f.hoja];
      if (d.fecha_estado === 'invertida' && (mh?.fechas_invertidas ?? 'leer_dma') === 'leer_dma') {
        // Regla de Lunett: las fechas son siempre día/mes/año. Si Excel guardó el mes como día, se corrige leyéndola como d/m/a.
        d.fecha = d.fecha_sugerida;
        d.fecha_estado = 'corregida_dma';
        f.conflictos.push(`Se lee como día/mes/año: ${fechaLegible(d.fecha_sugerida as string)}.`);
      } else if (d.fecha_estado === 'heredada' && mh?.fechas_dudosas === 'aceptar_sugeridas') {
        d.fecha = d.fecha_sugerida;
        f.conflictos.push(`Se usa la fecha sugerida ${fechaLegible(d.fecha_sugerida as string)} (elegido en el mapeo).`);
      }
      anterior = f;
    }
  }
}

/** Conflictos entre filas: códigos repetidos (reposiciones), descripciones distintas, fechas y precios. */
function detectarConflictos(filas: FilaClasificada[]) {
  const porCodigo = new Map<string, FilaClasificada[]>();
  for (const f of filas) {
    if (f.clasificacion !== 'compra') continue;
    const c = f.datos.codigo_producto as string | null;
    if (!c) {
      if (!f.datos.componente_de) f.conflictos.push('Sin código Lunett.');
      continue;
    }
    porCodigo.set(c, [...(porCodigo.get(c) ?? []), f]);
  }
  for (const [codigo, fs] of porCodigo) {
    if (fs.length < 2) continue;
    const descs = new Set(fs.map((f) => String(f.datos.descripcion ?? '').toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean));
    if (descs.size > 1) for (const f of fs) f.conflictos.push(`El código ${codigo} aparece con descripciones distintas: confirme que es el mismo producto.`);
    const clave = (f: FilaClasificada) => `${f.hoja}|${f.datos.proveedor}|${f.datos.fecha_excel}|${f.datos.referencia_im}|${f.datos.numero_factura}|${f.datos.cantidad}|${f.datos.costo_unitario}`;
    const claves = new Map<string, number>();
    for (const f of fs) claves.set(clave(f), (claves.get(clave(f)) ?? 0) + 1);
    const compras = new Set(fs.map((f) => claveGrupo(f.hoja, f.datos))).size;
    for (const f of fs) {
      if ((claves.get(clave(f)) ?? 0) > 1) f.conflictos.push('Fila idéntica a otra de la misma compra (proveedor, fecha, referencia, cantidad y costo): posible duplicado.');
      else if (compras > 1) f.conflictos.push(`Reposición: el código ${codigo} tiene ${compras} compras en el archivo.`);
    }
    const precios = new Set(fs.map((f) => f.datos.precio_venta_final_cent).filter((p) => p != null));
    if (precios.size > 1) for (const f of fs) f.conflictos.push(`Precios finales distintos para ${codigo} en el archivo: se usará el de la compra más reciente por fecha.`);
  }
}

/**
 * Clave estable de una compra histórica. Con referencia de Invoice Manager (PUR…): hoja + referencia.
 * Sin ella: hoja + proveedor + fecha tal como está escrita en el Excel + factura. Nunca la posición de la fila,
 * y nunca la fecha interpretada (así, aceptar o no una fecha sugerida no crea otra compra).
 */
export function claveGrupo(hoja: string, d: Record<string, unknown>) {
  if (d.referencia_im) return [hoja, 'ref', String(d.referencia_im).toUpperCase()].join('|');
  return [hoja, String(d.proveedor ?? '').toLowerCase(), d.fecha_excel_grupo ?? d.fecha_excel ?? d.fecha ?? 'sin_fecha', String(d.numero_factura ?? 'sin_factura').toLowerCase()].join('|');
}

export function resumenVistaPrevia(filas: FilaClasificada[]) {
  const cuenta = (t: string) => filas.filter((f) => f.clasificacion === t).length;
  const compras = filas.filter((f) => f.clasificacion === 'compra');
  const grupos = new Set(compras.map((f) => claveGrupo(f.hoja, f.datos)));
  // Simulación del precio vigente por código con las filas del archivo
  const porCodigo = new Map<string, LineaCandidata[]>();
  let idGrupo = 0;
  const ids = new Map<string, number>();
  for (const f of compras) {
    const c = f.datos.codigo_producto as string | null;
    if (!c) continue;
    const g = claveGrupo(f.hoja, f.datos);
    if (!ids.has(g)) ids.set(g, ++idGrupo);
    porCodigo.set(c, [
      ...(porCodigo.get(c) ?? []),
      {
        id_compra: ids.get(g)!,
        id_linea_compra: f.fila,
        fecha_compra: (f.datos.fecha as string) ?? null,
        secuencia_compra: (f.datos.secuencia as number) ?? null,
        proveedor: f.datos.proveedor as string,
        numero_factura: (f.datos.numero_factura as string) ?? (f.datos.referencia_im as string) ?? null,
        precio_venta_final_cent: (f.datos.precio_venta_final_cent as number) ?? null,
        precio_estado: f.datos.precio_venta_final_cent != null ? 'aprobado' : 'pendiente',
        origen: 'excel',
        origen_hoja: f.hoja,
        origen_fila: f.fila,
      },
    ]);
  }
  const precios = [...porCodigo.entries()].map(([codigo, ls]) => ({ codigo, compras: new Set(ls.map((l) => l.id_compra)).size, seleccion: seleccionarPrecioVigente(ls) }));
  const estados = (e: string) => compras.filter((f) => f.datos.fecha_estado === e).length;
  return {
    filas: filas.length,
    compras_lineas: compras.length,
    compras_agrupadas: grupos.size,
    compras_con_referencia_im: new Set(compras.filter((f) => f.datos.referencia_im).map((f) => claveGrupo(f.hoja, f.datos))).size,
    productos: new Set([...compras, ...filas.filter((f) => f.clasificacion === 'producto')].map((f) => f.datos.codigo_producto).filter(Boolean)).size,
    ventas: cuenta('venta'),
    gastos: cuenta('gasto'),
    componentes: cuenta('componente'),
    excluidas: cuenta('excluida'),
    con_conflictos: filas.filter((f) => f.conflictos.some((c) => !c.startsWith('Reposición'))).length,
    codigos_con_reposiciones: precios.filter((p) => p.compras > 1).length,
    fechas: {
      del_excel: estados('excel'),
      corregidas_dia_mes: estados('corregida_dma'),
      invertidas_pendientes: estados('invertida'),
      heredadas: estados('heredada'),
      ambiguas: estados('ambigua'),
      fuera_de_orden: estados('fuera_de_orden'),
      sin_fecha: estados('sin_fecha'),
      usadas: compras.filter((f) => f.datos.fecha).length,
    },
    piezas_compuestas: compras.filter((f) => f.datos.pieza_compuesta).length,
    precios_vigentes: precios.filter((p) => p.seleccion.estado === 'vigente').length,
    precios_pendientes: precios.filter((p) => p.seleccion.estado !== 'vigente'),
  };
}

// ---------------------------------------------------------------- Aplicación

/**
 * Aplica una importación ya previsualizada. Idempotente:
 *  - una compra histórica se identifica por su referencia PUR o por hoja+proveedor+fecha escrita+factura (origen_ref);
 *    si esa clave cambió (p. ej. se corrigió la fecha en el Excel) pero la compra ya existe con las mismas líneas, se reconoce
 *  - una línea por su compra+código+cantidad+costo+ocurrencia (origen_ref)
 * Volver a aplicar el mismo archivo (o una versión nueva) no duplica compras ni líneas.
 * Las compras importadas son "referencia_historica": NO aumentan inventario (Invoice Manager es la fuente del stock).
 * Un precio aprobado en la aplicación después de la importación no se sobrescribe en silencio: se informa el conflicto.
 * Una fecha completada o corregida en la aplicación tampoco se sobrescribe.
 */
export function aplicarImportacion(db: DB, importacionId: number, usuarioId: number | null) {
  const imp = db.prepare('SELECT * FROM importaciones WHERE id = ?').get(importacionId) as { estado: string; archivo_nombre: string } | undefined;
  if (!imp) throw new ErrorUsuario('La importación no existe.', 404);
  if (imp.estado === 'aplicada') return JSON.parse((db.prepare('SELECT resumen_json FROM importaciones WHERE id=?').get(importacionId) as { resumen_json: string }).resumen_json);
  if (imp.estado !== 'vista_previa') throw new ErrorUsuario('Esta importación fue descartada.', 409);
  const filas = db.prepare('SELECT * FROM filas_importadas WHERE importacion_id = ? ORDER BY hoja, fila').all(importacionId) as {
    id: number; hoja: string; fila: number; clasificacion: string; datos_json: string; archivo: string;
  }[];
  const resumen = {
    compras_nuevas: 0, compras_existentes: 0, compras_reconocidas_por_contenido: 0, fechas_completadas: 0, conflictos_fecha: [] as string[],
    lineas_nuevas: 0, lineas_existentes: 0, precios_actualizados: 0, conflictos_precio: [] as string[], productos_nuevos: 0, ventas: 0, gastos: 0, componentes: 0,
    // Reimportar nunca modifica registros existentes: las diferencias solo se informan.
    lineas_no_agregadas: [] as string[], diferencias_producto: [] as string[],
  };

  db.transaction(() => {
    // 1. Compras: agrupar primero, luego crear o reconocer cada compra con todas sus líneas.
    const grupos = new Map<string, { f: (typeof filas)[number]; d: Record<string, any> }[]>();
    for (const f of filas) {
      if (f.clasificacion !== 'compra') continue;
      const d = JSON.parse(f.datos_json);
      const g = claveGrupo(f.hoja, d);
      grupos.set(g, [...(grupos.get(g) ?? []), { f, d }]);
    }
    const firma = (ls: { codigo: string | null; cantidad: number | null; costo: string | null }[]) =>
      ls.map((l) => `${l.codigo ?? ''}|${l.cantidad ?? ''}|${l.costo ?? ''}`).sort().join('\n');
    for (const [g, items] of grupos) {
      const refCompra = `excel:${g}`;
      const d0 = items[0].d;
      const fechaGrupo = items.map((i) => i.d.fecha as string | null).find(Boolean) ?? null;
      const hayFechasDistintas = new Set(items.map((i) => i.d.fecha).filter(Boolean)).size > 1;
      let comp = db.prepare('SELECT id_compra, fecha_compra, origen_ref FROM compras WHERE origen_ref = ?').get(refCompra) as { id_compra: number; fecha_compra: string | null; origen_ref: string } | undefined;
      let porContenido = false;
      let esNueva = false;
      if (!comp && !d0.referencia_im) {
        // ¿Ya existe con otra clave (fecha o proveedor corregidos en el Excel)? Se reconoce por el contenido de sus líneas.
        const nuevas = firma(items.map((i) => ({ codigo: i.d.codigo_producto, cantidad: i.d.cantidad, costo: i.d.costo_unitario ?? (i.d.costo_neto_cent != null ? String(i.d.costo_neto_cent / 100) : null) })));
        const candidatas = db
          .prepare(`SELECT DISTINCT c.id_compra, c.fecha_compra, c.origen_ref FROM compras c JOIN lineas_compra l ON l.id_compra = c.id_compra
                    WHERE c.origen = 'excel' AND c.referencia_invoice_manager IS NULL AND l.origen_hoja = ?`)
          .all(items[0].f.hoja) as { id_compra: number; fecha_compra: string | null; origen_ref: string }[];
        const usadas = new Set([...grupos.keys()].map((k) => `excel:${k}`));
        for (const c of candidatas) {
          if (usadas.has(c.origen_ref)) continue;
          const ls = db.prepare('SELECT codigo_producto codigo, cantidad_comprada cantidad, costo_origen_excel costo FROM lineas_compra WHERE id_compra = ?').all(c.id_compra) as { codigo: string | null; cantidad: number | null; costo: string | null }[];
          if (firma(ls) === nuevas) {
            // Se reconoce por contenido sin modificar la compra existente.
            comp = c;
            porContenido = true;
            resumen.compras_reconocidas_por_contenido++;
            break;
          }
        }
      }
      if (!comp) {
        const notas = [`Importada del Excel "${items[0].f.archivo}", hoja "${items[0].f.hoja}".`, d0.moneda_origen && d0.moneda_origen !== 'DOP' ? `Factura en ${d0.moneda_origen}: costos guardados en DOP según la conversión del Excel.` : 'Costos tal como figuran en el Excel.'];
        if (hayFechasDistintas) notas.push('Las filas de esta compra tienen fechas distintas en el Excel: revise.');
        const r = db
          .prepare(
            `INSERT INTO compras (proveedor, proveedor_id, numero_factura, fecha_compra, secuencia_compra, moneda, estado_compra, origen, origen_ref, extraccion_estado, impuesto_tratamiento, referencia_invoice_manager, notas, confirmada_en)
             VALUES (?,?,?,?,?, 'DOP', 'referencia_historica', 'excel', ?, 'manual', 'incluido', ?, ?, ?)`,
          )
          .run(d0.proveedor, asegurarProveedor(db, d0.proveedor), d0.numero_factura, fechaGrupo, d0.secuencia ?? null, refCompra, d0.referencia_im ?? null, notas.join(' '), ahora());
        comp = { id_compra: Number(r.lastInsertRowid), fecha_compra: fechaGrupo, origen_ref: refCompra };
        resumen.compras_nuevas++;
        esNueva = true;
      } else {
        resumen.compras_existentes++;
        if (!comp.fecha_compra && fechaGrupo) {
          resumen.conflictos_fecha.push(`${d0.referencia_im ?? d0.proveedor} (hoja ${items[0].f.hoja}): la compra no tiene fecha y el Excel dice ${fechaDMA(fechaGrupo)}. No se cambió: corríjala en la compra si lo desea.`);
        } else if (comp.fecha_compra && fechaGrupo && comp.fecha_compra !== fechaGrupo) {
          resumen.conflictos_fecha.push(`${d0.referencia_im ?? d0.proveedor} (hoja ${items[0].f.hoja}): el Excel dice ${fechaDMA(fechaGrupo)} y la compra tiene ${fechaDMA(comp.fecha_compra)}. No se cambió.`);
        }
      }

      const existia = !esNueva;
      const ocurrencias = new Map<string, number>();
      for (const { f, d } of items) {
        if (existia && porContenido) {
          // Compra ya importada (reconocida por su contenido): no se toca ninguna de sus líneas.
          resumen.lineas_existentes++;
          db.prepare('UPDATE filas_importadas SET entidad_ref = ? WHERE id = ?').run(`compra:${comp.id_compra}`, f.id);
          continue;
        }
        const costoRef = d.costo_unitario ?? (d.costo_neto_cent != null ? String(d.costo_neto_cent / 100) : null);
        const baseLinea = `${comp.origen_ref}|${d.codigo_producto ?? d.descripcion}|${d.cantidad}|${costoRef}`;
        const n = (ocurrencias.get(baseLinea) ?? 0) + 1;
        ocurrencias.set(baseLinea, n);
        const refLinea = `${baseLinea}|${n}`;
        const existente = db.prepare('SELECT * FROM lineas_compra WHERE origen_ref = ?').get(refLinea) as
          | { id_linea_compra: number; precio_venta_final_cent: number | null; precio_aprobado_en: string | null }
          | undefined;
        const estadoPrecio = d.precio_venta_final_cent != null ? 'aprobado' : 'pendiente';
        let ref: string | null;
        if (!existente && existia) {
          // Fila nueva dentro de una compra ya importada: no se añade a ese registro existente.
          resumen.lineas_no_agregadas.push(`${d.codigo_producto ?? d.descripcion ?? 'sin código'} (hoja ${f.hoja}, fila ${f.fila}): pertenece a una compra ya importada (#${comp.id_compra}). No se añadió.`);
          db.prepare('UPDATE filas_importadas SET entidad_ref = ? WHERE id = ?').run(null, f.id);
          continue;
        }
        if (!existente) {
          if (d.codigo_producto && !db.prepare('SELECT 1 FROM productos WHERE codigo=?').get(d.codigo_producto)) {
            asegurarProducto(db, d.codigo_producto, d.descripcion);
            resumen.productos_nuevos++;
          }
          // Moneda de la compra = DOP. En hojas en otra moneda, el costo de origen guardado es el DOP del Excel
          // (el valor en la moneda original queda en la traza) para no confundir monedas.
          const dop = d.moneda_origen === 'DOP' || !d.moneda_origen;
          const costoOrigen = dop ? (d.costo_unitario ?? (d.costo_neto_cent != null ? String(d.costo_neto_cent / 100) : null)) : d.costo_neto_cent != null ? String(d.costo_neto_cent / 100) : null;
          const traza = [`Excel "${f.archivo}", hoja "${f.hoja}", fila ${f.fila}.`, ...(d.traza ?? []), ...(d.notas ? [`Notas del Excel: ${d.notas}`] : []), ...(d.componente_de ? [`Componente de ${d.componente_de}.`] : [])];
          const r = db
            .prepare(
              `INSERT INTO lineas_compra (id_compra, orden, codigo_producto, codigo_proveedor, descripcion_original, cantidad_comprada, costo_unitario_origen, costo_origen_excel,
               importe_linea_origen, descuento_pct, costo_unitario_neto_cent, envio_unitario_cent, empaque_unitario_cent, costo_unitario_total_cent, precio_sugerido_cent, precio_venta_final_cent, precio_estado,
               calculo_traza, origen_ref, origen_hoja, origen_fila, origen_archivo)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .run(
              comp.id_compra, f.fila, d.codigo_producto, d.codigo_proveedor, d.descripcion, d.cantidad, costoOrigen, costoRef,
              dop ? d.importe_linea : null, dop ? d.descuento_pct : null, d.costo_neto_cent ?? null, d.envio_unitario_cent, d.empaque_unitario_cent ?? null, d.costo_total_unitario_cent,
              d.precio_sugerido_cent ?? null, d.precio_venta_final_cent, estadoPrecio, JSON.stringify(traza), refLinea, f.hoja, f.fila, f.archivo,
            );
          ref = `linea:${r.lastInsertRowid}`;
          resumen.lineas_nuevas++;
        } else {
          ref = `linea:${existente.id_linea_compra}`;
          resumen.lineas_existentes++;
          if (d.precio_venta_final_cent != null && d.precio_venta_final_cent !== existente.precio_venta_final_cent) {
            resumen.conflictos_precio.push(
              `${d.codigo_producto ?? d.descripcion} (hoja ${f.hoja}, fila ${f.fila}): el Excel dice ${d.precio_venta_final_cent / 100} y la aplicación tiene ${existente.precio_venta_final_cent != null ? existente.precio_venta_final_cent / 100 : 'sin precio'}${existente.precio_aprobado_en ? ` (aprobado el ${fechaDMA(existente.precio_aprobado_en)})` : ''}. No se cambió.`,
            );
          }
        }
        db.prepare('UPDATE filas_importadas SET entidad_ref = ? WHERE id = ?').run(ref, f.id);
      }
    }

    // 2. Resto de filas
    for (const f of filas) {
      if (f.clasificacion === 'compra') continue;
      const d = JSON.parse(f.datos_json);
      let ref: string | null = null;
      if (f.clasificacion === 'producto' && d.codigo_producto) {
        const existe = db.prepare('SELECT * FROM productos WHERE codigo=?').get(d.codigo_producto) as { categoria: string | null; material: string | null } | undefined;
        if (!existe) {
          asegurarProducto(db, d.codigo_producto, d.descripcion);
          resumen.productos_nuevos++;
        }
        // Nunca modifica una ficha existente: las diferencias solo se informan.
        if (existe && ((d.categoria && d.categoria !== existe.categoria) || (d.material && d.material !== existe.material)))
          resumen.diferencias_producto.push(`${d.codigo_producto} (hoja ${f.hoja}, fila ${f.fila}): el Excel indica ${[d.categoria && `categoría «${d.categoria}»`, d.material && `material «${d.material}»`].filter(Boolean).join(' y ')}. No se cambió la ficha.`);
        ref = `producto:${d.codigo_producto}`;
      } else if (f.clasificacion === 'venta') {
        const docVenta = d.documento ?? `excel:${f.hoja}`;
        const r = db
          .prepare(`INSERT INTO ventas (sistema_origen, documento_venta, linea_ref, fecha, producto_codigo, descripcion, cantidad, total_cent, importacion_id) VALUES ('excel',?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
          .run(docVenta, `${f.hoja}:${d.codigo_producto ?? d.descripcion}:${d.fecha}:${d.cantidad}:${d.importe_cent}`, d.fecha, d.codigo_producto, d.descripcion, d.cantidad, d.importe_cent, importacionId);
        resumen.ventas += r.changes;
      } else if (f.clasificacion === 'gasto') {
        const r = db
          .prepare('INSERT INTO gastos (fecha, concepto, importe_cent, origen_ref, importacion_id) VALUES (?,?,?,?,?) ON CONFLICT(origen_ref) DO NOTHING')
          .run(d.fecha, d.concepto, d.importe_cent, `excel:${f.hoja}:${d.fecha}:${d.concepto}:${d.importe_cent}`, importacionId);
        resumen.gastos += r.changes;
      } else if (f.clasificacion === 'componente') {
        asegurarProducto(db, d.producto, null);
        asegurarProducto(db, d.componente, null);
        const r = db.prepare('INSERT INTO componentes (producto_codigo, componente_codigo, cantidad) VALUES (?,?,?) ON CONFLICT DO NOTHING').run(d.producto, d.componente, d.cantidad);
        resumen.componentes += r.changes;
      }
      if (ref) db.prepare('UPDATE filas_importadas SET entidad_ref = ? WHERE id = ?').run(ref, f.id);
    }
    db.prepare(`UPDATE importaciones SET estado='aplicada', aplicada_en=?, resumen_json=? WHERE id=?`).run(ahora(), JSON.stringify(resumen), importacionId);
  })();
  auditar(db, usuarioId, 'importacion.aplicar', 'importacion', importacionId, resumen);
  return resumen;
}
