/**
 * Ayuda para asignar códigos Lunett a las líneas de una compra.
 *
 * Es solo consulta: nada de este módulo asigna un código ni modifica productos.
 * La regla del negocio es reutilizar el código de un artículo del mismo proveedor o tienda
 * cuando coinciden categoría, costo y precio de venta (aunque el diseño sea distinto);
 * si no hay coincidencia, se crea un código nuevo siguiendo la secuencia del proveedor.
 */
import type { DB } from '../db.js';
import { seleccionarPrecioVigente, LineaCandidata } from '../dominio/precios.js';

/** Nombre de proveedor o tienda comparable: "MED CRYSTAL" = "Medcrystal" = "med-crystal". */
export function claveProveedor(p: string | null | undefined): string {
  return (p ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const ALIAS_CATEGORIA: Record<string, string> = {
  aretes: 'arete',
  argollas: 'argolla',
  anillos: 'anillo',
  cadenas: 'cadena',
  collares: 'collar',
  pulseras: 'pulsera',
  dijes: 'dije',
  broches: 'broche',
  chocker: 'choker',
  chokers: 'choker',
  topos: 'topo',
  chambras: 'chambra',
  earcuffs: 'earcuff',
  brazaletes: 'brazalete',
  sets: 'set',
  cajas: 'caja',
  bolsas: 'bolsa',
  exhibidores: 'exhibidor',
};

/** Categoría comparable: sin tildes, minúsculas y en singular cuando se conoce la forma. */
export function claveCategoria(c: string | null | undefined): string {
  const t = (c ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  return ALIAS_CATEGORIA[t] ?? t;
}

/**
 * Categoría deducida de la primera palabra de la descripción ("Aretes larimar" → "Arete").
 * Solo orienta la búsqueda: nunca se guarda en un producto existente.
 */
export function categoriaDeDescripcion(d: string | null | undefined): string | null {
  const w = (d ?? '').trim().split(/[\s,.;:/(+-]+/)[0];
  if (!w || !/^[a-záéíóúñü]{3,}$/i.test(w)) return null;
  const k = claveCategoria(w);
  return k.charAt(0).toUpperCase() + k.slice(1);
}

interface FilaHistorial extends LineaCandidata {
  codigo_producto: string;
  descripcion_original: string | null;
  costo_unitario_neto_cent: number | null;
  costo_unitario_total_cent: number | null;
}

export interface FichaCodigo {
  codigo: string;
  descripcion: string | null;
  tipo: string;
  estado: string;
  proveedores: string[];
  categoria: string | null;
  categoria_deducida: boolean;
  costo_total_cent: number | null;
  costo_neto_cent: number | null;
  costo_orden_incierto: boolean;
  precio_cent: number | null;
  precio_estado: 'vigente' | 'pendiente_revision' | 'sin_compras';
  precio_nota: string | null;
  compras: number;
}

/** Ficha resumida de cada código con su costo y precio vigentes (misma regla que el catálogo). */
export function fichasDeCodigos(db: DB): FichaCodigo[] {
  const productos = db.prepare(`SELECT codigo, nombre, categoria, tipo, estado FROM productos`).all() as {
    codigo: string;
    nombre: string | null;
    categoria: string | null;
    tipo: string;
    estado: string;
  }[];
  const filas = db
    .prepare(
      `SELECT l.codigo_producto, l.id_linea_compra, l.id_compra, c.fecha_compra, c.secuencia_compra, c.proveedor, c.numero_factura,
              c.referencia_invoice_manager, l.precio_venta_final_cent, l.precio_estado, c.origen, l.origen_hoja, l.origen_fila,
              l.origen_archivo, l.precio_aprobado_en, l.descripcion_original, l.costo_unitario_neto_cent, l.costo_unitario_total_cent
       FROM lineas_compra l JOIN compras c ON c.id_compra = l.id_compra
       WHERE l.codigo_producto IS NOT NULL AND c.estado_compra IN ('confirmada','referencia_historica')`,
    )
    .all() as FilaHistorial[];
  const porCodigo = new Map<string, FilaHistorial[]>();
  for (const f of filas) {
    const arr = porCodigo.get(f.codigo_producto) ?? [];
    arr.push(f);
    porCodigo.set(f.codigo_producto, arr);
  }
  // Más reciente primero: fecha, secuencia y, sin fecha, el orden de registro (solo para mostrar).
  const reciente = (a: FilaHistorial, b: FilaHistorial) =>
    (b.fecha_compra ?? '').localeCompare(a.fecha_compra ?? '') ||
    (b.secuencia_compra ?? -1) - (a.secuencia_compra ?? -1) ||
    b.id_compra - a.id_compra ||
    b.id_linea_compra - a.id_linea_compra;

  return productos.map((p) => {
    const hist = (porCodigo.get(p.codigo) ?? []).sort(reciente);
    const sel = seleccionarPrecioVigente(hist);
    const conFecha = hist.filter((h) => h.fecha_compra);
    const ultima = conFecha[0] ?? hist[0];
    const descripcion = p.nombre ?? hist.find((h) => h.descripcion_original)?.descripcion_original ?? null;
    const deducida = p.categoria ? null : categoriaDeDescripcion(descripcion);
    const proveedores: string[] = [];
    for (const h of hist) if (h.proveedor && !proveedores.some((x) => claveProveedor(x) === claveProveedor(h.proveedor))) proveedores.push(h.proveedor);
    return {
      codigo: p.codigo,
      descripcion,
      tipo: p.tipo,
      estado: p.estado,
      proveedores,
      categoria: p.categoria ?? deducida,
      categoria_deducida: !p.categoria && !!deducida,
      costo_total_cent: ultima?.costo_unitario_total_cent ?? null,
      costo_neto_cent: ultima?.costo_unitario_neto_cent ?? null,
      costo_orden_incierto: hist.length > 1 && !conFecha.length,
      precio_cent: sel.estado === 'vigente' ? sel.precio_cent : null,
      precio_estado: sel.estado,
      precio_nota: sel.estado === 'pendiente_revision' ? sel.motivo : null,
      compras: new Set(hist.map((h) => h.id_compra)).size,
    };
  });
}

export interface CriteriosBusqueda {
  texto?: string;
  proveedor?: string;
  solo_proveedor?: boolean;
  categoria?: string;
  solo_categoria?: boolean;
  costo_total_cent?: number | null;
  costo_neto_cent?: number | null;
  precio_cent?: number | null;
  limite?: number;
}

export interface ResultadoCodigo extends FichaCodigo {
  coincide: { proveedor: boolean; categoria: boolean; costo: boolean; precio: boolean };
  /** Coinciden proveedor, categoría, costo y precio: es la regla para reutilizar el código. */
  reutilizable: boolean;
  diferencia_costo_cent: number | null;
}

export function buscarCodigos(db: DB, q: CriteriosBusqueda): { resultados: ResultadoCodigo[]; total: number } {
  const prov = claveProveedor(q.proveedor);
  const cat = claveCategoria(q.categoria);
  const texto = (q.texto ?? '').trim().toLowerCase();
  const fichas = fichasDeCodigos(db);
  let res: ResultadoCodigo[] = fichas
    .filter((f) => f.estado !== 'archivado')
    .map((f) => {
      const mismoProv = !!prov && f.proveedores.some((p) => claveProveedor(p) === prov);
      const mismaCat = !!cat && !!f.categoria && claveCategoria(f.categoria) === cat;
      // El costo coincide si es igual el costo neto (sin envío) o el total por unidad.
      const mismoCosto =
        (q.costo_neto_cent != null && f.costo_neto_cent != null && q.costo_neto_cent === f.costo_neto_cent) ||
        (q.costo_total_cent != null && f.costo_total_cent != null && q.costo_total_cent === f.costo_total_cent);
      const mismoPrecio = q.precio_cent != null && f.precio_cent != null && q.precio_cent === f.precio_cent;
      return {
        ...f,
        coincide: { proveedor: mismoProv, categoria: mismaCat, costo: mismoCosto, precio: mismoPrecio },
        reutilizable: mismoProv && mismaCat && mismoCosto && mismoPrecio,
        diferencia_costo_cent: q.costo_total_cent != null && f.costo_total_cent != null ? f.costo_total_cent - q.costo_total_cent : null,
      };
    });
  if (texto) res = res.filter((r) => [r.codigo, r.descripcion, r.categoria, ...r.proveedores].some((x) => x?.toLowerCase().includes(texto)));
  if (q.solo_proveedor && prov) res = res.filter((r) => r.coincide.proveedor);
  if (q.solo_categoria && cat) res = res.filter((r) => r.coincide.categoria);
  const puntos = (r: ResultadoCodigo) => (r.reutilizable ? 100 : 0) + (r.coincide.proveedor ? 8 : 0) + (r.coincide.categoria ? 4 : 0) + (r.coincide.precio ? 2 : 0) + (r.coincide.costo ? 1 : 0);
  res.sort((a, b) => puntos(b) - puntos(a) || compararCodigos(a.codigo, b.codigo));
  return { resultados: res.slice(0, q.limite ?? 60), total: res.length };
}

/** Orden natural: AV2 antes que AV10. */
export function compararCodigos(a: string, b: string): number {
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

export interface SerieCodigos {
  prefijo: string;
  sufijo: string;
  cantidad: number;
  ultimos: string[];
  mayor: string;
  siguiente: string;
  huecos: string[];
}

/**
 * Secuencia de códigos usados con un proveedor o tienda, agrupada por forma (prefijo + número + sufijo).
 * "siguiente" es solo una propuesta visible: se comprueba que no exista en ningún producto ni línea.
 */
export function secuenciaProveedor(db: DB, proveedor: string, reservados: string[] = []): { series: SerieCodigos[]; otros: string[]; total: number } {
  const prov = claveProveedor(proveedor);
  if (!prov) return { series: [], otros: [], total: 0 };
  const filas = db
    .prepare(
      `SELECT DISTINCT l.codigo_producto AS codigo, c.proveedor FROM lineas_compra l JOIN compras c ON c.id_compra = l.id_compra
       WHERE l.codigo_producto IS NOT NULL AND c.estado_compra <> 'anulada'`,
    )
    .all() as { codigo: string; proveedor: string | null }[];
  const codigos = [...new Set(filas.filter((f) => claveProveedor(f.proveedor) === prov).map((f) => f.codigo))];
  const ocupados = new Set<string>([
    ...(db.prepare('SELECT codigo FROM productos').all() as { codigo: string }[]).map((r) => r.codigo),
    ...filas.map((f) => f.codigo),
    ...reservados.map((r) => r.toUpperCase()),
  ]);
  const grupos = new Map<string, { prefijo: string; sufijo: string; items: { codigo: string; n: number; ancho: number }[] }>();
  const otros: string[] = [];
  for (const c of codigos) {
    const m = /^([A-Z]+)(\d+)([A-Z]*)$/.exec(c);
    if (!m) {
      otros.push(c);
      continue;
    }
    const clave = `${m[1]}#${m[3]}`;
    const g = grupos.get(clave) ?? { prefijo: m[1], sufijo: m[3], items: [] };
    g.items.push({ codigo: c, n: Number(m[2]), ancho: m[2].length });
    grupos.set(clave, g);
  }
  const series: SerieCodigos[] = [...grupos.values()].map((g) => {
    g.items.sort((a, b) => a.n - b.n || a.ancho - b.ancho);
    const mayor = g.items[g.items.length - 1];
    const formar = (n: number) => `${g.prefijo}${String(n).padStart(mayor.ancho, '0')}${g.sufijo}`;
    let n = mayor.n + 1;
    while (ocupados.has(formar(n))) n++;
    const usados = new Set(g.items.map((i) => i.n));
    const huecos: string[] = [];
    for (let k = Math.max(1, g.items[0].n); k < mayor.n && huecos.length < 10; k++) if (!usados.has(k) && !ocupados.has(formar(k))) huecos.push(formar(k));
    return {
      prefijo: g.prefijo,
      sufijo: g.sufijo,
      cantidad: g.items.length,
      ultimos: g.items.slice(-5).map((i) => i.codigo),
      mayor: mayor.codigo,
      siguiente: formar(n),
      huecos,
    };
  });
  series.sort((a, b) => b.cantidad - a.cantidad);
  return { series, otros: otros.sort(compararCodigos), total: codigos.length };
}

export function categoriasConocidas(db: DB): string[] {
  const guardadas = (db.prepare(`SELECT DISTINCT categoria FROM productos WHERE categoria IS NOT NULL`).all() as { categoria: string }[]).map((r) => r.categoria);
  const propuestas = (db.prepare(`SELECT DISTINCT categoria_propuesta AS c FROM lineas_compra WHERE categoria_propuesta IS NOT NULL`).all() as { c: string }[]).map((r) => r.c);
  const deducidas = fichasDeCodigos(db)
    .filter((f) => f.categoria_deducida && f.categoria)
    .map((f) => f.categoria!);
  const vistas = new Map<string, string>();
  for (const c of [...guardadas, ...propuestas, ...deducidas]) if (!vistas.has(claveCategoria(c))) vistas.set(claveCategoria(c), c);
  return [...vistas.values()].sort((a, b) => a.localeCompare(b, 'es'));
}
