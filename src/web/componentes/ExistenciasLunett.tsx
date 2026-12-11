import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, subir } from '../api';
import { Cargando, fecha, fechaHora, rd, useAccion, useDatos } from '../util';

interface Fila {
  codigo: string;
  descripcion: string | null;
  categoria: string | null;
  categoria_deducida: boolean;
  proveedor: string | null;
  cantidad: number;
  costo_unitario_cent: number | null;
  precio_venta_cent: number | null;
  fecha_corte: string | null;
}

const TIPO: Record<string, string> = { inicial: 'Inventario inicial', entrada_compra: 'Entrada por compra', anulacion_compra: 'Anulación de compra', ajuste: 'Ajuste' };

/** Fecha y hora local actual en el formato de <input type="datetime-local">. */
function ahoraLocal() {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function ExistenciasLunett() {
  const [proveedor, setProveedor] = useState('');
  const [categoria, setCategoria] = useState('');
  const [buscar, setBuscar] = useState('');
  const [codigo, setCodigo] = useState<string | null>(null);
  const q = new URLSearchParams();
  if (proveedor) q.set('proveedor', proveedor);
  if (categoria) q.set('categoria', categoria);
  const { datos, error, recargar } = useDatos(() => api<{ filas: Fila[] }>('GET', `/api/inventario/existencias?${q}`), [proveedor, categoria]);
  const { datos: filtros } = useDatos(() => api<{ proveedores: string[]; categorias: string[] }>('GET', '/api/inventario/filtros'));
  const b = buscar.trim().toLowerCase();
  const filas = (datos?.filas ?? []).filter((f) => !b || `${f.codigo} ${f.descripcion ?? ''}`.toLowerCase().includes(b));

  return (
    <>
      <div className="tarjeta">
        <h2>Existencias en Lunett Gestión</h2>
        <p className="tenue">
          Se calculan con su inventario inicial, las compras confirmadas desde ahora y los ajustes. Las compras históricas del Excel no suman existencias, y las ventas todavía no se descuentan aquí.
        </p>
        <div className="campos">
          <label className="campo">
            <span>Proveedor</span>
            <select value={proveedor} onChange={(e) => setProveedor(e.target.value)}>
              <option value="">Todos</option>
              {filtros?.proveedores.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="campo">
            <span>Categoría</span>
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
              <option value="">Todas</option>
              {filtros?.categorias.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="campo">
            <span>Buscar</span>
            <input placeholder="Código o descripción…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          </label>
        </div>
        <div className="acciones">
          <a className="boton primario" href={`/api/inventario/exportar?${q}`} download>
            Exportar inventario a Excel
          </a>
          <small className="tenue">{proveedor || categoria ? 'Se exporta con los filtros elegidos.' : 'Se exporta todo el inventario.'} Solo descarga: no cambia existencias.</small>
        </div>
        {!datos ? (
          <Cargando error={error} />
        ) : datos.filas.length === 0 ? (
          <p className="tenue" style={{ marginTop: 12 }}>
            Aún no hay existencias. Registre su inventario inicial más abajo o confirme una compra nueva.
          </p>
        ) : (
          <div className="tabla-contenedor" style={{ maxHeight: 520, marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Categoría</th>
                  <th>Proveedor</th>
                  <th className="num">Disponible</th>
                  <th className="num">Costo unit.</th>
                  <th className="num">Precio venta</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.codigo} className="fila-clic" onClick={() => setCodigo(f.codigo)}>
                    <td>
                      <strong>{f.codigo}</strong>
                    </td>
                    <td>{f.descripcion ?? <span className="tenue">Sin ficha</span>}</td>
                    <td>{f.categoria ? `${f.categoria}${f.categoria_deducida ? ' (deducida)' : ''}` : '—'}</td>
                    <td>{f.proveedor ?? '—'}</td>
                    <td className="num">
                      <strong>{f.cantidad}</strong>
                    </td>
                    <td className="num">{f.costo_unitario_cent == null ? '—' : rd(f.costo_unitario_cent)}</td>
                    <td className="num">{f.precio_venta_cent == null ? <span className="tenue">Pendiente</span> : rd(f.precio_venta_cent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <small className="tenue">Toque un código para ver su historial o registrar un ajuste.</small>
      </div>
      {codigo && <Historial codigo={codigo} cerrar={() => setCodigo(null)} alCambiar={recargar} />}
      <AjusteForm alGuardar={recargar} />
      <InventarioInicial />
    </>
  );
}

function Historial({ codigo, cerrar, alCambiar }: { codigo: string; cerrar: () => void; alCambiar: () => void }) {
  const { datos, error, recargar } = useDatos(
    () => api<{ codigo: string; cantidad: number; movimientos: { id: number; tipo: string; fecha: string; cantidad: number; origen: string; nota: string | null; id_compra: number | null; cuenta: boolean; motivo_no_cuenta: string | null }[] }>('GET', `/api/inventario/historial/${encodeURIComponent(codigo)}`),
    [codigo],
  );
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => caja.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), [codigo]);
  return (
    <div className="tarjeta" ref={caja}>
      <div className="acciones" style={{ marginTop: 0, justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Historial de {codigo}</h2>
        <button onClick={cerrar}>Cerrar</button>
      </div>
      {!datos ? (
        <Cargando error={error} />
      ) : (
        <>
          <p>
            Disponible: <strong>{datos.cantidad}</strong> · <Link to={`/productos/${encodeURIComponent(codigo)}`}>Ver ficha</Link>
          </p>
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Movimiento</th>
                  <th className="num">Cantidad</th>
                  <th>Origen</th>
                </tr>
              </thead>
              <tbody>
                {datos.movimientos.map((m) => (
                  <tr key={m.id} style={m.cuenta ? undefined : { opacity: 0.55 }}>
                    <td>{fechaHora(m.fecha)}</td>
                    <td>
                      {TIPO[m.tipo] ?? m.tipo}
                      {!m.cuenta && (
                        <>
                          <br />
                          <small className="chip ambar">No cuenta: {m.motivo_no_cuenta}</small>
                        </>
                      )}
                    </td>
                    <td className="num">{m.cantidad > 0 && m.tipo !== 'inicial' ? `+${m.cantidad}` : m.cantidad}</td>
                    <td>
                      {m.id_compra ? <Link to={`/compras/${m.id_compra}`}>{m.origen}</Link> : m.origen}
                      {m.nota && (
                        <>
                          <br />
                          <small className="tenue">{m.nota}</small>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AjusteForm
            codigoFijo={codigo}
            alGuardar={() => {
              recargar();
              alCambiar();
            }}
          />
        </>
      )}
    </div>
  );
}

function AjusteForm({ codigoFijo, alGuardar }: { codigoFijo?: string; alGuardar: () => void }) {
  const [codigo, setCodigo] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [nota, setNota] = useState('');
  // Una clave por ajuste: si se toca dos veces o se reintenta, no se registra dos veces.
  const clave = useRef(crypto.randomUUID());
  const { ocupado, ejecutar } = useAccion();
  const n = Number(cantidad);
  const valido = (codigoFijo || codigo.trim()) && Number.isInteger(n) && n !== 0 && nota.trim().length >= 3;
  const contenido = (
    <>
      <div className="campos">
        {!codigoFijo && (
          <label className="campo">
            <span>Código Lunett</span>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} />
          </label>
        )}
        <label className="campo">
          <span>Cantidad (+ entra, − sale)</span>
          <input inputMode="numeric" placeholder="-1" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/[^\d-]/g, ''))} />
        </label>
        <label className="campo ancho">
          <span>Motivo</span>
          <input placeholder="Ej.: pieza dañada, conteo físico…" value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
      </div>
      <div className="acciones">
        <button
          className="primario"
          disabled={ocupado || !valido}
          onClick={async () => {
            const r = await ejecutar(
              () => api('POST', '/api/inventario/ajustes', { codigo: codigoFijo ?? codigo.trim(), cantidad: n, nota: nota.trim(), clave: clave.current }),
              'Ajuste registrado.',
            ).catch(() => undefined);
            if (r) {
              clave.current = crypto.randomUUID();
              setCantidad('');
              setNota('');
              setCodigo('');
              alGuardar();
            }
          }}
        >
          Registrar ajuste
        </button>
      </div>
    </>
  );
  if (codigoFijo)
    return (
      <div style={{ marginTop: 16 }}>
        <h3>Registrar ajuste</h3>
        {contenido}
      </div>
    );
  return (
    <details className="tarjeta">
      <summary>
        <strong>Registrar un ajuste</strong> <small className="tenue">(roturas, regalos, diferencias de conteo)</small>
      </summary>
      {contenido}
    </details>
  );
}

function InventarioInicial() {
  const { datos: cortes } = useDatos(() => api<{ id: number; origen: string; fecha_corte: string; estado: string; archivo_nombre: string | null; lineas: number; aplicado_en: string | null }[]>('GET', '/api/inventario/cortes'));
  const [fechaCorte, setFechaCorte] = useState(ahoraLocal());
  const archivo = useRef<HTMLInputElement>(null);
  const ir = useNavigate();
  const { ocupado, ejecutar } = useAccion();
  const iso = fechaCorte ? new Date(fechaCorte).toISOString() : '';
  return (
    <div className="tarjeta">
      <h2>Inventario inicial</h2>
      <p className="tenue">
        Registre sus existencias actuales una vez: a mano o con el archivo exportado de Invoice Manager. Antes de aplicarlo verá una vista previa editable. La fecha de corte indica hasta cuándo están contadas las existencias.
      </p>
      <div className="campos">
        <label className="campo">
          <span>Fecha y hora de corte</span>
          <input type="datetime-local" value={fechaCorte} onChange={(e) => setFechaCorte(e.target.value)} />
        </label>
      </div>
      <div className="acciones">
        <button
          disabled={ocupado || !iso}
          onClick={async () => {
            const r = await ejecutar(() => api<{ id: number }>('POST', '/api/inventario/cortes', { fecha_corte: iso })).catch(() => undefined);
            if (r) ir(`/inventario/inicial/${r.id}`);
          }}
        >
          Registrar a mano
        </button>
        <button className="primario" disabled={ocupado || !iso} onClick={() => archivo.current?.click()}>
          Importar archivo de Invoice Manager
        </button>
        <input
          ref={archivo}
          type="file"
          hidden
          accept=".xlsx,.xls,.csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const r = await ejecutar(() => subir<{ id: number; existente: boolean }>('/api/inventario/cortes/archivo', [f], { fecha_corte: iso })).catch(() => undefined);
            if (r) ir(`/inventario/inicial/${r.id}`);
          }}
        />
      </div>
      {cortes && cortes.length > 0 && (
        <div className="tabla-contenedor" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Origen</th>
                <th>Corte</th>
                <th className="num">Líneas</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {cortes.map((c) => (
                <tr key={c.id} className="fila-clic" onClick={() => ir(`/inventario/inicial/${c.id}`)}>
                  <td>{c.id}</td>
                  <td>{c.origen === 'invoice_manager' ? `Invoice Manager${c.archivo_nombre ? ` · ${c.archivo_nombre}` : ''}` : 'A mano'}</td>
                  <td>{fechaHora(c.fecha_corte)}</td>
                  <td className="num">{c.lineas}</td>
                  <td>
                    {c.estado === 'aplicado' ? (
                      <span className="chip verde">Aplicado {fecha(c.aplicado_en)}</span>
                    ) : c.estado === 'borrador' ? (
                      <span className="chip ambar">Vista previa</span>
                    ) : (
                      <span className="chip">Descartado</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
