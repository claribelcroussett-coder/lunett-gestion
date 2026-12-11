import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ErrorApi } from '../api';
import { Cabecera, Cargando, fecha, fechaHora, useAccion, useDatos } from '../util';

interface Linea {
  fila_origen: number | null;
  codigo: string | null;
  descripcion: string | null;
  cantidad: string | null;
  incluir: boolean;
  revision?: string[];
  nombre_lunett?: string | null;
}
interface Compra {
  id_compra: number;
  proveedor: string | null;
  numero_factura: string | null;
  referencia_invoice_manager: string | null;
  confirmada_en: string | null;
  unidades: number;
  incluida: boolean;
  antes_del_corte: boolean;
}
interface Detalle {
  corte: { id: number; origen: string; fecha_corte: string; estado: string; archivo_nombre: string | null; notas: string | null; aplicado_en: string | null; mapeo: Mapeo | null };
  lineas: Linea[];
  compras: Compra[];
  resumen: { lineas: number; incluidas: number; por_revisar: number; unidades: number };
  hojas?: { nombre: string; filas: string[][] }[] | null;
  textos_revision: Record<string, string>;
}
interface Mapeo {
  hoja: string;
  fila_encabezado: number;
  codigo: number;
  descripcion: number | null;
  cantidad: number;
}

export default function InventarioInicial() {
  const { id } = useParams();
  const ir = useNavigate();
  const { datos, setDatos, error } = useDatos(() => api<Detalle>('GET', `/api/inventario/cortes/${id}`), [id]);
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [compras, setCompras] = useState<Set<number>>(new Set());
  const [sucio, setSucio] = useState(false);
  const [problemas, setProblemas] = useState<{ fila_origen: number | null; codigo: string | null; revision: string[] }[]>([]);
  const [soloRevisar, setSoloRevisar] = useState(false);
  const { ocupado, ejecutar } = useAccion();

  useEffect(() => {
    if (!datos) return;
    setLineas(datos.lineas);
    setCompras(new Set(datos.compras.filter((c) => c.incluida).map((c) => c.id_compra)));
    setSucio(false);
  }, [datos]);

  if (!datos) return <Cargando error={error} />;
  const c = datos.corte;
  const editable = c.estado === 'borrador';
  const cambiar = (i: number, cambio: Partial<Linea>) => {
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...cambio, revision: undefined } : l)));
    setSucio(true);
  };
  const guardar = async () => {
    const r = await ejecutar(
      () =>
        api<Detalle>('PUT', `/api/inventario/cortes/${id}`, {
          lineas: lineas.map((l) => ({ codigo: l.codigo, descripcion: l.descripcion, cantidad: l.cantidad, incluir: l.incluir, fila_origen: l.fila_origen })),
          compras_incluidas: [...compras],
        }),
      'Vista previa guardada.',
    ).catch(() => undefined);
    if (r) setDatos({ ...datos, ...r });
    return r;
  };
  const visibles = lineas.map((l, i) => ({ l, i })).filter(({ l }) => !soloRevisar || (l.incluir && (l.revision?.length ?? 0) > 0));

  return (
    <>
      <Cabecera ojo={`Inventario inicial #${c.id}`} titulo={c.origen === 'invoice_manager' ? 'Existencias de Invoice Manager' : 'Inventario inicial a mano'}>
        <Link className="boton" to="/inventario">
          Volver
        </Link>
      </Cabecera>

      <div className="tarjeta">
        <p>
          Corte: <strong>{fechaHora(c.fecha_corte)}</strong>
          {c.archivo_nombre && <> · Archivo: {c.archivo_nombre}</>} ·{' '}
          {c.estado === 'aplicado' ? (
            <span className="chip verde">Aplicado {fecha(c.aplicado_en)}</span>
          ) : c.estado === 'borrador' ? (
            <span className="chip ambar">Vista previa, sin aplicar</span>
          ) : (
            <span className="chip">Descartado</span>
          )}
        </p>
        <p>
          {datos.resumen.incluidas} línea(s) incluidas · <strong>{datos.resumen.unidades}</strong> unidades listas
          {datos.resumen.por_revisar > 0 && (
            <>
              {' '}
              · <span className="chip rojo">{datos.resumen.por_revisar} por revisar</span>
            </>
          )}
        </p>
        {editable && (
          <div className="aviso info">
            Nada se suma al inventario hasta que toque «Aplicar inventario inicial». Las líneas marcadas no se resuelven solas: corrija el código o la cantidad, o desmarque «Incluir».
          </div>
        )}
      </div>

      {editable && datos.hojas && c.mapeo && <MapeoColumnas id={c.id} hojas={datos.hojas} mapeo={c.mapeo} alCambiar={(r) => setDatos({ ...datos, ...r })} />}

      <div className="tarjeta">
        <div className="acciones" style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Existencias</h2>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={soloRevisar} onChange={(e) => setSoloRevisar(e.target.checked)} /> Solo las que hay que revisar
          </label>
        </div>
        <div className="tabla-contenedor" style={{ maxHeight: 560, marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>Incluir</th>
                {c.origen === 'invoice_manager' && <th>Fila</th>}
                <th>Código Lunett</th>
                <th>Descripción</th>
                <th className="num">Cantidad</th>
                <th>Revisión</th>
                {editable && <th />}
              </tr>
            </thead>
            <tbody>
              {visibles.map(({ l, i }) => (
                <tr key={i} style={l.incluir ? undefined : { opacity: 0.5 }}>
                  <td>
                    <input type="checkbox" disabled={!editable} checked={l.incluir} onChange={(e) => cambiar(i, { incluir: e.target.checked })} />
                  </td>
                  {c.origen === 'invoice_manager' && <td className="tenue">{l.fila_origen ?? '—'}</td>}
                  <td>
                    <input disabled={!editable} style={{ minWidth: 90 }} value={l.codigo ?? ''} onChange={(e) => cambiar(i, { codigo: e.target.value.toUpperCase() || null })} />
                    {l.nombre_lunett && <small className="tenue">{l.nombre_lunett}</small>}
                  </td>
                  <td>
                    <input disabled={!editable} style={{ minWidth: 160 }} value={l.descripcion ?? ''} onChange={(e) => cambiar(i, { descripcion: e.target.value || null })} />
                  </td>
                  <td className="num">
                    <input disabled={!editable} inputMode="numeric" style={{ width: 80, textAlign: 'right' }} value={l.cantidad ?? ''} onChange={(e) => cambiar(i, { cantidad: e.target.value || null })} />
                  </td>
                  <td>
                    {l.revision === undefined ? (
                      <small className="tenue">Se revisa al guardar</small>
                    ) : l.revision.length && l.incluir ? (
                      l.revision.map((r) => (
                        <span key={r} className="chip rojo" style={{ marginRight: 4 }}>
                          {datos.textos_revision[r] ?? r}
                        </span>
                      ))
                    ) : l.incluir ? (
                      <span className="chip verde">Bien</span>
                    ) : (
                      <span className="chip">Excluida</span>
                    )}
                  </td>
                  {editable && (
                    <td>
                      <button
                        className="mini peligro"
                        onClick={() => {
                          setLineas((ls) => ls.filter((_, j) => j !== i));
                          setSucio(true);
                        }}
                      >
                        Quitar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="acciones">
            <button
              onClick={() => {
                setLineas((ls) => [...ls, { fila_origen: null, codigo: null, descripcion: null, cantidad: null, incluir: true }]);
                setSucio(true);
              }}
            >
              Añadir línea
            </button>
            <button className="primario" disabled={ocupado || !sucio} onClick={guardar}>
              Guardar y revisar
            </button>
          </div>
        )}
      </div>

      <div className="tarjeta">
        <h2>Compras que ya están contadas en este inventario</h2>
        <p className="tenue">
          Marque las compras confirmadas en Lunett Gestión cuyas unidades ya aparecen en estas existencias, para no contarlas dos veces. Se proponen las confirmadas antes de la fecha de corte; revise la lista.
        </p>
        {datos.compras.length === 0 ? (
          <p className="tenue">No hay compras confirmadas con entradas de inventario.</p>
        ) : (
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>Ya incluida</th>
                  <th>Compra</th>
                  <th>Confirmada</th>
                  <th className="num">Unidades</th>
                </tr>
              </thead>
              <tbody>
                {datos.compras.map((x) => (
                  <tr key={x.id_compra}>
                    <td>
                      <input
                        type="checkbox"
                        disabled={!editable}
                        checked={compras.has(x.id_compra)}
                        onChange={(e) => {
                          const n = new Set(compras);
                          if (e.target.checked) n.add(x.id_compra);
                          else n.delete(x.id_compra);
                          setCompras(n);
                          setSucio(true);
                        }}
                      />
                    </td>
                    <td>
                      <Link to={`/compras/${x.id_compra}`}>#{x.id_compra}</Link> {x.proveedor ?? ''} {x.numero_factura ? `· ${x.numero_factura}` : ''} {x.referencia_invoice_manager ? `· ${x.referencia_invoice_manager}` : ''}
                    </td>
                    <td>
                      {fechaHora(x.confirmada_en)} {x.antes_del_corte ? <span className="chip">antes del corte</span> : <span className="chip azul">después del corte</span>}
                    </td>
                    <td className="num">{x.unidades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {problemas.length > 0 && (
        <div className="aviso bloqueo">
          Antes de aplicar, corrija o excluya estas líneas:
          <ul>
            {problemas.slice(0, 30).map((p, k) => (
              <li key={k}>
                {p.fila_origen ? `Fila ${p.fila_origen}: ` : ''}
                {p.codigo ?? '(sin código)'} — {p.revision.join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {editable && (
        <div className="tarjeta">
          <div className="acciones" style={{ marginTop: 0 }}>
            <button
              className="primario"
              disabled={ocupado}
              onClick={async () => {
                if (sucio && !(await guardar())) return;
                if (!confirm('¿Aplicar este inventario inicial? Las existencias de estos códigos pasarán a contarse desde la fecha de corte.')) return;
                try {
                  const r = await ejecutar(() => api<Detalle & { movimientos: number }>('POST', `/api/inventario/cortes/${id}/aplicar`), 'Inventario inicial aplicado.');
                  setProblemas([]);
                  if (r) setDatos({ ...datos, ...r });
                } catch (e) {
                  if (e instanceof ErrorApi && e.detalle?.lineas) {
                    setProblemas(e.detalle.lineas);
                    setSoloRevisar(true);
                  }
                }
              }}
            >
              Aplicar inventario inicial
            </button>
            <button
              className="peligro"
              disabled={ocupado}
              onClick={async () => {
                if (!confirm('¿Descartar esta vista previa? No se suma nada.')) return;
                const r = await ejecutar(() => api('POST', `/api/inventario/cortes/${id}/descartar`)).catch(() => undefined);
                if (r) ir('/inventario');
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

function MapeoColumnas({ id, hojas, mapeo, alCambiar }: { id: number; hojas: NonNullable<Detalle['hojas']>; mapeo: Mapeo; alCambiar: (d: Detalle) => void }) {
  const [m, setM] = useState<Mapeo>(mapeo);
  const { ocupado, ejecutar } = useAccion();
  const hoja = hojas.find((h) => h.nombre === m.hoja) ?? hojas[0];
  const enc = (hoja?.filas[m.fila_encabezado - 1] ?? []).map((texto, col) => ({ col, letra: letra(col), texto }));
  const sel = (campo: 'codigo' | 'descripcion' | 'cantidad', opcional = false) => (
    <select value={m[campo] ?? ''} onChange={(e) => setM({ ...m, [campo]: e.target.value === '' ? null : Number(e.target.value) })}>
      {opcional && <option value="">— (ninguna)</option>}
      {enc.map((c) => (
        <option key={c.col} value={c.col}>
          {c.letra}: {c.texto || '(vacía)'}
        </option>
      ))}
    </select>
  );
  return (
    <details className="tarjeta">
      <summary>
        <strong>Columnas del archivo</strong> <small className="tenue">(cámbielas si la vista previa no coincide)</small>
      </summary>
      <div className="campos" style={{ marginTop: 10 }}>
        <label className="campo">
          <span>Hoja</span>
          <select value={m.hoja} onChange={(e) => setM({ ...m, hoja: e.target.value })}>
            {hojas.map((h) => (
              <option key={h.nombre}>{h.nombre}</option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Fila de encabezados</span>
          <select value={m.fila_encabezado} onChange={(e) => setM({ ...m, fila_encabezado: Number(e.target.value) })}>
            {hoja?.filas.map((f, i) => (
              <option key={i} value={i + 1}>
                {i + 1}: {f.filter(Boolean).slice(0, 3).join(' · ')}
              </option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Código</span>
          {sel('codigo')}
        </label>
        <label className="campo">
          <span>Descripción</span>
          {sel('descripcion', true)}
        </label>
        <label className="campo">
          <span>Cantidad disponible</span>
          {sel('cantidad')}
        </label>
      </div>
      <div className="acciones">
        <button
          disabled={ocupado}
          onClick={async () => {
            if (!confirm('Se volverán a leer las líneas del archivo con estas columnas y se perderán los cambios hechos a mano en la vista previa. ¿Continuar?')) return;
            const r = await ejecutar(() => api<Detalle>('PUT', `/api/inventario/cortes/${id}/mapeo`, m), 'Columnas aplicadas.').catch(() => undefined);
            if (r) alCambiar(r);
          }}
        >
          Leer con estas columnas
        </button>
      </div>
    </details>
  );
}

function letra(col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
