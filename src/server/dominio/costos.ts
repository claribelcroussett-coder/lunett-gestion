import { D, Dec, aDecimal, decimalACentavos, repartirCentavos, redondeoComercial, formatoRD } from './dinero.js';
import { precioSugeridoExcel, ModeloPrecio, BasePrecio, ItbisVenta } from './precioExcel.js';

/**
 * Motor de costos de una compra.
 *
 * Separación de conceptos (nunca se mezclan):
 *   costo de compra (neto)   -> lo pagado al proveedor por unidad, ya con descuento, en DOP
 *   costo total unitario     -> neto + envío + otros + impuesto NO incluido (el empaque NO es costo del producto)
 *   empaque por unidad       -> referencia para el precio de venta: no aumenta el costo, el total ni el cuadre
 *   gastos de venta          -> comisión de tarjeta: solo afecta al precio sugerido
 *   precio sugerido          -> resultado de la regla del proveedor (si existe)
 *   precio final aprobado    -> lo decide la propietaria; el sugerido nunca lo sustituye
 *
 * Unidades de compra: se respetan tal como vienen en la factura (un "par" es 1 unidad de compra).
 */

export type MetodoProrrateo = 'cantidad' | 'valor' | 'manual';
export type TratamientoImpuesto = 'incluido' | 'no_aplica' | 'agregar' | 'pendiente';

export interface ReglaProveedor {
  descuento_pct?: string | null;
  tasa_cambio_dop?: string | null;
  metodo_envio?: MetodoProrrateo | null;
  empaque_unitario_cent?: number | null;
  otros_unitarios_cent?: number | null;
  impuesto_tratamiento?: TratamientoImpuesto | null;
  impuesto_pct?: string | null;
  comision_tarjeta_pct?: string | null;
  multiplicador?: string | null;
  redondeo?: string | null;
  /** Regla de precio sugerido. Sin valor: «multiplicador» (costo total × multiplicador ÷ (1 − comisión)). */
  modelo_precio?: ModeloPrecio | null;
  base_precio?: BasePrecio | null;
  regalo_precio_cent?: number | null;
  itbis_venta?: ItbisVenta | null;
  itbis_venta_pct?: string | null;
}

export interface CabeceraEntrada {
  moneda: string;
  tasa_cambio_dop?: string | null;
  /** En moneda de la factura (centavos de esa moneda). */
  subtotal_mercancia_cent?: number | null;
  /** En moneda de la factura. Descuento global de la factura. */
  descuento_general_cent?: number | null;
  /** En DOP: envío total a repartir. */
  envio_total_cent?: number | null;
  /** En DOP: otros cargos a repartir con el mismo método que el envío. */
  otros_cargos_cent?: number | null;
  /** En moneda de la factura: impuestos que figuran en la factura (informativo / verificación). */
  impuestos_factura_cent?: number | null;
  /** En moneda de la factura. */
  total_pagado_cent?: number | null;
  metodo_prorrateo: MetodoProrrateo;
  impuesto_tratamiento: TratamientoImpuesto;
  impuesto_pct?: string | null;
  /** Valores de precio escritos en esta factura. Si alguno tiene valor (también 0), se usa la fórmula de la factura. */
  empaque_unitario_cent?: number | null;
  tarjeta_pct?: string | null;
  impuesto_venta_pct?: string | null;
  /** Verdadero en compras creadas con la regla nueva: el empaque no forma parte del costo. */
  empaque_separado?: boolean;
  /**
   * Fórmula de cada compra (no se cambia sola):
   *  vacío = anterior (costo = neto + envío + otros [+ empaque]); 2 = costo = neto, base = neto × 2;
   *  3 = vigente: costo = neto + impuesto de compra no incluido, base = costo × 2; envío y empaque aparte, sumados al sugerido.
   */
  formula_precio?: number | null;
}

/** ¿La factura tiene sus propios valores de precio? Vacío ≠ cero: cero cuenta como valor. */
export function tienePrecioPorFactura(cab: Pick<CabeceraEntrada, 'empaque_unitario_cent' | 'tarjeta_pct' | 'impuesto_venta_pct'>): boolean {
  return cab.empaque_unitario_cent != null || (cab.tarjeta_pct ?? '') !== '' || (cab.impuesto_venta_pct ?? '') !== '';
}

export interface LineaEntrada {
  id?: number;
  codigo_producto?: string | null;
  descripcion_original?: string | null;
  cantidad_comprada: number | null;
  /** Costo unitario tal como figura en la factura, en moneda de origen. */
  costo_unitario_origen: string | null;
  /** Importe de la línea en la factura (para detectar confusiones unitario/total). */
  importe_linea_origen?: string | null;
  descuento_pct?: string | null;
  /** Solo con método manual: envío asignado a la línea (DOP, centavos). */
  envio_manual_cent?: number | null;
}

export interface LineaResultado {
  indice: number;
  costo_unitario_neto_cent: number | null;
  envio_linea_cent: number | null;
  envio_unitario_cent: number | null;
  empaque_unitario_cent: number;
  otros_costos_unitarios_cent: number | null;
  impuesto_unitario_cent: number;
  costo_unitario_total_cent: number | null;
  ajuste_redondeo_cent: number;
  precio_sugerido_cent: number | null;
  /** Desglose del precio sugerido con la fórmula de la factura (centavos). */
  desglose_precio?: DesglosePrecio | null;
  traza: string[];
}

export interface DesglosePrecio {
  neto_cent: number;
  envio_unitario_cent: number;
  base_cent: number;
  tarjeta_pct: string;
  tarjeta_cent: number;
  impuesto_pct: string;
  impuesto_cent: number;
  empaque_cent: number;
  sugerido_cent: number;
  /** 1: base = (neto + envío) × 2. 2: base = neto × 2. 3: base = (neto + impuesto de compra) × 2. En 2 y 3 el envío se suma aparte. */
  formula: 1 | 2 | 3;
  /** Solo fórmula 3: impuesto de compra por unidad incluido en el costo. */
  impuesto_compra_cent?: number;
  costo_cent?: number;
}

/**
 * Fórmula de la factura (definida por la propietaria):
 *   Base            = (costo unitario neto + envío unitario repartido) × 2
 *   Precio sugerido = Base + Base × % tarjeta + Base × % impuesto + empaque por unidad
 * Ambos porcentajes sobre la misma base. Sin redondeo comercial: solo al centavo.
 */
export function precioSugeridoFactura(e: { neto_cent: number; envio_unitario_cent: number; tarjeta_pct: Dec; impuesto_pct: Dec; empaque_cent: number; formula?: 1 | 2 | 3; impuesto_compra_cent?: number }): { cent: number; desglose: DesglosePrecio; traza: string[] } {
  const formula = e.formula ?? 1;
  const impCompra = formula === 3 ? (e.impuesto_compra_cent ?? 0) : 0;
  const costo = e.neto_cent + impCompra;
  const base = new D(formula === 1 ? e.neto_cent + e.envio_unitario_cent : costo).mul(2);
  const tarjeta = base.mul(e.tarjeta_pct).div(100);
  const impuesto = base.mul(e.impuesto_pct).div(100);
  const total = base.add(formula === 1 ? 0 : e.envio_unitario_cent).add(tarjeta).add(impuesto).add(e.empaque_cent);
  const c = (x: Dec) => x.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();
  const desglose: DesglosePrecio = {
    neto_cent: e.neto_cent,
    envio_unitario_cent: e.envio_unitario_cent,
    base_cent: c(base),
    tarjeta_pct: e.tarjeta_pct.toString(),
    tarjeta_cent: c(tarjeta),
    impuesto_pct: e.impuesto_pct.toString(),
    impuesto_cent: c(impuesto),
    empaque_cent: e.empaque_cent,
    // Fórmula vigente (3): el sugerido es la suma exacta de las partes ya redondeadas al centavo, para que el desglose
    // y la tabla muestren los mismos importes. Las fórmulas anteriores conservan su cálculo.
    sugerido_cent: formula === 3 ? c(base) + e.envio_unitario_cent + e.empaque_cent + c(tarjeta) + c(impuesto) : c(total),
    formula,
    ...(formula === 3 ? { impuesto_compra_cent: impCompra, costo_cent: costo } : {}),
  };
  if (formula === 3)
    return {
      cent: desglose.sugerido_cent,
      desglose,
      traza: [
        `Costo unitario = neto ${formatoRD(e.neto_cent)}${impCompra ? ` + impuesto de compra ${formatoRD(impCompra)}` : ''} = ${formatoRD(costo)}`,
        `Base = costo ${formatoRD(costo)} × 2 = ${formatoRD(desglose.base_cent)}`,
        `+ envío por unidad ${formatoRD(e.envio_unitario_cent)}`,
        `+ empaque ${formatoRD(e.empaque_cent)}`,
        `+ tarjeta ${desglose.tarjeta_pct} % de la base = ${formatoRD(desglose.tarjeta_cent)}`,
        `+ impuesto para precio sugerido ${desglose.impuesto_pct} % de la base = ${formatoRD(desglose.impuesto_cent)}`,
        `Precio sugerido = ${formatoRD(desglose.sugerido_cent)} (sin redondear)`,
      ],
    };
  if (formula === 2)
    return {
      cent: desglose.sugerido_cent,
      desglose,
      traza: [
        `Base = neto ${formatoRD(e.neto_cent)} × 2 = ${formatoRD(desglose.base_cent)}`,
        `+ envío por unidad ${formatoRD(e.envio_unitario_cent)}`,
        `+ empaque ${formatoRD(e.empaque_cent)}`,
        `+ impuesto ${desglose.impuesto_pct} % de la base = ${formatoRD(desglose.impuesto_cent)}`,
        `+ tarjeta ${desglose.tarjeta_pct} % de la base = ${formatoRD(desglose.tarjeta_cent)}`,
        `Precio sugerido = ${formatoRD(desglose.sugerido_cent)} (sin redondear)`,
      ],
    };
  const traza = [
    `Base = (neto ${formatoRD(e.neto_cent)} + envío ${formatoRD(e.envio_unitario_cent)}) × 2 = ${formatoRD(desglose.base_cent)}`,
    `+ tarjeta ${desglose.tarjeta_pct} % de la base = ${formatoRD(desglose.tarjeta_cent)}`,
    `+ impuesto ${desglose.impuesto_pct} % de la base = ${formatoRD(desglose.impuesto_cent)}`,
    `+ empaque ${formatoRD(e.empaque_cent)}`,
    `Precio sugerido = ${formatoRD(desglose.sugerido_cent)} (sin redondear)`,
  ];
  return { cent: desglose.sugerido_cent, desglose, traza };
}

export interface Aviso {
  tipo: 'bloqueo' | 'alerta';
  codigo: string;
  mensaje: string;
  linea?: number;
}

export interface ResultadoCalculo {
  lineas: LineaResultado[];
  totales: {
    unidades: number;
    mercancia_neta_origen: string;
    mercancia_neta_dop_cent: number;
    descuento_general_dop_cent: number;
    envio_repartido_cent: number;
    otros_repartidos_cent: number;
    impuestos_agregados_cent: number;
    total_calculado_dop_cent: number;
    total_pagado_dop_cent: number | null;
    diferencia_total_cent: number | null;
  };
  avisos: Aviso[];
  metodo_prorrateo: MetodoProrrateo;
  impuesto_tratamiento: TratamientoImpuesto;
  regla_aplicada: ReglaProveedor | null;
}

const TOLERANCIA_LINEA = new D('0.01');

function tasaDe(cab: CabeceraEntrada, regla: ReglaProveedor | null): Dec | null {
  if ((cab.moneda || 'DOP').toUpperCase() === 'DOP') return new D(1);
  return aDecimal(cab.tasa_cambio_dop) ?? aDecimal(regla?.tasa_cambio_dop) ?? null;
}

export function calcularCompra(cab: CabeceraEntrada, lineas: LineaEntrada[], regla: ReglaProveedor | null = null): ResultadoCalculo {
  const avisos: Aviso[] = [];
  const bloqueo = (codigo: string, mensaje: string, linea?: number) => avisos.push({ tipo: 'bloqueo', codigo, mensaje, linea });
  const alerta = (codigo: string, mensaje: string, linea?: number) => avisos.push({ tipo: 'alerta', codigo, mensaje, linea });

  const moneda = (cab.moneda || 'DOP').toUpperCase();
  const tasa = tasaDe(cab, regla);
  if (!tasa) bloqueo('tasa_faltante', `La factura está en ${moneda}: indique la tasa de cambio a DOP.`);
  else if (tasa.lte(0)) bloqueo('tasa_invalida', 'La tasa de cambio debe ser mayor que cero.');
  const tasaEfectiva = tasa && tasa.gt(0) ? tasa : null;

  const tratamiento = cab.impuesto_tratamiento;
  if (tratamiento === 'pendiente') {
    bloqueo('impuesto_ambiguo', 'Confirme el tratamiento del impuesto: ¿los costos ya lo incluyen, no aplica, o debe agregarse como costo?');
  }
  const impuestoPct = aDecimal(cab.impuesto_pct);
  const f3 = cab.formula_precio === 3;
  // Fórmula 3: el impuesto de compra cobrado aparte se toma del importe de la factura (repartido por valor neto) o, si no hay importe, del porcentaje.
  const impuestoImporte = f3 && tratamiento === 'agregar' && cab.impuestos_factura_cent ? cab.impuestos_factura_cent : null;
  if (tratamiento === 'agregar' && !impuestoPct && !impuestoImporte)
    bloqueo('impuesto_pct_faltante', f3 ? 'Impuesto de compra cobrado aparte: indique el importe del impuesto en la factura o su porcentaje.' : 'Indique el porcentaje de impuesto a agregar.');

  if (lineas.length === 0) bloqueo('sin_lineas', 'La compra no tiene líneas de productos.');

  // 1) Neto por línea en moneda de origen (exacto)
  const netoLineaOrigen: (Dec | null)[] = lineas.map((l, i) => {
    const n = i + 1;
    const cant = l.cantidad_comprada;
    const unit = aDecimal(l.costo_unitario_origen);
    if (cant === null || cant === undefined || !Number.isInteger(cant) || cant <= 0) {
      bloqueo('cantidad_invalida', `Línea ${n}: falta la cantidad o no es un entero positivo.`, n);
      return null;
    }
    if (unit === null) {
      bloqueo('costo_faltante', `Línea ${n}: falta el costo unitario.`, n);
      return null;
    }
    if (unit.isNeg()) {
      bloqueo('costo_negativo', `Línea ${n}: el costo unitario no puede ser negativo.`, n);
      return null;
    }
    // El descuento de la línea manda; la regla del proveedor solo se aplica si la línea no trae descuento.
    const descLinea = aDecimal(l.descuento_pct);
    const desc = descLinea ?? aDecimal(regla?.descuento_pct) ?? new D(0);
    if (desc.lt(0) || desc.gt(100)) {
      bloqueo('descuento_invalido', `Línea ${n}: el descuento debe estar entre 0 y 100 %.`, n);
      return null;
    }
    const neto = unit.mul(cant).mul(new D(100).sub(desc)).div(100);
    // Detección de confusión entre importe unitario e importe total
    const importe = aDecimal(l.importe_linea_origen);
    if (importe !== null && neto.sub(importe).abs().gt(TOLERANCIA_LINEA)) {
      const bruto = unit.mul(cant);
      let detalle = '';
      if (cant > 1 && unit.sub(importe).abs().lte(TOLERANCIA_LINEA)) detalle = ' El costo unitario coincide con el importe de la línea: parece un total, no un unitario.';
      else if (bruto.sub(importe).abs().lte(TOLERANCIA_LINEA) && !desc.isZero()) detalle = ' El importe de la factura ya parece incluir el descuento o no tenerlo: revise para no aplicarlo dos veces.';
      bloqueo('importe_no_cuadra', `Línea ${n}: cantidad × costo unitario${desc.isZero() ? '' : ' − descuento'} = ${neto.toFixed(2)}, pero la factura indica ${importe.toFixed(2)}.${detalle}`, n);
    }
    return neto;
  });

  const lineasValidas = netoLineaOrigen.every((x) => x !== null);
  const cantidades = lineas.map((l) => (Number.isInteger(l.cantidad_comprada) && (l.cantidad_comprada as number) > 0 ? (l.cantidad_comprada as number) : 0));
  const unidades = cantidades.reduce((a, b) => a + b, 0);
  const mercanciaOrigen = netoLineaOrigen.reduce<Dec>((a, x) => a.add(x ?? 0), new D(0));

  // Subtotal de mercancía declarado vs. calculado
  if (cab.subtotal_mercancia_cent !== null && cab.subtotal_mercancia_cent !== undefined && lineasValidas) {
    const declarado = new D(cab.subtotal_mercancia_cent).div(100);
    const dif = mercanciaOrigen.sub(declarado);
    if (dif.abs().gt(TOLERANCIA_LINEA)) {
      alerta('subtotal_no_cuadra', `La suma de líneas (${mercanciaOrigen.toFixed(2)} ${moneda}) no coincide con el subtotal de mercancía de la factura (${declarado.toFixed(2)} ${moneda}). Diferencia: ${dif.toFixed(2)}.`);
    }
  }

  const resultados: LineaResultado[] = lineas.map((_, i) => ({
    indice: i + 1,
    costo_unitario_neto_cent: null,
    envio_linea_cent: null,
    envio_unitario_cent: null,
    empaque_unitario_cent: 0,
    otros_costos_unitarios_cent: null,
    impuesto_unitario_cent: 0,
    costo_unitario_total_cent: null,
    ajuste_redondeo_cent: 0,
    precio_sugerido_cent: null,
    traza: [],
  }));

  const pesosValor = netoLineaOrigen.map((x) => (x ?? new D(0)).mul(tasaEfectiva ?? 0));
  const pesosCantidad = cantidades.map((c) => new D(c));
  const metodo = cab.metodo_prorrateo;
  const pesos = metodo === 'valor' ? pesosValor : pesosCantidad;

  // 2) Descuento general (moneda de origen -> DOP), siempre repartido por valor neto.
  let descGeneralDop = 0;
  let repDesc: number[] = lineas.map(() => 0);
  if (cab.descuento_general_cent && tasaEfectiva && lineasValidas) {
    descGeneralDop = decimalACentavos(new D(cab.descuento_general_cent).div(100).mul(tasaEfectiva));
    try {
      repDesc = repartirCentavos(descGeneralDop, pesosValor);
    } catch (e) {
      bloqueo('reparto_descuento', `No se pudo repartir el descuento general: ${(e as Error).message}`);
    }
  }

  // 3) Envío
  const envioTotal = cab.envio_total_cent ?? 0;
  let repEnvio: number[] = lineas.map(() => 0);
  if (metodo === 'manual') {
    const faltan = lineas.filter((l) => l.envio_manual_cent === null || l.envio_manual_cent === undefined).length;
    repEnvio = lineas.map((l) => l.envio_manual_cent ?? 0);
    const suma = repEnvio.reduce((a, b) => a + b, 0);
    if (faltan > 0 && envioTotal !== 0) bloqueo('envio_manual_incompleto', `Reparto manual: faltan importes de envío en ${faltan} línea(s).`);
    if (suma !== envioTotal) bloqueo('envio_manual_no_cuadra', `Reparto manual: las líneas suman ${formatoRD(suma)} y el envío total es ${formatoRD(envioTotal)}.`);
  } else if (envioTotal !== 0 && (metodo === 'cantidad' ? unidades > 0 : !!tasaEfectiva && pesosValor.some((p) => p.gt(0)))) {
    // Por cantidad: peso = unidades. Por valor neto: peso = cantidad × costo neto unitario de cada línea.
    // Solo participan las líneas que tiene la compra; una línea incompleta (sin cantidad o costo) pesa cero
    // y no impide repartir entre las demás. repartirCentavos asigna el total exacto, ajustando los centavos.
    try {
      repEnvio = repartirCentavos(envioTotal, pesos);
    } catch (e) {
      bloqueo('reparto_envio', `No se pudo repartir el envío: ${(e as Error).message}`);
    }
  }

  // 4) Otros cargos: mismo método que el envío (manual -> por cantidad, documentado en la traza)
  const otrosTotal = cab.otros_cargos_cent ?? 0;
  let repOtros: number[] = lineas.map(() => 0);
  if (otrosTotal !== 0 && (metodo === 'valor' ? !!tasaEfectiva && pesosValor.some((p) => p.gt(0)) : unidades > 0)) {
    try {
      repOtros = repartirCentavos(otrosTotal, metodo === 'valor' ? pesosValor : pesosCantidad);
    } catch (e) {
      bloqueo('reparto_otros', `No se pudo repartir otros cargos: ${(e as Error).message}`);
    }
  }

  // Fórmula 3: reparto exacto del impuesto de compra cobrado aparte, por valor neto, una sola vez.
  let repImpuesto: number[] | null = null;
  if (impuestoImporte && tasaEfectiva && lineasValidas) {
    try {
      repImpuesto = repartirCentavos(decimalACentavos(new D(impuestoImporte).div(100).mul(tasaEfectiva)), pesosValor);
    } catch (e) {
      bloqueo('reparto_impuesto', `No se pudo repartir el impuesto de compra: ${(e as Error).message}`);
    }
  }

  // Fórmula de la factura: se usa si la factura tiene sus valores, o si el proveedor no tiene regla de precio.
  const reglaConPrecio = !!regla && (regla.modelo_precio === 'excel_local' || regla.modelo_precio === 'excel_importacion' || !!aDecimal(regla.multiplicador)?.gt(0));
  const porFactura = tienePrecioPorFactura(cab) || !reglaConPrecio;
  const tarjetaFact = aDecimal(cab.tarjeta_pct) ?? new D(0);
  const impuestoFact = aDecimal(cab.impuesto_venta_pct) ?? new D(0);
  if (porFactura) {
    if (tarjetaFact.lt(0) || tarjetaFact.gt(100)) bloqueo('tarjeta_invalida', 'El % de tarjeta de la factura debe estar entre 0 y 100.');
    if (impuestoFact.lt(0) || impuestoFact.gt(100)) bloqueo('impuesto_venta_invalido', 'El % de impuesto de la factura debe estar entre 0 y 100.');
    if ((cab.empaque_unitario_cent ?? 0) < 0) bloqueo('empaque_invalido', 'El empaque por unidad no puede ser negativo.');
  }
  const empaqueUnit = porFactura && cab.empaque_unitario_cent != null ? cab.empaque_unitario_cent : (regla?.empaque_unitario_cent ?? 0);
  const otrosUnitRegla = regla?.otros_unitarios_cent ?? 0;
  const multiplicador = aDecimal(regla?.multiplicador);
  const comision = aDecimal(regla?.comision_tarjeta_pct);
  if (comision && (comision.lt(0) || comision.gte(100))) bloqueo('comision_invalida', 'La comisión de tarjeta debe estar entre 0 y 100 %.');

  const modelo: ModeloPrecio = regla?.modelo_precio ?? 'multiplicador';
  const esExcel = modelo === 'excel_local' || modelo === 'excel_importacion';
  const multExcel = multiplicador && multiplicador.gt(0) ? multiplicador : new D(2);
  const itbisVenta: ItbisVenta = regla?.itbis_venta ?? 'pendiente';
  const itbisVentaPct = aDecimal(regla?.itbis_venta_pct) ?? new D(18);
  if (esExcel && !porFactura && itbisVenta === 'pendiente')
    alerta('itbis_venta_pendiente', 'El precio sugerido no incluye ITBIS: confirme en la regla del proveedor (Configuración) si se suma al precio de venta.');

  let impuestosAgregados = 0;

  lineas.forEach((l, i) => {
    const r = resultados[i];
    const neto = netoLineaOrigen[i];
    const cant = cantidades[i];
    if (!neto || !tasaEfectiva || cant <= 0) return;
    const unitOrigen = aDecimal(l.costo_unitario_origen)!;
    const descLinea = aDecimal(l.descuento_pct);
    const desc = descLinea ?? aDecimal(regla?.descuento_pct) ?? new D(0);

    // Neto unitario exacto en DOP, menos la parte unitaria del descuento general
    const netoUnitDop = neto.div(cant).mul(tasaEfectiva);
    const descGenUnit = new D(repDesc[i]).div(cant);
    const netoUnitCent = decimalACentavos(netoUnitDop.mul(100).sub(descGenUnit).div(100));
    r.costo_unitario_neto_cent = netoUnitCent;
    r.traza.push(
      `Costo de origen: ${unitOrigen.toString()} ${moneda}` +
        (desc.isZero() ? '' : ` − ${desc.toString()} % de descuento${descLinea ? ' (línea)' : ' (regla del proveedor)'}`) +
        (moneda === 'DOP' ? '' : ` × tasa ${tasaEfectiva.toString()}`) +
        (repDesc[i] ? ` − descuento general ${formatoRD(repDesc[i])}/${cant}` : '') +
        ` = ${formatoRD(netoUnitCent)} por unidad de compra`,
    );

    // Envío
    const envLinea = repEnvio[i] ?? 0;
    r.envio_linea_cent = envLinea;
    const envUnit = Math.round(envLinea / cant);
    r.envio_unitario_cent = envUnit;
    const ajusteEnv = envLinea - envUnit * cant;
    r.traza.push(
      `Envío (${metodo === 'cantidad' ? 'por cantidad' : metodo === 'valor' ? 'por valor neto' : 'manual'}): ${formatoRD(envLinea)} a la línea ÷ ${cant} = ${formatoRD(envUnit)} por unidad` +
        (ajusteEnv ? ` (ajuste de redondeo de ${ajusteEnv} centavo(s) en la línea)` : ''),
    );

    // Otros cargos repartidos + otros unitarios de la regla
    const otrosLinea = repOtros[i] ?? 0;
    const otrosUnitRep = Math.round(otrosLinea / cant);
    const ajusteOtros = otrosLinea - otrosUnitRep * cant;
    r.otros_costos_unitarios_cent = otrosUnitRep + otrosUnitRegla;
    if (otrosLinea || otrosUnitRegla) r.traza.push(`Otros costos: ${formatoRD(otrosUnitRep)} repartidos + ${formatoRD(otrosUnitRegla)} de la regla del proveedor`);

    r.empaque_unitario_cent = empaqueUnit;
    if (empaqueUnit) r.traza.push(`Empaque${porFactura && cab.empaque_unitario_cent != null ? ' (de esta factura)' : ' (regla del proveedor)'}: ${formatoRD(empaqueUnit)} por unidad${cab.empaque_separado ? ', solo para el precio de venta (no es costo del producto)' : ''}`);

    // Impuesto: solo se agrega si se indica expresamente
    let impUnit = 0;
    let impLinea: number | null = null;
    if (repImpuesto) {
      impLinea = repImpuesto[i];
      impUnit = Math.round(impLinea / cant);
      const aj = impLinea - impUnit * cant;
      r.traza.push(`Impuesto de compra cobrado aparte: ${formatoRD(impLinea)} a la línea (repartido por valor neto) ÷ ${cant} = ${formatoRD(impUnit)} por unidad` + (aj ? ` (ajuste de redondeo de ${aj} centavo(s))` : ''));
    } else if (tratamiento === 'agregar' && impuestoPct) {
      impUnit = decimalACentavos(new D(netoUnitCent).mul(impuestoPct).div(100).div(100));
      r.traza.push(`Impuesto no incluido: ${impuestoPct.toString()} % sobre el neto = ${formatoRD(impUnit)}`);
    } else if (tratamiento === 'incluido') {
      r.traza.push(f3 ? 'Impuesto de compra ya incluido en el precio facturado: no se suma otra vez.' : 'Impuesto ya incluido en el costo: no se agrega nada.');
    } else if (tratamiento === 'no_aplica') {
      r.traza.push('Impuesto: no aplica.');
    }
    r.impuesto_unitario_cent = impUnit;
    impuestosAgregados += impLinea ?? impUnit * cant;

    r.ajuste_redondeo_cent = ajusteEnv + ajusteOtros;
    // Regla nueva (compras creadas desde el cambio): el empaque no forma parte del costo, solo del precio sugerido.
    // Compras anteriores conservan su criterio: empaque dentro del costo.
    // Fórmula 2 (compras nuevas): el costo del producto es solo el costo neto de compra (más el impuesto de compra si se agrega);
    // envío, otros cargos y empaque se guardan aparte y no aumentan el costo del inventario.
    const f2 = cab.formula_precio === 2 || f3;
    const empaqueEnCosto = cab.empaque_separado || f2 ? 0 : empaqueUnit;
    const total = f2 ? netoUnitCent + impUnit : netoUnitCent + envUnit + r.otros_costos_unitarios_cent + empaqueEnCosto + impUnit;
    r.costo_unitario_total_cent = total;
    if (f2) r.traza.push(`Costo unitario del producto = ${formatoRD(total)} (solo costo neto${impUnit ? ' + impuesto de compra' : ''}; envío y empaque aparte)`);
    else r.traza.push(cab.empaque_separado ? `Costo unitario del producto = ${formatoRD(total)} (sin empaque)` : `Costo total unitario = ${formatoRD(total)}${empaqueEnCosto ? ' (incluye empaque: compra anterior al cambio, conserva su criterio)' : ''}`);

    // Precio sugerido. Nunca sustituye al precio aprobado ni se redondea solo.
    if (porFactura) {
      const p = precioSugeridoFactura({ neto_cent: netoUnitCent, envio_unitario_cent: envUnit, tarjeta_pct: tarjetaFact, impuesto_pct: impuestoFact, empaque_cent: empaqueUnit, formula: f3 ? 3 : f2 ? 2 : 1, impuesto_compra_cent: impUnit });
      r.precio_sugerido_cent = p.cent;
      r.desglose_precio = p.desglose;
      r.traza.push(...p.traza);
    } else if (esExcel) {
      const costoFactura = decimalACentavos(unitOrigen.mul(tasaEfectiva));
      const p = precioSugeridoExcel({
        modelo: modelo as 'excel_local' | 'excel_importacion',
        base: regla?.base_precio ?? (modelo === 'excel_local' ? 'costo_factura' : 'costo_total'),
        multiplicador: multExcel,
        regalo_cent: regla?.regalo_precio_cent ?? 0,
        itbis: itbisVenta,
        itbis_pct: itbisVentaPct,
        tarjeta_pct: comision,
        costo_factura_cent: costoFactura,
        costo_neto_cent: netoUnitCent,
        costo_total_cent: total,
        envio_unitario_cent: envUnit,
      });
      const redondeado = redondeoComercial(p.cent, regla?.redondeo ?? 'ninguno');
      r.precio_sugerido_cent = redondeado;
      r.traza.push(...p.traza);
      if (redondeado !== p.cent) r.traza.push(`Redondeo comercial: ${formatoRD(redondeado)}`);
    } else if (multiplicador && multiplicador.gt(0)) {
      let base = new D(total).mul(multiplicador);
      if (comision && comision.gt(0) && comision.lt(100)) base = base.div(new D(1).sub(comision.div(100)));
      const bruto = base.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();
      const redondeado = redondeoComercial(bruto, regla?.redondeo ?? 'ninguno');
      r.precio_sugerido_cent = redondeado;
      r.traza.push(
        `Precio sugerido: costo total × ${multiplicador.toString()}` +
          (comision && comision.gt(0) ? ` ÷ (1 − ${comision.toString()} % comisión de tarjeta)` : '') +
          ` = ${formatoRD(bruto)}` +
          (redondeado !== bruto ? ` → redondeo comercial ${formatoRD(redondeado)}` : ''),
      );
    }
  });

  // Verificación contra el total pagado.
  // El total calculado reconstruye lo pagado: mercancía neta + impuestos agregados + envío + otros cargos.
  const mercanciaDop = tasaEfectiva ? decimalACentavos(mercanciaOrigen.mul(tasaEfectiva)) : 0;
  const envioRepartido = repEnvio.reduce((a, b) => a + b, 0);
  const otrosRepartidos = repOtros.reduce((a, b) => a + b, 0);
  if (lineasValidas && metodo !== 'manual' && envioRepartido !== envioTotal) {
    bloqueo('envio_no_cuadra', `El envío repartido (${formatoRD(envioRepartido)}) no coincide con el envío total (${formatoRD(envioTotal)}).`);
  }
  const totalReconstruido = mercanciaDop - descGeneralDop + impuestosAgregados + envioTotal + otrosTotal;
  let totalPagadoDop: number | null = null;
  let diferencia: number | null = null;
  if (cab.total_pagado_cent !== null && cab.total_pagado_cent !== undefined && tasaEfectiva) {
    totalPagadoDop = decimalACentavos(new D(cab.total_pagado_cent).div(100).mul(tasaEfectiva));
    diferencia = totalPagadoDop - totalReconstruido;
    const tolerancia = Math.max(1, lineas.length); // un centavo por línea por redondeos
    if (Math.abs(diferencia) > tolerancia) {
      bloqueo(
        'total_no_cuadra',
        `El total calculado (${formatoRD(totalReconstruido)}) no coincide con el total pagado (${formatoRD(totalPagadoDop)}). Diferencia: ${formatoRD(diferencia)}. Revise líneas, envío, impuestos y descuentos, o acepte la diferencia explícitamente.`,
      );
    }
  } else {
    alerta('total_ausente', 'No se indicó el total pagado: no se puede verificar la suma de las líneas.');
  }

  // Aviso informativo si la factura declara impuestos y se marcó "agregar": comparar
  if (tratamiento === 'agregar' && cab.impuestos_factura_cent && tasaEfectiva && !repImpuesto) {
    const declaradoDop = decimalACentavos(new D(cab.impuestos_factura_cent).div(100).mul(tasaEfectiva));
    if (Math.abs(declaradoDop - impuestosAgregados) > lineas.length) {
      alerta('impuesto_no_cuadra', `Impuestos calculados ${formatoRD(impuestosAgregados)} vs. impuestos de la factura ${formatoRD(declaradoDop)}.`);
    }
  }
  if (tratamiento === 'incluido' && cab.impuestos_factura_cent) {
    alerta('impuesto_informativo', 'La factura muestra impuestos, marcados como ya incluidos en los costos: no se suman de nuevo.');
  }

  return {
    lineas: resultados,
    totales: {
      unidades,
      mercancia_neta_origen: mercanciaOrigen.toFixed(2),
      mercancia_neta_dop_cent: mercanciaDop,
      descuento_general_dop_cent: descGeneralDop,
      envio_repartido_cent: envioRepartido,
      otros_repartidos_cent: otrosRepartidos,
      impuestos_agregados_cent: impuestosAgregados,
      total_calculado_dop_cent: totalReconstruido,
      total_pagado_dop_cent: totalPagadoDop,
      diferencia_total_cent: diferencia,
    },
    avisos,
    metodo_prorrateo: metodo,
    impuesto_tratamiento: tratamiento,
    regla_aplicada: regla,
  };
}
