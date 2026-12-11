import ExcelJS from 'exceljs';
import type { DB } from '../db.js';
import { existencias, Existencia } from './inventario.js';
import { historialCompras, precioVigente, costoVigente } from './productos.js';
import { claveProveedor, claveCategoria, categoriaDeDescripcion } from './codigos.js';

/**
 * Existencias actuales con los datos de cada código. Solo lee: no modifica inventario, costos ni precios,
 * y no usa ningún servicio externo. El costo es el guardado en la compra vigente, tal como quedó registrado.
 */
export interface FilaInventario {
  codigo: string;
  descripcion: string | null;
  categoria: string | null;
  categoria_deducida: boolean;
  proveedor: string | null;
  cantidad: number;
  costo_unitario_cent: number | null;
  precio_venta_cent: number | null;
  fecha_corte: string | null;
}

export function filasInventario(db: DB, filtro: { proveedor?: string | null; categoria?: string | null } = {}): FilaInventario[] {
  const prods = new Map((db.prepare('SELECT codigo, nombre, categoria FROM productos').all() as { codigo: string; nombre: string | null; categoria: string | null }[]).map((p) => [p.codigo, p]));
  const kp = filtro.proveedor ? claveProveedor(filtro.proveedor) : null;
  const kc = filtro.categoria ? claveCategoria(filtro.categoria) : null;
  const res: FilaInventario[] = [];
  for (const e of existencias(db) as Existencia[]) {
    const p = prods.get(e.codigo);
    const hist = historialCompras(db, e.codigo);
    const proveedor = hist[0]?.proveedor ?? null;
    const deducida = !p?.categoria ? categoriaDeDescripcion(p?.nombre) : null;
    const categoria = p?.categoria ?? deducida;
    if (kp && claveProveedor(proveedor) !== kp) continue;
    if (kc && claveCategoria(categoria) !== kc) continue;
    const pv = precioVigente(db, e.codigo);
    res.push({
      codigo: e.codigo,
      descripcion: p?.nombre ?? null,
      categoria,
      categoria_deducida: !p?.categoria && !!deducida,
      proveedor,
      cantidad: e.cantidad,
      costo_unitario_cent: costoVigente(db, e.codigo),
      precio_venta_cent: pv.estado === 'vigente' ? pv.precio_cent : null,
      fecha_corte: e.fecha_corte,
    });
  }
  return res;
}

const fechaHoraRD = (d: Date) =>
  d.toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const MONEDA = '"RD$"#,##0.00';

function prepararHoja(ws: ExcelJS.Worksheet, titulo: string, sub: string, columnas: { titulo: string; ancho: number; num?: string; derecha?: boolean }[], horizontal: boolean) {
  ws.columns = columnas.map((c) => ({ width: c.ancho, style: c.num ? { numFmt: c.num } : {} }));
  ws.mergeCells(1, 1, 1, columnas.length);
  ws.getCell(1, 1).value = titulo;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.mergeCells(2, 1, 2, columnas.length);
  ws.getCell(2, 1).value = sub;
  ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF6B6358' } };
  const enc = ws.getRow(3);
  columnas.forEach((c, i) => {
    const cell = enc.getCell(i + 1);
    cell.value = c.titulo;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1814' } };
    cell.alignment = { vertical: 'middle', horizontal: c.derecha ? 'right' : 'left', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFB08D57' } } };
  });
  enc.height = 30;
  ws.views = [{ state: 'frozen', ySplit: 3 }];
  ws.pageSetup = {
    paperSize: undefined, // tamaño de papel de la impresora (carta)
    orientation: horizontal ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1, // todas las columnas en el ancho de la página
    fitToHeight: 0, // tantas páginas de alto como haga falta
    printTitlesRow: '3:3', // encabezados repetidos en cada página
    margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    horizontalCentered: true,
  };
  ws.headerFooter = { oddHeader: `&L&"-,Bold"Lunett Studio&R${sub.replace(/&/g, '&&')}`, oddFooter: '&LInventario Lunett&RPágina &P de &N' };
}

export async function libroInventario(db: DB, filtro: { proveedor?: string | null; categoria?: string | null }, ahora = new Date()) {
  const filas = filasInventario(db, filtro);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Lunett Gestión';
  wb.created = ahora;
  const exportado = `Exportado el ${fechaHoraRD(ahora)}`;
  const filtros = [filtro.proveedor && `proveedor: ${filtro.proveedor}`, filtro.categoria && `categoría: ${filtro.categoria}`].filter(Boolean).join(' · ') || 'todos los productos';
  const sub = `${exportado} · ${filtros} · ${filas.length} código(s)`;
  const pesos = (c: number | null) => (c == null ? null : c / 100);

  const ws = wb.addWorksheet('Inventario');
  prepararHoja(
    ws,
    'Inventario Lunett',
    sub,
    [
      { titulo: 'Código Lunett', ancho: 14 },
      { titulo: 'Descripción', ancho: 40 },
      { titulo: 'Categoría', ancho: 16 },
      { titulo: 'Proveedor', ancho: 20 },
      { titulo: 'Cantidad disponible', ancho: 12, num: '0', derecha: true },
      { titulo: 'Costo unitario', ancho: 14, num: MONEDA, derecha: true },
      { titulo: 'Precio de venta aprobado', ancho: 15, num: MONEDA, derecha: true },
    ],
    true,
  );
  for (const f of filas) {
    const r = ws.addRow([f.codigo, f.descripcion, f.categoria ? `${f.categoria}${f.categoria_deducida ? ' (deducida)' : ''}` : null, f.proveedor, f.cantidad, pesos(f.costo_unitario_cent), pesos(f.precio_venta_cent)]);
    r.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    if (f.cantidad < 0) r.getCell(5).font = { color: { argb: 'FF9B2C2C' }, bold: true };
  }
  const tot = ws.addRow(['Total', null, null, null, filas.reduce((a, f) => a + f.cantidad, 0), null, null]);
  tot.font = { bold: true };
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 7 } };

  // Hoja para imprimir y contar: sin costos.
  const wc = wb.addWorksheet('Conteo físico');
  prepararHoja(
    wc,
    'Conteo físico de inventario',
    sub,
    [
      { titulo: 'Código Lunett', ancho: 13 },
      { titulo: 'Descripción', ancho: 42 },
      { titulo: 'Cantidad', ancho: 10, num: '0', derecha: true },
      { titulo: 'Precio de venta', ancho: 14, num: MONEDA, derecha: true },
      { titulo: 'Conteo físico', ancho: 14 },
    ],
    false,
  );
  for (const f of filas) {
    const r = wc.addRow([f.codigo, f.descripcion, f.cantidad, pesos(f.precio_venta_cent), null]);
    r.height = 22;
    r.getCell(2).alignment = { wrapText: true, vertical: 'middle' };
    r.getCell(5).border = { bottom: { style: 'thin', color: { argb: 'FF8F8678' } } };
  }
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filas: filas.length };
}
