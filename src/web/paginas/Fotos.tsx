import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, enlaceDocumento, subir } from '../api';
import { Cabecera, Cargando, useAccion, useDatos } from '../util';

interface Foto {
  id: number;
  producto_codigo: string;
  producto_nombre?: string;
  documento_id: string;
  tipo: 'original' | 'web' | 'redes';
  orden: number;
  principal: number;
  aprobada: number;
  origen: string;
  visible_catalogo?: number;
}
const TIPOS_FOTO: Record<string, string> = { original: 'Original', web: 'Para web', redes: 'Para redes' };

/** Imagen privada: se pide un enlace temporal firmado justo antes de mostrarla (miniatura optimizada). */
export function ImagenPrivada({ documento, alt, alAmpliar }: { documento: string; alt: string; alAmpliar?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    enlaceDocumento(documento)
      .then((u) => vivo && setUrl(`${u}&v=mini`))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [documento]);
  return (
    <div
      className={`img ${alAmpliar ? 'ampliable' : ''}`}
      role={alAmpliar ? 'button' : 'img'}
      tabIndex={alAmpliar ? 0 : undefined}
      aria-label={alAmpliar ? `Ampliar ${alt}` : alt}
      onClick={alAmpliar}
      onKeyDown={(e) => e.key === 'Enter' && alAmpliar?.()}
      style={url ? { backgroundImage: `url("${url}")` } : {}}
    />
  );
}

/** Foto ampliada (versión optimizada grande), con paso entre fotos. */
function VisorPrivado({ documentos, inicio, cerrar }: { documentos: string[]; inicio: number; cerrar: () => void }) {
  const [i, setI] = useState(inicio);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setUrl(null);
    enlaceDocumento(documentos[i])
      .then((u) => vivo && setUrl(`${u}&v=web`))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [documentos, i]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cerrar();
      if (e.key === 'ArrowRight') setI((x) => Math.min(documentos.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar, documentos.length]);
  return (
    <div className="visor-foto" role="dialog" aria-label="Foto ampliada" onClick={cerrar}>
      <div className="visor-foto-in" onClick={(e) => e.stopPropagation()}>
        {url ? <img src={url} alt={`Foto ${i + 1}`} /> : <Cargando />}
        <div className="acciones" style={{ justifyContent: 'center' }}>
          <button disabled={i === 0} onClick={() => setI(i - 1)}>
            ← Anterior
          </button>
          <span className="tenue">
            {i + 1} / {documentos.length}
          </span>
          <button disabled={i === documentos.length - 1} onClick={() => setI(i + 1)}>
            Siguiente →
          </button>
          <button onClick={cerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

export function GaleriaProducto({ codigo, fotos, alCambiar }: { codigo: string; fotos: Foto[]; alCambiar: () => void }) {
  const { ocupado, ejecutar } = useAccion();
  const [tipo, setTipo] = useState('original');
  const [ampliada, setAmpliada] = useState<number | null>(null);
  const [reemplazo, setReemplazo] = useState<number | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const entradaReemplazo = useRef<HTMLInputElement>(null);
  const ordenadas = [...fotos].sort((a, b) => a.tipo.localeCompare(b.tipo) || a.orden - b.orden || a.id - b.id);
  const editar = (id: number, cambios: Record<string, unknown>) => ejecutar(() => api('PATCH', `/api/fotos/${id}`, cambios)).then(alCambiar).catch(() => {});
  async function mover(f: Foto, delta: number) {
    const grupo = fotos.filter((x) => x.tipo === f.tipo).sort((a, b) => a.orden - b.orden || a.id - b.id);
    const i = grupo.findIndex((x) => x.id === f.id);
    const j = i + delta;
    if (j < 0 || j >= grupo.length) return;
    [grupo[i], grupo[j]] = [grupo[j], grupo[i]];
    await ejecutar(() => api('PUT', `/api/productos/${encodeURIComponent(codigo)}/fotos/orden`, { ids: grupo.map((x) => x.id) })).catch(() => {});
    alCambiar();
  }
  return (
    <>
      <div className="acciones" style={{ marginTop: 0, marginBottom: 14 }}>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={{ width: 160 }}>
          {Object.entries(TIPOS_FOTO).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="primario" disabled={ocupado} onClick={() => entrada.current?.click()}>
          {ocupado ? 'Subiendo…' : 'Subir imágenes'}
        </button>
        <input
          ref={entrada}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const archivos = [...(e.target.files ?? [])];
            e.target.value = '';
            if (!archivos.length) return;
            await ejecutar(() => subir(`/api/productos/${encodeURIComponent(codigo)}/fotos`, archivos, { tipo }), `${archivos.length} imagen(es) guardada(s).`).catch(() => {});
            alCambiar();
          }}
        />
        <input
          ref={entradaReemplazo}
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f || reemplazo === null) return;
            await ejecutar(() => subir(`/api/fotos/${reemplazo}/reemplazar`, [f]), 'Foto reemplazada.').catch(() => {});
            setReemplazo(null);
            alCambiar();
          }}
        />
        <small className="tenue">Puede elegir varias a la vez. El original se guarda tal cual; el catálogo usa una copia optimizada sin datos de ubicación.</small>
      </div>
      {fotos.length === 0 ? (
        <p className="tenue">Sin fotos.</p>
      ) : (
        <div className="galeria">
          {ordenadas
            .map((f, n) => (
              <div key={f.id} className={`foto ${f.principal ? 'principal' : ''}`}>
                <ImagenPrivada documento={f.documento_id} alt={`${codigo} ${f.tipo}`} alAmpliar={() => setAmpliada(n)} />
                <div className="pie">
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {f.principal ? <span className="chip oro">Principal</span> : null}
                    {f.aprobada ? <span className="chip verde">Aprobada</span> : <span className="chip ambar">Sin aprobar</span>}
                    {f.origen === 'google_drive' && <span className="chip azul">Drive</span>}
                    {f.visible_catalogo ? <span className="chip oro">En el catálogo</span> : null}
                  </div>
                  <label className="check" style={{ fontSize: '0.8rem' }}>
                    <input type="checkbox" checked={!!f.visible_catalogo} onChange={(e) => editar(f.id, { visible_catalogo: e.target.checked })} /> Visible en el catálogo
                  </label>
                  <select value={f.tipo} onChange={(e) => editar(f.id, { tipo: e.target.value })} style={{ minHeight: 32, padding: '4px 6px' }}>
                    {Object.entries(TIPOS_FOTO).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    <button className="mini" onClick={() => editar(f.id, { aprobada: !f.aprobada })}>
                      {f.aprobada ? 'Quitar aprobación' : 'Aprobar'}
                    </button>
                    {!f.principal && (
                      <button className="mini" onClick={() => editar(f.id, { principal: true })}>
                        Principal
                      </button>
                    )}
                    <button className="mini" title="Antes" onClick={() => mover(f, -1)}>
                      ←
                    </button>
                    <button className="mini" title="Después" onClick={() => mover(f, 1)}>
                      →
                    </button>
                    <button
                      className="mini"
                      title="Reemplazar esta imagen conservando su lugar y opciones"
                      onClick={() => {
                        setReemplazo(f.id);
                        entradaReemplazo.current?.click();
                      }}
                    >
                      Reemplazar
                    </button>
                    <button
                      className="mini peligro"
                      title="Eliminar"
                      onClick={async () => {
                        if (!confirm('¿Quitar esta foto de la ficha?')) return;
                        await ejecutar(() => api('DELETE', `/api/fotos/${f.id}`)).catch(() => {});
                        alCambiar();
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              </div>
            ))}
        </div>
      )}
      {ampliada !== null && <VisorPrivado documentos={ordenadas.map((f) => f.documento_id)} inicio={ampliada} cerrar={() => setAmpliada(null)} />}
      <p className="tenue" style={{ marginTop: 10 }}>
        <small>Catálogo digital: se muestran las fotos marcadas «Visible en el catálogo», empezando por la principal. Para publicar en la tienda se usa la foto principal aprobada (no «Original» sin aprobar). Las fotos «Para redes» no se envían a la web.</small>
      </p>
    </>
  );
}

export default function Fotos() {
  const [estado, setEstado] = useState('pendientes');
  const { datos, error, recargar } = useDatos(() => api<Foto[]>('GET', `/api/fotos${estado ? `?estado=${estado}` : ''}`), [estado]);
  const grupos = new Map<string, Foto[]>();
  for (const f of datos ?? []) grupos.set(f.producto_codigo, [...(grupos.get(f.producto_codigo) ?? []), f]);
  return (
    <>
      <Cabecera ojo="Catálogo" titulo="Fotos" />
      <CargarYAsignar alGuardar={recargar} />
      <p className="tenue">También puede subir fotos desde la ficha de cada producto. Aquí puede revisar, aprobar y marcar las de todos los productos.</p>
      <div className="filtros">
        {[
          ['pendientes', 'Sin aprobar'],
          ['aprobadas', 'Aprobadas'],
          ['', 'Todas'],
        ].map(([v, t]) => (
          <button key={v} className={`mini ${estado === v ? 'activo' : ''}`} onClick={() => setEstado(v)}>
            {t}
          </button>
        ))}
      </div>
      {!datos ? (
        <Cargando error={error} />
      ) : grupos.size === 0 ? (
        <div className="tarjeta vacio">No hay fotos en esta vista.</div>
      ) : (
        [...grupos.entries()].map(([codigo, fotos]) => (
          <div className="tarjeta" key={codigo}>
            <h3>
              <Link to={`/productos/${encodeURIComponent(codigo)}`}>{codigo}</Link> {fotos[0].producto_nombre && <span className="tenue">— {fotos[0].producto_nombre}</span>}
            </h3>
            <GaleriaProducto codigo={codigo} fotos={fotos} alCambiar={recargar} />
          </div>
        ))
      )}
      <DriveFotos alImportar={recargar} />
    </>
  );
}

function DriveFotos({ alImportar }: { alImportar: () => void }) {
  const { datos: con } = useDatos(() => api<{ sistema: string; estado: string; archivo: string | null }[]>('GET', '/api/conexiones'));
  const g = con?.find((c) => c.sistema === 'google_drive');
  const [archivos, setArchivos] = useState<{ id: string; name: string; importada: boolean }[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [codigo, setCodigo] = useState('');
  const { ocupado, ejecutar } = useAccion();
  if (!g) return null;
  return (
    <div className="tarjeta">
      <h2>Importar desde Google Drive</h2>
      {g.estado !== 'conectado' ? (
        <p className="tenue">
          Google Drive no está conectado. Configúrelo en <Link to="/conexiones">Conexiones</Link>.
        </p>
      ) : (
        <>
          <p className="tenue">Carpeta: {g.archivo ?? 'sin elegir (indíquela en Conexiones)'}</p>
          <div className="acciones">
            <button disabled={ocupado} onClick={async () => setArchivos((await ejecutar(() => api('GET', '/api/google-drive/fotos')).catch(() => null)) ?? null)}>
              Ver imágenes de la carpeta
            </button>
          </div>
          {archivos && (
            <>
              <div className="tabla-contenedor" style={{ maxHeight: 320, marginTop: 10 }}>
                <table>
                  <tbody>
                    {archivos.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <input type="checkbox" disabled={a.importada} checked={sel.has(a.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(a.id); else n.delete(a.id); return n; })} />
                        </td>
                        <td>{a.name}</td>
                        <td>{a.importada && <span className="chip verde">Ya importada</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="acciones">
                <input placeholder="Código Lunett" value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} style={{ width: 170 }} />
                <button
                  className="primario"
                  disabled={ocupado || !sel.size || !codigo}
                  onClick={async () => {
                    const lista = archivos.filter((a) => sel.has(a.id)).map((a) => ({ id: a.id, nombre: a.name }));
                    const r = await ejecutar(() => api<{ nuevas: number }>('POST', '/api/google-drive/importar', { codigo, archivos: lista })).catch(() => undefined);
                    if (r) {
                      setSel(new Set());
                      alImportar();
                    }
                  }}
                >
                  Importar al producto
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Carga varias fotos a la vez y asigna cada una a su artículo (código Lunett).
 * Si el nombre del archivo contiene un código existente (por ejemplo «A001-2.jpg»), se propone ese código.
 */
function CargarYAsignar({ alGuardar }: { alGuardar: () => void }) {
  const { datos: productos } = useDatos(() => api<{ productos: { codigo: string; nombre: string | null; nombre_comercial: string | null }[] }>('GET', '/api/catalogo-digital'));
  const [filas, setFilas] = useState<{ archivo: File; url: string; codigo: string; visible: boolean }[]>([]);
  const [principal, setPrincipal] = useState(false);
  const [resultado, setResultado] = useState<{ codigo: string; n: number; error?: string }[] | null>(null);
  const { ocupado, ejecutar } = useAccion();
  const entrada = useRef<HTMLInputElement>(null);
  const codigos = productos?.productos ?? [];
  const existe = (c: string) => codigos.some((p) => p.codigo === c);
  const sugerir = (nombre: string) => {
    const base = nombre.replace(/\.[^.]+$/, '').toUpperCase();
    const candidatos = codigos.filter((p) => new RegExp(`(^|[^A-Z0-9])${p.codigo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Z0-9]|$)`).test(base));
    return candidatos.sort((a, b) => b.codigo.length - a.codigo.length)[0]?.codigo ?? '';
  };
  // Si las fotos se eligieron antes de que cargara la lista de productos, se completan las sugerencias al llegar.
  useEffect(() => {
    if (codigos.length) setFilas((fs) => (fs.some((f) => !f.codigo) ? fs.map((f) => (f.codigo ? f : { ...f, codigo: sugerir(f.archivo.name) })) : fs));
  }, [codigos.length]); // eslint-disable-line react-hooks/exhaustive-deps
  async function guardar() {
    const grupos = new Map<string, typeof filas>();
    for (const f of filas) grupos.set(f.codigo, [...(grupos.get(f.codigo) ?? []), f]);
    const res: { codigo: string; n: number; error?: string }[] = [];
    await ejecutar(async () => {
      for (const [codigo, grupo] of grupos) {
        try {
          let primera = true;
          for (let i = 0; i < grupo.length; i += 20) {
            const parte = grupo.slice(i, i + 20);
            const r = await subir<{ creadas: number[] }>(`/api/productos/${encodeURIComponent(codigo)}/fotos`, parte.map((f) => f.archivo), { tipo: 'original' });
            for (const [j, id] of r.creadas.entries()) {
              const cambios: Record<string, boolean> = {};
              if (parte[j]?.visible) cambios.visible_catalogo = true;
              if (principal && primera) cambios.principal = true;
              primera = false;
              if (Object.keys(cambios).length) await api('PATCH', `/api/fotos/${id}`, cambios);
            }
          }
          res.push({ codigo, n: grupo.length });
        } catch (e) {
          res.push({ codigo, n: grupo.length, error: (e as Error).message });
        }
      }
    });
    setResultado(res);
    filas.forEach((f) => URL.revokeObjectURL(f.url));
    setFilas([]);
    alGuardar();
  }
  const faltan = filas.filter((f) => !existe(f.codigo)).length;
  return (
    <div className="tarjeta">
      <h2>Subir y asignar fotos</h2>
      <p className="tenue">Elija varias fotos a la vez (del teléfono o la computadora) y asigne cada una a su artículo. Si el nombre del archivo contiene el código (por ejemplo «A001-2.jpg»), se propone solo.</p>
      <div className="acciones">
        <button className="primario" disabled={ocupado} onClick={() => entrada.current?.click()}>
          Elegir fotos
        </button>
        <input
          ref={entrada}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const nuevos = [...(e.target.files ?? [])].map((archivo) => ({ archivo, url: URL.createObjectURL(archivo), codigo: sugerir(archivo.name), visible: true }));
            e.target.value = '';
            setResultado(null);
            setFilas((f) => [...f, ...nuevos]);
          }}
        />
        {filas.length > 0 && (
          <>
            <label className="check">
              <input type="checkbox" checked={principal} onChange={(e) => setPrincipal(e.target.checked)} /> La primera foto de cada artículo será la principal
            </label>
            <button className="oro" disabled={ocupado || faltan > 0} onClick={guardar} title={faltan ? 'Asigne un código existente a todas las fotos' : ''}>
              Guardar {filas.length} foto(s)
            </button>
            <button disabled={ocupado} onClick={() => { filas.forEach((f) => URL.revokeObjectURL(f.url)); setFilas([]); }}>
              Cancelar
            </button>
          </>
        )}
      </div>
      <datalist id="codigos-productos">
        {codigos.map((p) => (
          <option key={p.codigo} value={p.codigo}>
            {p.nombre_comercial || p.nombre || ''}
          </option>
        ))}
      </datalist>
      {filas.length > 0 && (
        <div className="asignar-fotos">
          {filas.map((f, i) => {
            const prod = codigos.find((p) => p.codigo === f.codigo);
            return (
              <div key={f.url} className="asignar-foto">
                <img src={f.url} alt={f.archivo.name} />
                <small className="tenue" style={{ wordBreak: 'break-all' }}>{f.archivo.name}</small>
                <input
                  list="codigos-productos"
                  placeholder="Código Lunett"
                  value={f.codigo}
                  className={f.codigo && !existe(f.codigo) ? 'incierto' : ''}
                  onChange={(e) => setFilas((x) => x.map((y, j) => (j === i ? { ...y, codigo: e.target.value.toUpperCase().trim() } : y)))}
                />
                <small className={prod ? 'tenue' : ''} style={{ minHeight: '1.2em' }}>{prod ? prod.nombre_comercial || prod.nombre : f.codigo ? 'Código no encontrado' : 'Falta el código'}</small>
                <label className="check" style={{ fontSize: '0.8rem' }}>
                  <input type="checkbox" checked={f.visible} onChange={(e) => setFilas((x) => x.map((y, j) => (j === i ? { ...y, visible: e.target.checked } : y)))} /> Visible en el catálogo
                </label>
                <button className="mini peligro" onClick={() => { URL.revokeObjectURL(f.url); setFilas((x) => x.filter((_, j) => j !== i)); }}>
                  Quitar
                </button>
              </div>
            );
          })}
        </div>
      )}
      {resultado && (
        <ul className="lista-enlaces">
          {resultado.map((r) => (
            <li key={r.codigo}>
              <span>
                <Link to={`/productos/${encodeURIComponent(r.codigo)}`}>{r.codigo}</Link>: {r.error ? <span className="chip rojo">{r.error}</span> : `${r.n} foto(s) guardada(s)`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
