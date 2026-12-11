import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { CampoPesos, rd } from '../util';

/** Datos de la línea de compra para la que se busca código. */
export interface LineaParaCodigo {
  numero: number;
  codigo_producto: string | null;
  descripcion: string | null;
  proveedor: string | null;
  costo_total_cent: number | null;
  costo_neto_cent: number | null;
  precio_cent: number | null;
  /** La línea ya está guardada: el precio escrito aquí pasa a la columna «Precio final» para aprobarlo. */
  precio_editable: boolean;
  categoria: string | null;
  codigo_pendiente_motivo: string | null;
}

interface Resultado {
  codigo: string;
  descripcion: string | null;
  tipo: string;
  proveedores: string[];
  categoria: string | null;
  categoria_deducida: boolean;
  costo_total_cent: number | null;
  costo_neto_cent: number | null;
  costo_orden_incierto: boolean;
  precio_cent: number | null;
  precio_estado: string;
  precio_nota: string | null;
  compras: number;
  coincide: { proveedor: boolean; categoria: boolean; costo: boolean; precio: boolean };
  reutilizable: boolean;
  diferencia_costo_cent: number | null;
}
interface Serie {
  prefijo: string;
  sufijo: string;
  cantidad: number;
  ultimos: string[];
  mayor: string;
  siguiente: string;
  huecos: string[];
}

const TIPO: Record<string, string> = { venta: 'Para vender', empaque: 'Empaque', uso_interno: 'Uso interno' };

/** Primera palabra de la descripción como categoría orientativa ("Aretes larimar" → "Arete"). */
function categoriaSugerida(d: string | null): string | null {
  const w = (d ?? '').trim().split(/[\s,.;:/(+-]+/)[0]?.toLowerCase();
  if (!w || !/^[a-záéíóúñü]{3,}$/.test(w)) return null;
  const alias: Record<string, string> = { aretes: 'arete', argollas: 'argolla', anillos: 'anillo', cadenas: 'cadena', collares: 'collar', pulseras: 'pulsera', dijes: 'dije', chocker: 'choker' };
  const k = alias[w] ?? w;
  return k.charAt(0).toUpperCase() + k.slice(1);
}

/**
 * Buscador de códigos Lunett para una línea de compra. Nunca asigna por sí solo:
 * la persona elige un código existente, escribe uno nuevo o deja la asignación pendiente.
 * Los cambios quedan en el borrador de la compra hasta pulsar «Guardar».
 */
export function SelectorCodigo({
  linea,
  reservados,
  onElegir,
  onPendiente,
  onPrecio,
  onCerrar,
}: {
  linea: LineaParaCodigo;
  reservados: string[];
  onElegir: (codigo: string, categoria: string | null) => void;
  onPendiente: (motivo: string, categoria: string | null) => void;
  onPrecio: (cent: number | null) => void;
  onCerrar: () => void;
}) {
  const [texto, setTexto] = useState('');
  const [categoria, setCategoria] = useState<string>(linea.categoria ?? categoriaSugerida(linea.descripcion) ?? '');
  const [soloProveedor, setSoloProveedor] = useState(!!linea.proveedor);
  const [soloCategoria, setSoloCategoria] = useState(false);
  const [precio, setPrecio] = useState<number | null>(linea.precio_cent);
  const [resultados, setResultados] = useState<Resultado[] | null>(null);
  const [total, setTotal] = useState(0);
  const [series, setSeries] = useState<{ series: Serie[]; otros: string[]; total: number } | null>(null);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [nuevo, setNuevo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verSecuencia, setVerSecuencia] = useState(false);

  // Bloquea el desplazamiento de la página mientras el selector está abierto (cómodo en el celular).
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', tecla);
    return () => {
      document.body.style.overflow = antes;
      window.removeEventListener('keydown', tecla);
    };
  }, [onCerrar]);

  useEffect(() => {
    api<string[]>('GET', '/api/codigos/categorias').then(setCategorias, () => {});
  }, []);

  useEffect(() => {
    if (!linea.proveedor) return;
    const p = new URLSearchParams({ proveedor: linea.proveedor, reservados: reservados.join(',') });
    api<typeof series>('GET', `/api/codigos/secuencia?${p}`).then(setSeries, () => setSeries(null));
  }, [linea.proveedor, reservados]);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (texto) p.set('texto', texto);
      if (linea.proveedor) p.set('proveedor', linea.proveedor);
      if (soloProveedor) p.set('solo_proveedor', '1');
      if (categoria) p.set('categoria', categoria);
      if (soloCategoria) p.set('solo_categoria', '1');
      if (linea.costo_total_cent != null) p.set('costo_total_cent', String(linea.costo_total_cent));
      if (linea.costo_neto_cent != null) p.set('costo_neto_cent', String(linea.costo_neto_cent));
      if (precio != null) p.set('precio_cent', String(precio));
      api<{ resultados: Resultado[]; total: number }>('GET', `/api/codigos/buscar?${p}`).then(
        (r) => {
          setResultados(r.resultados);
          setTotal(r.total);
          setError(null);
        },
        (e) => setError(e instanceof Error ? e.message : 'No se pudo buscar.'),
      );
    }, 250);
    return () => clearTimeout(t);
  }, [texto, categoria, soloProveedor, soloCategoria, precio, linea.proveedor, linea.costo_total_cent, linea.costo_neto_cent]);

  const reutilizables = useMemo(() => (resultados ?? []).filter((r) => r.reutilizable), [resultados]);
  const nuevoNorm = nuevo.trim().toUpperCase().replace(/\s+/g, '');
  const [existeNuevo, setExisteNuevo] = useState<Resultado | null>(null);
  useEffect(() => {
    if (!nuevoNorm) return setExisteNuevo(null);
    const t = setTimeout(() => {
      api<{ resultados: Resultado[] }>('GET', `/api/codigos/buscar?texto=${encodeURIComponent(nuevoNorm)}`).then(
        (r) => setExisteNuevo(r.resultados.find((x) => x.codigo === nuevoNorm) ?? null),
        () => setExisteNuevo(null),
      );
    }, 250);
    return () => clearTimeout(t);
  }, [nuevoNorm]);
  const nuevoReservado = !!nuevoNorm && reservados.includes(nuevoNorm);

  const cat = categoria.trim() || null;
  const sinPrecio = precio == null;

  return (
    <div className="hoja-fondo" role="dialog" aria-modal="true" aria-label="Buscar código Lunett" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="hoja">
        <div className="hoja-cabecera">
          <div>
            <div className="ojo">Línea {linea.numero} · {linea.proveedor || 'proveedor sin indicar'}</div>
            <strong>{linea.descripcion || 'Sin descripción'}</strong>
          </div>
          <button className="mini" onClick={onCerrar} aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div className="hoja-cuerpo">
          <div className="resumen-linea">
            <div>
              <span>Costo unit. (sin empaque)</span>
              <strong>{rd(linea.costo_total_cent)}</strong>
              {linea.costo_neto_cent != null && <small>neto {rd(linea.costo_neto_cent)}</small>}
            </div>
            <label>
              <span>Precio de venta</span>
              <CampoPesos
                valor={precio}
                placeholder="Falta"
                className={sinPrecio ? 'vacio-pendiente' : ''}
                onCambio={(v) => {
                  setPrecio(v);
                  if (linea.precio_editable) onPrecio(v);
                }}
              />
            </label>
            <label>
              <span>Categoría</span>
              <input list="lista-categorias" value={categoria} placeholder="Ej.: Arete" onChange={(e) => setCategoria(e.target.value)} />
              <datalist id="lista-categorias">
                {categorias.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          </div>
          {!linea.precio_editable && <p className="tenue"><small>Guarde la compra para poder anotar el precio en la línea; aquí solo sirve para comparar.</small></p>}
          {linea.precio_editable && <p className="tenue"><small>El precio que escriba aquí pasa a «Precio final» de la línea y se aprueba con «Aprobar precios finales».</small></p>}

          {sinPrecio && (
            <div className="aviso alerta">
              <strong>Falta el precio de venta.</strong> Sin precio no se puede saber si coincide con un código existente. Puede dejar la asignación pendiente y volver cuando lo tenga.
              <div className="acciones" style={{ marginTop: 8 }}>
                <button className="oro" onClick={() => onPendiente('Falta el precio de venta', cat)}>
                  Dejar pendiente
                </button>
              </div>
            </div>
          )}

          {reutilizables.length > 0 && (
            <div className="aviso ok">
              <strong>{reutilizables.length === 1 ? 'Hay un código que coincide' : `Hay ${reutilizables.length} códigos que coinciden`}</strong> en proveedor, categoría, costo y precio: puede reutilizarlo aunque el diseño sea distinto.
            </div>
          )}

          <div className="filtros-codigo">
            <input type="search" placeholder="Buscar por código, descripción, categoría o proveedor" value={texto} onChange={(e) => setTexto(e.target.value)} />
            <label className="check">
              <input type="checkbox" checked={soloProveedor} disabled={!linea.proveedor} onChange={(e) => setSoloProveedor(e.target.checked)} /> Solo {linea.proveedor || 'este proveedor'}
            </label>
            <label className="check">
              <input type="checkbox" checked={soloCategoria} disabled={!cat} onChange={(e) => setSoloCategoria(e.target.checked)} /> Solo {cat || 'esta categoría'}
            </label>
          </div>

          {error && <div className="aviso bloqueo">{error}</div>}
          {!resultados && !error && <div className="cargando">Buscando…</div>}
          {resultados && (
            <>
              <p className="tenue">
                <small>
                  {total === 0 ? 'No hay códigos con estos filtros.' : `${total} código(s)${total > resultados.length ? `; se muestran ${resultados.length}` : ''}. Primero los que más coinciden.`}
                </small>
              </p>
              <ul className="lista-codigos">
                {resultados.map((r) => (
                  <li key={r.codigo} className={r.reutilizable ? 'coincide' : ''}>
                    <div className="lc-cabeza">
                      <strong className="lc-codigo">{r.codigo}</strong>
                      {r.reutilizable && <span className="chip verde">Coincide: reutilizable</span>}
                      {r.tipo !== 'venta' && <span className="chip">{TIPO[r.tipo] ?? r.tipo}</span>}
                      {r.codigo === linea.codigo_producto && <span className="chip negro">Asignado</span>}
                    </div>
                    <div className="lc-desc">{r.descripcion || <span className="tenue">Sin descripción</span>}</div>
                    <dl className="lc-datos">
                      <div className={r.coincide.proveedor ? 'si' : ''}>
                        <dt>Proveedor</dt>
                        <dd>{r.proveedores.join(', ') || '—'}</dd>
                      </div>
                      <div className={r.coincide.categoria ? 'si' : ''}>
                        <dt>Categoría</dt>
                        <dd>
                          {r.categoria || '—'}
                          {r.categoria_deducida && <small className="tenue" title="La ficha no tiene categoría: se deduce de la descripción"> (deducida)</small>}
                        </dd>
                      </div>
                      <div className={r.coincide.costo ? 'si' : ''}>
                        <dt>Costo</dt>
                        <dd>
                          {rd(r.costo_total_cent)}
                          {r.diferencia_costo_cent != null && r.diferencia_costo_cent !== 0 && !r.coincide.costo && (
                            <small className="tenue"> ({r.diferencia_costo_cent > 0 ? '+' : ''}{rd(r.diferencia_costo_cent)})</small>
                          )}
                          {r.costo_orden_incierto && <small className="tenue" title="Sus compras no tienen fecha"> · orden incierto</small>}
                        </dd>
                      </div>
                      <div className={r.coincide.precio ? 'si' : ''}>
                        <dt>Precio venta</dt>
                        <dd>{r.precio_cent != null ? rd(r.precio_cent) : <span className="tenue" title={r.precio_nota ?? ''}>{r.precio_estado === 'pendiente_revision' ? 'Por revisar' : 'Sin precio'}</span>}</dd>
                      </div>
                    </dl>
                    <div className="acciones" style={{ marginTop: 8 }}>
                      <button className={r.reutilizable ? 'primario' : ''} disabled={r.codigo === linea.codigo_producto} onClick={() => onElegir(r.codigo, cat)}>
                        Usar {r.codigo}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="tarjeta nuevo-codigo">
            <h3>Crear un código nuevo</h3>
            {linea.proveedor ? (
              series && series.total > 0 ? (
                <>
                  <p className="tenue">
                    <small>
                      Secuencia de códigos usados con <strong>{linea.proveedor}</strong> ({series.total}). Toque una propuesta para copiarla abajo; nada se asigna hasta que pulse «Usar código nuevo».
                    </small>
                  </p>
                  <ul className="series">
                    {series.series.map((s) => (
                      <li key={s.prefijo + s.sufijo}>
                        <div>
                          <strong>
                            {s.prefijo}…{s.sufijo}
                          </strong>{' '}
                          <span className="tenue">
                            {s.cantidad} código(s), último {s.mayor}
                          </span>
                        </div>
                        <div className="tenue">
                          <small>Recientes: {s.ultimos.join(', ')}</small>
                        </div>
                        <div className="acciones" style={{ marginTop: 6 }}>
                          <button className="mini oro" onClick={() => setNuevo(s.siguiente)}>
                            Siguiente libre: {s.siguiente}
                          </button>
                          {s.huecos.length > 0 && (
                            <button className="mini" onClick={() => setVerSecuencia(!verSecuencia)}>
                              {verSecuencia ? 'Ocultar' : 'Ver'} números sin usar ({s.huecos.length})
                            </button>
                          )}
                        </div>
                        {verSecuencia && s.huecos.length > 0 && (
                          <div className="acciones" style={{ marginTop: 6 }}>
                            {s.huecos.map((h) => (
                              <button key={h} className="mini" onClick={() => setNuevo(h)}>
                                {h}
                              </button>
                            ))}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                  {series.otros.length > 0 && (
                    <p className="tenue">
                      <small>Otros códigos de este proveedor sin secuencia: {series.otros.join(', ')}</small>
                    </p>
                  )}
                </>
              ) : (
                <p className="tenue">
                  <small>Todavía no hay códigos registrados con {linea.proveedor}.</small>
                </p>
              )
            ) : (
              <p className="tenue">
                <small>Indique el proveedor en los datos de la factura para ver su secuencia de códigos.</small>
              </p>
            )}
            <div className="fila-nuevo">
              <input value={nuevo} placeholder="Código nuevo" autoCapitalize="characters" onChange={(e) => setNuevo(e.target.value.toUpperCase())} />
              <button className="primario" disabled={!nuevoNorm || !!existeNuevo || nuevoReservado} onClick={() => onElegir(nuevoNorm, cat)}>
                Usar código nuevo
              </button>
            </div>
            {existeNuevo && (
              <div className="aviso alerta">
                {existeNuevo.codigo} ya existe ({existeNuevo.descripcion || 'sin descripción'}). Si es el mismo artículo, úselo como código existente:{' '}
                <button className="enlace" onClick={() => onElegir(existeNuevo.codigo, cat)}>
                  usar {existeNuevo.codigo}
                </button>
              </div>
            )}
            {nuevoReservado && <div className="aviso alerta">{nuevoNorm} ya está elegido en otra línea de esta compra.</div>}
            {cat && <p className="tenue"><small>Si el código es nuevo, su ficha se creará con la categoría «{cat}». Las fichas existentes no se modifican.</small></p>}
          </div>
        </div>

        <div className="hoja-pie">
          <button onClick={() => onPendiente(sinPrecio ? 'Falta el precio de venta' : 'Por decidir', cat)}>Dejar pendiente</button>
          <button onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
