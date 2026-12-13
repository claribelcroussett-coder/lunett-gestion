import { normalizarPUR } from '../dominio/fechas.js';
import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { calcularCompra, CabeceraEntrada, LineaEntrada, ReglaProveedor, ResultadoCalculo, MetodoProrrateo, TratamientoImpuesto } from '../dominio/costos.js';
import { ErrorUsuario } from './documentos.js';
import { asegurarProducto } from './productos.js';
import { claveProveedor } from './codigos.js';
import { registrarOperacion } from './sync.js';
import { registrarEntradasCompra, revertirEntradasCompra, entradaDeLinea } from './inventario.js';

export interface Compra {
  id_compra: number;
  proveedor: string | null;
  proveedor_id: number | null;
  numero_factura: string | null;
  fecha_compra: string | null;
  secuencia_compra: number | null;
  moneda: string;
  tasa_cambio_dop: string | null;
  subtotal_mercancia_cent: number | null;
  descuento_general_cent: number;
  envio_total_cent: number;
  otros_cargos_cent: number;
  impuestos_factura_cent: number | null;
  total_pagado_cent: number | null;
  metodo_prorrateo: MetodoProrrateo;
  impuesto_tratamiento: TratamientoImpuesto;
  impuesto_pct: string | null;
  empaque_unitario_cent: number | null;
  tarjeta_pct: string | null;
  impuesto_venta_pct: string | null;
  empaque_separado: number | null;
  formula_precio: number | null;
  documento_original: string | null;
  huella_archivo: string | null;
  estado_compra: 'borrador' | 'en_revision' | 'confirmada' | 'referencia_historica' | 'anulada';
  origen: 'factura' | 'manual' | 'excel';
  origen_ref: string | null;
  extraccion_estado: string;
  extraccion_json: string | null;
  extraccion_alertas: string | null;
  referencia_invoice_manager: string | null;
  calculo_json: string | null;
  notas: string | null;
  confirmada_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface Linea {
  id_linea_compra: number;
  id_compra: number;
  orden: number;
  codigo_producto: string | null;
  codigo_proveedor: string | null;
  descripcion_original: string | null;
  unidad_compra: string;
  cantidad_comprada: number | null;
  costo_unitario_origen: string | null;
  importe_linea_origen: string | null;
  descuento_pct: string | null;
  envio_manual_cent: number | null;
  costo_unitario_neto_cent: number | null;
  envio_linea_cent: number | null;
  envio_unitario_cent: number | null;
  empaque_unitario_cent: number | null;
  otros_costos_unitarios_cent: number | null;
  impuesto_unitario_cent: number | null;
  costo_unitario_total_cent: number | null;
  ajuste_redondeo_cent: number | null;
  precio_sugerido_cent: number | null;
  precio_venta_final_cent: number | null;
  precio_sugerido_ajustado_cent?: number | null;
  precio_final_propuesto_cent?: number | null;
  precio_estado: 'pendiente' | 'aprobado';
  precio_aprobado_en: string | null;
  campos_inciertos: string | null;
  calculo_traza: string | null;
  origen_ref: string | null;
  origen_hoja: string | null;
  origen_fila: number | null;
  origen_archivo: string | null;
  categoria_propuesta: string | null;
  codigo_pendiente_motivo: string | null;
}

const EDITABLE = new Set(['borrador', 'en_revision']);
const NOMBRE_CAMPO: Record<string, string> = {
  cantidad_comprada: 'cantidad',
  costo_unitario_origen: 'costo unitario',
  importe_linea_origen: 'importe de la línea',
  descuento_pct: 'descuento',
  codigo_proveedor: 'código del proveedor',
  descripcion_original: 'descripción',
};

export function obtenerCompra(db: DB, id: number): Compra {
  const c = db.prepare('SELECT * FROM compras WHERE id_compra = ?').get(id) as Compra | undefined;
  if (!c) throw new ErrorUsuario('La compra no existe.', 404);
  return c;
}

export function lineasDe(db: DB, id: number): Linea[] {
  return db.prepare('SELECT * FROM lineas_compra WHERE id_compra = ? ORDER BY orden, id_linea_compra').all(id) as Linea[];
}

export function reglaDeProveedor(db: DB, nombre: string | null): ReglaProveedor | null {
  if (!nombre) return null;
  const r = db
    .prepare('SELECT r.* FROM reglas_proveedor r JOIN proveedores p ON p.id = r.proveedor_id WHERE p.nombre = ? COLLATE NOCASE')
    .get(nombre) as ReglaProveedor | undefined;
  if (r) return r;
  // «Medcrystal» de una factura usa la regla de «MED CRYSTAL» del Excel (mismo nombre sin espacios ni signos).
  const clave = claveProveedor(nombre);
  const todas = db.prepare('SELECT p.nombre, r.* FROM reglas_proveedor r JOIN proveedores p ON p.id = r.proveedor_id').all() as (ReglaProveedor & { nombre: string })[];
  const misma = todas.filter((x) => claveProveedor(x.nombre) === clave);
  if (misma.length !== 1) return null;
  const { nombre: _n, ...regla } = misma[0];
  return regla;
}

export function asegurarProveedor(db: DB, nombre: string | null): number | null {
  const n = nombre?.trim();
  if (!n) return null;
  db.prepare('INSERT INTO proveedores (nombre) VALUES (?) ON CONFLICT(nombre) DO NOTHING').run(n);
  return (db.prepare('SELECT id FROM proveedores WHERE nombre = ? COLLATE NOCASE').get(n) as { id: number }).id;
}

/** Posibles duplicados: mismo proveedor + número de factura, o mismo archivo (huella SHA-256). */
export function buscarDuplicados(db: DB, c: Pick<Compra, 'id_compra' | 'proveedor' | 'numero_factura' | 'huella_archivo'> & { referencia_invoice_manager?: string | null }) {
  const res: { id_compra: number; motivo: string; estado_compra: string }[] = [];
  if (c.numero_factura && c.proveedor) {
    const filas = db
      .prepare(
        `SELECT id_compra, estado_compra FROM compras WHERE id_compra <> ? AND estado_compra <> 'anulada'
         AND proveedor = ? COLLATE NOCASE AND lower(trim(numero_factura)) = lower(trim(?))`,
      )
      .all(c.id_compra, c.proveedor, c.numero_factura) as { id_compra: number; estado_compra: string }[];
    for (const f of filas) res.push({ ...f, motivo: `Mismo proveedor y número de factura (${c.numero_factura})` });
  }
  if (c.huella_archivo) {
    const filas = db
      .prepare(`SELECT id_compra, estado_compra FROM compras WHERE id_compra <> ? AND estado_compra <> 'anulada' AND huella_archivo = ?`)
      .all(c.id_compra, c.huella_archivo) as { id_compra: number; estado_compra: string }[];
    for (const f of filas) if (!res.some((r) => r.id_compra === f.id_compra)) res.push({ ...f, motivo: 'Mismo archivo de factura (huella idéntica)' });
  }
  // Un número PUR identifica una sola factura de compra en Invoice Manager
  const pur = normalizarPUR(c.referencia_invoice_manager);
  if (pur && /^PUR\d+$/.test(pur)) {
    const filas = db
      .prepare(`SELECT id_compra, estado_compra FROM compras WHERE id_compra <> ? AND estado_compra <> 'anulada' AND referencia_invoice_manager = ?`)
      .all(c.id_compra, pur) as { id_compra: number; estado_compra: string }[];
    for (const f of filas) if (!res.some((r) => r.id_compra === f.id_compra)) res.push({ ...f, motivo: `Misma factura de Invoice Manager (${pur}): esa compra ya está registrada` });
  }
  return res;
}

export interface DatosCabecera {
  proveedor?: string | null;
  numero_factura?: string | null;
  fecha_compra?: string | null;
  secuencia_compra?: number | null;
  moneda?: string;
  tasa_cambio_dop?: string | null;
  subtotal_mercancia_cent?: number | null;
  descuento_general_cent?: number;
  envio_total_cent?: number;
  otros_cargos_cent?: number;
  impuestos_factura_cent?: number | null;
  total_pagado_cent?: number | null;
  metodo_prorrateo?: MetodoProrrateo;
  impuesto_tratamiento?: TratamientoImpuesto;
  impuesto_pct?: string | null;
  empaque_unitario_cent?: number | null;
  tarjeta_pct?: string | null;
  impuesto_venta_pct?: string | null;
  referencia_invoice_manager?: string | null;
  notas?: string | null;
}

export function crearCompra(db: DB, datos: DatosCabecera & { origen: Compra['origen']; documento_original?: string | null; huella_archivo?: string | null; extraccion_estado?: string }, usuarioId: number | null): number {
  const r = db
    .prepare(
      // Compras nuevas: fórmula vigente (3), empaque aparte y envío repartido por valor neto (cantidad × costo neto unitario).
      `INSERT INTO compras (proveedor, proveedor_id, numero_factura, fecha_compra, moneda, origen, documento_original, huella_archivo, extraccion_estado, estado_compra, empaque_separado, formula_precio, metodo_prorrateo)
       VALUES (?,?,?,?,?,?,?,?,?, 'borrador', 1, 3, 'valor')`,
    )
    .run(
      datos.proveedor ?? null,
      asegurarProveedor(db, datos.proveedor ?? null),
      datos.numero_factura ?? null,
      datos.fecha_compra ?? null,
      (datos.moneda ?? 'DOP').toUpperCase(),
      datos.origen,
      datos.documento_original ?? null,
      datos.huella_archivo ?? null,
      datos.extraccion_estado ?? 'no_solicitada',
    );
  const id = Number(r.lastInsertRowid);
  auditar(db, usuarioId, 'compra.crear', 'compra', id, { origen: datos.origen });
  return id;
}

/** Campos que siguen editables después de confirmar (no alteran costos ni inventario). */
const EDITABLES_TRAS_CONFIRMAR = new Set(['referencia_invoice_manager', 'notas', 'secuencia_compra', 'fecha_compra', 'numero_factura']);

export function actualizarCabecera(db: DB, id: number, datos: DatosCabecera, usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  const claves = Object.keys(datos) as (keyof DatosCabecera)[];
  if (!EDITABLE.has(c.estado_compra)) {
    const prohibidas = claves.filter((k) => !EDITABLES_TRAS_CONFIRMAR.has(k));
    if (prohibidas.length) throw new ErrorUsuario(`La compra está ${c.estado_compra}: no se pueden cambiar ${prohibidas.join(', ')}.`, 409);
  }
  if (claves.length === 0) return;
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const k of claves) {
    let v = datos[k] as unknown;
    if (k === 'moneda' && typeof v === 'string') v = v.toUpperCase();
    if (k === 'referencia_invoice_manager' && typeof v === 'string') v = normalizarPUR(v);
    if (typeof v === 'string' && v.trim() === '') v = null;
    sets.push(`${k} = ?`);
    vals.push(v ?? (['descuento_general_cent', 'envio_total_cent', 'otros_cargos_cent'].includes(k) ? 0 : null));
  }
  if ('proveedor' in datos) {
    sets.push('proveedor_id = ?');
    vals.push(asegurarProveedor(db, datos.proveedor ?? null));
  }
  sets.push('actualizado_en = ?');
  vals.push(ahora());
  db.prepare(`UPDATE compras SET ${sets.join(', ')} WHERE id_compra = ?`).run(...vals, id);
  if (c.estado_compra === 'borrador') db.prepare(`UPDATE compras SET estado_compra = 'en_revision' WHERE id_compra = ?`).run(id);
  auditar(db, usuarioId, 'compra.editar', 'compra', id, datos);
}

export interface DatosLinea {
  id_linea_compra?: number;
  codigo_producto?: string | null;
  codigo_proveedor?: string | null;
  descripcion_original?: string | null;
  unidad_compra?: string;
  cantidad_comprada?: number | null;
  costo_unitario_origen?: string | null;
  importe_linea_origen?: string | null;
  descuento_pct?: string | null;
  envio_manual_cent?: number | null;
  campos_inciertos?: string[] | null;
  categoria_propuesta?: string | null;
  codigo_pendiente_motivo?: string | null;
}

/** Con código asignado la línea deja de estar pendiente de asignación. */
function motivoPendiente(l: DatosLinea, codigo: string | null): string | null {
  if (codigo) return null;
  return l.codigo_pendiente_motivo?.trim() || null;
}

/** Reemplaza el conjunto de líneas (tabla editable). Las que no vienen se eliminan. */
export function guardarLineas(db: DB, id: number, lineas: DatosLinea[], usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  const actuales = lineasDe(db, id);
  if (!EDITABLE.has(c.estado_compra)) {
    // Tras confirmar solo se permite asignar códigos (Lunett/proveedor) a líneas existentes.
    for (const l of lineas) {
      const act = actuales.find((a) => a.id_linea_compra === l.id_linea_compra);
      if (!act) throw new ErrorUsuario('La compra ya está confirmada: no se pueden agregar ni quitar líneas.', 409);
      const cambiaCosto =
        (l.cantidad_comprada !== undefined && l.cantidad_comprada !== act.cantidad_comprada) ||
        (l.costo_unitario_origen !== undefined && (l.costo_unitario_origen ?? null) !== act.costo_unitario_origen) ||
        (l.descuento_pct !== undefined && (l.descuento_pct ?? null) !== act.descuento_pct);
      if (cambiaCosto) throw new ErrorUsuario('La compra ya está confirmada: cantidades y costos no se pueden modificar.', 409);
    }
    if (lineas.length !== actuales.length) throw new ErrorUsuario('La compra ya está confirmada: no se pueden agregar ni quitar líneas.', 409);
    db.transaction(() => {
      for (const l of lineas) {
        const cod = normalizarCodigo(l.codigo_producto);
        const act = actuales.find((a) => a.id_linea_compra === l.id_linea_compra)!;
        const categoria = l.categoria_propuesta !== undefined ? l.categoria_propuesta?.trim() || null : act.categoria_propuesta;
        // Una línea que ya sumó inventario no puede cambiar de código: se corrige con un ajuste.
        const entrada = entradaDeLinea(db, act.id_linea_compra);
        if (entrada && cod !== entrada.producto_codigo)
          throw new ErrorUsuario(`La línea ${act.descripcion_original ?? act.id_linea_compra} ya sumó ${entrada.cantidad} al inventario de ${entrada.producto_codigo}: no se puede cambiar su código. Registre un ajuste de inventario si hace falta.`, 409);
        // Solo crea la ficha si el código es nuevo; una ficha existente nunca se modifica.
        if (cod) asegurarProducto(db, cod, l.descripcion_original ?? act.descripcion_original, categoria);
        db.prepare(
          'UPDATE lineas_compra SET codigo_producto = ?, codigo_proveedor = ?, categoria_propuesta = ?, codigo_pendiente_motivo = ? WHERE id_linea_compra = ? AND id_compra = ?',
        ).run(
          cod,
          l.codigo_proveedor !== undefined ? l.codigo_proveedor?.trim() || null : act.codigo_proveedor,
          categoria,
          l.codigo_pendiente_motivo !== undefined ? motivoPendiente(l, cod) : cod ? null : act.codigo_pendiente_motivo,
          l.id_linea_compra,
          id,
        );
      }
    })();
    // Un código asignado después de confirmar suma su línea al inventario (una sola vez).
    if (c.estado_compra === 'confirmada') db.transaction(() => registrarEntradasCompra(db, id, usuarioId))();
    auditar(db, usuarioId, 'compra.asignar_codigos', 'compra', id);
    return;
  }
  db.transaction(() => {
    const conservar = new Set<number>();
    lineas.forEach((l, i) => {
      const cod = normalizarCodigo(l.codigo_producto);
      const vals = [
        cod,
        l.codigo_proveedor?.trim() || null,
        l.descripcion_original?.trim() || null,
        l.unidad_compra?.trim() || 'unidad',
        l.cantidad_comprada ?? null,
        l.costo_unitario_origen?.toString().trim() || null,
        l.importe_linea_origen?.toString().trim() || null,
        l.descuento_pct?.toString().trim() || null,
        l.envio_manual_cent ?? null,
        l.campos_inciertos && l.campos_inciertos.length ? JSON.stringify(l.campos_inciertos) : null,
        l.categoria_propuesta?.trim() || null,
        motivoPendiente(l, cod),
        i,
      ];
      if (l.id_linea_compra && actuales.some((a) => a.id_linea_compra === l.id_linea_compra)) {
        db.prepare(
          `UPDATE lineas_compra SET codigo_producto=?, codigo_proveedor=?, descripcion_original=?, unidad_compra=?, cantidad_comprada=?,
           costo_unitario_origen=?, importe_linea_origen=?, descuento_pct=?, envio_manual_cent=?, campos_inciertos=?, categoria_propuesta=?, codigo_pendiente_motivo=?, orden=? WHERE id_linea_compra=?`,
        ).run(...vals, l.id_linea_compra);
        conservar.add(l.id_linea_compra);
      } else {
        const r = db
          .prepare(
            `INSERT INTO lineas_compra (codigo_producto, codigo_proveedor, descripcion_original, unidad_compra, cantidad_comprada,
             costo_unitario_origen, importe_linea_origen, descuento_pct, envio_manual_cent, campos_inciertos, categoria_propuesta, codigo_pendiente_motivo, orden, id_compra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(...vals, id);
        conservar.add(Number(r.lastInsertRowid));
      }
    });
    for (const a of actuales) if (!conservar.has(a.id_linea_compra)) db.prepare('DELETE FROM lineas_compra WHERE id_linea_compra = ?').run(a.id_linea_compra);
    db.prepare(`UPDATE compras SET actualizado_en = ?, estado_compra = CASE WHEN estado_compra='borrador' THEN 'en_revision' ELSE estado_compra END WHERE id_compra = ?`).run(ahora(), id);
  })();
  auditar(db, usuarioId, 'compra.lineas', 'compra', id, { lineas: lineas.length });
}

export function normalizarCodigo(c: string | null | undefined): string | null {
  const t = c?.trim().toUpperCase().replace(/\s+/g, '');
  return t ? t : null;
}

function cabeceraEntrada(c: Compra): CabeceraEntrada {
  return {
    moneda: c.moneda,
    tasa_cambio_dop: c.tasa_cambio_dop,
    subtotal_mercancia_cent: c.subtotal_mercancia_cent,
    descuento_general_cent: c.descuento_general_cent,
    envio_total_cent: c.envio_total_cent,
    otros_cargos_cent: c.otros_cargos_cent,
    impuestos_factura_cent: c.impuestos_factura_cent,
    total_pagado_cent: c.total_pagado_cent,
    metodo_prorrateo: c.metodo_prorrateo,
    impuesto_tratamiento: c.impuesto_tratamiento,
    impuesto_pct: c.impuesto_pct,
    empaque_unitario_cent: c.empaque_unitario_cent,
    tarjeta_pct: c.tarjeta_pct,
    impuesto_venta_pct: c.impuesto_venta_pct,
    // Compras creadas antes del cambio (valor vacío) conservan el criterio anterior: empaque dentro del costo.
    empaque_separado: c.empaque_separado === 1,
    // Compras nuevas (3): costo = neto + impuesto de compra no incluido; envío y empaque aparte. Las anteriores conservan su fórmula.
    formula_precio: c.formula_precio,
  };
}

/**
 * Recalcula costos con trazabilidad. Solo guarda cuando `persistir` es verdadero, es decir, cuando la propietaria
 * guarda cambios, vuelve a leer la factura o confirma. Consultar una compra nunca modifica sus registros.
 * Las compras confirmadas quedan congeladas siempre.
 */
export function recalcular(db: DB, id: number, persistir = false): ResultadoCalculo {
  const c = obtenerCompra(db, id);
  const lineas = lineasDe(db, id);
  const regla = reglaDeProveedor(db, c.proveedor);
  const entrada: LineaEntrada[] = lineas.map((l) => ({
    id: l.id_linea_compra,
    codigo_producto: l.codigo_producto,
    descripcion_original: l.descripcion_original,
    cantidad_comprada: l.cantidad_comprada,
    costo_unitario_origen: l.costo_unitario_origen,
    importe_linea_origen: l.importe_linea_origen,
    descuento_pct: l.descuento_pct,
    envio_manual_cent: l.envio_manual_cent,
  }));
  const res = calcularCompra(cabeceraEntrada(c), entrada, regla);
  // Asignación de códigos: una línea sin código debe buscarse o dejarse pendiente a propósito (no bloquea).
  lineas.forEach((l, i) => {
    if (!l.codigo_producto && !l.codigo_pendiente_motivo)
      res.avisos.push({ tipo: 'alerta', codigo: 'sin_codigo', linea: i, mensaje: 'Sin código Lunett: búsquelo con «Buscar código» o déjelo pendiente.' });
  });
  if (!persistir || !EDITABLE.has(c.estado_compra)) return res; // consulta, o compra confirmada: no se guarda nada
  db.transaction(() => {
    res.lineas.forEach((r, i) => {
      db.prepare(
        `UPDATE lineas_compra SET costo_unitario_neto_cent=?, envio_linea_cent=?, envio_unitario_cent=?, empaque_unitario_cent=?,
         otros_costos_unitarios_cent=?, impuesto_unitario_cent=?, costo_unitario_total_cent=?, ajuste_redondeo_cent=?, precio_sugerido_cent=?, calculo_traza=?
         WHERE id_linea_compra=?`,
      ).run(
        r.costo_unitario_neto_cent,
        r.envio_linea_cent,
        r.envio_unitario_cent,
        r.empaque_unitario_cent,
        r.otros_costos_unitarios_cent,
        r.impuesto_unitario_cent,
        r.costo_unitario_total_cent,
        r.ajuste_redondeo_cent,
        r.precio_sugerido_cent,
        JSON.stringify(r.traza),
        lineas[i].id_linea_compra,
      );
    });
    db.prepare('UPDATE compras SET calculo_json = ?, actualizado_en = ? WHERE id_compra = ?').run(JSON.stringify({ ...res, lineas: undefined, calculado_en: ahora() }), ahora(), id);
  })();
  return res;
}

export function confirmarCompra(db: DB, id: number, opciones: { aceptarDiferencia?: boolean; aceptarDuplicado?: boolean }, usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  if (c.estado_compra === 'confirmada') return { ya_confirmada: true, id_compra: id }; // idempotente
  if (!EDITABLE.has(c.estado_compra)) throw new ErrorUsuario(`No se puede confirmar una compra en estado ${c.estado_compra}.`, 409);
  const res = recalcular(db, id, true);
  const bloqueos = res.avisos.filter((a) => a.tipo === 'bloqueo' && !(a.codigo === 'total_no_cuadra' && opciones.aceptarDiferencia));
  // Confirmar exige revisión: un dato marcado como dudoso (lectura automática o transcripción) debe corregirse o darse por revisado.
  lineasDe(db, id).forEach((l, i) => {
    const dudosos = l.campos_inciertos ? (JSON.parse(l.campos_inciertos) as string[]) : [];
    if (dudosos.length) bloqueos.push({ tipo: 'bloqueo', codigo: 'dato_incierto', linea: i, mensaje: `Dato dudoso sin revisar (${dudosos.map((d) => NOMBRE_CAMPO[d] ?? d).join(', ')}): compruébelo en el documento, corríjalo o márquelo como revisado.` });
  });
  if (bloqueos.length) throw new ErrorUsuario('La compra tiene puntos por resolver antes de confirmarla.', 422, { bloqueos });
  const dups = buscarDuplicados(db, c);
  if (dups.length && !opciones.aceptarDuplicado) throw new ErrorUsuario('Posible factura duplicada.', 409, { duplicados: dups });
  const lineas = lineasDe(db, id);
  db.transaction(() => {
    for (const l of lineas) if (l.codigo_producto) asegurarProducto(db, l.codigo_producto, l.descripcion_original, l.categoria_propuesta);
    db.prepare(`UPDATE compras SET estado_compra='confirmada', confirmada_en=?, actualizado_en=? WHERE id_compra=?`).run(ahora(), ahora(), id);
    // Las existencias aumentan al confirmar (una sola vez por línea con código Lunett y cantidad).
    registrarEntradasCompra(db, id, usuarioId);
    // Registro de la compra en Invoice Manager: no hay API; queda como paso manual con los datos listos.
    registrarOperacion(db, {
      clave: `invoice_manager:registrar_compra:${id}`,
      sistema: 'invoice_manager',
      tipo: 'registrar_compra',
      entidad: 'compra',
      entidad_id: String(id),
      estado: 'pendiente_manual',
      vista_previa: { proveedor: c.proveedor, numero_factura: c.numero_factura, fecha: c.fecha_compra, lineas: lineas.length },
    });
  })();
  auditar(db, usuarioId, 'compra.confirmar', 'compra', id, { aceptarDiferencia: !!opciones.aceptarDiferencia, aceptarDuplicado: !!opciones.aceptarDuplicado });
  return { ya_confirmada: false, id_compra: id };
}

/**
 * Aprueba precios finales por línea. Permitido también en compras confirmadas:
 * cambiar un precio NO vuelve a registrar la compra ni toca inventario.
 */
export function aprobarPrecios(db: DB, id: number, precios: { id_linea_compra: number; precio_venta_final_cent: number | null }[], usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  if (c.estado_compra === 'anulada') throw new ErrorUsuario('La compra está anulada.', 409);
  const cambios: { codigo: string | null; antes: number | null; despues: number | null; costo?: number | null; empaque?: number | null; envio?: number | null; sugerido?: number | null }[] = [];
  db.transaction(() => {
    for (const p of precios) {
      const l = db.prepare('SELECT * FROM lineas_compra WHERE id_linea_compra = ? AND id_compra = ?').get(p.id_linea_compra, id) as Linea | undefined;
      if (!l) throw new ErrorUsuario(`La línea ${p.id_linea_compra} no pertenece a esta compra.`, 404);
      if (p.precio_venta_final_cent !== null && (!Number.isInteger(p.precio_venta_final_cent) || p.precio_venta_final_cent <= 0)) {
        throw new ErrorUsuario('El precio final debe ser un importe positivo.');
      }
      // Al aprobar, el precio propuesto (guardado sin aprobar) deja de estar pendiente.
      if (l.precio_final_propuesto_cent != null) db.prepare('UPDATE lineas_compra SET precio_final_propuesto_cent = NULL WHERE id_linea_compra = ?').run(p.id_linea_compra);
      if (l.precio_venta_final_cent === p.precio_venta_final_cent && l.precio_estado === (p.precio_venta_final_cent === null ? 'pendiente' : 'aprobado')) continue;
      db.prepare('UPDATE lineas_compra SET precio_venta_final_cent = ?, precio_estado = ?, precio_aprobado_en = ? WHERE id_linea_compra = ?').run(
        p.precio_venta_final_cent,
        p.precio_venta_final_cent === null ? 'pendiente' : 'aprobado',
        p.precio_venta_final_cent === null ? null : ahora(),
        p.id_linea_compra,
      );
      cambios.push({ codigo: l.codigo_producto, antes: l.precio_venta_final_cent, despues: p.precio_venta_final_cent, costo: l.costo_unitario_total_cent, empaque: l.empaque_unitario_cent, envio: l.envio_unitario_cent, sugerido: l.precio_sugerido_ajustado_cent ?? l.precio_sugerido_cent });
    }
    // El Excel es la fuente oficial del precio: cada precio aprobado aquí queda pendiente de pasar al Excel.
    for (const ch of cambios.filter((x) => x.despues !== null)) {
      registrarOperacion(db, {
        clave: `excel:precio:${id}:${ch.codigo ?? 'sin_codigo'}:${ch.despues}`,
        sistema: 'excel',
        tipo: 'anotar_precio_aprobado',
        entidad: 'compra',
        entidad_id: String(id),
        estado: 'pendiente_manual',
        vista_previa: { codigo: ch.codigo, precio_anterior_cent: ch.antes, precio_nuevo_cent: ch.despues, proveedor: c.proveedor, factura: c.numero_factura, fecha: c.fecha_compra, costo_unitario_cent: ch.costo ?? null, empaque_cent: ch.empaque ?? null, envio_unitario_cent: ch.envio ?? null, precio_sugerido_cent: ch.sugerido ?? null },
      });
    }
  })();
  auditar(db, usuarioId, 'compra.aprobar_precios', 'compra', id, cambios);
  return cambios;
}

/**
 * Guarda los ajustes de precio escritos por la propietaria, sin aprobarlos:
 * - sugerido ajustado (solo antes de confirmar): recalcular nunca lo sobrescribe; el calculado se conserva aparte;
 * - precio final propuesto: queda guardado sin aprobar; el aprobado no cambia hasta «Aprobar precios finales».
 * No toca costos, cantidades, inventario ni códigos, y no exige código Lunett.
 */
export function guardarAjustesPrecio(
  db: DB,
  id: number,
  ajustes: { id_linea_compra: number; precio_sugerido_ajustado_cent?: number | null; precio_final_propuesto_cent?: number | null }[],
  usuarioId: number | null,
) {
  const c = obtenerCompra(db, id);
  if (c.estado_compra === 'anulada' || c.estado_compra === 'referencia_historica') throw new ErrorUsuario('Esta compra no admite ajustes de precio.', 409);
  const cambios: unknown[] = [];
  db.transaction(() => {
    for (const a of ajustes) {
      const l = db.prepare('SELECT * FROM lineas_compra WHERE id_linea_compra = ? AND id_compra = ?').get(a.id_linea_compra, id) as Linea | undefined;
      if (!l) throw new ErrorUsuario(`La línea ${a.id_linea_compra} no pertenece a esta compra.`, 404);
      for (const v of [a.precio_sugerido_ajustado_cent, a.precio_final_propuesto_cent])
        if (v != null && (!Number.isInteger(v) || v <= 0)) throw new ErrorUsuario('Los precios deben ser importes positivos.');
      if (a.precio_sugerido_ajustado_cent !== undefined) {
        if (!EDITABLE.has(c.estado_compra)) throw new ErrorUsuario('El precio sugerido solo se puede ajustar antes de confirmar la compra.', 409);
        // Escribir el mismo valor que el calculado no es un ajuste.
        const nuevo = a.precio_sugerido_ajustado_cent === l.precio_sugerido_cent ? null : a.precio_sugerido_ajustado_cent;
        if (nuevo !== (l.precio_sugerido_ajustado_cent ?? null)) {
          db.prepare('UPDATE lineas_compra SET precio_sugerido_ajustado_cent = ? WHERE id_linea_compra = ?').run(nuevo, l.id_linea_compra);
          cambios.push({ linea: l.id_linea_compra, sugerido_ajustado: { antes: l.precio_sugerido_ajustado_cent ?? null, despues: nuevo } });
        }
      }
      if (a.precio_final_propuesto_cent !== undefined) {
        // Igual al aprobado: no queda nada pendiente.
        const nuevo = l.precio_estado === 'aprobado' && a.precio_final_propuesto_cent === l.precio_venta_final_cent ? null : a.precio_final_propuesto_cent;
        if (nuevo !== (l.precio_final_propuesto_cent ?? null)) {
          db.prepare('UPDATE lineas_compra SET precio_final_propuesto_cent = ? WHERE id_linea_compra = ?').run(nuevo, l.id_linea_compra);
          cambios.push({ linea: l.id_linea_compra, final_propuesto: { antes: l.precio_final_propuesto_cent ?? null, despues: nuevo } });
        }
      }
    }
  })();
  if (cambios.length) auditar(db, usuarioId, 'compra.ajustes_precio', 'compra', id, cambios);
  return cambios;
}

export function anularCompra(db: DB, id: number, motivo: string, usuarioId: number | null) {
  const c = obtenerCompra(db, id);
  if (c.estado_compra === 'anulada') return;
  if (c.estado_compra === 'referencia_historica') throw new ErrorUsuario('Las compras históricas importadas no se anulan aquí; corrija el Excel y vuelva a importar.', 409);
  db.transaction(() => {
    db.prepare(`UPDATE compras SET estado_compra='anulada', notas = trim(coalesce(notas,'') || ' [Anulada: ' || ? || ']'), actualizado_en=? WHERE id_compra=?`).run(motivo, ahora(), id);
    // Si la compra había sumado inventario, se registra el movimiento inverso.
    revertirEntradasCompra(db, id, motivo, usuarioId);
  })();
  db.prepare(`UPDATE operaciones_sync SET estado='cancelada', actualizado_en=? WHERE entidad='compra' AND entidad_id=? AND estado IN ('pendiente_manual','requiere_aprobacion','pendiente')`).run(ahora(), String(id));
  auditar(db, usuarioId, 'compra.anular', 'compra', id, { motivo });
}

/**
 * Pasa un borrador a la fórmula vigente, solo cuando la propietaria lo pide para ese borrador.
 * Recalcula costos y sugeridos con los datos ya guardados (sin leer la factura de nuevo) y conserva los precios finales.
 */
export function usarFormulaVigente(db: DB, id: number, usuarioId: number | null): ResultadoCalculo {
  const c = obtenerCompra(db, id);
  if (!EDITABLE.has(c.estado_compra)) throw new ErrorUsuario('Solo se puede cambiar la fórmula de un borrador. Las compras confirmadas conservan sus costos.', 409);
  if (c.formula_precio === 3) return recalcular(db, id, false);
  let res!: ResultadoCalculo;
  db.transaction(() => {
    db.prepare('UPDATE compras SET formula_precio = 3, empaque_separado = 1, actualizado_en = ? WHERE id_compra = ?').run(ahora(), id);
    res = recalcular(db, id, true);
  })();
  auditar(db, usuarioId, 'compra.formula_vigente', 'compra', id, { antes: { formula_precio: c.formula_precio, empaque_separado: c.empaque_separado } });
  return res;
}
