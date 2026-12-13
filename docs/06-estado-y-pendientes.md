# 6. Estado actual y pendientes

Estado del código en el commit `d0c9e43` (11/12/2026, 23:26 UTC).

**Qué significa cada columna:**
- **Implementado:** el código existe en `main`.
- **Probado:** tiene pruebas automáticas (*auto*) o se recorrió en un celular simulado con Playwright sobre una copia local de los datos (*celular*).
- **Publicado:** está en `main`, que Railway despliega solo. **El despliegue efectivo en Railway no se ha verificado desde el desarrollo**: no hay acceso al panel, a los registros ni a la base de producción.

## Funciones

| Función | Implementado | Probado | Notas |
|---|---|---|---|
| Acceso privado (una cuenta, sesión, CSRF, enlaces firmados de 5 min) | Sí | auto | |
| Panel de inicio con datos reales | Sí | auto, celular | La «fecha de actualización del inventario» usa la última importación de existencias de Invoice Manager, **no** el libro de movimientos |
| Nueva compra: subir PDF/JPG/PNG o foto; copia reducida para leer | Sí | auto, celular | |
| Lectura automática de facturas (Anthropic) | Sí | auto, con un extractor **simulado** | Nunca probada contra la API real. Necesita `ANTHROPIC_API_KEY` |
| Entrada manual y borrador editable (corregir, añadir, quitar líneas; datos dudosos marcados) | Sí | auto, celular | |
| Duplicados: por proveedor y número, por número PUR y por huella del archivo | Sí | auto | |
| Prorrateo del envío (cantidad, valor, manual) con centavos exactos | Sí | auto | Compra de prueba Medcrystal: RD$13 por unidad, RD$12,000 en total |
| Fórmula de precio vigente (versión 3) con desglose por producto | Sí | auto, celular | |
| Botón «Usar la fórmula vigente en este borrador» | Sí | auto, celular | |
| Reglas de precio por proveedor (multiplicador, «como el Excel») | Sí | auto | Solo se usan si la factura no tiene valores de precio |
| Aprobar precios finales | Sí | auto, celular | |
| Buscador de códigos Lunett, secuencia del proveedor, asignación pendiente | Sí | auto, celular | Categorías deducidas de la descripción cuando la ficha no tiene |
| Confirmar y anular compras | Sí | auto | |
| Importación histórica del Excel (vista previa, mapeo, fórmulas, conflictos, PUR, fechas día/mes/año) | Sí | auto; importación completa de una copia del archivo real en local | Ver la sección «Importación del Excel» |
| Reimportar sin modificar registros existentes | Sí | auto | |
| Catálogo: fichas, tipos, piezas armadas (componentes) | Sí | auto | |
| Fotos: varias, principal, orden, aprobación, original/web/redes | Sí | auto | |
| Inventario: entradas al confirmar, anulación inversa, ajustes, historial por código | Sí | auto, celular | |
| Inventario inicial a mano o desde un archivo de IM, con vista previa editable, revisión, fecha de corte y conciliación | Sí | auto, celular | La detección de columnas del archivo de IM no se ha probado con un archivo real exportado de Invoice Manager |
| Exportar inventario a Excel (todo o filtrado; hoja de conteo físico) | Sí | auto, celular | |
| Importar existencias y ventas de IM (instantáneas, sin duplicar ventas) | Sí | auto | Las ventas **no** se descuentan de las existencias |
| Archivo de carga de productos para IM sobre su plantilla oficial | Sí | auto, con una plantilla de prueba | Falta la plantilla oficial real |
| WhatAlo: leer, vincular, crear, actualizar, existencias, con aprobación y reintentos | Sí | auto, con una API **simulada** | Necesita `WHATALO_API_KEY` |
| OneDrive y Google Drive (solo lectura) | Sí | auto, flujo OAuth simulado | Necesita registrar las aplicaciones |
| Registro de operaciones, reintento solo de las fallidas, conflictos, pasos manuales | Sí | auto | |
| **Gastos operacionales** (pantalla para registrar el gasto real del empaque y otros) | **No** | — | Solo existe la tabla `gastos` y la importación de filas de gastos del Excel |
| **Descontar ventas del inventario** | **No** | — | |
| PDF interno de compra para probar «Purchase Auto-Entry» de IM | Sí | auto; muestra ficticia | **Compatibilidad no verificada.** Ver `CONTINUIDAD.md` |

## Salidas a Excel

| Salida | Estado |
|---|---|
| Lista de precios aprobados para anotar en «Inventario LUNETT.xlsx» (`POST /api/excel/exportar-precios`): código, proveedor, factura, fecha, costo registrado, envío por unidad, empaque, sugerido, precio anterior y nuevo, hoja/fila de origen | Implementada |
| Inventario: hoja «Inventario» con costos y hoja «Conteo físico» para imprimir (`GET /api/inventario/exportar`) | Implementada |
| Archivo de carga de productos para Invoice Manager | Implementada; necesita la plantilla oficial |
| Escribir directamente en el Excel original o en OneDrive | **No implementada a propósito**: el original no se modifica y OneDrive es de solo lectura |
| Exportar compras, ventas o gastos a Excel | **No implementada** |
| PDF interno de compra (`GET /api/compras/:id/pdf-interno`) para probar la lectura en «Purchase Auto-Entry» de Simple Invoice Manager | Implementado. **Compatibilidad no verificada** hasta probar el archivo en IM. No hay importación de compras por plantilla. Ver `CONTINUIDAD.md` |

## Importación del Excel

- En local, con una copia de «Inventario LUNETT.xlsx»:
  - Se crearon 95 compras, 791 líneas y 598 códigos; 539 códigos quedaron con precio vigente.
  - Reimportar no duplicó nada.
  - Las compras quedan como `referencia_historica` y no suman inventario.
- **No se sabe si la propietaria ya importó el Excel en producción.**
- **Pendiente de la propietaria:** revisar fechas ambiguas o fuera de orden.
  - Ambiguas: MED CRYSTAL PUR57; ROEL SD 2 PUR35, PUR63 y bloques sin PUR; Valery Plata fila 12; Suplidora Piki filas 2–17.
  - Fuera de orden: MED CRYSTAL PUR80; ROEL SD 2 PUR74 y PUR76.
  - Mientras tanto, unos 57 a 70 códigos quedan sin precio claro.
- En la hoja OTROS el costo en pesos está en «Costo unitario final»: al importar hay que elegir la moneda «Pesos dominicanos».
- Las importaciones hechas antes del commit `9c3b10a` sumaron el «Regalo» al costo. Se conservan así por decisión de la propietaria.

## Borrador de Medcrystal

**Capturas del 13/12/2026** (enviadas por la propietaria; no se pudo ver el número de compra ni el commit activo):
- El campo «% impuesto para precio sugerido» indica que producción tenía **al menos el commit `d0c9e43`**.
- La tabla decía «Costo unit. (sin empaque)» y el desglose «Neto + envío»: el borrador **conservaba la fórmula anterior (1)**. Con ella el empaque entraba en el costo (RD$600 + RD$130 = RD$730), aunque el título dijera lo contrario. Ahora el título dice «(incluye empaque)» en esos casos.
- El envío salía en RD$0.00 con RD$390 escritos. La causa probable: una línea incompleta (sin cantidad o sin costo) anulaba el reparto en todas. Ya está corregido. Otra posibilidad es que el envío no se hubiera guardado.
- El desglose mostraba un joyero que la tabla no tenía: el desglose venía de lo guardado y la tabla de lo editado. Ahora, con cambios sin guardar, aparece un aviso y solo se muestran las líneas de la tabla.
- Para pasarlo a la fórmula vigente: botón «Usar la fórmula vigente en este borrador» (solo ese borrador).
- **Después (`a780155`):** la propietaria confirmó que esa versión estaba publicada, pero no encontraba el botón.
  - Antes solo estaba dentro de la tarjeta «Precio sugerido», quedaba gris y sin explicación si había cambios sin guardar, y no se mostraba si la compra no estaba en borrador o en revisión.
  - Ahora es un aviso arriba de la compra con el botón siempre activo. Si hay cambios sin guardar, incluidos precios escritos, los guarda primero y después cambia la fórmula, conservando los ajustes.
  - Si la compra no es un borrador (por ejemplo, confirmada), el aviso explica que su fórmula no se puede cambiar.
- **13/12/2026, con la versión `469b5c7` publicada:** la propietaria envió capturas en las que el borrador seguía con la fórmula anterior: «Base ((neto + envío) × 2)» y «Costo registrado (incluye empaque)». El reparto por valor neto sí estaba aplicado (RD$26.59 de envío por unidad en el artículo de RD$600).
  - El cambio de fórmula nunca se aplicó a ese borrador. En el servidor funciona: probado con un borrador igual.
  - Causa probable: el botón pedía confirmación con una ventana del navegador (`window.confirm`); si el navegador bloquea esas ventanas, la conversión se cancela sin aviso. Además, el botón estaba lejos de la tabla.
  - Corrección: la confirmación ahora es dentro de la página («Aplicar la fórmula vigente a este borrador» → «Sí, aplicar ahora»), con un mensaje de error visible si algo falla. Si hay cambios sin guardar, los guarda antes. Conserva los sugeridos ajustados, los precios finales y el reparto del envío.
  - Resultado esperado para el artículo de RD$600 con RD$26.59 de envío: costo 600; base 1,200; tarjeta 84; impuesto 216; empaque 130; **sugerido RD$1,656.59**.
- **Reparto del envío:** la propietaria pidió repartir los RD$390 por valor neto (cantidad × costo neto unitario) entre las líneas que queden. En su borrador hay que elegir «Por valor neto» en «Reparto del envío» y guardar. Las compras nuevas ya lo traen por defecto.

### Notas anteriores


Lo que se sabe:
- La propietaria tiene en producción un **borrador de compra de Medcrystal** que creó en la aplicación. En él escribió, entre otras cosas, una fecha que dio lugar a la corrección del campo de fecha (`0dc109a`).
- **No se conoce su número de compra en producción.** En respuestas anteriores se lo llamó «#96», pero ese número venía de una **copia local de prueba**. En esa copia, el borrador #96 tenía líneas inventadas («Aretes corazón dorado», «Cadena con dije»), no las de su factura.
- La propietaria autorizó aplicarle la fórmula vigente. La autorización se ejecuta con el botón «Usar la fórmula vigente en este borrador».

Cambios que **pudo** sufrir, sin poder verificarlo:
1. **Entre `f66d9bb` y `35327b0`:** abrir un borrador guardaba el cálculo del momento (precio sugerido y, con `9c3b10a`, el costo sin empaque). Si lo abrió entonces, sus valores guardados pudieron cambiar. Desde `35327b0` consultar no guarda.
2. **Con `8776ff2` desplegado:** si tocó el botón, quedó en la versión 2.
3. **Con `d0c9e43`:** si tocó el botón, quedó en la versión 3. El botón aparece en cualquier borrador que no esté en la versión 3.
4. Los precios finales aprobados no se modifican en ningún caso.

Cómo comprobarlo:
- Abrir el borrador en la aplicación.
- Si aparece el aviso «Este borrador conserva la fórmula con la que se creó», todavía no está en la versión 3.
- El desglose de cada producto muestra «Base (costo × 2)» en la versión 3.

## Limitaciones y errores conocidos

1. **Dos fuentes de existencias.**
   - El libro de movimientos de Lunett Gestión (pantalla «Existencias en Lunett Gestión» y exportación) es independiente de las instantáneas importadas de Invoice Manager (tabla `existencias`).
   - El panel y el envío de existencias a WhatAlo usan las instantáneas de IM, no el libro.
   - Hay que decidir con la propietaria cuál manda para cada uso.
2. Las ventas no se descuentan del libro de inventario.
3. «Otros cargos» no tiene función definida en la fórmula vigente: solo cuenta en el cuadre.
4. «Leer de nuevo» reemplaza las líneas del borrador, incluidas las correcciones hechas a mano. Pide confirmación.
5. **WhatAlo:** la API no permite cambiar la categoría de un producto existente ni devuelve la URL pública. Las fotos necesitan `APP_URL_PUBLICA`.
6. **Invoice Manager no tiene API:** todo es por archivos, y registrar cada compra nueva en IM es un paso manual.
7. En el celular, la tabla de vista previa del inventario inicial es más ancha que la pantalla: hay que desplazarla de lado para ver «Incluir».
8. Las categorías de los productos importados no están guardadas: se deducen al buscar códigos.
9. El nombre del grupo de pruebas en `tests/dominio.test.ts` dice «factura real transcrita», pero desde `bdb2fbe` usa una compra **inventada** con los mismos totales (`tests/fixtures/compra-prueba-medcrystal.json`). Es solo un nombre.
10. La documentación técnica más antigua del `README.md` puede describir reglas anteriores. Ante una diferencia, manda `docs/02-reglas-de-negocio.md`.

## Próximos pasos, en orden

1. **Railway:**
   - Confirmar en *Deployments* que el despliegue activo corresponde al último commit de `main`.
   - Confirmar que el volumen está en `/data`.
   - Hacer un **Backup** del volumen.
2. **Borrador de Medcrystal:** abrirlo, revisar si ya usa la versión 3, aplicar el botón si la propietaria lo confirma y comprobar el desglose con su factura real.
3. **Lectura automática:** que la propietaria añada `EXTRACCION_PROVEEDOR=anthropic` y `ANTHROPIC_API_KEY`, y probar con una factura real.
4. **Decisiones de la propietaria:**
   - tratamiento de «Otros cargos»;
   - fuente de existencias para el panel y WhatAlo;
   - si las ventas deben restarse del libro.
5. Pantalla de **Gastos operacionales**, incluido el gasto real de empaque. Antes, definir los campos con la propietaria.
6. Descontar ventas y unificar las fuentes de existencias, según la decisión del punto 4.
7. **Invoice Manager:** obtener la plantilla oficial de productos y un archivo real de existencias y de ventas, y ajustar la detección de columnas.
8. Revisar las fechas ambiguas del Excel e importar el Excel en producción, si aún no se hizo.
9. **WhatAlo:** clave real, patrón de URL de la tienda, leer el catálogo, vincular y probar con un producto.
10. **OneDrive y Google Drive:** registrar las aplicaciones y probar.
11. **Mejoras menores:** tabla del inventario inicial en el celular y nombre de la prueba de Medcrystal.
