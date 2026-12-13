# 2. Reglas de negocio confirmadas

Estas reglas las fijó la propietaria. Antes de cambiar cualquiera, hay que preguntarle.

## 2.1 Reglas generales (pedido original)

1. El Excel es la fuente oficial del **precio final**. Invoice Manager es la fuente de las **existencias** y las **ventas**.
2. Si un código tiene varias compras, manda el precio final aprobado de la **compra confirmada más reciente**. Esa compra se elige por **fecha y secuencia**, no por la posición de la fila. Si falta la fecha o hay un empate ambiguo, el precio queda **pendiente de revisión**.
3. Las cantidades compradas históricas del Excel **no** son inventario disponible.
4. Un código Lunett identifica un producto. Las reposiciones agregan compras a su historial. El código Lunett y el código del proveedor son campos distintos.
5. Se conservan los productos y las URL existentes de WhatAlo. No se crea otra tienda.
6. Reintentar una operación no puede duplicar productos, compras ni movimientos.
7. Se respetan las unidades de la factura: un par de aretes es **una** unidad de compra.
8. No se agregan impuestos ya incluidos ni se aplican descuentos dos veces. Si el tratamiento del impuesto es ambiguo, se pide confirmación.
9. No hay un margen universal. El precio sugerido **nunca** sustituye en silencio al precio final aprobado.
10. Las fechas se leen y se muestran siempre como **día/mes/año**.
11. Los números **PURnn** del Excel son los números de factura que genera Invoice Manager. Una compra con PUR ya está registrada en Invoice Manager.

## 2.2 Fórmula vigente de costo y precio sugerido

Es la **versión 3** del código (`compras.formula_precio = 3`). Se aplica a toda compra creada desde el commit `d0c9e43` y a los borradores en los que la propietaria toque «Usar la fórmula vigente en este borrador».

```
Costo unitario = costo neto de compra + impuesto unitario del proveedor que no esté ya incluido
Base           = costo unitario × 2
Sugerido       = base + envío unitario + empaque unitario + (base × % tarjeta) + (base × % impuesto para precio sugerido)
```

- **Costo neto de compra** = costo unitario facturado − descuento de la línea (o, si la línea no trae descuento, el de la regla del proveedor) − la parte del descuento general, convertido a pesos con la tasa de cambio.
- El **impuesto de compra del proveedor** tiene tres opciones en la cabecera de la compra:
  - «Incluido en el precio facturado»: ya está dentro del neto y no se suma otra vez.
  - «Cobrado aparte: sumar al costo»: el importe de la factura se reparte entre las líneas por valor neto, al centavo y una sola vez. Si no hay importe, se usa el %.
  - «No aplica».
- **Envío**, **empaque**, **% tarjeta** y **% impuesto para precio sugerido** se escriben en cada factura y admiten cero.
  - **Reparto del envío (regla de la propietaria del 13/12/2026): por valor neto de compra** de las líneas que tiene la compra, es decir, cantidad × costo neto unitario. Es el método predeterminado de las compras nuevas. Se puede elegir otro (por cantidad o a mano) en cada factura.
  - Si se quita una línea, el envío total se conserva completo y se redistribuye entre las restantes al «Guardar y recalcular». La línea quitada no participa.
  - La suma por líneas es **exactamente** el envío total: los centavos sobrantes se asignan a las líneas con mayor resto. El envío por unidad es el de la línea ÷ cantidad, redondeado al centavo. La diferencia de redondeo queda anotada en la traza de la línea.
  - El envío **no** entra al costo del inventario ni a la base (no se multiplica por dos): se suma una vez al sugerido.
- El **% impuesto para precio sugerido** solo sirve para el precio. No cambia el costo, el inventario ni lo pagado al proveedor.
- No hay redondeo comercial: el sugerido se calcula al centavo. La propietaria lo ajusta y lo **aprueba** como precio final.
- El cálculo funciona aunque el código Lunett esté pendiente, para poder comparar antes de asignarlo.

### Relación con la formulación de la propietaria del 12/12/2026

En su resumen, la propietaria escribió «base = costo neto unitario × 2». Coincide con la versión 3 cuando el impuesto de compra está **incluido** en el precio facturado o **no aplica**, que son los casos habituales.

Cuando el impuesto de compra se cobra **aparte**, la versión 3 lo suma al costo, y por tanto a la base. Así lo pidió la propietaria en su instrucción anterior: «Costo unitario = costo neto de compra + impuesto unitario del proveedor que no esté ya incluido. Base = costo unitario × 2».

**Si una IA o un desarrollador ve una contradicción, debe preguntar antes de cambiar el código.** El código actual sigue la instrucción detallada.

### Qué entra en cada total (versión 3)

| Concepto | Costo del producto / inventario | Total pagado y cuadre de la factura | Precio sugerido |
|---|---|---|---|
| Costo neto de compra | Sí | Sí | Sí (base) |
| Impuesto de compra incluido en el precio | Ya está en el neto | Ya está en el neto | Sí (base) |
| Impuesto de compra cobrado aparte | Sí, repartido una vez | Sí | Sí (base) |
| Envío | **No** (se guarda aparte en la línea) | Sí | Sí, se suma por unidad |
| Empaque | **No** | **No** | Sí, se suma por unidad |
| % tarjeta | No | No | Sí, sobre la base |
| % impuesto para precio sugerido | No | No | Sí, sobre la base |
| Otros cargos | No | Sí | No |

- El **empaque** es una referencia para fijar precios. No crea ningún gasto. La propietaria registrará el gasto real aparte, en «Gastos operacionales», una pantalla que **todavía no existe**.
- **Otros cargos** es un importe en pesos que se reparte como el envío. En la versión 3 solo cuenta en el cuadre del total pagado. Como no tiene una función definida, en las compras nuevas el campo está oculto mientras vale cero; un valor guardado se conserva y se muestra. Su tratamiento está **pendiente de que la propietaria lo defina**: no hay que asignarle uno sin preguntar.

### Ejemplo ficticio (versión 3)

Factura en pesos con dos líneas: A, 3 unidades a RD$100, y B, 1 unidad a RD$200. Datos de la factura:

- Impuesto de compra cobrado aparte: RD$90.
- Envío: RD$40, repartido por cantidad.
- Empaque: RD$20 por unidad.
- Tarjeta: 5 %. Impuesto para precio: 18 %.

| | A | B |
|---|---|---|
| Neto | 100.00 | 200.00 |
| Impuesto de compra (90 repartido por valor: 54 y 36) | 18.00 | 36.00 |
| **Costo unitario** | **118.00** | **236.00** |
| Base (× 2) | 236.00 | 472.00 |
| + Envío (40 ÷ 4 unidades) | 10.00 | 10.00 |
| + Empaque | 20.00 | 20.00 |
| + Tarjeta 5 % de la base | 11.80 | 23.60 |
| + Impuesto para precio 18 % de la base | 42.48 | 84.96 |
| **Sugerido** | **320.28** | **610.56** |

Total pagado al proveedor: 300 + 200 + 90 + 40 = **RD$630.00**. El empaque y los porcentajes no cuentan. La columna A está comprobada en `tests/factura-precio.test.ts`. La columna B sale de aplicar la misma fórmula.

Con el impuesto de compra **incluido**, el costo de A sería 100.00, la base 200.00 y el sugerido 200 + 10 + 20 + 10 + 36 = **RD$276.00**.

### Ajustes de precio de la propietaria (desde el 13/12/2026)

- **Sugerido ajustado:** antes de confirmar puede escribir su propio sugerido en la tabla. Se guarda en `precio_sugerido_ajustado_cent`, recalcular nunca lo sobrescribe y el calculado sigue visible aparte («Ajustado. Calculado: …», botón «usar calculado»).
- **Precio final propuesto:** el precio final escrito se guarda con «Guardar» **sin aprobarlo** (`precio_final_propuesto_cent`). El aprobado (`precio_venta_final_cent`) solo cambia con «Aprobar precios finales», que además borra el propuesto.
- Ninguno de los dos exige código Lunett ni cambia costos, cantidades o inventario.
- **Reparto del envío:** por cantidad, entre las líneas con cantidad válida; por valor neto, entre las líneas con cantidad y costo. Una línea incompleta no impide repartir entre las demás; al completarla, se redistribuye. Antes, una sola línea incompleta dejaba el envío en RD$0.00 en todas. Las líneas quitadas del borrador no cuentan.
- **Fórmula 3:** el sugerido es la suma exacta de las partes del desglose ya redondeadas al centavo. Así la tabla y el desglose muestran lo mismo.

## 2.3 Asignación de códigos Lunett

- La propietaria **reutiliza** un código cuando coinciden **proveedor, categoría, costo y precio de venta**, aunque el diseño sea distinto.
- El buscador de cada línea muestra:
  - código, descripción, proveedor, categoría, costo y precio;
  - qué criterios coinciden, y marca «reutilizable» solo cuando coinciden los cuatro.
- El costo coincide si es igual, al centavo, el costo neto **o** el costo total por unidad. El precio que se compara es el precio vigente del código.
- Si falta el precio de venta de la línea, ningún código se declara reutilizable y la línea puede quedar **pendiente** con su motivo.
- Se muestra la **secuencia de códigos del proveedor** y el siguiente libre, por ejemplo «Siguiente libre: M87». El código solo se asigna cuando la propietaria lo elige. Una misma compra no propone dos veces el mismo código nuevo.
- Muchas categorías no están guardadas, porque el Excel no tiene esa columna. El buscador las deduce de la primera palabra de la descripción («Aretes…» → Arete), las marca como «(deducida)» y **no** las guarda en la ficha.
- Reutilizar un código no modifica la ficha del producto. Un código nuevo crea su ficha al confirmar la compra.

## 2.4 Datos existentes: qué no se toca

Instrucción de la propietaria (11/12/2026): *conservar intacto el histórico y lo registrado: compras, productos, costos, precios, cantidades e inventario. No ejecutar ajustes, recálculos ni migraciones sobre registros existentes.*

Cómo lo garantiza el código:

- **Cada compra guarda su versión de fórmula** (`formula_precio`) y la conserva. Las migraciones solo agregan columnas vacías (NULL), que se leen como «versión anterior».
- **Consultar no guarda.** `GET /api/compras/:id` recalcula en memoria. Un borrador solo guarda un cálculo cuando la propietaria:
  - edita la compra;
  - toca «Guardar y recalcular», «Guardar este cálculo» o «Usar la fórmula vigente en este borrador»;
  - o la confirma.

  Si el cálculo en memoria difiere del guardado, se avisa con «Cálculo sin guardar».
- **Las compras confirmadas y las importadas como referencia histórica no se recalculan nunca.** La función `recalcular` no guarda nada si la compra no es un borrador.
- **Reimportar el Excel no modifica registros existentes**: solo agrega compras nuevas. Las diferencias aparecen como avisos «No se cambió».
- **Los precios finales aprobados no se tocan** al recalcular.
- Las compras históricas del Excel y las confirmadas antes de que existiera el inventario **no** generan movimientos de inventario.

### Excepción autorizada: el borrador actual de Medcrystal

La propietaria pidió aplicar la fórmula vigente «a las compras nuevas y al borrador actual de Medcrystal».

- Como no hay acceso a la base de producción desde el desarrollo, la excepción está implementada como un **botón dentro de cada borrador anterior**: «Usar la fórmula vigente en este borrador» (`POST /api/compras/:id/formula-vigente`).
- Al tocarlo, ese borrador pasa a la versión 3 y se recalcula con sus datos guardados, sin leer la factura de nuevo ni usar la API. Los precios finales se conservan.
- Solo afecta a ese borrador y no funciona con compras confirmadas.
- **No se sabe si la propietaria ya lo tocó en producción**, ni el número exacto del borrador allí. Ver [estado](06-estado-y-pendientes.md#borrador-de-medcrystal).

## 2.5 Reglas anteriores (antecedentes; NO volver a aplicarlas)

Cada fila fue reemplazada por la siguiente. Las compras guardadas con una regla anterior la conservan, pero **ninguna compra nueva** debe usarla.

| Fecha (UTC) y commit | Regla | Reemplazada por |
|---|---|---|
| Hasta `fa13429` (11/12/2026) | Costo = neto + envío + otros cargos + empaque/regalo + impuesto agregado. Sugerido según la regla del proveedor (multiplicador, o fórmulas «excel_local» / «excel_importacion» que reproducen el Excel). | `f66d9bb` |
| `f66d9bb` (11/12, 22:04) | Valores por factura. Base = (neto + envío) × 2; sugerido = base + base × % tarjeta + base × % impuesto + empaque. El empaque **seguía dentro del costo**. | `9c3b10a` |
| `9c3b10a` (11/12, 22:13) | El empaque sale del costo (`empaque_separado = 1` en compras nuevas). Costo = neto + envío. Esta versión incluía una herramienta para «corregir» 82 compras históricas; la propietaria **no la autorizó**, se retiró en `35327b0` y **nunca se ejecutó**. | `8776ff2` |
| `8776ff2` (11/12, 23:04), versión 2 | Costo = neto (+ impuesto agregado). Base = neto × 2; sugerido = base + envío + empaque + porcentajes. | `d0c9e43` |
| `d0c9e43` (11/12, 23:26), **versión 3, vigente** | Ver 2.2. | — |

- Las reglas de precio por proveedor (Configuración → Reglas por proveedor) siguen en el código. Solo se usan cuando una factura **no** tiene ninguno de sus valores de precio (empaque, % tarjeta o % impuesto) **y** el proveedor tiene una regla de precio.
- En las compras nuevas de la versión 3 el costo no cambia en ningún caso. Si se quiere eliminar esa vía, hay que preguntar a la propietaria.
- Las compras importadas del Excel guardan el costo calculado por el importador de su época. En las importaciones anteriores a `9c3b10a`, el «Regalo» se sumó al costo: **82 compras con 694 líneas** en la copia de prueba. Se conservan así por decisión de la propietaria.
