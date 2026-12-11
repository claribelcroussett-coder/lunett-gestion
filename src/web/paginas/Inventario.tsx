import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, enlaceDocumento, subir } from '../api';
import ExistenciasLunett from '../componentes/ExistenciasLunett';
import { Cabecera, Cargando, fecha, fechaHora, rd, useAccion, useDatos } from '../util';

interface Plantilla {
  documento_id: string;
  hoja: string;
  fila_encabezado: number;
  encabezados: { col: number; letra: string; texto: string }[];
  columnas: Record<string, number>;
  verificada_en: string | null;
}

export async function descargar(documento: string) {
  const url = await enlaceDocumento(documento);
  window.location.assign(url);
}

export default function Inventario() {
  const { datos, error } = useDatos(() => api<{ corte: { fecha_corte: string; archivo_nombre: string; aplicada_en: string } | null; existencias: any[]; ventas: any[]; resumen_ventas: any[] }>('GET', '/api/inventario'));
  const { datos: imps } = useDatos(() => api<any[]>('GET', '/api/importaciones'));
  const ir = useNavigate();
  const { ocupado, ejecutar } = useAccion();
  const exist = useRef<HTMLInputElement>(null);
  const ventas = useRef<HTMLInputElement>(null);
  const [buscar, setBuscar] = useState('');
  const subirIM = async (tipo: string, f?: File) => {
    if (!f) return;
    const r = await ejecutar(() => subir<{ importacion: { id: number } }>(`/api/importaciones/${tipo}`, [f])).catch(() => undefined);
    if (r) ir(`/importaciones/${r.importacion.id}`);
  };
  const b = buscar.toLowerCase();

  return (
    <>
      <Cabecera ojo="Existencias y ventas" titulo="Inventario y ventas">
        <button disabled={ocupado} onClick={() => exist.current?.click()}>
          Comparar existencias de IM
        </button>
        <button disabled={ocupado} onClick={() => ventas.current?.click()}>
          Importar ventas
        </button>
        <input ref={exist} type="file" hidden accept=".xlsx,.csv" onChange={(e) => subirIM('im_existencias', e.target.files?.[0])} />
        <input ref={ventas} type="file" hidden accept=".xlsx,.csv" onChange={(e) => subirIM('im_ventas', e.target.files?.[0])} />
      </Cabecera>
      <ExistenciasLunett />
      <h2 style={{ marginTop: 28 }}>Datos traídos de Invoice Manager (consulta)</h2>
      <div className="aviso info">
        Esta sección solo muestra lo que contenía cada archivo importado; no cambia las existencias de Lunett Gestión. Para fijar su inventario use «Inventario inicial». Simple Invoice Manager no ofrece una API pública: las existencias y ventas se traen con los archivos que exporta la aplicación. Invoice Manager es la fuente del inventario y de las ventas; las cantidades compradas del Excel no se usan como existencias.
      </div>

      {!datos ? (
        <Cargando error={error} />
      ) : (
        <div className="rejilla k2">
          <div className="tarjeta">
            <h2>Existencias según el último archivo</h2>
            {datos.corte ? (
              <p>
                Al <strong>{fechaHora(datos.corte.fecha_corte)}</strong> <small className="tenue">({datos.corte.archivo_nombre})</small>
              </p>
            ) : (
              <p className="tenue">Aún no hay existencias importadas.</p>
            )}
            {datos.existencias.length > 0 && (
              <>
                <input placeholder="Filtrar por código o nombre…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ marginBottom: 10 }} />
                <div className="tabla-contenedor" style={{ maxHeight: 480 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Nombre</th>
                        <th className="num">Existencia</th>
                      </tr>
                    </thead>
                    <tbody>
                      {datos.existencias
                        .filter((x) => !b || `${x.producto_codigo} ${x.nombre ?? x.nombre_im ?? ''}`.toLowerCase().includes(b))
                        .map((x) => (
                          <tr key={x.producto_codigo}>
                            <td>{x.nombre ? <Link to={`/productos/${encodeURIComponent(x.producto_codigo)}`}>{x.producto_codigo}</Link> : x.producto_codigo}</td>
                            <td>{x.nombre ?? <span className="tenue">{x.nombre_im} (sin ficha)</span>}</td>
                            <td className="num">{x.cantidad}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
          <div className="tarjeta">
            <h2>Ventas por producto</h2>
            {datos.resumen_ventas.length === 0 ? (
              <p className="tenue">Aún no hay ventas importadas.</p>
            ) : (
              <div className="tabla-contenedor" style={{ maxHeight: 480 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th className="num">Unidades</th>
                      <th className="num">Importe</th>
                      <th>Última venta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {datos.resumen_ventas.map((v) => (
                      <tr key={v.producto_codigo ?? 'x'}>
                        <td>{v.producto_codigo ?? <span className="tenue">Sin código</span>}</td>
                        <td className="num">{v.unidades}</td>
                        <td className="num">{rd(v.total_cent)}</td>
                        <td>{fecha(v.ultima)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <PlantillaIM />

      {imps && imps.filter((i) => i.tipo.startsWith('im_')).length > 0 && (
        <div className="tarjeta">
          <h3>Historial de importaciones de Invoice Manager</h3>
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Tipo</th>
                  <th>Archivo</th>
                  <th>Corte</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {imps
                  .filter((i) => i.tipo.startsWith('im_'))
                  .map((i) => (
                    <tr key={i.id} className="fila-clic" onClick={() => ir(`/importaciones/${i.id}`)}>
                      <td>{i.id}</td>
                      <td>{i.tipo === 'im_existencias' ? 'Existencias' : 'Ventas'}</td>
                      <td>{i.archivo_nombre}</td>
                      <td>{fechaHora(i.fecha_corte)}</td>
                      <td>{i.estado === 'vista_previa' ? 'Vista previa' : i.estado === 'aplicada' ? 'Aplicada' : 'Descartada'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function PlantillaIM() {
  const { datos, setDatos, error } = useDatos(() => api<{ plantilla: Plantilla | null; campos: Record<string, string> }>('GET', '/api/invoice-manager/plantilla'));
  const [cols, setCols] = useState<Record<string, number>>({});
  const { ocupado, ejecutar } = useAccion();
  const entrada = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (datos?.plantilla) setCols(datos.plantilla.columnas);
  }, [datos]);
  if (!datos) return <Cargando error={error} />;
  const p = datos.plantilla;
  return (
    <div className="tarjeta">
      <h2>Cargar productos en Invoice Manager</h2>
      <p className="tenue">
        Invoice Manager permite cargar productos desde su propia plantilla de Excel. Descárguela desde la aplicación (carga masiva de productos) y súbala aquí una vez: se rellenará con los productos aprobados, sus precios vigentes y costos. Después
        cargue el archivo generado en Invoice Manager.
      </p>
      <div className="acciones">
        <button disabled={ocupado} onClick={() => entrada.current?.click()}>
          {p ? 'Reemplazar plantilla oficial' : 'Subir plantilla oficial de Invoice Manager'}
        </button>
        <input
          ref={entrada}
          type="file"
          hidden
          accept=".xlsx"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = await ejecutar(() => subir('/api/invoice-manager/plantilla', [f]), 'Plantilla recibida. Confirme las columnas.').catch(() => undefined);
            if (r) setDatos(r);
          }}
        />
      </div>
      {p && (
        <>
          <p style={{ marginTop: 12 }}>
            Hoja «{p.hoja}», encabezados en la fila {p.fila_encabezado}.{' '}
            {p.verificada_en ? <span className="chip verde">Columnas verificadas {fecha(p.verificada_en)}</span> : <span className="chip ambar">Confirme las columnas</span>}
          </p>
          <div className="campos">
            {Object.entries(datos.campos).map(([campo, rotulo]) => (
              <label key={campo} className="campo">
                <span>{rotulo}</span>
                <select
                  value={cols[campo] ?? ''}
                  onChange={(e) => {
                    const n = { ...cols };
                    if (e.target.value === '') delete n[campo];
                    else n[campo] = Number(e.target.value);
                    setCols(n);
                  }}
                >
                  <option value="">— (no se rellena)</option>
                  {p.encabezados.map((e) => (
                    <option key={e.col} value={e.col}>
                      {e.letra}: {e.texto}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="acciones">
            <button
              disabled={ocupado}
              onClick={async () => {
                const r = await ejecutar(() => api('PUT', '/api/invoice-manager/plantilla/mapeo', { columnas: cols }), 'Columnas confirmadas.').catch(() => undefined);
                if (r) setDatos(r);
              }}
            >
              Confirmar columnas
            </button>
            <button
              className="primario"
              disabled={ocupado || !p.verificada_en}
              onClick={async () => {
                const r = await ejecutar(() => api<{ documento: string; productos: number; omitidos: unknown[] }>('POST', '/api/invoice-manager/exportar-productos', {})).catch(() => undefined);
                if (r) {
                  alert(`Archivo generado con ${r.productos} producto(s). ${r.omitidos.length ? `${r.omitidos.length} omitido(s) por no tener precio vigente o ficha aprobada.` : ''}\nCárguelo en Invoice Manager y marque el paso como hecho en Conexiones.`);
                  descargar(r.documento);
                }
              }}
            >
              Generar archivo de productos
            </button>
          </div>
        </>
      )}
    </div>
  );
}
