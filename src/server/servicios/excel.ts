import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { aDecimal, pesosACentavos } from '../dominio/dinero.js';
import { seleccionarPrecioVigente, LineaCandidata } from '../dominio/precios.js';
import { Hoja, Celda, letraColumna, patronFormula, texto, aFecha } from './tablas.js';
import { asegurarProducto } from './productos.js';
import { asegurarProveedor, normalizarCodigo } from './compras.js';
import { ErrorUsuario } from './documentos.js';

// ---------------------------------------------------------------- Análisis

export const CAMPOS = {
  codigo_producto: 'Código Lunett',
  codigo_proveedor: 'Código / referencia del proveedor',
  descripcion: 'Descripción',
  cantidad: 'Cantidad comprada',
  costo_unitario: 'Costo unitario (factura)',
  descuento_pct: 'Descuento %',
  importe_linea: 'Importe de la línea',
  envio_unitario: 'Envío unitario',
  costo_total_unitario: 'Costo total unitario',
  precio_venta_final: 'Precio de venta final',
  fecha: 'Fecha de compra',
  numero_factura: 'Número de factura',
  proveedor: 'Proveedor',
  categoria: 'Categoría',
  material: 'Material',
  concepto: 'Concepto (gastos)',
  importe: 'Importe (gastos / ventas)',
  componente: 'Código del componente',
  cantidad_componente: 'Cantidad del componente',
  notas: 'Notas',
} as const;
export type Campo = keyof typeof CAMPOS;

const PALABRAS: [Campo, RegExp][] = [
  ['codigo_proveedor', /(c[oó]d(igo)?\.?\s*(del\s*)?prov|ref(erencia)?\b|^ref)/i],
  ['codigo_producto', /(c[oó]d(igo)?\.?\s*(lunett)?$|^c[oó]digo\b|^cod\b|sku)/i],
  ['descripcion', /(descrip|art[ií]culo|^producto|^nombre)/i],
  ['cantidad_componente', /cant.*compon/i],
  ['componente', /componente/i],
  ['cantidad', /(^cant|cantidad|qty|unidades)/i],
  ['precio_venta_final', /(precio\s*(de\s*)?venta|pvp|precio\s*final|p\.?\s*venta)/i],
  ['costo_total_unitario', /(costo\s*(total|final)|costo\s*c\/?\s*env)/i],
  ['envio_unitario', /(env[ií]o|flete|courier)/i],
  ['descuento_pct', /(desc|dscto)/i],
  ['costo_unitario', /(costo|precio\s*(de\s*)?compra|precio\s*unit|p\.?\s*unit)/i],
  ['importe_linea', /(importe|total\s*l[ií]nea|subtotal|^total$)/i],
  ['fecha', /fecha/i],
  ['numero_factura', /(factura|no\.?\s*fact|n[uú]m.*fact|invoice)/i],
  ['proveedor', /proveedor|suplidor/i],
  ['categoria', /categor/i],
  ['material', /material/i],
  ['concepto', /concepto|gasto/i],
  ['notas', /nota|observ|coment/i],
];

export interface AnalisisHoja {
  nombre: string;
  filas: number;
  columnas: number;
  fila_encabezado: number; // 1-based
  encabezados: { col: number; letra: string; texto: string; sugerido: Campo | null }[];
  formulas: { col: number; letra: string; encabezado: string; patrones: { patron: string; ejemplo: string; filas: number }[]; sin_resultado: number; con_error: number }[];
  muestra: Celda[][];
  tipo_sugerido: TipoHoja;
}

export type TipoHoja = 'compras' | 'productos' | 'ventas' | 'gastos' | 'componentes' | 'ignorar';

function detectarEncabezado(h: Hoja): number {
  for (let i = 0; i < Math.min(h.filas.length, 20); i++) {
    const textos = h.filas[i].filter((c) => typeof c.v === 'string' && !c.f);
    const coincidencias = textos.filter((c) => PALABRAS.some(([, re]) => re.test(String(c.v)))).length;
    if (coincidencias >= 2) return i + 1;
  }
  const primera = h.filas.findIndex((f) => f.some((c) => c.v !== null));
  return primera >= 0 ? primera + 1 : 1;
}

function sugerirTipo(nombre: string, encabezados: { sugerido: Campo | null }[]): TipoHoja {
  const n = nombre.toLowerCase();
  const s = new Set(encabezados.map((e) => e.sugerido));
  if (/venta/.test(n)) return 'ventas';
  if (/gasto/.test(n)) return 'gastos';
  if (/compon|armad/.test(n) || s.has('componente')) return 'componentes';
  if (/resumen|instruc|tabla|lista|config/.test(n)) return 'ignorar';
  if (s.has('cantidad') && (s.has('costo_unitario') || s.has('costo_total_unitario'))) return 'compras';
  if (s.has('codigo_producto') && s.has('descripcion')) return 'productos';
  return 'ignorar';
}

export function analizarLibro(hojas: Hoja[]): AnalisisHoja[] {
  return hojas.map((h) => {
    const fe = detectarEncabezado(h);
    const filaEnc = h.filas[fe - 1] ?? [];
    const usados = new Set<Campo>();
    const encabezados = Array.from({ length: h.columnas }, (_, c) => {
      const t = texto(filaEnc[c]);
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
    return {
      nombre: h.nombre,
      filas: h.filas.length,
      columnas: h.columnas,
      fila_encabezado: fe,
      encabezados,
      formulas,
      muestra: h.filas.slice(fe, fe + 12),
      tipo_sugerido: sugerirTipo(h.nombre, encabezados),
    };
  });
}

// ---------------------------------------------------------------- Mapeo y vista previa

export interface MapeoHoja {
  tipo: TipoHoja;
  fila_encabezado: number;
  proveedor?: string | null; // por defecto: nombre de la hoja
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

export function clasificarFilas(hojas: Hoja[], mapeo: Mapeo): FilaClasificada[] {
  const res: FilaClasificada[] = [];
  for (const h of hojas) {
    const m = mapeo[h.nombre];
    if (!m || m.tipo === 'ignorar') continue;
    const cols = m.columnas;
    for (let r = m.fila_encabezado; r < h.filas.length; r++) {
      const fila = h.filas[r];
      const num = r + 1;
      const get = (campo: Campo) => (cols[campo] !== undefined ? fila[cols[campo]!] : undefined);
      const celdas: FilaClasificada['celdas'] = {};
      for (const k of Object.keys(cols) as Campo[]) celdas[k] = celdaInfo(get(k));
      const base = { hoja: h.nombre, fila: num, celdas, conflictos: [] as string[] };

      const mapeadas = (Object.keys(cols) as Campo[]).map(get);
      const conDatos = mapeadas.filter((c) => c && c.v !== null && !(c.f && (c.v === 0 || c.v === '')));
      const todas = fila.filter((c) => c && c.v !== null);
      if (conDatos.length === 0) {
        res.push({ ...base, clasificacion: 'excluida', motivo: fila.some((c) => c?.f) ? 'Fila vacía con fórmulas' : 'Fila vacía', datos: {} });
        continue;
      }
      if (todas.some((c) => typeof c.v === 'string' && RE_SUBTOTAL.test(String(c.v)))) {
        res.push({ ...base, clasificacion: 'excluida', motivo: 'Subtotal o total', datos: {} });
        continue;
      }
      const codigo = normalizarCodigo(texto(get('codigo_producto')));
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
          // Una sola celda de texto sin código ni descripción: nota.
          res.push({ ...base, clasificacion: 'excluida', motivo: todas.length <= 2 ? 'Nota' : 'Sin código ni descripción', datos: {} });
          continue;
        }
      }

      if (m.tipo === 'compras') {
        const cantidad = numerico('cantidad');
        const costo = numerico('costo_unitario');
        if (!cantidad && !costo && !numerico('costo_total_unitario')) {
          res.push({ ...base, clasificacion: 'producto', motivo: 'Fila sin cantidad ni costo: se toma como ficha de producto', datos: { codigo_producto: codigo, descripcion: desc, categoria: texto(get('categoria')) || null, material: texto(get('material')) || null } });
          continue;
        }
        const cantInt = cantidad && cantidad.isInteger() && cantidad.gt(0) ? cantidad.toNumber() : null;
        if (cantidad && !cantInt) base.conflictos.push(`Cantidad "${cantidad.toString()}" no es un entero positivo.`);
        const fecha = aFecha(get('fecha'));
        if (!fecha) base.conflictos.push(get('fecha')?.v ? `Fecha "${get('fecha')!.v}" no reconocida: queda pendiente.` : 'Sin fecha de compra: el precio quedará pendiente de revisión.');
        if (!codigo) base.conflictos.push('Sin código Lunett.');
        const precioCel = get('precio_venta_final');
        const precio = numerico('precio_venta_final');
        if (precioCel?.f && precio) base.conflictos.push('Precio final calculado por fórmula: se usa el valor que Excel guardó (verifique que esté actualizado).');
        res.push({
          ...base,
          clasificacion: 'compra',
          motivo: null,
          datos: {
            codigo_producto: codigo,
            codigo_proveedor: texto(get('codigo_proveedor')) || null,
            descripcion: desc,
            cantidad: cantInt,
            costo_unitario: costo?.toString() ?? null,
            descuento_pct: numerico('descuento_pct')?.toString() ?? null,
            importe_linea: numerico('importe_linea')?.toString() ?? null,
            envio_unitario_cent: pesosACentavos(numerico('envio_unitario')?.toString()),
            costo_total_unitario_cent: pesosACentavos(numerico('costo_total_unitario')?.toString()),
            precio_venta_final_cent: pesosACentavos(precio?.toString()),
            precio_es_formula: !!precioCel?.f,
            fecha,
            numero_factura: texto(get('numero_factura')) || null,
            proveedor: texto(get('proveedor')) || m.proveedor || h.nombre,
            categoria: texto(get('categoria')) || null,
            material: texto(get('material')) || null,
          },
        });
      } else if (m.tipo === 'productos') {
        res.push({ ...base, clasificacion: 'producto', motivo: null, datos: { codigo_producto: codigo, descripcion: desc, categoria: texto(get('categoria')) || null, material: texto(get('material')) || null } });
      } else if (m.tipo === 'ventas') {
        res.push({
          ...base,
          clasificacion: 'venta',
          motivo: null,
          datos: { codigo_producto: codigo, descripcion: desc, fecha: aFecha(get('fecha')), documento: texto(get('numero_factura')) || null, cantidad: numerico('cantidad')?.toString() ?? null, importe_cent: pesosACentavos(numerico('importe')?.toString()) },
        });
      } else if (m.tipo === 'gastos') {
        const imp = numerico('importe');
        if (!imp) {
          res.push({ ...base, clasificacion: 'excluida', motivo: 'Gasto sin importe', datos: {} });
          continue;
        }
        res.push({ ...base, clasificacion: 'gasto', motivo: null, datos: { fecha: aFecha(get('fecha')), concepto: texto(get('concepto')) || desc, importe_cent: pesosACentavos(imp.toString()) } });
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
  }
  detectarConflictos(res);
  return res;
}

/** Conflictos entre filas: códigos repetidos (reposiciones), descripciones distintas, fechas y precios. */
function detectarConflictos(filas: FilaClasificada[]) {
  const porCodigo = new Map<string, FilaClasificada[]>();
  for (const f of filas) {
    if (f.clasificacion !== 'compra') continue;
    const c = f.datos.codigo_producto as string | null;
    if (!c) continue;
    porCodigo.set(c, [...(porCodigo.get(c) ?? []), f]);
  }
  for (const [codigo, fs] of porCodigo) {
    if (fs.length < 2) continue;
    const descs = new Set(fs.map((f) => String(f.datos.descripcion ?? '').toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean));
    if (descs.size > 1) for (const f of fs) f.conflictos.push(`El código ${codigo} aparece con descripciones distintas: confirme que es el mismo producto.`);
    const claves = new Map<string, number>();
    for (const f of fs) {
      const k = `${f.datos.proveedor}|${f.datos.fecha}|${f.datos.numero_factura}|${f.datos.cantidad}|${f.datos.costo_unitario}`;
      claves.set(k, (claves.get(k) ?? 0) + 1);
    }
    for (const f of fs) {
      const k = `${f.datos.proveedor}|${f.datos.fecha}|${f.datos.numero_factura}|${f.datos.cantidad}|${f.datos.costo_unitario}`;
      if ((claves.get(k) ?? 0) > 1) f.conflictos.push('Fila idéntica a otra (mismo proveedor, fecha, factura, cantidad y costo): posible duplicado.');
      else f.conflictos.push(`Reposición: el código ${codigo} tiene ${fs.length} compras en el archivo.`);
    }
    const precios = new Set(fs.map((f) => f.datos.precio_venta_final_cent).filter((p) => p != null));
    if (precios.size > 1) for (const f of fs) f.conflictos.push(`Precios finales distintos para ${codigo} en el archivo: se usará el de la compra más reciente por fecha.`);
  }
}

/** Clave de agrupación de una compra histórica: proveedor + fecha + factura (nunca la posición). */
export function claveGrupo(hoja: string, d: Record<string, unknown>) {
  return [hoja, String(d.proveedor ?? '').toLowerCase(), d.fecha ?? 'sin_fecha', String(d.numero_factura ?? 'sin_factura').toLowerCase()].join('|');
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
        secuencia_compra: null,
        proveedor: f.datos.proveedor as string,
        numero_factura: (f.datos.numero_factura as string) ?? null,
        precio_venta_final_cent: (f.datos.precio_venta_final_cent as number) ?? null,
        precio_estado: f.datos.precio_venta_final_cent != null ? 'aprobado' : 'pendiente',
        origen: 'excel',
        origen_hoja: f.hoja,
        origen_fila: f.fila,
      },
    ]);
  }
  const precios = [...porCodigo.entries()].map(([codigo, ls]) => ({ codigo, compras: new Set(ls.map((l) => l.id_compra)).size, seleccion: seleccionarPrecioVigente(ls) }));
  return {
    filas: filas.length,
    compras_lineas: compras.length,
    compras_agrupadas: grupos.size,
    productos: new Set([...compras, ...filas.filter((f) => f.clasificacion === 'producto')].map((f) => f.datos.codigo_producto).filter(Boolean)).size,
    ventas: cuenta('venta'),
    gastos: cuenta('gasto'),
    componentes: cuenta('componente'),
    excluidas: cuenta('excluida'),
    con_conflictos: filas.filter((f) => f.conflictos.some((c) => !c.startsWith('Reposición'))).length,
    codigos_con_reposiciones: precios.filter((p) => p.compras > 1).length,
    precios_pendientes: precios.filter((p) => p.seleccion.estado !== 'vigente'),
  };
}

// ---------------------------------------------------------------- Aplicación

/**
 * Aplica una importación ya previsualizada. Idempotente:
 *  - una compra histórica se identifica por hoja+proveedor+fecha+factura (origen_ref)
 *  - una línea por su compra+código+cantidad+costo+ocurrencia (origen_ref)
 * Volver a aplicar el mismo archivo (o una versión nueva) no duplica compras ni líneas.
 * Las compras importadas son "referencia_historica": NO aumentan inventario (Invoice Manager es la fuente del stock).
 * Un precio aprobado en la aplicación después de la importación no se sobrescribe en silencio: se informa el conflicto.
 */
export function aplicarImportacion(db: DB, importacionId: number, usuarioId: number | null) {
  const imp = db.prepare('SELECT * FROM importaciones WHERE id = ?').get(importacionId) as { estado: string; archivo_nombre: string } | undefined;
  if (!imp) throw new ErrorUsuario('La importación no existe.', 404);
  if (imp.estado === 'aplicada') return JSON.parse((db.prepare('SELECT resumen_json FROM importaciones WHERE id=?').get(importacionId) as { resumen_json: string }).resumen_json);
  if (imp.estado !== 'vista_previa') throw new ErrorUsuario('Esta importación fue descartada.', 409);
  const filas = db.prepare('SELECT * FROM filas_importadas WHERE importacion_id = ? ORDER BY hoja, fila').all(importacionId) as {
    id: number; hoja: string; fila: number; clasificacion: string; datos_json: string; archivo: string;
  }[];
  const resumen = { compras_nuevas: 0, compras_existentes: 0, lineas_nuevas: 0, lineas_existentes: 0, precios_actualizados: 0, conflictos_precio: [] as string[], productos_nuevos: 0, ventas: 0, gastos: 0, componentes: 0 };

  db.transaction(() => {
    const ocurrencias = new Map<string, number>();
    for (const f of filas) {
      const d = JSON.parse(f.datos_json);
      let ref: string | null = null;
      if (f.clasificacion === 'compra') {
        const g = claveGrupo(f.hoja, d);
        const refCompra = `excel:${g}`;
        let comp = db.prepare('SELECT id_compra FROM compras WHERE origen_ref = ?').get(refCompra) as { id_compra: number } | undefined;
        if (!comp) {
          const r = db
            .prepare(
              `INSERT INTO compras (proveedor, proveedor_id, numero_factura, fecha_compra, moneda, estado_compra, origen, origen_ref, extraccion_estado, impuesto_tratamiento, notas, confirmada_en)
               VALUES (?,?,?,?, 'DOP', 'referencia_historica', 'excel', ?, 'manual', 'incluido', ?, ?)`,
            )
            .run(d.proveedor, asegurarProveedor(db, d.proveedor), d.numero_factura, d.fecha, refCompra, `Importada del Excel "${f.archivo}", hoja "${f.hoja}". Costos tal como figuran en el Excel.`, ahora());
          comp = { id_compra: Number(r.lastInsertRowid) };
          resumen.compras_nuevas++;
        } else if (!ocurrencias.has(refCompra)) resumen.compras_existentes++;
        ocurrencias.set(refCompra, ocurrencias.get(refCompra) ?? 0);
        const baseLinea = `${refCompra}|${d.codigo_producto ?? d.descripcion}|${d.cantidad}|${d.costo_unitario}`;
        const n = (ocurrencias.get(baseLinea) ?? 0) + 1;
        ocurrencias.set(baseLinea, n);
        const refLinea = `${baseLinea}|${n}`;
        if (d.codigo_producto && !db.prepare('SELECT 1 FROM productos WHERE codigo=?').get(d.codigo_producto)) {
          asegurarProducto(db, d.codigo_producto, d.descripcion);
          resumen.productos_nuevos++;
        }
        const existente = db.prepare('SELECT * FROM lineas_compra WHERE origen_ref = ?').get(refLinea) as
          | { id_linea_compra: number; precio_venta_final_cent: number | null; precio_aprobado_en: string | null }
          | undefined;
        const estadoPrecio = d.precio_venta_final_cent != null ? 'aprobado' : 'pendiente';
        if (!existente) {
          const r = db
            .prepare(
              `INSERT INTO lineas_compra (id_compra, orden, codigo_producto, codigo_proveedor, descripcion_original, cantidad_comprada, costo_unitario_origen,
               importe_linea_origen, descuento_pct, envio_unitario_cent, costo_unitario_total_cent, precio_venta_final_cent, precio_estado, origen_ref, origen_hoja, origen_fila, origen_archivo)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .run(comp.id_compra, f.fila, d.codigo_producto, d.codigo_proveedor, d.descripcion, d.cantidad, d.costo_unitario, d.importe_linea, d.descuento_pct, d.envio_unitario_cent, d.costo_total_unitario_cent, d.precio_venta_final_cent, estadoPrecio, refLinea, f.hoja, f.fila, f.archivo);
          ref = `linea:${r.lastInsertRowid}`;
          resumen.lineas_nuevas++;
        } else {
          ref = `linea:${existente.id_linea_compra}`;
          resumen.lineas_existentes++;
          if (d.precio_venta_final_cent != null && d.precio_venta_final_cent !== existente.precio_venta_final_cent) {
            if (existente.precio_aprobado_en) {
              resumen.conflictos_precio.push(`${d.codigo_producto ?? d.descripcion} (hoja ${f.hoja}, fila ${f.fila}): el Excel dice ${d.precio_venta_final_cent / 100} y en la aplicación se aprobó ${existente.precio_venta_final_cent! / 100} el ${existente.precio_aprobado_en.slice(0, 10)}. No se sobrescribió.`);
            } else {
              db.prepare(`UPDATE lineas_compra SET precio_venta_final_cent=?, precio_estado='aprobado', origen_fila=?, origen_archivo=? WHERE id_linea_compra=?`).run(d.precio_venta_final_cent, f.fila, f.archivo, existente.id_linea_compra);
              resumen.precios_actualizados++;
            }
          }
        }
      } else if (f.clasificacion === 'producto' && d.codigo_producto) {
        const existe = db.prepare('SELECT * FROM productos WHERE codigo=?').get(d.codigo_producto) as { categoria: string | null; material: string | null } | undefined;
        if (!existe) {
          asegurarProducto(db, d.codigo_producto, d.descripcion);
          resumen.productos_nuevos++;
        }
        // Solo completa campos vacíos: nunca pisa lo editado en la aplicación.
        db.prepare('UPDATE productos SET categoria = coalesce(categoria, ?), material = coalesce(material, ?) WHERE codigo = ?').run(d.categoria, d.material, d.codigo_producto);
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
