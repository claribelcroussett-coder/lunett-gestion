# Continuidad del proyecto Lunett Gestión

Guía para retomar el trabajo: quién decide, qué reglas no se pueden romper, cómo está construido y qué queda pendiente. La instalación está en `README.md` y la publicación en `DESPLIEGUE.md`.

Última actualización: 12/12/2026.

## Reglas de la propietaria que no se pueden romper

1. **No modificar registros existentes sin pedido expreso.** Compras, líneas, productos, costos, precios, cantidades e inventario quedan como se guardaron. No hay correcciones, recálculos ni migraciones de datos sobre lo existente. Las migraciones solo agregan columnas o tablas.
2. **Consultar no guarda.** Abrir una compra calcula en memoria. Un borrador solo guarda su cálculo cuando la propietaria edita, toca «Guardar este cálculo», «Guardar y recalcular» o «Usar la fórmula vigente en este borrador», o confirma.
3. **Las compras confirmadas quedan congeladas.**
4. **Reimportar el Excel no modifica nada existente**: solo agrega compras nuevas y muestra diferencias como avisos.
5. **Nada automático**: no se asignan códigos, no se aprueban precios, no se confirman compras y no se activan sincronizaciones externas solas. El precio sugerido nunca sustituye al precio final aprobado.
6. **Sin redondeo comercial** en el precio sugerido; solo al centavo.
7. **Recalcular no usa la API** de lectura de facturas. Solo «Leer de nuevo» la usa.
8. **Fechas siempre día/mes/año.**
9. Antes de cambiar algo que afecte datos existentes, identificar los registros afectados y preguntar.

## Fórmula de costo y precio sugerido

Cada compra guarda su versión en `compras.formula_precio` y la conserva.

**Versión 3 (vigente, compras nuevas):**

- Costo unitario = costo neto de compra + impuesto de compra del proveedor que no esté ya incluido.
- Base = costo unitario × 2.
- Sugerido = base + envío por unidad + empaque por unidad + base × % tarjeta + base × % impuesto para precio sugerido.

| Concepto | ¿Costo del producto / inventario? | ¿Total pagado y cuadre? | ¿Precio sugerido? |
|---|---|---|---|
| Costo neto de compra | Sí | Sí | Sí (base) |
| Impuesto de compra del proveedor, incluido en el precio | Ya está en el neto: no se suma otra vez | Sí (dentro del neto) | Sí (base) |
| Impuesto de compra cobrado aparte | Sí: el importe se reparte por valor neto, al centavo, una vez | Sí | Sí (base) |
| Envío | No (se guarda aparte por línea) | Sí | Sí, se suma por unidad |
| Empaque por unidad | No | No | Sí, se suma por unidad |
| % tarjeta | No | No | Sí, sobre la base |
| % impuesto para precio sugerido | No | No | Sí, sobre la base |
| Otros cargos | No | Sí | No |

**Otros cargos** (`compras.otros_cargos_cent`): importe en pesos repartido con el método del envío. En las compras anteriores se sumaba al costo. En las versiones 2 y 3 no tiene una función definida: solo cuenta en el cuadre. En las compras nuevas el campo se oculta mientras vale cero; un valor guardado se conserva y se muestra. **Pendiente de que la propietaria defina su tratamiento.**

**Versiones anteriores** (no se convierten solas):

- Vacía: costo = neto + envío + otros (+ empaque cuando así se registró) + impuesto agregado; base = (neto + envío) × 2; sugerido = base + % tarjeta + % impuesto + empaque.
- 2 (solo el 11/12/2026): costo = neto + impuesto agregado; base = neto × 2; sugerido = base + envío + empaque + porcentajes.

Un borrador se pasa a la versión 3 solo con el botón «Usar la fórmula vigente en este borrador» (`POST /api/compras/:id/formula-vigente`), que conserva los precios finales.

Código: `src/server/dominio/costos.ts` (`calcularCompra`, `precioSugeridoFactura`) y `src/server/servicios/compras.ts` (`recalcular`, `usarFormulaVigente`). Las pruebas están en `tests/factura-precio.test.ts` y `tests/dominio.test.ts`.

## Inventario

- Libro de movimientos `movimientos_inventario` con clave única por movimiento (inicial, entrada por compra, anulación, ajuste). Reintentar nunca duplica.
- Confirmar una compra suma sus líneas con código. Anular registra la resta.
- Las compras históricas del Excel y las confirmadas antes de la función de inventario no suman.
- Inventario inicial (`inventario_cortes`): a mano o con el archivo de Invoice Manager, con vista previa, revisión y conciliación de compras ya incluidas.
- Las ventas todavía no se descuentan de las existencias.
- Exportación a Excel: `src/server/servicios/exportarInventario.ts`. Solo lee.

## Datos y despliegue

- Producción en Railway, con el disco montado en `/data` (base SQLite y documentos). Los respaldos copian ese disco.
- Repositorio privado `claribelcroussett-coder/lunett-gestion`, rama `main`. Railway publica cada cambio subido a `main`.
- Secretos solo en las variables de Railway o en el disco. Nunca en el repositorio, los registros o el chat.
- No hay acceso a la base de producción desde el entorno de desarrollo. Las pruebas se hacen con copias locales de los datos importados del Excel.

## Pendientes y decisiones abiertas

- Tratamiento de **Otros cargos** en la fórmula vigente.
- Descontar ventas de las existencias.
- Lectura automática de facturas: requiere `ANTHROPIC_API_KEY` en Railway.
- WhatAlo: requiere `WHATALO_API_KEY` y el patrón de URL de los productos.
- OneDrive y Google Drive: registrar las aplicaciones con la dirección pública.
- Invoice Manager: plantilla oficial de productos (no tiene API pública).
- Fechas ambiguas o fuera de orden en el Excel, pendientes de revisión por la propietaria.

## Cómo verificar un cambio

```
npm test            # pruebas automáticas
npx tsc --noEmit    # tipos
npm run build       # interfaz
```

Después, probar en un celular simulado con una copia de los datos y comparar la base antes y después, para confirmar que solo cambió lo pedido.
