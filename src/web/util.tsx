import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { ErrorApi } from './api';

// ----- Formato -----
export function rd(cent: number | null | undefined): string {
  if (cent === null || cent === undefined) return '—';
  const neg = cent < 0;
  const a = Math.abs(Math.round(cent));
  return `${neg ? '-' : ''}RD$${Math.floor(a / 100).toLocaleString('en-US')}.${String(a % 100).padStart(2, '0')}`;
}
/** Texto en pesos ("1,250.50") -> centavos enteros, sin coma flotante. null si vacío; NaN si ilegible. */
export function aCent(t: string): number | null {
  const s = t.replace(/RD\$|\$|\s/g, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (s === '') return null;
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return NaN;
  return (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0')));
}
export const pesos = (cent: number | null | undefined) => (cent === null || cent === undefined ? '' : (cent / 100).toFixed(2));
/** Fechas siempre día/mes/año: 07/12/2025. */
const dos = (n: number) => String(n).padStart(2, '0');
export const fecha = (f: string | null | undefined) => {
  if (!f) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(f);
  return Number.isNaN(d.getTime()) ? f : `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`;
};
/**
 * Texto de fecha en día/mes/año → AAAA-MM-DD; null si está vacío; NaN si no es una fecha válida.
 * Acepta «7/12/25», «07/12/2025», «07-12-2025», «07.12.2025», «07 12 2025» y, como el teclado
 * numérico del celular no tiene «/», también solo números: «07122025» o «071225».
 */
export function leerFechaDMA(t: string): string | null | typeof NaN {
  const s = t.trim();
  if (!s) return null;
  const m = /^(\d{1,2})[/.\-\s]+(\d{1,2})[/.\-\s]+(\d{2}|\d{4})$/.exec(s) ?? /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(s);
  if (!m) return NaN;
  const d = Number(m[1]), mes = Number(m[2]), a = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const x = new Date(Date.UTC(a, mes - 1, d));
  if (x.getUTCFullYear() !== a || x.getUTCMonth() !== mes - 1 || x.getUTCDate() !== d) return NaN;
  return `${a}-${dos(mes)}-${dos(d)}`;
}

/** Mientras se escriben solo números, agrega las barras: «10112026» → «10/11/2026». Borrar no se ve afectado. */
export function formatearFechaAlEscribir(antes: string, ahora: string): string {
  // Solo se reordena lo escrito como números (o con las barras que ya puso este formato);
  // quien escribe sus propias barras, p. ej. «7/12/25», no se ve afectado.
  if (ahora.length <= antes.length || !/^(\d*|\d{2}\/\d*|\d{2}\/\d{2}\/\d*)$/.test(ahora)) return ahora;
  const n = ahora.replace(/\D/g, '').slice(0, 8);
  if (n.length <= 2) return ahora;
  if (n.length <= 4) return `${n.slice(0, 2)}/${n.slice(2)}`;
  return `${n.slice(0, 2)}/${n.slice(2, 4)}/${n.slice(4)}`;
}

export const fechaHora = (f: string | null | undefined) => {
  if (!f) return '—';
  const d = new Date(f);
  return Number.isNaN(d.getTime()) ? f : `${fecha(f)} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};

export const ESTADO_COMPRA: Record<string, [string, string]> = {
  borrador: ['Borrador', 'ambar'],
  en_revision: ['En revisión', 'ambar'],
  confirmada: ['Confirmada', 'verde'],
  referencia_historica: ['Histórica (Excel)', 'azul'],
  anulada: ['Anulada', 'rojo'],
};
export const ESTADO_OP: Record<string, [string, string]> = {
  requiere_aprobacion: ['Requiere aprobación', 'oro'],
  pendiente: ['Aprobada, en cola', 'azul'],
  en_curso: ['En curso', 'azul'],
  exitosa: ['Exitosa', 'verde'],
  fallida: ['Fallida', 'rojo'],
  incierta: ['Incierta: se verificará', 'ambar'],
  conflicto: ['Conflicto', 'rojo'],
  pendiente_manual: ['Paso manual pendiente', 'ambar'],
  cancelada: ['Cancelada', ''],
};
export const ESTADO_CONEXION: Record<string, [string, string]> = {
  no_configurado: ['No configurado', ''],
  conectado: ['Conectado', 'verde'],
  error: ['Error', 'rojo'],
  requiere_autorizacion: ['Requiere autorización', 'ambar'],
};

export function Chip({ mapa, valor }: { mapa: Record<string, [string, string]>; valor: string }) {
  const [t, c] = mapa[valor] ?? [valor, ''];
  return <span className={`chip ${c}`}>{t}</span>;
}

// ----- Avisos (toast) -----
const Ctx = createContext<(m: string, error?: boolean) => void>(() => {});
export function ProveedorAvisos({ children }: { children: ReactNode }) {
  const [m, setM] = useState<{ t: string; e: boolean } | null>(null);
  const tm = useRef<number>(0);
  const avisar = useCallback((t: string, e = false) => {
    setM({ t, e });
    window.clearTimeout(tm.current);
    tm.current = window.setTimeout(() => setM(null), e ? 7000 : 3500);
  }, []);
  return (
    <Ctx.Provider value={avisar}>
      {children}
      {m && (
        <div className={`toast ${m.e ? 'error' : ''}`} role="status" onClick={() => setM(null)}>
          {m.t}
        </div>
      )}
    </Ctx.Provider>
  );
}
export const useAviso = () => useContext(Ctx);

/** Ejecuta una acción mostrando el error de forma legible. */
export function useAccion() {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const ejecutar = useCallback(
    async <T,>(fn: () => Promise<T>, exito?: string): Promise<T | undefined> => {
      setOcupado(true);
      try {
        const r = await fn();
        if (exito) avisar(exito);
        return r;
      } catch (e) {
        avisar(e instanceof ErrorApi ? e.message : 'No se pudo completar la acción.', true);
        if (e instanceof ErrorApi) throw e;
        return undefined;
      } finally {
        setOcupado(false);
      }
    },
    [avisar],
  );
  return { ocupado, ejecutar };
}

/** Carga datos de la API con recarga manual. */
export function useDatos<T>(cargar: () => Promise<T>, deps: unknown[] = []) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const recargar = useCallback(async () => {
    setCargando(true);
    try {
      setDatos(await cargar());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar.');
    } finally {
      setCargando(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    recargar();
  }, [recargar]);
  return { datos, setDatos, error, cargando, recargar };
}

export function Cabecera({ ojo, titulo, children }: { ojo?: string; titulo: string; children?: ReactNode }) {
  return (
    <div className="cabecera">
      <div>
        {ojo && <div className="ojo">{ojo}</div>}
        <h1>{titulo}</h1>
      </div>
      {children && <div className="acciones" style={{ marginTop: 0 }}>{children}</div>}
    </div>
  );
}

export function Cargando({ error }: { error?: string | null }) {
  return error ? <div className="aviso bloqueo">{error}</div> : <div className="cargando">Cargando…</div>;
}

/** Campo monetario en pesos que guarda centavos. */
/** Campo de fecha en día/mes/año (no depende del idioma del navegador). Guarda AAAA-MM-DD. */
export function CampoFecha({ valor, onCambio, className, disabled }: { valor: string | null; onCambio: (iso: string | null) => void; className?: string; disabled?: boolean }) {
  const [t, setT] = useState(valor ? fecha(valor) : '');
  const [tocado, setTocado] = useState(false);
  useEffect(() => setT(valor ? fecha(valor) : ''), [valor]);
  const v = leerFechaDMA(t);
  const malo = typeof v === 'number';
  const aplicar = (texto: string) => {
    const x = leerFechaDMA(texto);
    if (typeof x !== 'number') {
      onCambio(x);
      if (x) setT(fecha(x));
    }
  };
  return (
    <>
      <input
        inputMode="numeric"
        placeholder="dd/mm/aaaa"
        title="Día/mes/año, por ejemplo 07/12/2025. En el celular basta con escribir los números: 07122025"
        className={`${className ?? ''} ${malo && tocado ? 'incierto' : ''}`}
        value={t}
        disabled={disabled}
        onChange={(e) => {
          const nuevo = formatearFechaAlEscribir(t, e.target.value);
          setT(nuevo);
          setTocado(false);
          // Con la fecha completa y válida se guarda en el borrador sin esperar a salir del campo.
          if (/^\d{2}\/\d{2}\/\d{4}$/.test(nuevo)) aplicar(nuevo);
        }}
        onBlur={() => {
          setTocado(true);
          aplicar(t);
        }}
      />
      {malo && tocado && <small style={{ color: 'var(--rojo)' }}>Fecha no válida. Escriba día, mes y año: 10/11/2026 o solo 10112026.</small>}
    </>
  );
}

export function CampoPesos({ valor, onCambio, className, placeholder, disabled }: { valor: number | null; onCambio: (c: number | null) => void; className?: string; placeholder?: string; disabled?: boolean }) {
  const [t, setT] = useState(pesos(valor));
  useEffect(() => setT(pesos(valor)), [valor]);
  const c = aCent(t);
  return (
    <input
      inputMode="decimal"
      className={`${className ?? ''} ${Number.isNaN(c) ? 'incierto' : ''}`}
      value={t}
      placeholder={placeholder ?? '0.00'}
      disabled={disabled}
      onChange={(e) => setT(e.target.value)}
      onBlur={() => {
        const v = aCent(t);
        if (!Number.isNaN(v)) onCambio(v);
      }}
    />
  );
}
