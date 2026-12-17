import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, subir } from '../api';
import { Cabecera, Cargando, fechaHora, rd, useAccion, useAviso, useDatos } from '../util';

interface ProductoAdmin {
  codigo: string;
  nombre: string | null;
  categoria: string | null;
  material: string | null;
  estado: string;
  publicado: boolean;
  destacado: boolean;
  novedad: boolean;
  temporada: string | null;
  colecciones: string[];
  precio_cent: number | null;
  precio_estado: string;
  cantidad: number | null;
  fotos_visibles: number;
  fotos_total: number;
  tiene_descripcion: boolean;
  visible: boolean;
  motivos: string[];
}
interface Datos {
  config: { habilitado: boolean; whatsapp: string | null; fuente_existencias: 'lunett' | 'invoice_manager' | null; titulo: string; logo: string | null };
  enlace_base: string | null;
  fecha_existencias: string | null;
  productos: ProductoAdmin[];
  colecciones: { id: number; nombre: string; slug: string; descripcion: string | null; activa: number; productos: number }[];
  categorias: { nombre: string; slug: string }[];
}

const FILTROS: [string, string, (p: ProductoAdmin) => boolean][] = [
  ['visibles', 'Visibles para clientes', (p) => p.visible],
  ['publicados', 'Publicados', (p) => p.publicado],
  ['no_publicados', 'No publicados', (p) => !p.publicado],
  ['sin_fotos', 'Pendientes de fotos', (p) => p.fotos_visibles === 0],
  ['sin_descripcion', 'Pendientes de descripción', (p) => !p.tiene_descripcion],
  ['sin_precio', 'Sin precio final', (p) => p.precio_cent === null],
  ['agotados', 'Agotados', (p) => p.cantidad !== null && p.cantidad <= 0],
  ['todos', 'Todos', () => true],
];

/** Copia un enlace; si el navegador no lo permite, lo muestra para copiarlo a mano. */
export async function copiarEnlace(url: string, avisar: (t: string) => void) {
  try {
    await navigator.clipboard.writeText(url);
    avisar('Enlace copiado.');
  } catch {
    window.prompt('Copie el enlace:', url);
  }
}

export const baseCatalogo = (d?: { enlace_base: string | null } | null) => d?.enlace_base ?? `${location.origin}/catalogo`;

export default function CatalogoDigital() {
  const { datos: d, error, recargar } = useDatos(() => api<Datos>('GET', '/api/catalogo-digital'));
  const { ocupado, ejecutar } = useAccion();
  const avisar = useAviso();
  const [filtro, setFiltro] = useState('publicados');
  const [buscar, setBuscar] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [whats, setWhats] = useState<string | null>(null);
  const [nuevaCol, setNuevaCol] = useState('');
  const logo = useRef<HTMLInputElement>(null);

  const lista = useMemo(() => {
    if (!d) return [];
    const f = FILTROS.find((x) => x[0] === filtro)![2];
    const b = buscar.trim().toLowerCase();
    return d.productos.filter((p) => f(p) && (!b || [p.codigo, p.nombre, p.categoria, p.material].some((x) => x?.toLowerCase().includes(b))));
  }, [d, filtro, buscar]);

  if (!d) return <Cargando error={error} />;
  const base = baseCatalogo(d);
  const c = d.config;
  const conteo = (k: string) => d.productos.filter(FILTROS.find((x) => x[0] === k)![2]).length;
  const config = (b: Record<string, unknown>, msg = 'Configuración guardada.') => ejecutar(() => api('PUT', '/api/catalogo-digital/config', b), msg).then(recargar).catch(() => {});
  const publicar = (codigos: string[], v: boolean) =>
    ejecutar(() => api<{ cambiados: number }>('POST', '/api/catalogo-digital/publicar', { codigos, publicar: v }), v ? 'Publicados.' : 'Ocultados.')
      .then(() => {
        setSel(new Set());
        recargar();
      })
      .catch(() => {});
  const todosSel = lista.length > 0 && lista.every((p) => sel.has(p.codigo));

  return (
    <>
      <Cabecera ojo="Catálogo" titulo="Catálogo Digital">
        <span className={`chip ${c.habilitado ? 'verde' : 'ambar'}`}>{c.habilitado ? 'Abierto a clientes' : 'Cerrado (solo vista previa)'}</span>
        <a className="boton primario" href="/catalogo" target="_blank" rel="noreferrer">
          Ver como cliente
        </a>
      </Cabecera>

      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Enlace del catálogo</h2>
          <p style={{ wordBreak: 'break-all' }}>
            <a href="/catalogo" target="_blank" rel="noreferrer">
              {base}
            </a>
          </p>
          <div className="acciones">
            <button onClick={() => copiarEnlace(base, avisar)}>Copiar enlace</button>
            <a className="boton" href={`https://wa.me/?text=${encodeURIComponent(base)}`} target="_blank" rel="noreferrer">
              Compartir por WhatsApp
            </a>
          </div>
          {!c.habilitado && <p className="tenue">Mientras esté cerrado, solo usted (con su sesión iniciada) puede verlo. Los clientes ven «El catálogo no está disponible por ahora».</p>}
          <h3 style={{ marginTop: 18 }}>Logotipo</h3>
          {c.logo ? (
            <div style={{ background: '#fff', border: '1px solid var(--linea)', padding: 14, display: 'inline-block' }}>
              <img src={`${c.logo}?v=${Date.now() % 100000}`} alt="Logotipo del catálogo" style={{ maxHeight: 60, maxWidth: 240, display: 'block' }} />
            </div>
          ) : (
            <div className="aviso alerta">Falta el logotipo original de Lunett. Súbalo en PNG o WebP (con fondo transparente si lo tiene). Se muestra tal cual: sin recortar, recolorear ni cambiar proporciones.</div>
          )}
          <div className="acciones">
            <button disabled={ocupado} onClick={() => logo.current?.click()}>
              {c.logo ? 'Cambiar logotipo' : 'Subir logotipo'}
            </button>
            {c.logo && (
              <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Quitar el logotipo del catálogo?') && ejecutar(() => api('DELETE', '/api/catalogo-digital/logo'), 'Logotipo quitado.').then(recargar).catch(() => {})}>
                Quitar
              </button>
            )}
            <input
              ref={logo}
              type="file"
              hidden
              accept="image/png,image/webp,image/jpeg"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) await ejecutar(() => subir('/api/catalogo-digital/logo', [f]), 'Logotipo guardado.').then(recargar).catch(() => {});
              }}
            />
          </div>
        </div>

        <div className="tarjeta">
          <h2>Configuración</h2>
          <div className="campos">
            <label className="campo ancho">
              <span>WhatsApp comercial (con código de país)</span>
              <input inputMode="tel" placeholder="1 809 555 0100" value={whats ?? c.whatsapp ?? ''} onChange={(e) => setWhats(e.target.value)} />
            </label>
          </div>
          <div className="acciones">
            <button disabled={ocupado || whats === null} onClick={() => config({ whatsapp: whats || null }, 'WhatsApp guardado.').then(() => setWhats(null))}>
              Guardar WhatsApp
            </button>
          </div>
          <fieldset className="opciones-fuente">
            <legend>¿De dónde salen las existencias del catálogo?</legend>
            <label className="check">
              <input type="radio" name="fuente" checked={c.fuente_existencias === 'lunett'} onChange={() => config({ fuente_existencias: 'lunett' })} />
              <span>
                <strong>Inventario de Lunett Gestión</strong>: inventario inicial + compras confirmadas + ajustes. Se actualiza al momento, pero las ventas de Invoice Manager <em>no</em> se descuentan solas: hay que registrar un ajuste.
              </span>
            </label>
            <label className="check">
              <input type="radio" name="fuente" checked={c.fuente_existencias === 'invoice_manager'} onChange={() => config({ fuente_existencias: 'invoice_manager' })} />
              <span>
                <strong>Existencias de Invoice Manager</strong>: el último archivo importado en «Inventario y ventas». Refleja las ventas de Invoice Manager, pero solo se actualiza cuando importa un archivo nuevo.
              </span>
            </label>
            {c.fuente_existencias && <small className="tenue">Existencias al {fechaHora(d.fecha_existencias) || 'sin datos'}.</small>}
          </fieldset>
          <div className="acciones">
            {c.habilitado ? (
              <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Cerrar el catálogo a los clientes?') && config({ habilitado: false }, 'Catálogo cerrado.')}>
                Cerrar el catálogo a clientes
              </button>
            ) : (
              <button
                className="oro"
                disabled={ocupado}
                onClick={() =>
                  confirm(`¿Abrir el catálogo a los clientes?\n\nSe mostrarán ${conteo('visibles')} artículos. Revise antes la vista previa.`) && config({ habilitado: true }, 'Catálogo abierto a clientes.')
                }
              >
                Abrir el catálogo a clientes
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="tarjeta">
        <h2>Artículos</h2>
        <p className="tenue">
          Un artículo se ve en el catálogo si está publicado, es para vender, tiene nombre, precio final vigente y existencia. Precio, fotos, descripción y existencias salen del inventario y se actualizan solos.
        </p>
        <div className="filtros">
          {FILTROS.map(([k, t]) => (
            <button key={k} className={`mini ${filtro === k ? 'activo' : ''}`} onClick={() => setFiltro(k)}>
              {t} ({conteo(k)})
            </button>
          ))}
        </div>
        <div className="acciones">
          <input placeholder="Buscar código, nombre, categoría…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ maxWidth: 320 }} />
          <span className="tenue">{sel.size ? `${sel.size} seleccionados` : ''}</span>
          <button disabled={ocupado || !sel.size} onClick={() => publicar([...sel], true)}>
            Publicar seleccionados
          </button>
          <button disabled={ocupado || !sel.size} onClick={() => publicar([...sel], false)}>
            Ocultar seleccionados
          </button>
        </div>
        <div className="tabla-contenedor tabla-fija">
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todos"
                    checked={todosSel}
                    onChange={(e) => setSel(e.target.checked ? new Set(lista.map((p) => p.codigo)) : new Set())}
                  />
                </th>
                <th>Código</th>
                <th>Nombre</th>
                <th>Categoría</th>
                <th className="num">Precio final</th>
                <th className="num">Existencia</th>
                <th>Fotos visibles</th>
                <th>Estado en el catálogo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.slice(0, 500).map((p) => (
                <tr key={p.codigo}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar ${p.codigo}`}
                      checked={sel.has(p.codigo)}
                      onChange={(e) =>
                        setSel((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(p.codigo);
                          else n.delete(p.codigo);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td>
                    <Link to={`/productos/${encodeURIComponent(p.codigo)}#catalogo`}>{p.codigo}</Link>
                  </td>
                  <td>{p.nombre ?? <span className="chip ambar">Sin nombre</span>}</td>
                  <td>{p.categoria ?? '—'}</td>
                  <td className="num">{p.precio_cent !== null ? rd(p.precio_cent) : <span className="chip ambar">Sin precio</span>}</td>
                  <td className="num">{p.cantidad ?? '—'}</td>
                  <td>{p.fotos_visibles ? `${p.fotos_visibles} de ${p.fotos_total}` : <span className="chip ambar">{p.fotos_total ? `0 de ${p.fotos_total}` : 'Sin fotos'}</span>}</td>
                  <td>
                    {p.visible ? <span className="chip verde">Visible</span> : <span className="tenue" style={{ fontSize: '0.8rem' }}>{p.motivos.join(', ')}</span>}
                    {p.destacado && <span className="chip oro">Destacado</span>}
                    {p.novedad && <span className="chip azul">Novedad</span>}
                    {!p.tiene_descripcion && <span className="chip ambar">Sin descripción</span>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {p.visible && (
                      <button className="mini" onClick={() => copiarEnlace(`${base}/p/${encodeURIComponent(p.codigo)}`, avisar)}>
                        Copiar enlace
                      </button>
                    )}{' '}
                    <button className="mini" disabled={ocupado} onClick={() => publicar([p.codigo], !p.publicado)}>
                      {p.publicado ? 'Ocultar' : 'Publicar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lista.length > 500 && <p className="tenue">Se muestran los primeros 500; use la búsqueda para encontrar otros.</p>}
      </div>

      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Colecciones</h2>
          <div className="acciones">
            <input placeholder="Nombre de la colección nueva" value={nuevaCol} onChange={(e) => setNuevaCol(e.target.value)} style={{ maxWidth: 280 }} />
            <button
              disabled={ocupado || !nuevaCol.trim()}
              onClick={() =>
                ejecutar(() => api('POST', '/api/colecciones', { nombre: nuevaCol }), 'Colección creada.')
                  .then(() => {
                    setNuevaCol('');
                    recargar();
                  })
                  .catch(() => {})
              }
            >
              Crear colección
            </button>
          </div>
          {d.colecciones.length === 0 ? (
            <p className="tenue">Sin colecciones. Asígnelas a cada artículo desde su ficha.</p>
          ) : (
            <ul className="lista-enlaces">
              {d.colecciones.map((x) => (
                <li key={x.id}>
                  <span>
                    <strong>{x.nombre}</strong> <span className="tenue">· {x.productos} artículos{x.activa ? '' : ' · inactiva'}</span>
                  </span>
                  <span>
                    <button className="mini" onClick={() => copiarEnlace(`${base}/coleccion/${x.slug}`, avisar)}>
                      Copiar enlace
                    </button>{' '}
                    <button className="mini" disabled={ocupado} onClick={() => ejecutar(() => api('PATCH', `/api/colecciones/${x.id}`, { nombre: x.nombre, activa: !x.activa })).then(recargar).catch(() => {})}>
                      {x.activa ? 'Desactivar' : 'Activar'}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="tarjeta">
          <h2>Categorías</h2>
          <p className="tenue">Son las categorías de las fichas de producto.</p>
          <ul className="lista-enlaces">
            {d.categorias.map((x) => (
              <li key={x.slug}>
                <span>{x.nombre}</span>
                <button className="mini" onClick={() => copiarEnlace(`${base}/categoria/${x.slug}`, avisar)}>
                  Copiar enlace
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
