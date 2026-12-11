import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { ahora, auditar } from '../db.js';
import { ErrorUsuario } from './documentos.js';

export type Sistema = 'whatalo' | 'invoice_manager' | 'excel' | 'onedrive' | 'google_drive';
export type EstadoOp = 'requiere_aprobacion' | 'pendiente' | 'en_curso' | 'exitosa' | 'fallida' | 'incierta' | 'conflicto' | 'pendiente_manual' | 'cancelada';

export interface Operacion {
  id: string;
  clave_idempotencia: string;
  sistema: Sistema;
  tipo: string;
  entidad: string | null;
  entidad_id: string | null;
  payload_json: string | null;
  vista_previa_json: string | null;
  estado: EstadoOp;
  intentos: number;
  resultado_json: string | null;
  error: string | null;
  creado_en: string;
  actualizado_en: string;
  aprobada_en: string | null;
  finalizada_en: string | null;
}

/**
 * Registra una operación. La clave de idempotencia evita duplicados: si ya existe una
 * operación con esa clave (en cualquier estado salvo cancelada), se devuelve la existente.
 */
export function registrarOperacion(
  db: DB,
  o: { clave: string; sistema: Sistema; tipo: string; entidad?: string; entidad_id?: string; estado?: EstadoOp; payload?: unknown; vista_previa?: unknown },
): Operacion {
  const existente = db.prepare('SELECT * FROM operaciones_sync WHERE clave_idempotencia = ?').get(o.clave) as Operacion | undefined;
  if (existente && existente.estado !== 'cancelada') return existente;
  if (existente) {
    // Una operación cancelada puede volver a proponerse.
    db.prepare(
      `UPDATE operaciones_sync SET estado=?, payload_json=?, vista_previa_json=?, error=NULL, resultado_json=NULL, actualizado_en=?, aprobada_en=NULL, finalizada_en=NULL WHERE id=?`,
    ).run(o.estado ?? 'requiere_aprobacion', o.payload ? JSON.stringify(o.payload) : null, o.vista_previa ? JSON.stringify(o.vista_previa) : null, ahora(), existente.id);
    return obtenerOperacion(db, existente.id);
  }
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO operaciones_sync (id, clave_idempotencia, sistema, tipo, entidad, entidad_id, payload_json, vista_previa_json, estado) VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    o.clave,
    o.sistema,
    o.tipo,
    o.entidad ?? null,
    o.entidad_id ?? null,
    o.payload !== undefined ? JSON.stringify(o.payload) : null,
    o.vista_previa !== undefined ? JSON.stringify(o.vista_previa) : null,
    o.estado ?? 'requiere_aprobacion',
  );
  return obtenerOperacion(db, id);
}

export function obtenerOperacion(db: DB, id: string): Operacion {
  const op = db.prepare('SELECT * FROM operaciones_sync WHERE id = ?').get(id) as Operacion | undefined;
  if (!op) throw new ErrorUsuario('La operación no existe.', 404);
  return op;
}

export function aprobarOperacion(db: DB, id: string, usuarioId: number | null) {
  const r = db.prepare(`UPDATE operaciones_sync SET estado='pendiente', aprobada_en=?, actualizado_en=? WHERE id=? AND estado='requiere_aprobacion'`).run(ahora(), ahora(), id);
  if (!r.changes) throw new ErrorUsuario('Solo se pueden aprobar operaciones que esperan aprobación.', 409);
  auditar(db, usuarioId, 'sync.aprobar', 'operacion', id);
}

export function cancelarOperacion(db: DB, id: string, usuarioId: number | null) {
  const r = db
    .prepare(`UPDATE operaciones_sync SET estado='cancelada', actualizado_en=? WHERE id=? AND estado IN ('requiere_aprobacion','pendiente','fallida','conflicto','pendiente_manual')`)
    .run(ahora(), id);
  if (!r.changes) throw new ErrorUsuario('Esta operación no se puede cancelar en su estado actual.', 409);
  auditar(db, usuarioId, 'sync.cancelar', 'operacion', id);
}

/** Paso manual realizado por la propietaria (p. ej. cargar la plantilla en Invoice Manager). */
export function completarManual(db: DB, id: string, nota: string | null, usuarioId: number | null) {
  const r = db
    .prepare(`UPDATE operaciones_sync SET estado='exitosa', resultado_json=?, finalizada_en=?, actualizado_en=? WHERE id=? AND estado='pendiente_manual'`)
    .run(JSON.stringify({ manual: true, nota }), ahora(), ahora(), id);
  if (!r.changes) throw new ErrorUsuario('Solo se pueden completar pasos manuales pendientes.', 409);
  auditar(db, usuarioId, 'sync.manual_completado', 'operacion', id, { nota });
}

/** Error de un servicio externo. `incierto`: no sabemos si el cambio se aplicó (timeout, 5xx, red). */
export class ErrorRemoto extends Error {
  constructor(mensaje: string, public incierto = false, public conflicto = false) {
    super(mensaje);
  }
}

export interface Manejador {
  /**
   * Comprueba en el sistema remoto si la operación ya se aplicó (se llama antes de repetir una
   * operación incierta). Devuelve el resultado si ya existe; null si no se aplicó.
   */
  verificar?: (op: Operacion) => Promise<unknown | null>;
  ejecutar: (op: Operacion) => Promise<unknown>;
}

export type Manejadores = Partial<Record<string, Manejador>>; // clave: `${sistema}:${tipo}`

/**
 * Ejecuta una operación aprobada. Reglas:
 * - Solo se ejecutan operaciones `pendiente` (aprobadas), `fallida` (reintento) o `incierta` (previa verificación).
 * - Nunca se repite una operación `exitosa`.
 * - Una operación `incierta` se verifica en remoto antes de repetirse.
 */
export async function ejecutarOperacion(db: DB, id: string, manejadores: Manejadores, sanear: (t: string) => string = (t) => t): Promise<Operacion> {
  const op = obtenerOperacion(db, id);
  if (op.estado === 'exitosa') return op;
  if (!['pendiente', 'fallida', 'incierta'].includes(op.estado)) {
    throw new ErrorUsuario(`La operación está "${op.estado}" y no puede ejecutarse.`, 409);
  }
  const m = manejadores[`${op.sistema}:${op.tipo}`];
  if (!m) throw new ErrorUsuario(`No hay ejecución automática para ${op.sistema}:${op.tipo}.`, 409);
  // Bloqueo optimista: solo un proceso puede pasar la operación a en_curso.
  const tomada = db
    .prepare(`UPDATE operaciones_sync SET estado='en_curso', intentos=intentos+1, actualizado_en=? WHERE id=? AND estado=?`)
    .run(ahora(), id, op.estado);
  if (!tomada.changes) throw new ErrorUsuario('La operación ya se está ejecutando.', 409);
  const fin = (estado: EstadoOp, resultado: unknown, error: string | null) =>
    db
      .prepare(`UPDATE operaciones_sync SET estado=?, resultado_json=?, error=?, actualizado_en=?, finalizada_en=? WHERE id=?`)
      .run(estado, resultado !== undefined ? JSON.stringify(resultado) : null, error, ahora(), estado === 'exitosa' ? ahora() : null, id);
  try {
    if (op.estado === 'incierta') {
      if (!m.verificar) throw new ErrorRemoto('Resultado incierto y sin forma automática de verificarlo: revise el sistema remoto.', true);
      const ya = await m.verificar(op);
      if (ya) {
        fin('exitosa', { verificado: true, resultado: ya }, null);
        return obtenerOperacion(db, id);
      }
    }
    const res = await m.ejecutar(op);
    fin('exitosa', res, null);
  } catch (e) {
    const err = e as Error;
    const msg = sanear(err.message ?? String(err));
    if (e instanceof ErrorRemoto && e.conflicto) fin('conflicto', undefined, msg);
    else if (e instanceof ErrorRemoto && e.incierto) fin('incierta', undefined, msg);
    else fin('fallida', undefined, msg);
  }
  return obtenerOperacion(db, id);
}

/** Reintenta únicamente las operaciones fallidas (y verifica las inciertas) del sistema indicado. */
export async function reintentarFallidas(db: DB, sistema: Sistema, manejadores: Manejadores, sanear?: (t: string) => string) {
  const ops = db.prepare(`SELECT id FROM operaciones_sync WHERE sistema=? AND estado IN ('fallida','incierta') ORDER BY creado_en`).all(sistema) as { id: string }[];
  const res: Operacion[] = [];
  for (const o of ops) res.push(await ejecutarOperacion(db, o.id, manejadores, sanear));
  return res;
}
