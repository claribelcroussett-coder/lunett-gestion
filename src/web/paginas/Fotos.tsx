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
}
const TIPOS_FOTO: Record<string, string> = { original: 'Original', web: 'Para web', redes: 'Para redes' };

/** Imagen privada: se pide un enlace temporal firmado justo antes de mostrarla. */
export function ImagenPrivada({ documento, alt }: { documento: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    enlaceDocumento(documento)
      .then((u) => vivo && setUrl(u))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [documento]);
  return <div className="img" role="img" aria-label={alt} style={url ? { backgroundImage: `url("${url}")` } : {}} />;
}

export function GaleriaProducto({ codigo, fotos, alCambiar }: { codigo: string; fotos: Foto[]; alCambiar: () => void }) {
  const { ocupado, ejecutar } = useAccion();
  const [tipo, setTipo] = useState('original');
  const entrada = useRef<HTMLInputElement>(null);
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
        <small className="tenue">Las imágenes se guardan tal cual, sin retocar el producto.</small>
      </div>
      {fotos.length === 0 ? (
        <p className="tenue">Sin fotos.</p>
      ) : (
        <div className="galeria">
          {[...fotos]
            .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.orden - b.orden || a.id - b.id)
            .map((f) => (
              <div key={f.id} className={`foto ${f.principal ? 'principal' : ''}`}>
                <ImagenPrivada documento={f.documento_id} alt={`${codigo} ${f.tipo}`} />
                <div className="pie">
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {f.principal ? <span className="chip oro">Principal</span> : null}
                    {f.aprobada ? <span className="chip verde">Aprobada</span> : <span className="chip ambar">Sin aprobar</span>}
                    {f.origen === 'google_drive' && <span className="chip azul">Drive</span>}
                  </div>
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
      <p className="tenue" style={{ marginTop: 10 }}>
        <small>Para publicar en la tienda se usa la foto principal aprobada (no «Original» sin aprobar). Las fotos «Para redes» no se envían a la web.</small>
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
      <p className="tenue">Para subir fotos nuevas abra la ficha del producto. Aquí puede revisar y aprobar las de todos los productos.</p>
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
