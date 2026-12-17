import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Cabecera, Cargando, fechaHora, rd, useAccion, useDatos } from '../util';

interface Celda {
  v: unknown;
  f?: string;
  sinResultado?: boolean;
  error?: string;
}
interface Hoja {
  nombre: string;
  filas: number;
  columnas: number;
  fila_encabezado: number;
  encabezados: { col: number; letra: string; texto: string; sugerido: string | null }[];
  formulas: { col: number; letra: string; encabezado: string; patrones: { patron: string; ejemplo: string; filas: number }[]; sin_resultado: number; con_error: number }[];
  muestra: Celda[][];
  tipo_sugerido: string;
  moneda_sugerida?: string;
  referencias_im?: number;
  avisos?: string[];
}
interface MapeoHoja {
  tipo: string;
  fila_encabezado: number;
  proveedor?: string | null;
  moneda?: string | null;
  fechas_dudosas?: 'pendiente' | 'aceptar_sugeridas' | null;
  fechas_invertidas?: 'leer_dma' | 'pendiente' | null;
  columnas: Record<string, number>;
}
interface Fila {
  id: number;
  hoja: string;
  fila: number;
  clasificacion: string;
  motivo: string | null;
  datos: Record<string, any>;
  celdas: Record<string, { valor: unknown; formula?: string; origen: string }> | null;
  conflictos: string[];
}
interface Detalle {
  importacion: { id: number; tipo: string; archivo_nombre: string; estado: string; origen: string; creado_en: string; aplicada_en: string | null; fecha_corte: string | null };
  analisis: Hoja[];
  mapeo: any;
  resumen: any;
  filas: Fila[];
  total_filas: number;
  campos: Record<string, string>;
  mapeo_recordado: any;
  vista_previa?: any;
  importaciones_previas_mismo_archivo?: { id: number; estado: string }[];
  diferencias?: Diferencias | null;
}
interface Diferencias {
  anterior: { fecha_corte: string; aplicada_en: string | null; archivo_nombre: string } | null;
  total_codigos: number;
  sin_cambio: number;
  cambian: number;
  nuevos_en_archivo: number;
  ya_no_aparecen: number;
  desconocidos: number;
  se_agotan: number;
  se_reponen: number;
  filas: { codigo: string; nombre: string | null; antes: number | null; despues: number | null; conocido: boolean }[];
}

/** Qué cambia respecto de la última importación de existencias, antes de confirmar. */
function DiferenciasExistencias({ d }: { d: Diferencias }) {
  const [todas, setTodas] = useState(false);
  const filas = todas ? d.filas : d.filas.slice(0, 60);
  return (
    <div className="tarjeta">
      <h2>Diferencias con la importación anterior</h2>
      <p className="tenue">
        {d.anterior ? (
          <>
            Comparado con {d.anterior.archivo_nombre}, importado el {fechaHora(d.anterior.aplicada_en)} (corte {fechaHora(d.anterior.fecha_corte)}).
          </>
        ) : (
          'Es la primera importación de existencias: todos los códigos son nuevos.'
        )}{' '}
        Al confirmar solo cambian las existencias: los productos, fotos, descripciones, precios y la publicación en el catálogo no se tocan, y no se crean productos.
      </p>
      <div className="rejilla k4">
        {(
          [
            ['total_codigos', 'códigos en el archivo'],
            ['sin_cambio', 'sin cambio'],
            ['cambian', 'cambian de cantidad'],
            ['se_agotan', 'se agotan'],
            ['se_reponen', 'vuelven a tener existencia'],
            ['nuevos_en_archivo', 'no estaban en la anterior'],
            ['ya_no_aparecen', 'ya no aparecen (quedan en 0)'],
            ['desconocidos', 'códigos que no existen en Lunett Gestión'],
          ] as [keyof Diferencias, string][]
        ).map(([k, t]) => (
          <div className="dato" key={k}>
            <div className="valor">{d[k] as number}</div>
            <div className="rotulo">{t}</div>
          </div>
        ))}
      </div>
      {d.filas.length > 0 && (
        <div className="tabla-contenedor tabla-fija" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Nombre</th>
                <th className="num">Antes</th>
                <th className="num">Ahora</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.codigo}>
                  <td>{f.codigo}</td>
                  <td>{f.nombre ?? '—'}</td>
                  <td className="num">{f.antes ?? '—'}</td>
                  <td className="num">{f.despues ?? '—'}</td>
                  <td>
                    {!f.conocido && <span className="chip ambar">No existe en Lunett Gestión</span>}
                    {(f.antes ?? 0) > 0 && (f.despues ?? 0) <= 0 && <span className="chip">Se agota</span>}
                    {(f.antes ?? 0) <= 0 && (f.despues ?? 0) > 0 && <span className="chip verde">Vuelve a tener</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.filas.length > 60 && !todas && (
        <div className="acciones">
          <button onClick={() => setTodas(true)}>Ver las {d.filas.length} diferencias</button>
        </div>
      )}
    </div>
  );
}

const ROTULOS: Record<string, string> = {
  filas: 'filas leídas',
  compras_lineas: 'líneas de compra',
  compras_agrupadas: 'compras',
  compras_con_referencia_im: 'compras con referencia PUR',
  productos: 'códigos Lunett',
  ventas: 'ventas',
  gastos: 'gastos',
  componentes: 'componentes',
  excluidas: 'filas excluidas',
  con_conflictos: 'filas con avisos',
  codigos_con_reposiciones: 'códigos con reposiciones',
  piezas_compuestas: 'piezas compuestas',
  precios_vigentes: 'códigos con precio vigente',
};
const ROTULOS_FECHAS: Record<string, string> = {
  del_excel: 'fecha del Excel',
  corregidas_dia_mes: 'corregidas a día/mes/año',
  invertidas_pendientes: 'día/mes invertido, pendientes',
  heredadas: 'sin fecha: se sugiere la de la fila anterior',
  ambiguas: 'ambiguas',
  fuera_de_orden: 'fuera del orden PUR',
  sin_fecha: 'sin fecha',
  usadas: 'con fecha usada',
};
const TIPOS: Record<string, string> = { excel_inventario: 'Excel de inventario', im_existencias: 'Existencias de Invoice Manager', im_ventas: 'Ventas de Invoice Manager' };
const CLASES: Record<string, string> = { compra: 'Compras', producto: 'Productos', venta: 'Ventas', gasto: 'Gastos', componente: 'Componentes', existencia: 'Existencias', excluida: 'Excluidas' };

function texto(c: Celda | undefined) {
  if (!c) return '';
  if (c.error) return `#${c.error}`;
  if (c.v === null || c.v === undefined) return c.f ? '(sin resultado)' : '';
  if (typeof c.v === 'object') return String((c.v as any).toISOString?.() ?? JSON.stringify(c.v)).slice(0, 10);
  return String(c.v);
}
function sugerirMapeo(h: Hoja): MapeoHoja {
  const columnas: Record<string, number> = {};
  for (const e of h.encabezados) if (e.sugerido && columnas[e.sugerido] === undefined) columnas[e.sugerido] = e.col;
  return { tipo: h.tipo_sugerido, fila_encabezado: h.fila_encabezado, proveedor: null, moneda: h.moneda_sugerida ?? 'DOP', fechas_dudosas: 'pendiente', fechas_invertidas: 'leer_dma', columnas };
}

export default function Importacion() {
  const { id } = useParams();
  const ir = useNavigate();
  const { ocupado, ejecutar } = useAccion();
  const [filtro, setFiltro] = useState<{ clasificacion?: string; conflictos?: boolean; pagina: number }>({ pagina: 0 });
  const { datos: d, setDatos, error } = useDatos(() => {
    const q = new URLSearchParams({ pagina: String(filtro.pagina) });
    if (filtro.clasificacion) q.set('clasificacion', filtro.clasificacion);
    if (filtro.conflictos) q.set('conflictos', 'true');
    return api<Detalle>('GET', `/api/importaciones/${id}?${q}`);
  }, [id, filtro]);
  const [mapeo, setMapeo] = useState<Record<string, MapeoHoja>>({});
  const [mapeoIM, setMapeoIM] = useState<{ hoja: string; fila_encabezado: number; columnas: Record<string, number> } | null>(null);
  const [fechaCorte, setFechaCorte] = useState('');
  const [vista, setVista] = useState<any>(null);

  useEffect(() => {
    if (!d) return;
    if (d.importacion.tipo === 'excel_inventario') {
      if (Object.keys(mapeo).length) return;
      const base = d.mapeo ?? {};
      setMapeo(Object.fromEntries(d.analisis.map((h) => [h.nombre, base[h.nombre] ?? d.mapeo_recordado?.[h.nombre] ?? sugerirMapeo(h)])));
    } else if (!mapeoIM) {
      const h = d.analisis[0];
      const rec = d.mapeo ?? d.mapeo_recordado;
      const sugeridas: Record<string, number> = {};
      if (h)
        for (const e of h.encabezados) {
          const t = e.texto.toLowerCase();
          for (const [campo, re] of Object.entries({ codigo: /c[oó]d|sku|ref/, nombre: /nombre|art[ií]culo|producto/, cantidad: /exist|stock|cant/, documento: /factura|doc|n[uú]m/, fecha: /fecha/, cliente: /cliente/, descripcion: /desc/, total: /total|importe|monto/ }))
            if (re.test(t) && sugeridas[campo] === undefined && campo in d.campos) sugeridas[campo] = e.col;
        }
      setMapeoIM(rec && rec.hoja ? rec : { hoja: h?.nombre ?? '', fila_encabezado: h?.fila_encabezado ?? 1, columnas: sugeridas });
      if (d.importacion.fecha_corte) setFechaCorte(d.importacion.fecha_corte.slice(0, 16));
    }
    if (d.vista_previa) setVista(d.vista_previa);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  if (!d) return <Cargando error={error} />;
  const imp = d.importacion;
  const enVista = imp.estado === 'vista_previa';
  const esExcel = imp.tipo === 'excel_inventario';

  async function generarVista() {
    const cuerpo = esExcel ? { mapeo } : { mapeo: mapeoIM, fecha_corte: fechaCorte || undefined };
    const r = await ejecutar(() => api<Detalle>('PUT', `/api/importaciones/${id}/mapeo`, cuerpo), 'Vista previa generada. Nada se ha guardado todavía.').catch(() => undefined);
    if (r) {
      setDatos(r);
      setVista(r.vista_previa);
      setFiltro({ pagina: 0 });
    }
  }

  return (
    <>
      <Cabecera ojo={`Importación #${imp.id} · ${TIPOS[imp.tipo]}`} titulo={imp.archivo_nombre}>
        <span className={`chip ${imp.estado === 'aplicada' ? 'verde' : imp.estado === 'descartada' ? '' : 'ambar'}`}>{imp.estado === 'vista_previa' ? 'Vista previa (sin aplicar)' : imp.estado === 'aplicada' ? `Aplicada ${fechaHora(imp.aplicada_en)}` : 'Descartada'}</span>
      </Cabecera>
      <div className="aviso info">El archivo original no se modifica. Las fórmulas se leen como fórmulas: se distingue el resultado calculado guardado en el archivo de los valores escritos a mano.</div>
      {d.importaciones_previas_mismo_archivo && d.importaciones_previas_mismo_archivo.length > 0 && (
        <div className="aviso alerta">
          Este mismo archivo ya se importó antes ({d.importaciones_previas_mismo_archivo.map((p) => `#${p.id} ${p.estado}`).join(', ')}). Aplicarlo de nuevo no duplica compras ni ventas.
        </div>
      )}

      {/* ---------- Mapeo ---------- */}
      {enVista && esExcel && (
        <div className="tarjeta">
          <h2>1. Hojas y columnas</h2>
          <p className="tenue">Cada hoja puede tener su propia estructura. Indique qué contiene y qué columna corresponde a cada dato. Las sugerencias salen de los encabezados.</p>
          {d.analisis.map((h) => {
            const m = mapeo[h.nombre];
            if (!m) return null;
            const set = (x: Partial<MapeoHoja>) => setMapeo((all) => ({ ...all, [h.nombre]: { ...all[h.nombre], ...x } }));
            return (
              <details key={h.nombre} open={m.tipo !== 'ignorar'} style={{ borderTop: '1px solid var(--linea)', padding: '12px 0' }}>
                <summary style={{ fontSize: '1rem', color: 'var(--negro)' }}>
                  <strong>{h.nombre}</strong> · {h.filas} filas · {m.tipo === 'ignorar' ? 'se ignora' : `contiene ${m.tipo}`}
                </summary>
                <div className="campos" style={{ marginTop: 10 }}>
                  <label className="campo">
                    <span>Contenido</span>
                    <select value={m.tipo} onChange={(e) => set({ tipo: e.target.value })}>
                      <option value="compras">Compras</option>
                      <option value="productos">Productos</option>
                      <option value="ventas">Ventas</option>
                      <option value="gastos">Gastos</option>
                      <option value="componentes">Componentes</option>
                      <option value="ignorar">Ignorar</option>
                    </select>
                  </label>
                  <label className="campo">
                    <span>Fila de encabezados</span>
                    <input inputMode="numeric" value={m.fila_encabezado} onChange={(e) => set({ fila_encabezado: Math.max(1, Number(e.target.value) || 1) })} />
                  </label>
                  {m.tipo === 'compras' && (
                    <>
                      <label className="campo">
                        <span>Proveedor de la hoja</span>
                        <input value={m.proveedor ?? ''} placeholder={h.nombre} onChange={(e) => set({ proveedor: e.target.value || null })} />
                      </label>
                      <label className="campo">
                        <span>Moneda de los costos de factura</span>
                        <select value={m.moneda ?? 'DOP'} onChange={(e) => set({ moneda: e.target.value })}>
                          <option value="DOP">Pesos dominicanos (DOP)</option>
                          <option value="COP">Pesos colombianos (COP)</option>
                          <option value="USD">Dólares (USD)</option>
                        </select>
                      </label>
                      <label className="campo">
                        <span>Fechas con día y mes invertidos por Excel</span>
                        <select value={m.fechas_invertidas ?? 'leer_dma'} onChange={(e) => set({ fechas_invertidas: e.target.value as MapeoHoja['fechas_invertidas'] })}>
                          <option value="leer_dma">Corregirlas: leer siempre día/mes/año</option>
                          <option value="pendiente">Dejarlas pendientes de revisión</option>
                        </select>
                      </label>
                      <label className="campo">
                        <span>Filas sin fecha dentro de un bloque</span>
                        <select value={m.fechas_dudosas ?? 'pendiente'} onChange={(e) => set({ fechas_dudosas: e.target.value as MapeoHoja['fechas_dudosas'] })}>
                          <option value="pendiente">Dejarlas pendientes de revisión</option>
                          <option value="aceptar_sugeridas">Usar la fecha de la fila anterior</option>
                        </select>
                      </label>
                    </>
                  )}
                </div>
                {m.tipo !== 'ignorar' && m.moneda && m.moneda !== 'DOP' && m.columnas.costo_unitario_dop === undefined && (
                  <div className="aviso alerta">Hoja en {m.moneda}: indique la columna «Costo unitario convertido a DOP» para guardar los costos en pesos.</div>
                )}
                {h.avisos && h.avisos.length > 0 && (
                  <ul className="traza">
                    {h.avisos.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
                {m.tipo !== 'ignorar' && (
                  <>
                    <div className="campos" style={{ marginTop: 12 }}>
                      {Object.entries(d.campos).map(([campo, rotulo]) => (
                        <label className="campo" key={campo}>
                          <span>{rotulo}</span>
                          <select
                            value={m.columnas[campo] ?? ''}
                            onChange={(e) => {
                              const cols = { ...m.columnas };
                              if (e.target.value === '') delete cols[campo];
                              else cols[campo] = Number(e.target.value);
                              set({ columnas: cols });
                            }}
                          >
                            <option value="">—</option>
                            {h.encabezados.map((e) => (
                              <option key={e.col} value={e.col}>
                                {e.letra}: {e.texto || '(sin título)'}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                    {h.formulas.length > 0 && (
                      <div style={{ marginTop: 12 }}>
                        <strong style={{ fontSize: '0.85rem' }}>Fórmulas encontradas</strong>
                        <ul className="traza">
                          {h.formulas.map((f) => (
                            <li key={f.col}>
                              Columna {f.letra} «{f.encabezado}»: {f.patrones.slice(0, 3).map((p) => `${p.patron} (${p.filas} filas, ej. ${p.ejemplo})`).join('; ')}
                              {f.patrones.length > 3 && ` … y ${f.patrones.length - 3} fórmulas distintas más (fórmulas no uniformes en esta columna)`}
                              {f.sin_resultado > 0 && <span className="chip ambar"> {f.sin_resultado} sin resultado guardado</span>}
                              {f.con_error > 0 && <span className="chip rojo"> {f.con_error} con error</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="tabla-contenedor" style={{ marginTop: 10, maxHeight: 260 }}>
                      <table>
                        <thead>
                          <tr>
                            {h.encabezados.map((e) => (
                              <th key={e.col}>
                                {e.letra} {e.texto}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {h.muestra.slice(0, 6).map((f, i) => (
                            <tr key={i}>
                              {h.encabezados.map((e) => (
                                <td key={e.col} title={f[e.col]?.f ? `Fórmula: ${f[e.col]!.f}` : ''} style={f[e.col]?.f ? { fontStyle: 'italic' } : {}}>
                                  {texto(f[e.col])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </details>
            );
          })}
          <div className="acciones">
            <button className="primario" disabled={ocupado} onClick={generarVista}>
              {ocupado ? 'Analizando…' : 'Generar vista previa'}
            </button>
          </div>
        </div>
      )}

      {enVista && !esExcel && mapeoIM && (
        <div className="tarjeta">
          <h2>1. Columnas del archivo exportado</h2>
          <div className="campos">
            <label className="campo">
              <span>Hoja</span>
              <select value={mapeoIM.hoja} onChange={(e) => setMapeoIM({ ...mapeoIM, hoja: e.target.value })}>
                {d.analisis.map((h) => (
                  <option key={h.nombre}>{h.nombre}</option>
                ))}
              </select>
            </label>
            <label className="campo">
              <span>Fila de encabezados</span>
              <input inputMode="numeric" value={mapeoIM.fila_encabezado} onChange={(e) => setMapeoIM({ ...mapeoIM, fila_encabezado: Math.max(1, Number(e.target.value) || 1) })} />
            </label>
            {imp.tipo === 'im_existencias' && (
              <label className="campo">
                <span>Fecha y hora de la exportación</span>
                <input type="datetime-local" value={fechaCorte} onChange={(e) => setFechaCorte(e.target.value)} />
              </label>
            )}
          </div>
          <div className="campos" style={{ marginTop: 12 }}>
            {Object.entries(d.campos).map(([campo, rotulo]) => {
              const h = d.analisis.find((x) => x.nombre === mapeoIM.hoja);
              return (
                <label className="campo" key={campo}>
                  <span>{rotulo}</span>
                  <select
                    value={mapeoIM.columnas[campo] ?? ''}
                    onChange={(e) => {
                      const cols = { ...mapeoIM.columnas };
                      if (e.target.value === '') delete cols[campo];
                      else cols[campo] = Number(e.target.value);
                      setMapeoIM({ ...mapeoIM, columnas: cols });
                    }}
                  >
                    <option value="">—</option>
                    {h?.encabezados.map((e) => (
                      <option key={e.col} value={e.col}>
                        {e.letra}: {e.texto || '(sin título)'}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
          <div className="acciones">
            <button className="primario" disabled={ocupado} onClick={generarVista}>
              Generar vista previa
            </button>
          </div>
        </div>
      )}

      {/* ---------- Vista previa ---------- */}
      {vista && enVista && (
        <div className="tarjeta">
          <h2>2. Resumen de la vista previa</h2>
          <div className="rejilla k4">
            {Object.entries(vista)
              .filter(([, v]) => typeof v === 'number')
              .map(([k, v]) => (
                <div className="dato" key={k}>
                  <div className="valor">{v as number}</div>
                  <div className="rotulo">{ROTULOS[k] ?? k.replace(/_/g, ' ')}</div>
                </div>
              ))}
          </div>
          {vista.fechas && (
            <>
              <h3 style={{ marginTop: 16 }}>Fechas de compra (líneas)</h3>
              <div className="rejilla k4">
                {Object.entries(vista.fechas as Record<string, number>).map(([k, v]) => (
                  <div className="dato" key={k}>
                    <div className="valor">{v}</div>
                    <div className="rotulo">{ROTULOS_FECHAS[k] ?? k}</div>
                  </div>
                ))}
              </div>
              <p className="tenue">
                Todas las fechas se leen como día/mes/año. Si Excel guardó, por ejemplo, 12/07/2025 donde las compras vecinas indican 07/12/2025, se corrige a 07/12/2025 y queda un aviso en la fila. Las ambiguas, las fuera de orden y las filas sin fecha no se deciden solas: corríjalas en el Excel o en cada compra.
              </p>
            </>
          )}
          {Array.isArray(vista.precios_pendientes) && vista.precios_pendientes.length > 0 && (
            <div className="aviso alerta" style={{ marginTop: 14 }}>
              <strong>{vista.precios_pendientes.length} código(s) sin precio vigente claro</strong> (quedarán pendientes de revisión):
              <ul>
                {vista.precios_pendientes.slice(0, 30).map((p: any) => (
                  <li key={p.codigo}>
                    <strong>{p.codigo}</strong>: {p.seleccion.motivo ?? 'sin compras con precio'}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {d.diferencias && <DiferenciasExistencias d={d.diferencias} />}

      {imp.estado === 'aplicada' && d.resumen && (
        <div className="tarjeta">
          <h2>Resultado de la importación</h2>
          <ResumenAplicado r={d.resumen} />
          <div className="acciones">
            {esExcel ? (
              <Link className="boton" to="/compras?estado=referencia_historica">
                Ver compras históricas
              </Link>
            ) : (
              <Link className="boton" to="/inventario">
                Ver inventario y ventas
              </Link>
            )}
          </div>
        </div>
      )}

      {d.mapeo && (
        <div className="tarjeta">
          <h2>{enVista ? '3. Filas clasificadas' : 'Filas importadas'}</h2>
          <div className="filtros">
            <button className={`mini ${!filtro.clasificacion && !filtro.conflictos ? 'activo' : ''}`} onClick={() => setFiltro({ pagina: 0 })}>
              Todas
            </button>
            {Object.entries(CLASES).map(([k, t]) => (
              <button key={k} className={`mini ${filtro.clasificacion === k ? 'activo' : ''}`} onClick={() => setFiltro({ clasificacion: k, pagina: 0 })}>
                {t}
              </button>
            ))}
            <button className={`mini ${filtro.conflictos ? 'activo' : ''}`} onClick={() => setFiltro({ conflictos: true, pagina: 0 })}>
              Con conflictos
            </button>
            <span className="tenue">{d.total_filas} filas</span>
          </div>
          <div className="tabla-contenedor" style={{ maxHeight: '60vh' }}>
            <table>
              <thead>
                <tr>
                  <th>Hoja / fila</th>
                  <th>Tipo</th>
                  <th>Datos</th>
                  <th>Conflictos y notas</th>
                </tr>
              </thead>
              <tbody>
                {d.filas.map((f) => (
                  <tr key={f.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {f.hoja} / {f.fila}
                    </td>
                    <td>
                      <span className={`chip ${f.clasificacion === 'excluida' ? '' : 'azul'}`}>{CLASES[f.clasificacion] ?? f.clasificacion}</span>
                      {f.motivo && (
                        <div>
                          <small className="tenue">{f.motivo}</small>
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>
                      {Object.entries(f.datos)
                        .filter(([, v]) => v !== null && v !== undefined && v !== '')
                        .map(([k, v]) => (
                          <span key={k} style={{ marginRight: 10, display: 'inline-block' }}>
                            <span className="tenue">{k.replace(/_cent$/, '').replace(/_/g, ' ')}:</span> {k.endsWith('_cent') ? rd(v as number) : String(v)}
                            {f.celdas?.[k.replace(/_cent$/, '')]?.origen === 'calculado' && <span title={f.celdas[k.replace(/_cent$/, '')].formula}> ƒ</span>}
                          </span>
                        ))}
                    </td>
                    <td style={{ fontSize: '0.82rem' }}>
                      {f.conflictos.map((c, i) => (
                        <div key={i} className={c.startsWith('Reposición') ? 'tenue' : ''} style={c.startsWith('Reposición') ? {} : { color: 'var(--ambar)' }}>
                          {c}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.total_filas > 200 && (
            <div className="acciones">
              <button className="mini" disabled={filtro.pagina === 0} onClick={() => setFiltro({ ...filtro, pagina: filtro.pagina - 1 })}>
                ← Anteriores
              </button>
              <span className="tenue">
                Página {filtro.pagina + 1} de {Math.ceil(d.total_filas / 200)}
              </span>
              <button className="mini" disabled={(filtro.pagina + 1) * 200 >= d.total_filas} onClick={() => setFiltro({ ...filtro, pagina: filtro.pagina + 1 })}>
                Siguientes →
              </button>
            </div>
          )}
          <p className="tenue">
            <small>ƒ = valor calculado por una fórmula del Excel (resultado guardado en el archivo).</small>
          </p>
        </div>
      )}

      {enVista && d.mapeo && (
        <div className="tarjeta">
          <h2>4. Aplicar</h2>
          <p className="tenue">
            {esExcel
              ? 'Se crean compras históricas (referencias: no suman inventario), productos y componentes. Los productos existentes solo completan campos vacíos. Volver a aplicar el mismo archivo no duplica nada.'
              : imp.tipo === 'im_existencias'
                ? 'Las existencias de esta exportación pasan a ser el inventario vigente si su fecha de corte es la más reciente.'
                : 'Las ventas ya importadas se reconocen y no se vuelven a contar.'}
          </p>
          <div className="acciones">
            <button
              className="primario"
              disabled={ocupado}
              onClick={async () => {
                const r = await ejecutar(() => api<Detalle>('POST', `/api/importaciones/${id}/aplicar`), 'Importación aplicada.').catch(() => undefined);
                if (r) setDatos(r);
              }}
            >
              Aplicar importación
            </button>
            <button
              className="peligro"
              disabled={ocupado}
              onClick={async () => {
                if (!confirm('¿Descartar esta importación?')) return;
                const r = await ejecutar(() => api('POST', `/api/importaciones/${id}/descartar`), 'Importación descartada.').catch(() => undefined);
                if (r) ir(esExcel ? '/compras' : '/inventario');
              }}
            >
              Descartar
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function ResumenAplicado({ r }: { r: any }) {
  return (
    <ul>
      {Object.entries(r).map(([k, v]) => (
        <li key={k}>
          <strong>{k.replace(/_/g, ' ')}:</strong>{' '}
          {Array.isArray(v) ? (
            v.length === 0 ? (
              'ninguno'
            ) : (
              <ul>
                {v.slice(0, 50).map((x, i) => (
                  <li key={i}>{typeof x === 'object' ? Object.entries(x).map(([a, b]) => `${a}: ${typeof b === 'object' ? JSON.stringify(b) : b}`).join(' · ') : String(x)}</li>
                ))}
              </ul>
            )
          ) : typeof v === 'object' && v !== null ? (
            JSON.stringify(v)
          ) : (
            String(v)
          )}
        </li>
      ))}
    </ul>
  );
}
