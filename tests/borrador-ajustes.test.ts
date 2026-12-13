import { describe, it, expect } from 'vitest';
import { crearEntorno } from './ayuda.js';

type Entorno = Awaited<ReturnType<typeof crearEntorno>>;

/**
 * Borrador creado con la fórmula anterior (formula_precio y empaque_separado vacíos), como el de Medcrystal
 * de las capturas: envío RD$390 por cantidad, empaque RD$130, tarjeta 7 %, impuesto para precio 18 %.
 * Datos ficticios salvo los importes del ejemplo.
 */
function borradorAnterior(e: Entorno, lineas: { desc: string; cant: number | null; costo: string | null }[]) {
  const db = e.ctx.db;
  const id = Number(
    db
      .prepare(
        `INSERT INTO compras (proveedor, moneda, origen, estado_compra, impuesto_tratamiento, envio_total_cent, metodo_prorrateo, empaque_unitario_cent, tarjeta_pct, impuesto_venta_pct)
         VALUES ('Medcrystal','DOP','factura','en_revision','incluido',39000,'cantidad',13000,'7','18')`,
      )
      .run().lastInsertRowid,
  );
  lineas.forEach((l, i) =>
    db.prepare('INSERT INTO lineas_compra (id_compra, orden, descripcion_original, cantidad_comprada, costo_unitario_origen) VALUES (?,?,?,?,?)').run(id, i, l.desc, l.cant, l.costo),
  );
  return id;
}

const LINEAS = [
  { desc: 'Topo rosa esmaltado', cant: 3, costo: '600' },
  { desc: 'Topo larimar', cant: 2, costo: '650' },
  { desc: 'Aretes', cant: 5, costo: '350' },
];

describe('Borrador con fórmula anterior → fórmula vigente', () => {
  it('reproduce las capturas: antes 730 (empaque en el costo); con la vigente costo 600 y sugerido 1,630 + envío', async () => {
    const e = await crearEntorno({});
    const id = borradorAnterior(e, LINEAS);
    const antes = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(antes.compra.formula_precio).toBeNull();
    expect(antes.lineas[0].costo_unitario_total_cent).toBe(60000 + 3900 + 13000); // anterior: neto + envío + empaque

    const r = await e.pedir('POST', `/api/compras/${id}/formula-vigente`);
    expect(r.status).toBe(200);
    const d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    // 10 unidades: RD$390 / 10 = RD$39 por unidad, exacto.
    expect(d.lineas.map((l: any) => l.envio_unitario_cent)).toEqual([3900, 3900, 3900]);
    expect(d.calculo.totales.envio_repartido_cent).toBe(39000);
    const l0 = d.lineas[0];
    expect(l0.costo_unitario_total_cent).toBe(60000); // costo = RD$600, sin envío ni empaque
    // Ejemplo de la propietaria: base 1,200 + tarjeta 84 + impuesto 216 + empaque 130 = 1,630, más el envío unitario.
    expect(l0.desglose_precio).toMatchObject({ costo_cent: 60000, base_cent: 120000, tarjeta_cent: 8400, impuesto_cent: 21600, empaque_cent: 13000 });
    expect(l0.precio_sugerido_cent).toBe(163000 + 3900);
    // La tabla y el desglose muestran lo mismo, y las partes del desglose suman exactamente el sugerido.
    for (const l of d.lineas) {
      const dg = l.desglose_precio;
      expect(dg.sugerido_cent).toBe(l.precio_sugerido_cent);
      expect(dg.envio_unitario_cent).toBe(l.envio_unitario_cent);
      expect(dg.costo_cent).toBe(l.costo_unitario_total_cent);
      expect(dg.base_cent + dg.envio_unitario_cent + dg.empaque_cent + dg.tarjeta_cent + dg.impuesto_cent).toBe(dg.sugerido_cent);
    }
  });

  it('el envío se reparte entre las cantidades que tiene el borrador: líneas quitadas no cuentan; una línea incompleta no anula el reparto', async () => {
    const e = await crearEntorno({});
    // Joyeros quitados del borrador: no están. Una línea sin cantidad (incompleta) no recibe envío ni impide repartir.
    const id = borradorAnterior(e, [...LINEAS, { desc: 'Línea incompleta', cant: null, costo: '100' }]);
    await e.pedir('POST', `/api/compras/${id}/formula-vigente`);
    const d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.lineas.slice(0, 3).map((l: any) => l.envio_unitario_cent)).toEqual([3900, 3900, 3900]);
    expect(d.calculo.avisos.some((a: any) => a.codigo === 'cantidad_invalida')).toBe(true); // sigue bloqueando la confirmación

    // Con 29 unidades el reparto no es exacto por unidad: la suma por líneas sigue dando RD$390 exactos.
    const id2 = borradorAnterior(e, [{ desc: 'A', cant: 7, costo: '600' }, { desc: 'B', cant: 11, costo: '350' }, { desc: 'C', cant: 11, costo: '450' }]);
    await e.pedir('POST', `/api/compras/${id2}/formula-vigente`);
    const d2 = (await e.pedir('GET', `/api/compras/${id2}`)).json;
    expect(d2.lineas.reduce((a: number, l: any) => a + l.envio_linea_cent, 0)).toBe(39000);
  });

  it('cambiar la fórmula de este borrador no toca otras compras ni históricas', async () => {
    const e = await crearEntorno({});
    const db = e.ctx.db;
    const otro = borradorAnterior(e, LINEAS);
    const hist = Number(db.prepare(`INSERT INTO compras (proveedor, moneda, origen, estado_compra) VALUES ('ROEL','DOP','excel','referencia_historica')`).run().lastInsertRowid);
    db.prepare('INSERT INTO lineas_compra (id_compra, orden, codigo_producto, cantidad_comprada, costo_unitario_total_cent, precio_venta_final_cent, precio_estado) VALUES (?,0,?,?,?,?,?)').run(hist, 'R1', 4, 50000, 99000, 'aprobado');
    const foto = () => JSON.stringify([db.prepare('SELECT * FROM compras WHERE id_compra IN (?,?)').all(otro, hist), db.prepare('SELECT * FROM lineas_compra WHERE id_compra IN (?,?)').all(otro, hist)]);
    const antes = foto();
    const id = borradorAnterior(e, LINEAS);
    await e.pedir('POST', `/api/compras/${id}/formula-vigente`);
    expect(foto()).toBe(antes);
  });
});

describe('Ajustes de precio guardados antes de confirmar', () => {
  it('sugerido y precio final editables sin código; se conservan al recalcular, al reabrir y al pasar a la fórmula vigente', async () => {
    const e = await crearEntorno({});
    const id = borradorAnterior(e, LINEAS);
    const d0 = (await e.pedir('GET', `/api/compras/${id}`)).json;
    const [a, b] = d0.lineas.map((l: any) => l.id_linea_compra);
    expect(d0.lineas[0].codigo_producto).toBeNull(); // sin código

    const r = await e.pedir('POST', `/api/compras/${id}/ajustes-precio`, {
      ajustes: [
        { id_linea_compra: a, precio_sugerido_ajustado_cent: 165000, precio_final_propuesto_cent: 165000 },
        { id_linea_compra: b, precio_final_propuesto_cent: 179500 },
      ],
    });
    expect(r.status).toBe(200);
    // Recalcular, pasar a la vigente y reabrir: los ajustes siguen.
    await e.pedir('POST', `/api/compras/${id}/recalcular`);
    await e.pedir('POST', `/api/compras/${id}/formula-vigente`);
    const d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.lineas[0].precio_sugerido_ajustado_cent).toBe(165000);
    expect(d.lineas[0].precio_sugerido_cent).toBe(163000 + 3900); // el calculado se conserva aparte
    expect(d.lineas[0].precio_final_propuesto_cent).toBe(165000);
    expect(d.lineas[0].precio_estado).toBe('pendiente'); // guardar no aprueba
    expect(d.lineas[0].precio_venta_final_cent).toBeNull();
    expect(d.lineas[1].precio_final_propuesto_cent).toBe(179500);

    // Aprobar después: el propuesto deja de estar pendiente; el precio queda aprobado, aún sin código.
    const ap = await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: a, precio_venta_final_cent: 165000 }] });
    expect(ap.status).toBe(200);
    const d2 = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d2.lineas[0]).toMatchObject({ precio_venta_final_cent: 165000, precio_estado: 'aprobado', precio_final_propuesto_cent: null, codigo_producto: null });
  });

  it('un precio aprobado no cambia al guardar otro propuesto; el sugerido no se ajusta tras confirmar', async () => {
    const e = await crearEntorno({});
    const c = await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', moneda: 'DOP', impuesto_tratamiento: 'incluido' });
    const id = c.json.id_compra;
    const l = (await e.pedir('PUT', `/api/compras/${id}/lineas`, { lineas: [{ codigo_producto: 'M1', descripcion_original: 'Aretes', cantidad_comprada: 1, costo_unitario_origen: '600', campos_inciertos: [] }] })).json.lineas[0];
    await e.pedir('POST', `/api/compras/${id}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: 150000 }] });
    await e.pedir('POST', `/api/compras/${id}/ajustes-precio`, { ajustes: [{ id_linea_compra: l.id_linea_compra, precio_final_propuesto_cent: 160000 }] });
    const d = (await e.pedir('GET', `/api/compras/${id}`)).json;
    expect(d.lineas[0]).toMatchObject({ precio_venta_final_cent: 150000, precio_estado: 'aprobado', precio_final_propuesto_cent: 160000 });

    await e.pedir('POST', `/api/compras/${id}/confirmar`, { aceptarDiferencia: true, aceptarDuplicado: true });
    const r = await e.pedir('POST', `/api/compras/${id}/ajustes-precio`, { ajustes: [{ id_linea_compra: l.id_linea_compra, precio_sugerido_ajustado_cent: 170000 }] });
    expect(r.status).toBe(409);
  });
});
