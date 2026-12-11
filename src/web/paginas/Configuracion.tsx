import { useEffect, useState } from 'react';
import { api } from '../api';
import { Cabecera, CampoPesos, Cargando, fechaHora, useAccion, useDatos } from '../util';

interface Proveedor {
  id: number;
  nombre: string;
  moneda_defecto: string | null;
  descuento_pct: string | null;
  tasa_cambio_dop: string | null;
  metodo_envio: string | null;
  empaque_unitario_cent: number | null;
  otros_unitarios_cent: number | null;
  impuesto_tratamiento: string | null;
  impuesto_pct: string | null;
  comision_tarjeta_pct: string | null;
  multiplicador: string | null;
  redondeo: string | null;
  modelo_precio: string | null;
  base_precio: string | null;
  regalo_precio_cent: number | null;
  itbis_venta: string | null;
  itbis_venta_pct: string | null;
}

const MODELOS: Record<string, string> = {
  excel_local: 'Como el Excel, proveedor local',
  excel_importacion: 'Como el Excel, importación',
  multiplicador: 'Costo total × multiplicador',
};

/** Resumen legible de la regla de precio. */
function resumenRegla(p: Proveedor): string {
  const t = p.comision_tarjeta_pct ? ` + tarjeta ${p.comision_tarjeta_pct} %` : '';
  const itbis = p.itbis_venta === 'sumar' ? ` + ITBIS ${p.itbis_venta_pct ?? '18'} %` : p.itbis_venta === 'no_sumar' ? ' (sin ITBIS)' : ' (ITBIS sin confirmar)';
  const m = p.multiplicador ?? '2';
  if (p.modelo_precio === 'excel_local') return `precio sugerido = costo × ${m}${p.regalo_precio_cent ? ' + regalo' : ''}${itbis}${t}`;
  if (p.modelo_precio === 'excel_importacion') return `precio sugerido = (costo + envío${p.regalo_precio_cent ? ' + regalo' : ''})${itbis}${t} × ${m}`;
  return p.multiplicador ? `precio sugerido = costo × ${p.multiplicador}` : 'sin regla de precio';
}

const dec = (t: string) => {
  const s = t.replace(/\s|%/g, '').replace(',', '.');
  return s === '' ? null : s;
};

function ReglaProveedor({ p, alGuardar }: { p: Proveedor; alGuardar: () => void }) {
  const [r, setR] = useState<Proveedor>(p);
  const { ocupado, ejecutar } = useAccion();
  useEffect(() => setR(p), [p]);
  const set = (k: keyof Proveedor, v: unknown) => setR({ ...r, [k]: v });
  return (
    <details className="tarjeta" style={{ padding: '14px 18px' }}>
      <summary style={{ fontSize: '1.05rem', color: 'var(--negro)' }}>
        <strong>{p.nombre}</strong>{' '}
        <span className="tenue" style={{ fontSize: '0.85rem' }}>
          {resumenRegla(p)}
          {p.impuesto_tratamiento ? ` · impuestos: ${p.impuesto_tratamiento}` : ''}
        </span>
      </summary>
      <div className="campos" style={{ marginTop: 12 }}>
        <label className="campo">
          <span>Moneda habitual</span>
          <input maxLength={3} value={r.moneda_defecto ?? 'DOP'} onChange={(e) => set('moneda_defecto', e.target.value.toUpperCase())} />
        </label>
        <label className="campo">
          <span>Tasa a DOP por defecto</span>
          <input inputMode="decimal" value={r.tasa_cambio_dop ?? ''} onChange={(e) => set('tasa_cambio_dop', dec(e.target.value))} />
        </label>
        <label className="campo">
          <span>Descuento habitual %</span>
          <input inputMode="decimal" value={r.descuento_pct ?? ''} onChange={(e) => set('descuento_pct', dec(e.target.value))} />
        </label>
        <label className="campo">
          <span>Reparto del envío</span>
          <select value={r.metodo_envio ?? ''} onChange={(e) => set('metodo_envio', e.target.value || null)}>
            <option value="">Elegir en cada compra</option>
            <option value="cantidad">Por cantidad</option>
            <option value="valor">Por valor neto</option>
            <option value="manual">Manual</option>
          </select>
        </label>
        <label className="campo">
          <span>Empaque por unidad (RD$)</span>
          <CampoPesos valor={r.empaque_unitario_cent} onCambio={(v) => set('empaque_unitario_cent', v)} />
        </label>
        <label className="campo">
          <span>Otros costos por unidad (RD$)</span>
          <CampoPesos valor={r.otros_unitarios_cent} onCambio={(v) => set('otros_unitarios_cent', v)} />
        </label>
        <label className="campo">
          <span>Impuestos</span>
          <select value={r.impuesto_tratamiento ?? ''} onChange={(e) => set('impuesto_tratamiento', e.target.value || null)}>
            <option value="">Confirmar en cada compra</option>
            <option value="incluido">Incluidos en los precios</option>
            <option value="no_aplica">No aplica</option>
            <option value="agregar">Sumar al costo</option>
          </select>
        </label>
        {r.impuesto_tratamiento === 'agregar' && (
          <label className="campo">
            <span>% de impuesto</span>
            <input inputMode="decimal" value={r.impuesto_pct ?? ''} onChange={(e) => set('impuesto_pct', dec(e.target.value))} />
          </label>
        )}
        <label className="campo ancho">
          <span>Regla de precio sugerido</span>
          <select
            value={r.modelo_precio ?? (r.multiplicador ? 'multiplicador' : '')}
            onChange={(e) => {
              const m = e.target.value || null;
              setR({
                ...r,
                modelo_precio: m,
                // Valores de partida tomados de las fórmulas del Excel; puede cambiarlos antes de guardar.
                ...(m === 'excel_local' ? { base_precio: r.base_precio ?? 'costo_factura', multiplicador: r.multiplicador ?? '2', itbis_venta: r.itbis_venta ?? 'pendiente', itbis_venta_pct: r.itbis_venta_pct ?? '18' } : {}),
                ...(m === 'excel_importacion' ? { base_precio: r.base_precio ?? 'costo_total', multiplicador: r.multiplicador ?? '2', itbis_venta: r.itbis_venta ?? 'pendiente', itbis_venta_pct: r.itbis_venta_pct ?? '18' } : {}),
              });
            }}
          >
            <option value="">Sin regla: no sugerir precio</option>
            {Object.entries(MODELOS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {(r.modelo_precio === 'excel_local' || r.modelo_precio === 'excel_importacion') && (
          <>
            <label className="campo">
              <span>Parte del costo</span>
              <select value={r.base_precio ?? ''} onChange={(e) => set('base_precio', e.target.value)}>
                <option value="costo_factura">Costo de factura (antes de descuento)</option>
                <option value="costo_neto">Costo neto (con descuento)</option>
                <option value="costo_total">Costo total (con envío, sin empaque)</option>
              </select>
            </label>
            <label className="campo">
              <span>Regalo por unidad (RD$)</span>
              <CampoPesos valor={r.regalo_precio_cent} onCambio={(v) => set('regalo_precio_cent', v)} />
            </label>
            <label className="campo">
              <span>ITBIS en el precio de venta</span>
              <select value={r.itbis_venta ?? 'pendiente'} onChange={(e) => set('itbis_venta', e.target.value)} className={(r.itbis_venta ?? 'pendiente') === 'pendiente' ? 'incierto' : ''}>
                <option value="pendiente">Sin confirmar (no se suma)</option>
                <option value="sumar">Sumar ITBIS</option>
                <option value="no_sumar">No sumar</option>
              </select>
            </label>
            {r.itbis_venta === 'sumar' && (
              <label className="campo">
                <span>% de ITBIS</span>
                <input inputMode="decimal" value={r.itbis_venta_pct ?? '18'} onChange={(e) => set('itbis_venta_pct', dec(e.target.value))} />
              </label>
            )}
          </>
        )}
        <label className="campo">
          <span>Comisión de tarjeta %</span>
          <input inputMode="decimal" value={r.comision_tarjeta_pct ?? ''} onChange={(e) => set('comision_tarjeta_pct', dec(e.target.value))} />
        </label>
        <label className="campo">
          <span>Multiplicador de precio</span>
          <input inputMode="decimal" placeholder={r.modelo_precio?.startsWith('excel') ? '2' : 'Vacío = no sugerir'} value={r.multiplicador ?? ''} onChange={(e) => set('multiplicador', dec(e.target.value))} />
        </label>
        <label className="campo">
          <span>Redondeo comercial</span>
          <select value={r.redondeo ?? 'ninguno'} onChange={(e) => set('redondeo', e.target.value)}>
            <option value="ninguno">Sin redondeo</option>
            <option value="arriba_1">Hacia arriba, al peso</option>
            <option value="arriba_5">Hacia arriba, a 5</option>
            <option value="arriba_10">Hacia arriba, a 10</option>
            <option value="arriba_50">Hacia arriba, a 50</option>
            <option value="arriba_100">Hacia arriba, a 100</option>
          </select>
        </label>
      </div>
      <p className="tenue">
        <small>
          {r.modelo_precio === 'excel_local'
            ? 'Como en sus hojas de proveedores locales: costo × multiplicador + regalo + ITBIS (si lo confirma) + tarjeta sobre (precio + regalo + ITBIS + envío).'
            : r.modelo_precio === 'excel_importacion'
              ? 'Como en sus hojas de importación: (costo total + regalo) × ITBIS (si lo confirma) × (1 + tarjeta) × multiplicador.'
              : 'Precio sugerido = costo total unitario × multiplicador ÷ (1 − comisión de tarjeta), con redondeo.'}{' '}
          Solo es una sugerencia: el precio final siempre lo aprueba usted. No hay margen universal.
        </small>
      </p>
      <div className="acciones">
        <button
          className="primario"
          disabled={ocupado}
          onClick={() =>
            ejecutar(
              () =>
                api('PUT', `/api/proveedores/${p.id}/reglas`, {
                  descuento_pct: r.descuento_pct,
                  tasa_cambio_dop: r.tasa_cambio_dop,
                  metodo_envio: r.metodo_envio,
                  empaque_unitario_cent: r.empaque_unitario_cent,
                  otros_unitarios_cent: r.otros_unitarios_cent,
                  impuesto_tratamiento: r.impuesto_tratamiento,
                  impuesto_pct: r.impuesto_pct,
                  comision_tarjeta_pct: r.comision_tarjeta_pct,
                  multiplicador: r.multiplicador,
                  redondeo: r.redondeo ?? 'ninguno',
                  modelo_precio: r.modelo_precio,
                  base_precio: r.base_precio,
                  regalo_precio_cent: r.regalo_precio_cent,
                  itbis_venta: r.itbis_venta,
                  itbis_venta_pct: r.itbis_venta_pct,
                  ...(r.moneda_defecto ? { moneda_defecto: r.moneda_defecto } : {}),
                }),
              'Reglas guardadas. Se aplican a las compras no confirmadas al recalcular.',
            ).then(alGuardar, () => {})
          }
        >
          Guardar reglas
        </button>
      </div>
    </details>
  );
}

export default function Configuracion() {
  const { datos, error, recargar } = useDatos(() => api<Proveedor[]>('GET', '/api/proveedores'));
  const { datos: auditoria } = useDatos(() => api<{ id: number; accion: string; entidad: string | null; entidad_id: string | null; creado_en: string }[]>('GET', '/api/auditoria'));
  const [nuevo, setNuevo] = useState('');
  const { ocupado, ejecutar } = useAccion();
  return (
    <>
      <Cabecera ojo="Ajustes" titulo="Configuración" />
      <h2>Proveedores y reglas de costo</h2>
      <p className="tenue">Cada proveedor puede tener su propio descuento, conversión de moneda, envío, empaque, impuestos, comisión y regla de precio.</p>
      <form
        className="acciones"
        style={{ marginBottom: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (nuevo.trim())
            ejecutar(() => api('POST', '/api/proveedores', { nombre: nuevo.trim() }), 'Proveedor añadido.').then(() => {
              setNuevo('');
              recargar();
            }, () => {});
        }}
      >
        <input placeholder="Nuevo proveedor" value={nuevo} onChange={(e) => setNuevo(e.target.value)} style={{ maxWidth: 280 }} />
        <button disabled={ocupado}>Añadir</button>
      </form>
      {!datos ? <Cargando error={error} /> : datos.length === 0 ? <div className="tarjeta vacio">Aún no hay proveedores.</div> : datos.map((p) => <ReglaProveedor key={p.id} p={p} alGuardar={recargar} />)}

      <div className="tarjeta" style={{ marginTop: 22 }}>
        <h2>Seguridad y datos</h2>
        <ul>
          <li>Acceso privado: solo la cuenta autorizada en el servidor (OWNER_EMAIL) puede entrar.</li>
          <li>Las credenciales de los servicios se guardan solo en el servidor; los permisos de OneDrive y Google Drive se guardan cifrados.</li>
          <li>Los documentos se abren con enlaces temporales firmados que caducan a los 5 minutos.</li>
          <li>Copia de seguridad: <code>npm run respaldo</code> en el servidor (base de datos y archivos).</li>
        </ul>
      </div>

      <div className="tarjeta">
        <h2>Actividad reciente</h2>
        {!auditoria ? (
          <Cargando />
        ) : (
          <div className="tabla-contenedor" style={{ maxHeight: 360 }}>
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Acción</th>
                  <th>Elemento</th>
                </tr>
              </thead>
              <tbody>
                {auditoria.map((a) => (
                  <tr key={a.id}>
                    <td>{fechaHora(a.creado_en)}</td>
                    <td>{a.accion}</td>
                    <td>
                      {a.entidad} {a.entidad_id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
