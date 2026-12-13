import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, enlaceDocumento, ErrorApi } from '../api';
import { SelectorCodigo } from '../componentes/SelectorCodigo';
import { Cabecera, CampoFecha, CampoPesos, Cargando, Chip, ESTADO_COMPRA, fecha, fechaHora, rd, useAccion, useAviso, useDatos } from '../util';

interface Linea {
  id_linea_compra?: number;
  codigo_producto: string | null;
  codigo_proveedor: string | null;
  descripcion_original: string | null;
  unidad_compra: string;
  cantidad_comprada: number | null;
  costo_unitario_origen: string | null;
  importe_linea_origen: string | null;
  descuento_pct: string | null;
  envio_manual_cent: number | null;
  costo_unitario_neto_cent?: number | null;
  envio_unitario_cent?: number | null;
  envio_linea_cent?: number | null;
  empaque_unitario_cent?: number | null;
  otros_costos_unitarios_cent?: number | null;
  impuesto_unitario_cent?: number | null;
  costo_unitario_total_cent?: number | null;
  ajuste_redondeo_cent?: number | null;
  precio_sugerido_cent?: number | null;
  precio_venta_final_cent?: number | null;
  precio_sugerido_ajustado_cent?: number | null;
  precio_final_propuesto_cent?: number | null;
  precio_estado?: string;
  precio_aprobado_en?: string | null;
  campos_inciertos: string[];
  calculo_traza?: string[];
  origen_hoja?: string | null;
  origen_fila?: number | null;
  categoria_propuesta?: string | null;
  codigo_pendiente_motivo?: string | null;
  desglose_precio?: {
    neto_cent: number;
    envio_unitario_cent: number;
    base_cent: number;
    tarjeta_pct: string;
    tarjeta_cent: number;
    impuesto_pct: string;
    impuesto_cent: number;
    empaque_cent: number;
    sugerido_cent: number;
    formula?: 1 | 2 | 3;
    impuesto_compra_cent?: number;
    costo_cent?: number;
  } | null;
}
interface Aviso {
  tipo: 'bloqueo' | 'alerta';
  codigo: string;
  mensaje: string;
  linea?: number;
}
interface Detalle {
  compra: Record<string, any>;
  extraccion: any;
  alertas_extraccion: string[];
  lineas: Linea[];
  calculo: { totales: Record<string, any>; avisos: Aviso[]; metodo_prorrateo: string; impuesto_tratamiento: string; regla_aplicada: Record<string, any> | null };
  duplicados: { id_compra: number; proveedor: string; numero_factura: string; fecha_compra: string; estado_compra: string; motivo: string }[];
  regla_proveedor: Record<string, any> | null;
  lectura_automatica: boolean;
  calculo_sin_guardar?: boolean;
  mensaje?: string;
}

const EDITABLE = new Set(['borrador', 'en_revision']);
const decimal = (t: string): string | null => {
  const s = t.replace(/RD\$|\$|\s|%/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  return s === '' ? null : s;
};
const valido = (s: string | null) => s === null || /^-?\d+(\.\d+)?$/.test(s);

/** true en pantallas estrechas (celular): las líneas se muestran como tarjetas editables. */
function useEsMovil() {
  const consulta = '(max-width: 760px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(consulta).matches);
  useEffect(() => {
    const mq = window.matchMedia(consulta);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return m;
}

/** Visor del documento original mediante enlace temporal firmado (sin URL permanente). */
function Visor({ id }: { id: string }) {
  const [obj, setObj] = useState<{ url: string; tipo: string } | null>(null);
  const [zoom, setZoom] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let url = '';
    (async () => {
      try {
        const enlace = await enlaceDocumento(id);
        const r = await fetch(enlace, { credentials: 'same-origin' });
        if (!r.ok) throw new Error();
        const b = await r.blob();
        url = URL.createObjectURL(b);
        setObj({ url, tipo: b.type });
      } catch {
        setError('No se pudo abrir el documento.');
      }
    })();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  if (error) return <div className="aviso bloqueo">{error}</div>;
  if (!obj) return <Cargando />;
  return (
    <div className="visor">
      {obj.tipo === 'application/pdf' ? (
        <iframe src={obj.url} title="Factura original" />
      ) : (
        <div className="visor-desplazable">
          <img src={obj.url} alt="Factura original" className={zoom ? 'zoom' : ''} onClick={() => setZoom(!zoom)} />
        </div>
      )}
      <div style={{ padding: '6px 10px', fontSize: '0.8rem' }}>
        <a href={obj.url} target="_blank" rel="noreferrer">
          Abrir en otra pestaña
        </a>{' '}
        · documento privado, enlace temporal
      </div>
    </div>
  );
}

export default function CompraDetalle() {
  const { id } = useParams();
  const avisar = useAviso();
  const { ocupado, ejecutar } = useAccion();
  const { datos: d, setDatos, error } = useDatos(() => api<Detalle>('GET', `/api/compras/${id}`), [id]);
  const [cab, setCab] = useState<Record<string, any>>({});
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [precios, setPrecios] = useState<Record<number, number | null>>({});
  // Sugerido ajustado a mano (null = usar el calculado).
  const [sugeridos, setSugeridos] = useState<Record<number, number | null>>({});
  const [preciosSucios, setPreciosSucios] = useState(false);
  const [confirmarFormula, setConfirmarFormula] = useState(false);
  const [errorFormula, setErrorFormula] = useState<string | null>(null);
  const [verDoc, setVerDoc] = useState(() => localStorage.getItem('lunett.verDocumento') === '1');
  const [todasColumnas, setTodasColumnas] = useState(() => localStorage.getItem('lunett.todasColumnas') === '1');
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
  const esMovil = useEsMovil();
  const [sucio, setSucio] = useState(false);
  const [bloqueos, setBloqueos] = useState<Aviso[] | null>(null);
  const [aceptarDiferencia, setAceptarDiferencia] = useState(false);
  const [dupConfirmar, setDupConfirmar] = useState<Detalle['duplicados'] | null>(null);
  const [verTraza, setVerTraza] = useState(false);
  const [selector, setSelector] = useState<number | null>(null);
  const preciosServidor = useRef<Record<number, number | null>>({});

  // Códigos ya elegidos en las demás líneas (para no proponer dos veces el mismo código nuevo).
  const reservados = useMemo(
    () => lineas.filter((_, j) => j !== selector).map((l) => l.codigo_producto).filter((x): x is string => !!x),
    [lineas, selector],
  );

  // Aviso al salir con cambios sin guardar: el borrador solo se guarda con «Guardar».
  useEffect(() => {
    if (!sucio && !preciosSucios) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [sucio, preciosSucios]);

  useEffect(() => {
    if (!d) return;
    setCab({ ...d.compra });
    setLineas(d.lineas.map((l) => ({ ...l })));
    // Los precios finales escritos y aún sin aprobar se conservan al recalcular.
    // Precio final: el propuesto guardado (sin aprobar) o el aprobado. Lo escrito y aún sin guardar se conserva.
    const finalServidor = (l: Linea) => l.precio_final_propuesto_cent ?? l.precio_venta_final_cent ?? null;
    setPrecios((antes) => {
      const servidorAntes = preciosServidor.current;
      const nuevo: Record<number, number | null> = {};
      for (const l of d.lineas) {
        const idl = l.id_linea_compra!;
        const escrito = idl in antes && antes[idl] !== (servidorAntes[idl] ?? null);
        nuevo[idl] = escrito ? antes[idl] : finalServidor(l);
      }
      preciosServidor.current = Object.fromEntries(d.lineas.map((l) => [l.id_linea_compra!, finalServidor(l)]));
      return nuevo;
    });
    setSugeridos(Object.fromEntries(d.lineas.map((l) => [l.id_linea_compra!, l.precio_sugerido_ajustado_cent ?? null])));
    setPreciosSucios(false);
    setSucio(false);
  }, [d]);

  if (!d) return <Cargando error={error} />;
  const c = d.compra;
  const f3 = c.formula_precio === 3;
  const editable = EDITABLE.has(c.estado_compra);
  const formulaAnterior = c.origen !== 'excel' && !f3;
  /** Pasa SOLO este borrador a la fórmula vigente. Si hay cambios sin guardar (incluidos precios), los guarda antes. */
  async function usarFormulaVigente() {
    setErrorFormula(null);
    if ((sucio || preciosSucios) && !(await guardar())) {
      setErrorFormula('No se pudieron guardar sus cambios: revise los avisos y vuelva a intentarlo. La fórmula no se cambió.');
      return;
    }
    try {
      const r = await ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/formula-vigente`), 'Este borrador usa ahora la fórmula vigente.');
      if (r) setDatos(r);
      setConfirmarFormula(false);
    } catch (e) {
      setErrorFormula(e instanceof ErrorApi ? e.message : 'No se pudo cambiar la fórmula.');
    }
  }
  // Confirmación dentro de la página (no depende de las ventanas emergentes del navegador).
  const BotonFormula = () =>
    editable ? (
      <div className="aviso alerta formula-panel">
        <div>
          <strong>Este borrador usa la fórmula anterior ({c.formula_precio === 2 ? '2' : '1'}):</strong>{' '}
          {c.formula_precio === 2 ? 'base = neto × 2.' : 'el costo incluye envío' + (c.empaque_separado ? '' : ' y empaque') + ' y la base es (neto + envío) × 2.'}
          <br />
          <strong>Fórmula vigente:</strong> costo = neto + impuesto del proveedor no incluido; base = costo × 2; sugerido = base + envío por unidad + empaque + base × % tarjeta + base × % impuesto para precio.
        </div>
        {!confirmarFormula ? (
          <div className="acciones">
            <button className="oro" disabled={ocupado} onClick={() => { setErrorFormula(null); setConfirmarFormula(true); }}>
              Aplicar la fórmula vigente a este borrador
            </button>
          </div>
        ) : (
          <div className="formula-confirmar">
            <p>
              Se aplicará <strong>solo a la compra #{c.id_compra}</strong>, con los datos guardados.
              {(sucio || preciosSucios) && ' Antes se guardan los cambios que escribió.'} Se conservan sus sugeridos ajustados, precios finales y el reparto del envío. No crea otra compra, no confirma y no vuelve a leer la factura.
            </p>
            <div className="acciones">
              <button className="oro" disabled={ocupado} onClick={usarFormulaVigente}>
                Sí, aplicar ahora
              </button>
              <button disabled={ocupado} onClick={() => setConfirmarFormula(false)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
        {errorFormula && <p className="error-texto">{errorFormula}</p>}
      </div>
    ) : (
      <div className="aviso info">
        Esta compra usa la fórmula anterior ({c.formula_precio === 2 ? '2' : '1'}) y está <strong>{c.estado_compra === 'confirmada' ? 'confirmada' : c.estado_compra === 'anulada' ? 'anulada' : c.estado_compra}</strong>: sus costos quedaron fijos y la fórmula no se puede cambiar. Solo los borradores (en borrador o en revisión) se pueden pasar a la fórmula vigente.
      </div>
    );
  const confirmada = c.estado_compra === 'confirmada' || c.estado_compra === 'referencia_historica';
  const mon = (cab.moneda || 'DOP').toUpperCase();
  const t = d.calculo.totales;

  const cambiarCab = (k: string, v: unknown) => {
    setCab((x) => ({ ...x, [k]: v }));
    setSucio(true);
  };
  const cambiarLinea = (i: number, k: keyof Linea, v: unknown) => {
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v, campos_inciertos: l.campos_inciertos.filter((x) => x !== campoIncierto(k)) } : l)));
    setSucio(true);
  };

  /** Ajustes de precio escritos que difieren de lo guardado (solo líneas que siguen existiendo en `base`). */
  function ajustesPendientes(base: Linea[]) {
    const lista: { id_linea_compra: number; precio_sugerido_ajustado_cent?: number | null; precio_final_propuesto_cent?: number | null }[] = [];
    for (const l of base) {
      const idl = l.id_linea_compra!;
      const a: (typeof lista)[number] = { id_linea_compra: idl };
      if (editable && idl in sugeridos && (sugeridos[idl] ?? null) !== (l.precio_sugerido_ajustado_cent ?? null)) a.precio_sugerido_ajustado_cent = sugeridos[idl] ?? null;
      if (idl in precios && (precios[idl] ?? null) !== (l.precio_final_propuesto_cent ?? l.precio_venta_final_cent ?? null)) a.precio_final_propuesto_cent = precios[idl] ?? null;
      if (Object.keys(a).length > 1) lista.push(a);
    }
    return lista;
  }

  /** Guarda cabecera, líneas y ajustes de precio. Devuelve true si se guardó. */
  async function guardar(): Promise<boolean> {
    const malos = lineas.flatMap((l, i) => (['costo_unitario_origen', 'importe_linea_origen', 'descuento_pct'] as const).filter((k) => !valido(l[k])).map((k) => `línea ${i + 1}: ${k}`));
    if (malos.length || !valido(cab.tasa_cambio_dop ?? null) || !valido(cab.impuesto_pct ?? null) || !valido(cab.tarjeta_pct ?? null) || !valido(cab.impuesto_venta_pct ?? null)) {
      avisar(`Revise los números (use punto decimal): ${malos.join(', ')}`, true);
      return false;
    }
    const campos = editable
      ? ['numero_factura', 'fecha_compra', 'secuencia_compra', 'moneda', 'tasa_cambio_dop', 'subtotal_mercancia_cent', 'descuento_general_cent', 'envio_total_cent', 'otros_cargos_cent', 'impuestos_factura_cent', 'total_pagado_cent', 'metodo_prorrateo', 'impuesto_tratamiento', 'impuesto_pct', 'empaque_unitario_cent', 'tarjeta_pct', 'impuesto_venta_pct', 'referencia_invoice_manager', 'notas', 'proveedor']
      : ['numero_factura', 'fecha_compra', 'secuencia_compra', 'referencia_invoice_manager', 'notas'];
    const cuerpo: Record<string, unknown> = {};
    for (const k of campos) if (cab[k] !== c[k]) cuerpo[k] = cab[k] === '' ? null : cab[k];
    for (const k of ['descuento_general_cent', 'envio_total_cent', 'otros_cargos_cent']) if (k in cuerpo && cuerpo[k] === null) cuerpo[k] = 0;
    if ('moneda' in cuerpo) cuerpo.moneda = String(cuerpo.moneda ?? 'DOP').toUpperCase();
    const ok = await ejecutar(async () => {
      let r: Detalle | null = null;
      if (Object.keys(cuerpo).length) r = await api<Detalle>('PATCH', `/api/compras/${id}`, cuerpo);
      const cambiadas = JSON.stringify(lineas) !== JSON.stringify(d!.lineas);
      if (cambiadas) {
        r = await api<Detalle>('PUT', `/api/compras/${id}/lineas`, {
          lineas: lineas.map((l) => ({
            id_linea_compra: l.id_linea_compra,
            codigo_producto: l.codigo_producto || null,
            codigo_proveedor: l.codigo_proveedor || null,
            descripcion_original: l.descripcion_original || null,
            categoria_propuesta: l.categoria_propuesta || null,
            codigo_pendiente_motivo: l.codigo_producto ? null : l.codigo_pendiente_motivo || null,
            ...(editable
              ? {
                  unidad_compra: l.unidad_compra || 'unidad',
                  cantidad_comprada: l.cantidad_comprada,
                  costo_unitario_origen: l.costo_unitario_origen,
                  importe_linea_origen: l.importe_linea_origen,
                  descuento_pct: l.descuento_pct,
                  envio_manual_cent: l.envio_manual_cent,
                  campos_inciertos: l.campos_inciertos,
                }
              : {}),
          })),
        });
      }
      // Ajustes de precio (sugerido y precio final sin aprobar): se guardan después, sin tocar costos.
      const ajustes = ajustesPendientes((r ?? d!).lineas);
      if (ajustes.length) r = await api<Detalle>('POST', `/api/compras/${id}/ajustes-precio`, { ajustes });
      if (r) setDatos(r);
      setBloqueos(null);
      return true;
    }, 'Cambios guardados y costos recalculados.').catch(() => false);
    return ok === true;
  }

  async function confirmar(aceptarDuplicado = false) {
    if (sucio) {
      avisar('Guarde los cambios antes de confirmar.', true);
      return;
    }
    try {
      const r = await ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia, aceptarDuplicado }), 'Compra confirmada.');
      if (r) {
        setDatos(r);
        setBloqueos(null);
        setDupConfirmar(null);
      }
    } catch (e) {
      if (e instanceof ErrorApi && e.estado === 422) setBloqueos(e.detalle?.bloqueos ?? []);
      if (e instanceof ErrorApi && e.estado === 409 && e.detalle?.duplicados) setDupConfirmar(e.detalle.duplicados);
    }
  }

  async function guardarPrecios() {
    // Primero guarda los sugeridos ajustados escritos, para no perderlos.
    const sug = ajustesPendientes(d!.lineas).filter((a) => a.precio_sugerido_ajustado_cent !== undefined).map((a) => ({ id_linea_compra: a.id_linea_compra, precio_sugerido_ajustado_cent: a.precio_sugerido_ajustado_cent }));
    if (sug.length) await api('POST', `/api/compras/${id}/ajustes-precio`, { ajustes: sug }).catch(() => undefined);
    const lista = d!.lineas
      .filter((l) => (precios[l.id_linea_compra!] ?? null) !== (l.precio_venta_final_cent ?? null) || (l.precio_final_propuesto_cent != null && precios[l.id_linea_compra!] != null))
      .map((l) => ({ id_linea_compra: l.id_linea_compra!, precio_venta_final_cent: precios[l.id_linea_compra!] ?? null }));
    if (!lista.length) {
      avisar('No hay precios nuevos que aprobar.');
      return;
    }
    const r = await ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/precios`, { precios: lista }), `${lista.length} precio(s) actualizado(s). Quedan anotados para pasarlos al Excel.`).catch(() => undefined);
    if (r) setDatos(r);
  }

  /** Líneas con precio final aprobado que aún no tienen código ni pendiente a propósito: el paso siguiente es buscar su código. */
  const faltaCodigo = (l: Linea) =>
    !l.codigo_producto &&
    (!l.codigo_pendiente_motivo || l.codigo_pendiente_motivo === 'Falta el precio de venta') &&
    l.precio_estado === 'aprobado' &&
    l.precio_venta_final_cent != null;
  const paraCodigo = c.estado_compra === 'anulada' ? [] : lineas.map((l, i) => (faltaCodigo(l) ? i : -1)).filter((i) => i >= 0);

  /** Final del desglose: mismos valores que la tabla (sugerido ajustado y precio final escritos). */
  const finDesglose = (l: Linea) => {
    const idl = l.id_linea_compra!;
    const ajustado = sugeridos[idl] ?? null;
    const p = precios[idl] ?? null;
    const aprobado = l.precio_estado === 'aprobado' && p === l.precio_venta_final_cent;
    return (
      <>
        <dt className={ajustado != null ? '' : 'total'}>Sugerido{ajustado != null ? ' calculado' : ''}</dt>
        <dd className={ajustado != null ? '' : 'total'}>{rd(l.desglose_precio!.sugerido_cent)}</dd>
        {ajustado != null && (
          <>
            <dt className="total">Sugerido ajustado por usted</dt>
            <dd className="total">{rd(ajustado)}</dd>
          </>
        )}
        <dt>Precio final</dt>
        <dd>{p != null ? <>{rd(p)}<br /><small className="tenue">{aprobado ? '✓ aprobado' : 'sin aprobar'}</small></> : 'pendiente'}</dd>
      </>
    );
  };

  const avisosLinea = (i: number) => d.calculo.avisos.filter((a) => a.linea === i);
  const avisosGenerales = d.calculo.avisos.filter((a) => a.linea === undefined);
  const inc = (l: Linea, campo: string) => (l.campos_inciertos.includes(campo) ? 'incierto' : '');

  const clave = (l: Linea, i: number) => String(l.id_linea_compra ?? `n${i}`);
  const tituloCosto = f3 ? 'Costo unit.' : c.formula_precio === 2 ? 'Costo unit. (neto)' : c.empaque_separado ? 'Costo unit. (sin empaque)' : 'Costo unit. (incluye empaque)';
  const tituloCostoLargo = f3
    ? 'Costo neto + impuesto de compra no incluido. Sin envío ni empaque'
    : c.formula_precio === 2
      ? 'Solo costo neto: sin envío ni empaque'
      : c.empaque_separado
        ? 'Fórmula anterior: costo neto + envío'
        : 'Fórmula anterior: costo neto + envío + empaque';

  /** Desglose del sugerido de una línea (mismos valores que la tabla). */
  const desgloseDe = (l: Linea) => {
    const dg = l.desglose_precio;
    if (!dg) return <p className="tenue">Sin desglose: complete cantidad y costo y toque «Guardar y recalcular».</p>;
    return (
      <dl className="desglose-linea">
        {dg.formula === 3 ? (
          <>
            <dt>Costo neto de compra</dt>
            <dd>{rd(dg.neto_cent)}</dd>
            {(dg.impuesto_compra_cent ?? 0) !== 0 && (
              <>
                <dt>+ Impuesto de compra del proveedor</dt>
                <dd>{rd(dg.impuesto_compra_cent)}</dd>
              </>
            )}
            <dt>Costo</dt>
            <dd>{rd(dg.costo_cent)}</dd>
            <dt>Base (costo × 2)</dt>
            <dd>{rd(dg.base_cent)}</dd>
            <dt>+ Envío por unidad</dt>
            <dd>{rd(dg.envio_unitario_cent)}</dd>
            <dt>+ Empaque</dt>
            <dd>{rd(dg.empaque_cent)}</dd>
            <dt>+ Tarjeta {dg.tarjeta_pct} % de la base</dt>
            <dd>{rd(dg.tarjeta_cent)}</dd>
            <dt>+ Impuesto para precio {dg.impuesto_pct} % de la base</dt>
            <dd>{rd(dg.impuesto_cent)}</dd>
          </>
        ) : dg.formula === 2 ? (
          <>
            <dt>Costo neto</dt>
            <dd>{rd(dg.neto_cent)}</dd>
            <dt>Base (neto × 2)</dt>
            <dd>{rd(dg.base_cent)}</dd>
            <dt>+ Envío por unidad</dt>
            <dd>{rd(dg.envio_unitario_cent)}</dd>
            <dt>+ Empaque</dt>
            <dd>{rd(dg.empaque_cent)}</dd>
            <dt>+ Impuesto {dg.impuesto_pct} %</dt>
            <dd>{rd(dg.impuesto_cent)}</dd>
            <dt>+ Tarjeta {dg.tarjeta_pct} %</dt>
            <dd>{rd(dg.tarjeta_cent)}</dd>
          </>
        ) : (
          <>
            <dt>Neto + envío</dt>
            <dd>
              {rd(dg.neto_cent)} + {rd(dg.envio_unitario_cent)}
            </dd>
            <dt>Costo registrado{c.empaque_separado ? '' : ' (incluye empaque)'}</dt>
            <dd>{rd(l.costo_unitario_total_cent)}</dd>
            <dt>Base ((neto + envío) × 2) — fórmula anterior</dt>
            <dd>{rd(dg.base_cent)}</dd>
            <dt>Tarjeta {dg.tarjeta_pct} %</dt>
            <dd>{rd(dg.tarjeta_cent)}</dd>
            <dt>Impuesto {dg.impuesto_pct} %</dt>
            <dd>{rd(dg.impuesto_cent)}</dd>
            <dt>+ Empaque</dt>
            <dd>{rd(dg.empaque_cent)}</dd>
          </>
        )}
        {finDesglose(l)}
      </dl>
    );
  };

  /** Campos editables de una línea, compartidos por la tabla (laptop) y las tarjetas (celular). */
  const camposLinea = (l: Linea, i: number) => {
    const av = avisosLinea(i);
    const idl = l.id_linea_compra;
    const p = idl ? precios[idl] : null;
    const anulada = c.estado_compra === 'anulada';
    const ajustado = idl ? (sugeridos[idl] ?? null) : null;
    const efectivo = ajustado ?? l.precio_sugerido_cent ?? null;
    const k = clave(l, i);
    return {
      avisos: av.length > 0 ? <span title={av.map((a) => a.mensaje).join('\n')}> {av.some((a) => a.tipo === 'bloqueo') ? '⛔' : '⚠'}</span> : null,
      revisado:
        editable && l.campos_inciertos.length > 0 ? (
          <button
            className="mini"
            title={`Dudoso: ${l.campos_inciertos.join(', ')}. Marcar como revisado tras comprobarlo en el documento.`}
            onClick={() => {
              setLineas((ls) => ls.map((x, j) => (j === i ? { ...x, campos_inciertos: [] } : x)));
              setSucio(true);
            }}
          >
            Revisado
          </button>
        ) : null,
      quitar: editable ? (
        <button
          className="mini peligro"
          title="Quitar línea"
          onClick={() => {
            setLineas((ls) => ls.filter((_, j) => j !== i));
            setSucio(true);
          }}
        >
          ✕
        </button>
      ) : null,
      codigo: (
        <>
          <div className="codigo-y-buscar">
            <input
              value={l.codigo_producto ?? ''}
              placeholder="Pendiente"
              className={l.codigo_producto ? '' : 'vacio-pendiente'}
              onChange={(e) => {
                cambiarLinea(i, 'codigo_producto', e.target.value.toUpperCase());
                if (e.target.value) cambiarLinea(i, 'codigo_pendiente_motivo', null);
              }}
              disabled={anulada}
            />
            {!anulada && (
              <button className={faltaCodigo(l) ? 'mini oro' : 'mini'} title="Buscar un código existente o crear uno nuevo" onClick={() => setSelector(i)}>
                Buscar
              </button>
            )}
          </div>
          {faltaCodigo(l) ? (
            <span className="chip ambar" title="El precio final ya está aprobado">
              Precio aprobado: falta el código
            </span>
          ) : (
            !l.codigo_producto &&
            l.codigo_pendiente_motivo && (
              <span className="chip ambar" title="Asignación dejada pendiente a propósito">
                Pendiente: {l.codigo_pendiente_motivo}
              </span>
            )
          )}
          {l.categoria_propuesta && (
            <div className="tenue">
              <small>{l.categoria_propuesta}</small>
            </div>
          )}
        </>
      ),
      descripcion: (
        <textarea
          className={`desc-linea ${inc(l, 'descripcion_original')}`}
          rows={Math.min(4, Math.max(2, Math.ceil((l.descripcion_original ?? '').length / 38)))}
          value={l.descripcion_original ?? ''}
          onChange={(e) => cambiarLinea(i, 'descripcion_original', e.target.value)}
          disabled={anulada}
        />
      ),
      codProv: <input value={l.codigo_proveedor ?? ''} className={inc(l, 'codigo_proveedor')} onChange={(e) => cambiarLinea(i, 'codigo_proveedor', e.target.value)} disabled={anulada} />,
      unidad: <input value={l.unidad_compra} disabled={!editable} onChange={(e) => cambiarLinea(i, 'unidad_compra', e.target.value)} className="campo-corto" />,
      cantidad: (
        <input
          inputMode="numeric"
          className={`num campo-cant ${inc(l, 'cantidad_comprada')}`}
          disabled={!editable}
          value={l.cantidad_comprada ?? ''}
          onChange={(e) => cambiarLinea(i, 'cantidad_comprada', e.target.value ? Number(e.target.value.replace(/\D/g, '')) || null : null)}
        />
      ),
      costo: <input inputMode="decimal" className={`num campo-importe ${inc(l, 'costo_unitario_origen')}`} disabled={!editable} value={l.costo_unitario_origen ?? ''} onChange={(e) => cambiarLinea(i, 'costo_unitario_origen', decimal(e.target.value))} />,
      importe: <input inputMode="decimal" className={`num campo-importe ${inc(l, 'importe_linea_origen')}`} disabled={!editable} value={l.importe_linea_origen ?? ''} onChange={(e) => cambiarLinea(i, 'importe_linea_origen', decimal(e.target.value))} />,
      descuento: <input inputMode="decimal" className={`num campo-corto ${inc(l, 'descuento_pct')}`} disabled={!editable} value={l.descuento_pct ?? ''} placeholder={d.regla_proveedor?.descuento_pct ?? ''} onChange={(e) => cambiarLinea(i, 'descuento_pct', decimal(e.target.value))} />,
      envioManual: <CampoPesos valor={l.envio_manual_cent} disabled={!editable} onCambio={(v) => cambiarLinea(i, 'envio_manual_cent', v)} className="num campo-importe" />,
      sugerido: !idl ? (
        <span className="tenue">Guarde primero</span>
      ) : (
        <div className="sugerido-celda">
          {editable ? (
            <CampoPesos
              valor={efectivo}
              placeholder="—"
              className={`num campo-importe${ajustado != null ? ' ajustado' : ''}`}
              onCambio={(v) => {
                setSugeridos((x) => ({ ...x, [idl]: v === l.precio_sugerido_cent ? null : v }));
                setPreciosSucios(true);
              }}
            />
          ) : (
            <span>{rd(efectivo)}</span>
          )}
          {ajustado != null && (
            <small className="tenue">
              Ajustado. Calculado: {rd(l.precio_sugerido_cent)}{' '}
              {editable && (
                <button className="enlace" onClick={() => { setSugeridos((x) => ({ ...x, [idl]: null })); setPreciosSucios(true); }}>
                  usar calculado
                </button>
              )}
            </small>
          )}
          {efectivo != null && !anulada && (
            <button className="enlace" title="Copiar el sugerido como precio final (debe aprobarlo con el botón)" onClick={() => { setPrecios((x) => ({ ...x, [idl]: efectivo })); setPreciosSucios(true); }}>
              copiar a precio final
            </button>
          )}
        </div>
      ),
      final: !idl ? (
        <span className="tenue">Guarde primero</span>
      ) : (
        <div className="final-celda">
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <CampoPesos valor={p ?? null} placeholder="Pendiente" disabled={anulada} onCambio={(v) => { setPrecios((x) => ({ ...x, [idl]: v })); setPreciosSucios(true); }} className="num campo-importe" />
            {l.precio_estado === 'aprobado' && p === l.precio_venta_final_cent && <span title={`Aprobado ${fechaHora(l.precio_aprobado_en)}`}>✓</span>}
          </div>
          {p != null && !(l.precio_estado === 'aprobado' && p === l.precio_venta_final_cent) && (
            <small className="tenue">Sin aprobar{l.precio_estado === 'aprobado' ? ` (aprobado: ${rd(l.precio_venta_final_cent)})` : ''}</small>
          )}
        </div>
      ),
      botonDesglose: (
        <button className="enlace boton-desglose" aria-expanded={!!abiertos[k]} onClick={() => setAbiertos((x) => ({ ...x, [k]: !x[k] }))}>
          {abiertos[k] ? 'Ocultar desglose ▴' : 'Desglose ▾'}
        </button>
      ),
      desglose: (
        <div className="desglose-caja">
          {sucio && <p className="tenue"><small>Muestra lo último guardado: toque «Guardar y recalcular» para actualizarlo.</small></p>}
          {desgloseDe(l)}
        </div>
      ),
      traza:
        l.calculo_traza && l.calculo_traza.length > 0 ? (
          <ul className="traza">
            {l.calculo_traza.map((x, n) => (
              <li key={n}>{x}</li>
            ))}
          </ul>
        ) : null,
    };
  };

  return (
    <>
      <Cabecera ojo={`Compra #${c.id_compra} · ${c.origen === 'excel' ? 'importada del Excel' : c.origen === 'factura' ? 'factura cargada' : 'manual'}`} titulo={c.proveedor || 'Proveedor sin indicar'}>
        <Chip mapa={ESTADO_COMPRA} valor={c.estado_compra} />
        {c.origen !== 'excel' && (
          <span className={`chip ${f3 ? '' : 'ambar'}`} title="Cada compra conserva la fórmula con la que se registró">
            {f3 ? 'Fórmula vigente' : c.formula_precio === 2 ? 'Fórmula anterior (2)' : 'Fórmula anterior (1)'}
          </span>
        )}
        {(editable || c.estado_compra === 'confirmada') && (
          <button className="primario" disabled={ocupado || (!sucio && !preciosSucios)} onClick={guardar}>
            Guardar cambios
          </button>
        )}
      </Cabecera>

      {formulaAnterior && <BotonFormula />}
      {d.mensaje && <div className="aviso info">{d.mensaje}</div>}
      {d.calculo_sin_guardar && (
        <div className="aviso alerta siguiente-paso">
          <span>
            <strong>Cálculo sin guardar.</strong> Los costos y precios sugeridos que ve se calcularon ahora con los datos de esta compra y son distintos de los guardados. Abrir la compra no cambia nada: solo se guardan si usted lo pide.
          </span>
          <button disabled={ocupado || sucio} onClick={() => ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/recalcular`), 'Cálculo guardado.').then((r) => r && setDatos(r)).catch(() => {})}>
            Guardar este cálculo
          </button>
        </div>
      )}
      {c.documento_original && !d.lectura_automatica && editable && (
        <div className="aviso alerta">
          <strong>Lectura automática pendiente de configuración.</strong> Escriba los datos mirando el documento.
        </div>
      )}
      {d.alertas_extraccion.length > 0 && (
        <div className="aviso alerta">
          <strong>Observaciones de la lectura:</strong>
          <ul>
            {d.alertas_extraccion.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      {d.duplicados.length > 0 && (
        <div className="aviso bloqueo">
          <strong>Posible factura duplicada:</strong>
          <ul>
            {d.duplicados.map((x) => (
              <li key={x.id_compra}>
                <Link to={`/compras/${x.id_compra}`}>Compra #{x.id_compra}</Link> — {x.proveedor} {x.numero_factura ?? ''} {x.fecha_compra ?? ''} ({x.motivo})
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="compra-pantalla">
        {c.documento_original && (
          <div className="tarjeta documento-plegable">
            <div className="documento-barra">
              <strong>Documento original</strong>
              <span className="tenue">privado · enlace temporal</span>
              <div className="acciones" style={{ margin: 0 }}>
                <button
                  className="mini"
                  onClick={() => {
                    const v = !verDoc;
                    setVerDoc(v);
                    localStorage.setItem('lunett.verDocumento', v ? '1' : '0');
                  }}
                >
                  {verDoc ? 'Ocultar documento' : 'Mostrar documento'}
                </button>
                <button
                  className="mini"
                  onClick={async () => {
                    // La pestaña se abre de inmediato (evita el bloqueo de ventanas) y luego recibe el enlace temporal.
                    const w = window.open('', '_blank');
                    try {
                      const enlace = await enlaceDocumento(c.documento_original);
                      if (w) w.location.href = enlace;
                      else window.location.href = enlace;
                    } catch {
                      w?.close();
                      avisar('No se pudo abrir el documento.', true);
                    }
                  }}
                >
                  Abrir en otra pestaña
                </button>
                {editable && d.lectura_automatica && (
                  <button
                    className="mini"
                    disabled={ocupado}
                    onClick={async () => {
                      if (!confirm('Leer de nuevo reemplaza los datos y líneas del borrador por los de la lectura. ¿Continuar?')) return;
                      const r = await ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/extraer`)).catch(() => undefined);
                      if (r) setDatos(r);
                    }}
                  >
                    Leer de nuevo el documento
                  </button>
                )}
              </div>
            </div>
            {verDoc && (
              <div className="documento-cuerpo">
                <Visor id={c.documento_original} />
              </div>
            )}
          </div>
        )}

        <div>
          <div className="rejilla-compra">
          <div className="tarjeta">
            <h2>Datos de la factura</h2>
            <div className="campos">
              <label className="campo">
                <span>Proveedor</span>
                <input value={cab.proveedor ?? ''} disabled={!editable} onChange={(e) => cambiarCab('proveedor', e.target.value)} />
              </label>
              <label className="campo">
                <span>N.º de factura</span>
                <input className={cab.numero_factura ? '' : 'vacio-pendiente'} placeholder="Pendiente" value={cab.numero_factura ?? ''} onChange={(e) => cambiarCab('numero_factura', e.target.value)} disabled={!editable && !confirmada} />
              </label>
              <label className="campo">
                <span>Fecha de compra</span>
                <CampoFecha className={cab.fecha_compra ? '' : 'vacio-pendiente'} valor={cab.fecha_compra ?? null} onCambio={(v) => cambiarCab('fecha_compra', v)} disabled={!editable && !confirmada} />
              </label>
              <label className="campo">
                <span title="Orden entre compras del mismo día">Secuencia</span>
                <input inputMode="numeric" value={cab.secuencia_compra ?? ''} onChange={(e) => cambiarCab('secuencia_compra', e.target.value ? Number(e.target.value.replace(/\D/g, '')) || null : null)} disabled={!editable && !confirmada} />
              </label>
              <label className="campo">
                <span>Moneda</span>
                <input maxLength={3} value={cab.moneda ?? 'DOP'} disabled={!editable} onChange={(e) => cambiarCab('moneda', e.target.value.toUpperCase())} />
              </label>
              {mon !== 'DOP' && (
                <label className="campo">
                  <span>Tasa a DOP</span>
                  <input inputMode="decimal" value={cab.tasa_cambio_dop ?? ''} placeholder={d.regla_proveedor?.tasa_cambio_dop ? `Regla: ${d.regla_proveedor.tasa_cambio_dop}` : 'Obligatoria'} disabled={!editable} onChange={(e) => cambiarCab('tasa_cambio_dop', decimal(e.target.value))} />
                </label>
              )}
              <label className="campo">
                <span>Subtotal mercancía ({mon})</span>
                <CampoPesos valor={cab.subtotal_mercancia_cent ?? null} disabled={!editable} onCambio={(v) => cambiarCab('subtotal_mercancia_cent', v)} />
              </label>
              <label className="campo">
                <span>Descuento general ({mon})</span>
                <CampoPesos valor={cab.descuento_general_cent ?? 0} disabled={!editable} onCambio={(v) => cambiarCab('descuento_general_cent', v ?? 0)} />
              </label>
              <label className="campo">
                <span>{f3 ? `Impuesto de compra en la factura (${mon})` : `Impuestos en factura (${mon})`}</span>
                <CampoPesos valor={cab.impuestos_factura_cent ?? null} disabled={!editable} onCambio={(v) => cambiarCab('impuestos_factura_cent', v)} />
              </label>
              <label className="campo">
                <span title="Todo lo pagado: mercancía, impuestos, envío y otros cargos">Total pagado, todo incluido ({mon})</span>
                <CampoPesos valor={cab.total_pagado_cent ?? null} disabled={!editable} onCambio={(v) => cambiarCab('total_pagado_cent', v)} />
              </label>
              {(!f3 || (c.otros_cargos_cent ?? 0) !== 0) && (
                <label className="campo">
                  <span>Otros cargos (RD$)</span>
                  <CampoPesos valor={cab.otros_cargos_cent ?? 0} disabled={!editable} onCambio={(v) => cambiarCab('otros_cargos_cent', v ?? 0)} />
                  {f3 && <small className="tenue">Sin función en la fórmula vigente: solo cuenta en el cuadre del total pagado.</small>}
                </label>
              )}
              <label className="campo">
                <span>{f3 ? 'Impuesto de compra del proveedor' : 'Impuestos (ITBIS)'}</span>
                <select value={cab.impuesto_tratamiento ?? 'pendiente'} disabled={!editable} onChange={(e) => cambiarCab('impuesto_tratamiento', e.target.value)} className={cab.impuesto_tratamiento === 'pendiente' ? 'incierto' : ''}>
                  <option value="pendiente">Por confirmar</option>
                  <option value="incluido">{f3 ? 'Incluido en el precio facturado' : 'Incluidos en los precios'}</option>
                  <option value="no_aplica">No aplica</option>
                  <option value="agregar">{f3 ? 'Cobrado aparte: sumar al costo' : 'Sumar al costo'}</option>
                </select>
                {f3 && cab.impuesto_tratamiento === 'agregar' && <small className="tenue">Se reparte entre los productos por valor neto, una sola vez. Use el importe de la factura o, si no lo tiene, el %.</small>}
              </label>
              {cab.impuesto_tratamiento === 'agregar' && (
                <label className="campo">
                  <span>{f3 ? '% impuesto de compra (si no hay importe)' : '% de impuesto'}</span>
                  <input inputMode="decimal" value={cab.impuesto_pct ?? ''} disabled={!editable} onChange={(e) => cambiarCab('impuesto_pct', decimal(e.target.value))} />
                </label>
              )}
              <label className="campo">
                <span>Factura de Invoice Manager (PUR)</span>
                <input value={cab.referencia_invoice_manager ?? ''} placeholder="Ej.: PUR53 (pendiente)" onChange={(e) => cambiarCab('referencia_invoice_manager', e.target.value)} disabled={c.estado_compra === 'anulada'} />
              </label>
              <label className="campo ancho">
                <span>Notas</span>
                <textarea value={cab.notas ?? ''} onChange={(e) => cambiarCab('notas', e.target.value)} disabled={c.estado_compra === 'anulada'} />
              </label>
            </div>
            {d.regla_proveedor && (
              <p className="tenue" style={{ marginTop: 10 }}>
                <small>
                  Se aplican las reglas del proveedor configuradas en <Link to="/configuracion">Configuración</Link>
                  {c.empaque_unitario_cent != null || (c.tarjeta_pct ?? '') !== '' || (c.impuesto_venta_pct ?? '') !== '' ||
                  !(d.regla_proveedor.modelo_precio === 'excel_local' || d.regla_proveedor.modelo_precio === 'excel_importacion' || Number(d.regla_proveedor.multiplicador) > 0)
                    ? ' para descuento, moneda y otros costos. El precio sugerido usa los valores de esta factura'
                    : d.regla_proveedor.modelo_precio === 'excel_local'
                      ? ' (precio sugerido como en el Excel, proveedor local, mientras esta factura no tenga sus propios valores de precio)'
                      : d.regla_proveedor.modelo_precio === 'excel_importacion'
                        ? ' (precio sugerido como en el Excel, importación, mientras esta factura no tenga sus propios valores de precio)'
                        : ` (precio sugerido: costo × ${d.regla_proveedor.multiplicador}, mientras esta factura no tenga sus propios valores de precio)`}
                  . Vea «Ver cálculo paso a paso» para cada línea.
                </small>
              </p>
            )}
          </div>

          <div className="tarjeta">
            <h2>Precio sugerido de esta factura</h2>
            {formulaAnterior && <BotonFormula />}
            <p className="tenue">
              <small>
                {f3 ? (
                  <>
                    <strong>Costo</strong> = neto + impuesto del proveedor no incluido. <strong>Base</strong> = costo × 2. <strong>Sugerido</strong> = base + envío por unidad + empaque + base × % tarjeta + base × % impuesto para precio. Envío y empaque no son costo de inventario. Sin redondeo.
                  </>
                ) : c.formula_precio === 2 ? (
                  <>Fórmula anterior (2): costo = neto; base = neto × 2; sugerido = base + envío + empaque + porcentajes.</>
                ) : (
                  <>Fórmula anterior (1): costo = neto + envío{c.empaque_separado ? '' : ' + empaque'}; base = (neto + envío) × 2; sugerido = base + porcentajes + empaque.</>
                )}
              </small>
            </p>
            <div className="campos">
              <label className="campo">
                <span>Envío total (RD$)</span>
                <CampoPesos valor={cab.envio_total_cent ?? 0} disabled={!editable} onCambio={(v) => cambiarCab('envio_total_cent', v ?? 0)} />
              </label>
              <label className="campo">
                <span>Reparto del envío</span>
                <select value={cab.metodo_prorrateo ?? 'cantidad'} disabled={!editable} onChange={(e) => cambiarCab('metodo_prorrateo', e.target.value)}>
                  <option value="valor">Por valor neto (cantidad × costo neto)</option>
                  <option value="cantidad">Por cantidad</option>
                  <option value="manual">Manual</option>
                </select>
              </label>
              <label className="campo">
                <span>Empaque por unidad (RD$, solo para el precio)</span>
                <CampoPesos valor={cab.empaque_unitario_cent ?? null} placeholder="0" disabled={!editable} onCambio={(v) => cambiarCab('empaque_unitario_cent', v)} />
              </label>
              <label className="campo">
                <span>% tarjeta</span>
                <input inputMode="decimal" placeholder="0" value={cab.tarjeta_pct ?? ''} disabled={!editable} onChange={(e) => cambiarCab('tarjeta_pct', decimal(e.target.value))} />
              </label>
              <label className="campo">
                <span>% impuesto para precio sugerido</span>
                <input inputMode="decimal" placeholder="0" value={cab.impuesto_venta_pct ?? ''} disabled={!editable} onChange={(e) => cambiarCab('impuesto_venta_pct', decimal(e.target.value))} />
              </label>
            </div>
            {editable && (
              <div className="acciones" style={{ marginTop: 12 }}>
                <button className="primario" disabled={ocupado || (!sucio && !preciosSucios)} onClick={guardar}>
                  Guardar y recalcular
                </button>
              </div>
            )}
            <p className="tenue" style={{ marginBottom: 0 }}>
              <small>El desglose de cada producto está en la tabla: toque «Desglose» en la línea.</small>
            </p>
          </div>
          </div>

          <div className="tarjeta productos-factura">
            <div className="productos-barra">
              <h2 style={{ margin: 0 }}>Productos de la factura</h2>
              <div className="acciones" style={{ margin: 0 }}>
                {!esMovil && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={todasColumnas}
                      onChange={(e) => {
                        setTodasColumnas(e.target.checked);
                        localStorage.setItem('lunett.todasColumnas', e.target.checked ? '1' : '0');
                      }}
                    />{' '}
                    Todas las columnas
                  </label>
                )}
                <button className="mini" onClick={() => setAbiertos(Object.fromEntries(lineas.map((l, i) => [clave(l, i), !lineas.every((x, j) => abiertos[clave(x, j)])])))}>
                  {lineas.length && lineas.every((l, i) => abiertos[clave(l, i)]) ? 'Cerrar desgloses' : 'Abrir desgloses'}
                </button>
                <label className="check">
                  <input type="checkbox" checked={verTraza} onChange={(e) => setVerTraza(e.target.checked)} /> Paso a paso
                </label>
              </div>
            </div>
            <p className="tenue">
              <small>
                Importes <strong>unitarios</strong> en {mon}, tal como en la factura. La cantidad respeta la unidad de compra (un par cuenta como 1). Celdas en ámbar: dato dudoso de la lectura. Sugerido y precio final se pueden escribir: se guardan con «Guardar y recalcular» sin aprobarse.
              </small>
            </p>
            {sucio && <div className="aviso alerta">Hay cambios sin guardar: los importes calculados y el desglose se actualizan al tocar «Guardar y recalcular».</div>}
            {esMovil ? (
              <div className="lineas-tarjetas">
                {lineas.map((l, i) => {
                  const f = camposLinea(l, i);
                  return (
                    <div className="linea-tarjeta" key={l.id_linea_compra ?? `n${i}`}>
                      <div className="linea-tarjeta-cabeza">
                        <strong>#{i + 1}</strong> {f.avisos}
                        <span style={{ flex: 1 }} />
                        {f.revisado}
                        {f.quitar}
                      </div>
                      <label className="campo ancho"><span>Código Lunett</span>{f.codigo}</label>
                      <label className="campo ancho"><span>Descripción</span>{f.descripcion}</label>
                      <div className="linea-tarjeta-campos">
                        <label className="campo"><span>Cód. proveedor</span>{f.codProv}</label>
                        <label className="campo"><span>Unidad</span>{f.unidad}</label>
                        <label className="campo"><span>Cantidad</span>{f.cantidad}</label>
                        <label className="campo"><span>Costo unit. ({mon})</span>{f.costo}</label>
                        <label className="campo"><span>Importe línea</span>{f.importe}</label>
                        <label className="campo"><span>Desc. %</span>{f.descuento}</label>
                        {cab.metodo_prorrateo === 'manual' && <label className="campo"><span>Envío línea RD$</span>{f.envioManual}</label>}
                      </div>
                      <dl className="linea-tarjeta-calc">
                        <dt>Neto unit.</dt><dd>{rd(l.costo_unitario_neto_cent)}</dd>
                        <dt>Envío unit.</dt><dd>{rd(l.envio_unitario_cent)}</dd>
                        <dt>Envío línea</dt><dd>{rd(l.envio_linea_cent)}</dd>
                        <dt>{tituloCosto}</dt><dd><strong>{rd(l.costo_unitario_total_cent)}</strong></dd>
                      </dl>
                      <div className="linea-tarjeta-campos">
                        <label className="campo"><span>Sugerido</span>{f.sugerido}</label>
                        <label className="campo"><span>Precio final</span>{f.final}</label>
                      </div>
                      {f.botonDesglose}
                      {abiertos[clave(l, i)] && f.desglose}
                      {verTraza && f.traza}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="tabla-contenedor tabla-fija">
                <table className="editable tabla-productos">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Código Lunett</th>
                      <th className="col-desc">Descripción</th>
                      {todasColumnas && <th>Unidad</th>}
                      <th className="num">Cant.</th>
                      <th className="num">Costo unit. ({mon})</th>
                      {todasColumnas && <th className="num">Importe línea</th>}
                      {todasColumnas && <th className="num">Desc. %</th>}
                      {cab.metodo_prorrateo === 'manual' && <th className="num">Envío línea RD$</th>}
                      {todasColumnas && <th className="num">Neto unit.</th>}
                      <th className="num">Envío unit.</th>
                      {todasColumnas && cab.metodo_prorrateo !== 'manual' && <th className="num" title="Envío asignado a la línea completa, con el ajuste de centavos">Envío línea</th>}
                      <th className="num" title={tituloCostoLargo}>{tituloCosto}</th>
                      <th className="num" title="Puede escribir su propio sugerido: se guarda y no se pierde al recalcular">Sugerido</th>
                      <th className="num">Precio final</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineas.map((l, i) => {
                      const f = camposLinea(l, i);
                      const abierto = abiertos[clave(l, i)];
                      return (
                        <Fragment key={l.id_linea_compra ?? `n${i}`}>
                          <tr>
                            <td className="tenue col-num">
                              <div className="col-num-caja">
                                <div>
                                  {i + 1}
                                  {f.avisos}
                                </div>
                                {f.quitar}
                                {f.revisado}
                              </div>
                            </td>
                            <td className="celda-codigo">{f.codigo}</td>
                            <td className="col-desc">
                              {f.descripcion}
                              <div className="ref-prov"><span className="tenue">Ref. prov.</span>{f.codProv}</div>
                            </td>
                            {todasColumnas && <td>{f.unidad}</td>}
                            <td>{f.cantidad}</td>
                            <td>{f.costo}</td>
                            {todasColumnas && <td>{f.importe}</td>}
                            {todasColumnas && <td>{f.descuento}</td>}
                            {cab.metodo_prorrateo === 'manual' && <td>{f.envioManual}</td>}
                            {todasColumnas && <td className="num calc">{rd(l.costo_unitario_neto_cent)}</td>}
                            <td className="num calc">{rd(l.envio_unitario_cent)}</td>
                            {todasColumnas && cab.metodo_prorrateo !== 'manual' && <td className="num calc">{rd(l.envio_linea_cent)}</td>}
                            <td className="num calc">
                              <strong>{rd(l.costo_unitario_total_cent)}</strong>
                            </td>
                            <td className="num calc">
                              {f.sugerido}
                              {f.botonDesglose}
                            </td>
                            <td>{f.final}</td>
                          </tr>
                          {(abierto || verTraza) && (
                            <tr className="fila-desglose">
                              <td colSpan={20}>
                                {abierto && f.desglose}
                                {verTraza && f.traza}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="acciones">
              {editable && (
                <button
                  onClick={() => {
                    setLineas((ls) => [...ls, { codigo_producto: null, codigo_proveedor: null, descripcion_original: null, unidad_compra: 'unidad', cantidad_comprada: null, costo_unitario_origen: null, importe_linea_origen: null, descuento_pct: null, envio_manual_cent: null, campos_inciertos: [] }]);
                    setSucio(true);
                  }}
                >
                  + Añadir línea
                </button>
              )}
              {(editable || c.estado_compra === 'confirmada') && (
                <button className="primario" disabled={ocupado || (!sucio && !preciosSucios)} onClick={guardar}>
                  Guardar y recalcular
                </button>
              )}
              {c.estado_compra !== 'anulada' && (
                <button className="oro" disabled={ocupado || sucio} onClick={guardarPrecios} title={sucio ? 'Guarde primero los cambios' : ''}>
                  Aprobar precios finales
                </button>
              )}
            </div>
            {paraCodigo.length > 0 && (
              <div className="aviso info siguiente-paso">
                <span>
                  <strong>Siguiente paso:</strong> {paraCodigo.length === 1 ? 'la línea' : 'las líneas'} {paraCodigo.map((i) => i + 1).join(', ')} {paraCodigo.length === 1 ? 'tiene' : 'tienen'} precio aprobado y todavía no {paraCodigo.length === 1 ? 'tiene' : 'tienen'} código Lunett. {paraCodigo.length === 1 ? 'Compárela' : 'Compárelas'} con los artículos del mismo proveedor, categoría, costo y precio.
                </span>
                <button className="oro" onClick={() => setSelector(paraCodigo[0])}>
                  Buscar código (línea {paraCodigo[0] + 1})
                </button>
              </div>
            )}
            <p className="tenue">
              <small>El precio sugerido nunca sustituye al final por sí solo: cópielo o escriba el suyo y apruébelo. Cambiar un precio no vuelve a registrar la compra ni toca el inventario.</small>
            </p>
          </div>

          <div className="tarjeta">
            <h2>Cuadre y totales</h2>
            <div className="tabla-contenedor" style={{ marginBottom: 12 }}>
              <table>
                <tbody>
                  <tr>
                    <td>Unidades de compra</td>
                    <td className="num">{t.unidades}</td>
                  </tr>
                  <tr>
                    <td>Mercancía neta {mon !== 'DOP' ? `(${t.mercancia_neta_origen} ${mon})` : ''}</td>
                    <td className="num">{rd(t.mercancia_neta_dop_cent)}</td>
                  </tr>
                  {t.descuento_general_dop_cent > 0 && (
                    <tr>
                      <td>Descuento general</td>
                      <td className="num">-{rd(t.descuento_general_dop_cent)}</td>
                    </tr>
                  )}
                  <tr>
                    <td>Envío repartido ({d.calculo.metodo_prorrateo === 'cantidad' ? 'por cantidad' : d.calculo.metodo_prorrateo === 'valor' ? 'por valor neto' : 'manual'})</td>
                    <td className="num">
                      {rd(t.envio_repartido_cent)}
                      {(c.envio_total_cent ?? 0) !== 0 && (
                        <div>
                          <small className="tenue" style={t.envio_repartido_cent === c.envio_total_cent ? undefined : { color: '#a33' }}>
                            {t.envio_repartido_cent === c.envio_total_cent ? `= envío total ${rd(c.envio_total_cent)} ✓` : `de ${rd(c.envio_total_cent)}: complete las líneas para repartirlo`}
                          </small>
                        </div>
                      )}
                    </td>
                  </tr>
                  {t.otros_repartidos_cent > 0 && (
                    <tr>
                      <td>Otros cargos repartidos</td>
                      <td className="num">{rd(t.otros_repartidos_cent)}</td>
                    </tr>
                  )}
                  {t.impuestos_agregados_cent > 0 && (
                    <tr>
                      <td>Impuestos sumados al costo</td>
                      <td className="num">{rd(t.impuestos_agregados_cent)}</td>
                    </tr>
                  )}
                  <tr>
                    <td>
                      <strong>Total de la compra calculado (incluye envío; no es costo de inventario)</strong>
                    </td>
                    <td className="num">
                      <strong>{rd(t.total_calculado_dop_cent)}</strong>
                    </td>
                  </tr>
                  <tr>
                    <td>Total pagado (con envío y cargos)</td>
                    <td className="num">{rd(t.total_pagado_dop_cent)}</td>
                  </tr>
                  {t.diferencia_total_cent != null && (
                    <tr>
                      <td>Diferencia</td>
                      <td className="num" style={{ color: t.diferencia_total_cent === 0 ? 'var(--verde)' : 'var(--rojo)' }}>
                        {rd(t.diferencia_total_cent)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {avisosGenerales.length === 0 && d.calculo.avisos.length === 0 && <div className="aviso ok">Todo cuadra: no hay avisos.</div>}
            {d.calculo.avisos.map((a, i) => (
              <div key={i} className={`aviso ${a.tipo}`}>
                {a.linea !== undefined && <strong>Línea {a.linea + 1}: </strong>}
                {a.mensaje}
              </div>
            ))}
          </div>

          {editable && (
            <div className="tarjeta">
              <h2>Confirmar la compra</h2>
              <p className="tenue">Al confirmar se congelan los costos, se crean las fichas de los códigos Lunett nuevos y se deja preparado el registro en Invoice Manager (paso manual). Confirmar dos veces no duplica nada.</p>
              {d.calculo.avisos.some((a) => a.codigo === 'total_no_cuadra') && (
                <label className="check">
                  <input type="checkbox" checked={aceptarDiferencia} onChange={(e) => setAceptarDiferencia(e.target.checked)} /> He revisado la diferencia con el total y la acepto
                </label>
              )}
              {bloqueos && (
                <div className="aviso bloqueo">
                  <strong>Resuelva antes de confirmar:</strong>
                  <ul>
                    {bloqueos.map((b, i) => (
                      <li key={i}>
                        {b.linea !== undefined ? `Línea ${b.linea + 1}: ` : ''}
                        {b.mensaje}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {dupConfirmar && (
                <div className="aviso bloqueo">
                  <strong>Esta factura parece duplicada</strong> ({dupConfirmar.map((x) => `compra #${x.id_compra}`).join(', ')}). Confírmela solo si está segura de que es otra compra.
                  <div className="acciones">
                    <button className="peligro" onClick={() => confirmar(true)}>
                      Sí, es otra compra: confirmar
                    </button>
                    <button onClick={() => setDupConfirmar(null)}>Cancelar</button>
                  </div>
                </div>
              )}
              <p className="tenue" style={{ margin: '8px 0 0' }}>
                Al confirmar, las cantidades de las líneas con código Lunett se suman a las existencias una sola vez.
                {lineas.some((l) => !l.codigo_producto) && ' Las líneas sin código no suman hasta que les asigne uno.'}
              </p>
              <div className="acciones">
                <button className="primario" disabled={ocupado} onClick={() => confirmar(false)}>
                  Confirmar compra
                </button>
                <button
                  className="peligro"
                  disabled={ocupado}
                  onClick={async () => {
                    const motivo = prompt('Motivo de la anulación:');
                    if (!motivo || motivo.trim().length < 3) return;
                    const r = await ejecutar(() => api<Detalle>('POST', `/api/compras/${id}/anular`, { motivo }), 'Compra anulada.').catch(() => undefined);
                    if (r) setDatos(r);
                  }}
                >
                  Anular
                </button>
              </div>
            </div>
          )}
          {c.estado_compra === 'confirmada' && (
            <div className="tarjeta">
              <p>
                Confirmada el {fechaHora(c.confirmada_en)}. Los costos quedaron congelados; puede seguir corrigiendo códigos, número y fecha de factura, y aprobar precios.
              </p>
              <p className="tenue">
                El registro en Invoice Manager aparece en <Link to="/conexiones">Conexiones</Link> como paso manual.
              </p>
            </div>
          )}
          {['borrador', 'en_revision', 'confirmada'].includes(c.estado_compra) && (
            <div className="tarjeta">
              <h3 style={{ marginTop: 0 }}>PDF interno para Invoice Manager (prueba)</h3>
              <p className="tenue" style={{ marginTop: 0 }}>
                Documento interno de Lunett, no la factura del proveedor. Incluye código Lunett, descripción, cantidad, costo unitario de compra y precio de venta final aprobado,
                con los totales de compra aparte. Sirve para probar la lectura en «Purchase Auto-Entry»: <strong>la compatibilidad no está verificada</strong>.
                Descargarlo no cambia nada.
              </p>
              {sucio && <p className="aviso">Tiene cambios sin guardar: el PDF usa lo último que guardó.</p>}
              <div className="acciones">
                <a className="boton" href={`/api/compras/${id}/pdf-interno`} download>
                  Descargar PDF interno
                </a>
              </div>
            </div>
          )}
          {c.origen === 'excel' && (
            <p className="tenue">
              <small>
                Compra histórica importada del Excel ({lineas[0]?.origen_hoja ? `hoja ${lineas[0].origen_hoja}` : ''}). No suma inventario. Creada el {fecha(c.creado_en)}.
              </small>
            </p>
          )}
        </div>
      </div>
      {selector !== null && lineas[selector] && (
        <SelectorCodigo
          linea={{
            numero: selector + 1,
            codigo_producto: lineas[selector].codigo_producto,
            descripcion: lineas[selector].descripcion_original,
            proveedor: cab.proveedor || null,
            costo_total_cent: lineas[selector].costo_unitario_total_cent ?? null,
            costo_neto_cent: lineas[selector].costo_unitario_neto_cent ?? null,
            precio_cent: lineas[selector].id_linea_compra ? precios[lineas[selector].id_linea_compra!] ?? null : null,
            precio_editable: !!lineas[selector].id_linea_compra,
            categoria: lineas[selector].categoria_propuesta ?? null,
            codigo_pendiente_motivo: lineas[selector].codigo_pendiente_motivo ?? null,
          }}
          reservados={reservados}
          onPrecio={(v) => {
            const idl = lineas[selector].id_linea_compra;
            if (idl) setPrecios((x) => ({ ...x, [idl]: v }));
          }}
          onElegir={(codigo, categoria) => {
            const i = selector;
            setLineas((ls) => ls.map((x, j) => (j === i ? { ...x, codigo_producto: codigo, codigo_pendiente_motivo: null, categoria_propuesta: categoria } : x)));
            setSucio(true);
            setSelector(null);
            avisar(`Línea ${i + 1}: código ${codigo}. Pulse «Guardar» para conservarlo en el borrador.`);
          }}
          onPendiente={(motivo, categoria) => {
            const i = selector;
            setLineas((ls) => ls.map((x, j) => (j === i ? { ...x, codigo_producto: null, codigo_pendiente_motivo: motivo, categoria_propuesta: categoria } : x)));
            setSucio(true);
            setSelector(null);
            avisar(`Línea ${i + 1}: asignación pendiente (${motivo.toLowerCase()}). Pulse «Guardar» para conservarlo.`);
          }}
          onCerrar={() => setSelector(null)}
        />
      )}
    </>
  );
}

function campoIncierto(k: keyof Linea): string {
  return String(k);
}
