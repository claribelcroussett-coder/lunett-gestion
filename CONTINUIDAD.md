# Continuidad de Lunett Gestión

Punto de entrada para cualquier desarrollador o IA que continúe el proyecto sin el chat original.

- **Rama `main`:** incluye los respaldos descargables (rama `respaldos-zip` unida el 17/12/2026 con autorización de la propietaria, sin commit de unión). Railway despliega `main` solo; la versión activa se ve en el menú de la aplicación («Versión: …»). **No está verificado desde el desarrollo** que Railway ya la haya desplegado.
- **Respaldo independiente de producción (17/12/2026):** la propietaria descargó el volumen de Railway, lo guardó en su computadora y en OneDrive, comprobó su integridad y lo recuperó en local: integridad OK, 30 tablas, 603 productos, 97 compras, 800 líneas de compra, 19 proveedores, 3 fotos, 40 ventas, 6 documentos, 0 existencias, 0 colecciones. Las 30 tablas coinciden con la estructura de las 10 migraciones: producción ya tenía aplicadas la 009 y la 010. Revocó la clave SSH temporal de Railway.
- **Documentación:** actualizada el 17/12/2026.
- **Estado de las pruebas:** 136 de 136 pasan (`npm test`), `npx tsc --noEmit` sin errores, `npm run build` correcto e imagen Docker construida.

## Qué leer primero

1. **Este archivo**: resumen, reglas que no se pueden romper y mensaje de traspaso.
2. [`docs/02-reglas-de-negocio.md`](docs/02-reglas-de-negocio.md): la fórmula vigente, qué no se toca y las reglas antiguas que **no** hay que volver a aplicar.
3. [`docs/06-estado-y-pendientes.md`](docs/06-estado-y-pendientes.md): qué está hecho, qué no, errores conocidos y próximos pasos.
4. [`docs/01-funcionamiento.md`](docs/01-funcionamiento.md): objetivo y flujo completo de una factura.
5. [`docs/03-arquitectura-y-datos.md`](docs/03-arquitectura-y-datos.md): tecnologías, carpetas, base de datos y qué acciones escriben datos.
6. [`docs/04-integraciones-y-configuracion.md`](docs/04-integraciones-y-configuracion.md): estado real de cada servicio y variables de entorno.
7. [`docs/05-instalacion-y-operacion.md`](docs/05-instalacion-y-operacion.md): ejecución local, Docker, Railway, respaldos y modelo de IA.
8. [`docs/07-validacion.md`](docs/07-validacion.md): pruebas y ejemplos ficticios.
9. [`docs/08-catalogo-digital.md`](docs/08-catalogo-digital.md): Catálogo Digital público (qué se muestra, seguridad, fotos, WhatsApp).
10. [`docs/09-respaldos.md`](docs/09-respaldos.md): **respaldos y restauración**. Cómo bajar los datos de Railway sin el plan Pro, el ZIP verificado, el respaldo automático antes de migrar y la restauración segura.
11. Referencia complementaria:
   - [`README.md`](README.md): instalación detallada, lectura del Excel y uso.
   - [`DESPLIEGUE.md`](DESPLIEGUE.md): publicar en Railway paso a paso desde el celular.

Si un documento y el código no coinciden, **manda el código**. Hay que corregir el documento y avisar a la propietaria.

## Resumen en cinco líneas

Aplicación web privada (Node 22, Fastify, SQLite, React) para Lunett Studio. Sirve para:

- cargar facturas de compra una sola vez;
- calcular costos y precios sugeridos con trazabilidad;
- aprobar precios y asignar códigos Lunett;
- llevar el inventario.

Está publicada en Railway desde la rama `main`, con los datos en un volumen montado en `/data`. Las integraciones externas (Anthropic, WhatAlo, OneDrive y Google Drive) están implementadas, pero **no verificadas contra los servicios reales**. Invoice Manager no tiene API: se trabaja por archivos.

## Estado por función: implementado, probado, publicado y pendiente

**Cómo leer las columnas:**
- **Probado:** *auto* significa con pruebas automáticas; *celular*, recorrido en un celular simulado (Playwright) sobre una **copia local** de los datos.
- **Publicado:** quiere decir que está en `main`, que Railway despliega solo. **Nadie ha verificado desde el desarrollo qué versión corre en Railway**: no hay acceso a su panel, sus registros ni su base de datos. La propietaria usa la aplicación en Railway (por ejemplo, tiene allí su borrador de Medcrystal), pero no consta qué commit está activo.

| Función | Implementado | Probado | Publicado (`main`) |
|---|---|---|---|
| Acceso privado, sesión, enlaces de documentos de 5 min | Sí | auto | Sí |
| Nueva compra: subir factura (PDF, foto), borrador editable, duplicados | Sí | auto, celular | Sí |
| Lectura automática con Anthropic | Sí | auto, solo con un lector **simulado** | Sí, pero **inactiva** hasta configurar `ANTHROPIC_API_KEY` |
| Prorrateo del envío y fórmula de precio versión 3 con desglose | Sí | auto, celular | Sí |
| Botón «Usar la fórmula vigente en este borrador» | Sí | auto, celular | Sí. **No consta** si la propietaria lo usó en su borrador de Medcrystal |
| Aprobar precios, buscador de códigos y secuencia por proveedor | Sí | auto, celular | Sí |
| Pantalla de compra: documento plegable (o en otra pestaña), «Productos de la factura» a todo el ancho con encabezados fijos y columnas principales visibles en laptop («Todas las columnas» muestra las demás), desglose plegable por producto, tarjetas editables en celular (≤ 760 px) | Sí | navegador (1440, 1280 y iPhone) | Sí |
| Sugerido y precio final editables y guardados sin aprobar (se conservan al recalcular y reabrir; no exigen código) | Sí | auto, navegador | Sí |
| Versión publicada visible (menú lateral, «Versión: …», desde `RAILWAY_GIT_COMMIT_SHA`) y etiqueta de fórmula en cada compra | Sí | navegador | Sí. **No verificado** que Railway entregue la variable |
| Confirmar y anular compras (con entrada e inversión de inventario) | Sí | auto | Sí |
| Importación histórica del Excel | Sí | auto; copia local del Excel real | Sí. **No consta** si ya se importó en producción |
| Catálogo, componentes y fotos | Sí | auto | Sí |
| Inventario: libro, inventario inicial, ajustes, historial | Sí | auto, celular | Sí |
| Exportar inventario a Excel | Sí | auto, celular | Sí |
| Importar existencias y ventas de Invoice Manager | Sí | auto, con archivos de prueba | Sí. No probada con un archivo real de IM |
| Archivo de carga de **productos** para Invoice Manager | Sí | auto, con una plantilla de prueba | Sí. Falta la plantilla oficial real |
| PDF interno de compra para probar «Purchase Auto-Entry» de Invoice Manager | Sí | auto; PDF de muestra ficticio revisado | Sí. **Compatibilidad con IM no verificada** (ver la sección siguiente) |
| Importar compras en IM por archivo (plantilla) | **No** | — | — |
| WhatAlo | Sí, con API **simulada** | auto | Sí, pero **inactiva** sin `WHATALO_API_KEY` (ver más abajo) |
| OneDrive y Google Drive (solo lectura) | Sí | auto, OAuth simulado | Sí, inactivas sin registrar las aplicaciones |
| **Catálogo Digital** público (`/catalogo`) y su administración | Sí | auto (seguridad, sincronización, fotos), celular y laptop | Sí, **cerrado** hasta que la propietaria lo abra |
| Respaldo automático antes de aplicar migraciones | Sí | auto y con copia de datos | Sí |
| Respaldo completo en ZIP (Configuración → Respaldos), verificación, copias automáticas descargables; consola `respaldo:zip`, `respaldo:verificar`, `respaldo:restaurar`. Claves del servidor **excluidas por defecto** | Sí | auto (descarga, verificación, ZIP alterado, restauración y arranque sobre lo restaurado, sin sesión → 401) y navegador | Sí (en `main` desde el 17/12/2026). Sin migraciones |
| Logotipo en encabezado y pie del catálogo | Sí | navegador con logotipos de prueba (ancho y cuadrado), celular y computadora: proporciones conservadas | Sí (en `main`). Falta el logotipo original |
| Gastos operacionales | **No** | — | — |
| Descontar ventas del inventario | **No** | — | — |
| Rediseño visual | No solicitado como prioridad | — | — |

El detalle completo está en [`docs/06-estado-y-pendientes.md`](docs/06-estado-y-pendientes.md).

## Exportar una compra a Simple Invoice Manager (Tacktile)

**Estado:** existe un **PDF interno de compra** para **probar** la lectura en «Purchase Auto-Entry» de Invoice Manager. **La compatibilidad no está verificada**: nadie ha probado todavía el archivo en la app real. No hay ningún archivo de importación por plantilla.

**El PDF interno** (`GET /api/compras/:id/pdf-interno`, botón «Descargar PDF interno» en el detalle de la compra; código en `src/server/servicios/pdfCompra.ts`):
- Se identifica como **documento interno de Lunett Studio, no factura original del proveedor** (título, nota y pie de cada página). Indica el proveedor, el n.º de factura del proveedor, la fecha en día/mes/año, el n.º de compra interna y su estado, y el PUR si existe.
- Tabla con **código Lunett, descripción (y referencia del proveedor), cantidad (en la unidad de la factura), costo unitario de compra, importe de compra** y, en una columna separada por una línea gruesa, **precio de venta final aprobado (no suma)**. Lo que falta se escribe «Pendiente»; nada se inventa.
- **Costo unitario de compra** = costo neto por unidad en pesos, ya con los descuentos (`costo_unitario_neto_cent`). No incluye el envío, el empaque ni el impuesto de compra cobrado aparte.
- **Totales de la compra** (sin precios de venta): suma de líneas, envío, impuesto cobrado aparte, otros cargos y ajuste de centavos (solo si no son cero), **total de la compra** y, aparte, el total pagado según la factura.
- Se genera para compras en **borrador, en revisión o confirmadas**. El borrador lleva el aviso «BORRADOR» y usa el cálculo del momento, igual que la pantalla. Una compra confirmada usa los valores guardados.
- **No** se genera para compras históricas del Excel (ya están en IM, para no registrarlas dos veces) ni para las anuladas.
- **Solo lee:** no guarda cálculos, no cambia estados, no crea operaciones ni documentos y no llama servicios externos. Hay pruebas que lo comprueban (`tests/pdf-compra.test.ts`).
- Usa la librería `pdfkit` (texto real, no imagen), con tamaño Carta y el encabezado de la tabla repetido en cada página.

**No confundir con:**

| Salida | Qué es | Estado |
|---|---|---|
| Exportar inventario a Excel | Existencias del libro de Lunett Gestión (hojas «Inventario» y «Conteo físico») | Implementada. **No** sirve para registrar compras en IM |
| Archivo de carga de productos para IM | Rellena la plantilla oficial de productos de IM | Implementada; **solo probada con una plantilla de prueba** |
| Lista de precios aprobados para el Excel | Para anotar precios en «Inventario LUNETT.xlsx» | Implementada |

**Paso manual que sigue existiendo:** al confirmar una compra se crea en Conexiones «Registrar compra en Invoice Manager» (*pendiente manual*). Al terminar, la propietaria toca «Hecho» y escribe el PUR, que queda en la compra. El PDF no marca ese paso como hecho.

**Qué falta:**
1. **Probar el PDF real** en «Purchase Auto-Entry» con una compra y anotar qué campos lee bien IM (proveedor, fecha, número, código, descripción, cantidad, costo) y si confunde el precio de venta con el costo o el total.
2. Ajustar el diseño del PDF según ese resultado. Si IM toma la columna de precio de venta como importe, se puede sacar a una sección aparte. Esto **solo con el resultado real**, no por suposición.
3. Averiguar si IM tiene además una importación de compras por plantilla. No hay que suponer que existe.
4. Mientras no se pruebe, **no presentar la compatibilidad como verificada**.

## WhatAlo (www.lunettstudio.com): qué falta

**Prioridad:** junto con la exportación a Invoice Manager, va **antes** que cualquier rediseño visual.

**Qué está hecho** (`src/server/integraciones/whatalo.ts`, con el kit oficial `@whatalo/plugin-sdk`):
- probar la conexión;
- leer el catálogo y las categorías;
- sugerir vínculos por código (SKU) y vincular o desvincular;
- proponer la creación o actualización de precio, descripción y fotos;
- proponer existencias.

Funciona así:
- Todo pasa por vista previa y aprobación manual en el registro de operaciones.
- Ante una respuesta incierta, se busca por SKU antes de repetir una creación.
- Se detectan los conflictos cuando la tienda cambió después del corte de existencias.
- **Solo se probó contra una API simulada** (`tests/whatalo-simulado.ts`). Nunca hubo una llamada real a la tienda.

**Qué falta, en orden:**
1. **Clave de API:** la propietaria crea una clave en WhatAlo con permisos de productos, categorías e inventario, y la guarda como `WHATALO_API_KEY` en Railway. **Nunca en el chat ni en el repositorio.**
2. **Verificar la API real:**
   - confirmar con la documentación vigente de WhatAlo (no se pudo abrir desde el entorno de desarrollo) los endpoints, la autenticación y la URL base (`WHATALO_API_URL`, por defecto `https://api.whatalo.com/v1`);
   - usar «Probar conexión» en Conexiones.
3. **Patrón de URL de la tienda:** la API no devuelve la URL pública del producto. Hace falta un enlace real de un producto de www.lunettstudio.com para configurar el ajuste `whatalo_url_plantilla`.
4. **Primera lectura real:** leer el catálogo (solo lectura), revisar las sugerencias de vínculo y vincular los productos existentes con su código Lunett. Hay que **conservar los productos y las URL existentes** y no crear duplicados.
5. **Prueba controlada de escritura:** actualizar un solo producto de prueba (precio o descripción) con aprobación manual y comprobar el resultado en la tienda.
6. **Fotos:** WhatAlo las descarga desde `APP_URL_PUBLICA/publico/fotos/…`. Hay que definir `APP_URL_PUBLICA` con la dirección exacta de Railway y verificar que la tienda las recibe.
7. **Decidir la fuente de existencias:** hoy las existencias que se envían a WhatAlo salen del **último archivo de existencias de Invoice Manager**, no del libro de inventario de Lunett Gestión. La propietaria debe decidir cuál manda antes de enviar existencias.
8. **Limitación conocida:** la API no permite cambiar la categoría de un producto ya creado. Ese cambio se hace a mano en WhatAlo.
9. **Automatización:** queda desactivada. Solo se habilitará más adelante para productos aprobados y si la propietaria lo pide.

## Reglas que no se pueden romper

1. **No modificar registros existentes** (compras, líneas, productos, costos, precios, cantidades ni inventario) sin un pedido expreso de la propietaria. No hacer recálculos, correcciones ni migraciones de datos. Las migraciones solo **agregan** columnas o tablas.
2. **Consultar no guarda.** Solo escriben las acciones de la propietaria (editar, «Guardar y recalcular», aprobar, confirmar, etc.).
3. Las compras **confirmadas** e **históricas** quedan congeladas. Cada compra conserva su versión de fórmula (`compras.formula_precio`).
4. **Nada automático:** no asignar códigos, no aprobar precios, no confirmar compras y no sincronizar con servicios externos sin aprobación.
5. El precio sugerido **no** sustituye al precio final aprobado. No se aplica redondeo comercial.
6. Fechas siempre en **día/mes/año**.
7. Antes de cambiar algo que afecte datos existentes, **identificar los registros afectados y preguntar**.
8. **Secretos:** nunca en el repositorio, los registros, el chat ni la documentación.
9. Cada commit en `main` se publica solo en Railway. Probar antes de subir y hacer un respaldo antes de cambios que toquen datos.

## Fórmula vigente (versión 3)

```
Costo unitario = costo neto de compra + impuesto de compra del proveedor no incluido en el precio
Base           = costo unitario × 2
Sugerido       = base + envío unitario + empaque unitario + base × % tarjeta + base × % impuesto para precio sugerido
```

- El envío se reparte **por valor neto** (cantidad × costo neto unitario) entre las líneas que tiene la compra, con la suma exacta. Es el predeterminado de las compras nuevas.
- El envío y el empaque **no** forman parte del costo del inventario.
- El envío sí cuenta en el total pagado; el empaque no, y no crea gastos.
- Con el impuesto de compra incluido (el caso habitual), la base es «costo neto × 2».
- Detalles, la tabla de qué entra en cada total y las reglas anteriores, en `docs/02-reglas-de-negocio.md`.

## Decisiones abiertas (preguntar a la propietaria)

- Tratamiento de «Otros cargos». Hoy solo cuenta en el cuadre y el campo está oculto en las compras nuevas.
- Qué fuente de existencias manda para el panel y para WhatAlo: el libro de Lunett Gestión o el archivo de Invoice Manager. También, si las ventas deben restarse del libro.
- Campos de la futura pantalla «Gastos operacionales».
- Catálogo Digital: la propietaria eligió Invoice Manager como fuente de existencias (debe marcarlo en la pantalla). Falta subir el logotipo original, el Instagram y revisar antes de abrirlo. **El catálogo sigue cerrado hasta que ella lo autorice.**
- Respaldos: **regla vigente**, antes de cualquier migración o cambio que afecte datos, la propietaria descarga un respaldo (Configuración → Respaldos) y lo comprueba. Cuenta de Railway en plan **Trial** (sin «Backups» en el panel; volumen de 0.5 GB). Las claves del servidor se excluyen de los respaldos salvo que ella marque la opción.
- Módulo de ventas y facturación propio: **no iniciar** hasta que ella lo pida (la preparación está en `docs/08-catalogo-digital.md`).
- Si Simple Invoice Manager admite importar compras por archivo y con qué plantilla.
- Enlace real de un producto de www.lunettstudio.com para el patrón de URL de WhatAlo.

## Pendientes ordenados por prioridad

1. **Hecho el 17/12/2026:** respaldo independiente de Railway y unión de `respaldos-zip` a `main`. Pendiente que la propietaria confirme en el menú la versión desplegada y descargue y compruebe el primer respaldo desde Configuración.
1b. **Catálogo:** marcar «Existencias de Invoice Manager» e importar existencias (producción tiene 0 existencias: todo saldría agotado), subir el logotipo original y fotos, y revisar. Sigue **cerrado** hasta su autorización.
2. **Borrador de Medcrystal:** revisar si ya usa la fórmula versión 3, aplicar el botón solo si la propietaria lo confirma y comprobar el desglose con la factura real.
3. **Invoice Manager:** probar el PDF interno en «Purchase Auto-Entry» con una compra real y ajustar según el resultado (ver la sección anterior).
4. **WhatAlo:** la clave, la verificación de la API, el patrón de URL, la lectura y vinculación, y la prueba con un producto (ver la sección anterior).
5. **Lectura automática:** añadir `EXTRACCION_PROVEEDOR=anthropic` y `ANTHROPIC_API_KEY`, y probar con una factura real.
6. **Decisiones abiertas:** «Otros cargos», fuente de existencias, descontar ventas.
7. **Gastos operacionales** y descuento de ventas.
8. **Invoice Manager:** plantilla oficial de productos y archivos reales de existencias y ventas.
9. **OneDrive y Google Drive:** registrar las aplicaciones y probarlas.
10. **Rediseño visual y mejoras menores:** después de todo lo anterior.

## Mensaje de traspaso (para copiar a otra IA)

```
Continúas el proyecto «Lunett Gestión» (repositorio privado lunett-gestion, rama main), una aplicación
web privada en español para Lunett Studio: Node 22 + Fastify + SQLite (better-sqlite3) + React/Vite,
desplegada en Railway desde main con los datos en un volumen /data. Antes de hacer nada, lee
CONTINUIDAD.md y luego docs/02-reglas-de-negocio.md y docs/06-estado-y-pendientes.md.

Reglas que no se pueden romper: no modifiques registros existentes (compras, líneas, productos, costos,
precios, cantidades, inventario) ni hagas recálculos o migraciones de datos sin pedido expreso de la
propietaria; las migraciones solo agregan columnas o tablas; consultar no guarda; nada se asigna,
aprueba, confirma ni sincroniza solo; cada compra conserva su fórmula (compras.formula_precio); fechas
en día/mes/año; nunca escribas secretos en el código, los registros ni la documentación. Cada commit
en main se publica en Railway: ejecuta npm test (136 pruebas), npx tsc --noEmit y npm run build antes
de subir. Antes de cualquier migración o cambio que afecte datos, pide a la propietaria que descargue y
compruebe un respaldo (Configuración → Respaldos; docs/09-respaldos.md); las claves del servidor quedan
excluidas por defecto. El catálogo sigue cerrado hasta que ella lo autorice. No inicies el módulo de
ventas hasta que lo pida.

Fórmula vigente (versión 3): costo = neto + impuesto de compra no incluido; base = costo × 2;
sugerido = base + envío unitario + empaque unitario + base × % tarjeta + base × % impuesto para precio.
El envío y el empaque no son costo del inventario; el envío cuenta en el total pagado y el empaque no.

No tienes acceso a la base de producción ni al panel de Railway: no afirmes nada sobre producción sin
que la propietaria lo confirme. Decisiones abiertas: «Otros cargos», la fuente de existencias (libro
propio o Invoice Manager), descontar ventas y la pantalla de Gastos operacionales.
Para Invoice Manager existe un PDF interno de compra (servicios/pdfCompra.ts) para PROBAR Purchase
Auto-Entry; su compatibilidad NO está verificada. No inventes formatos de importación. WhatAlo solo se probó con una API simulada. Ambas tareas
tienen prioridad sobre el rediseño visual. Pregunta antes de
cambiar cualquier regla de negocio. Responde a la propietaria en español, tratándola de «usted».
```

## Historial de commits

| Commit | Fecha (UTC) | Cambio |
|---|---|---|
| (este commit) | 17/12/2026 | `respaldos-zip` unida a `main` tras el respaldo independiente de la propietaria; CONTINUIDAD actualizado |
| `e5c9651` | 17/12/2026 | Respaldos ZIP verificados, consola de respaldo/verificación/restauración, copias automáticas descargables, `docs/09-respaldos.md`. Sin migraciones |
| `884d170` | 17/12/2026 | Catálogo: logotipo en encabezado, pie con enlaces, precios sin decimales, nombre comercial, foto obligatoria, categorías en bloque, colecciones con portada, enlaces con filtros, diferencias de Invoice Manager, alerta de existencias, carga y asignación de fotos |
| `c24d4f5` | 17/12/2026 | Catálogo Digital Lunett: público de solo lectura, fotos optimizadas, WhatsApp, administración; respaldo antes de migrar |
| `9e24368` | 13/12/2026 | Pantalla de compra: documento plegable, tabla a todo el ancho con encabezados fijos, desglose plegable por línea, tarjetas en celular; confirmación de la fórmula dentro de la página |
| `469b5c7` | 13/12/2026 | Envío por valor neto como predeterminado; envío por línea visible con suma exacta |
| `2fcfdf9` | 13/12/2026 | Botón de fórmula vigente visible arriba de la compra; guarda los cambios antes de convertir |
| `a780155` | 13/12/2026 | Ajustes de precio guardados, reparto del envío con líneas incompletas, desglose igual a la tabla, versión visible |
| `d0c952c` | 13/12/2026 | PDF interno de compra para probar Purchase Auto-Entry de IM (solo lectura) |
| `c862c08` | 12/12/2026 | Solo documentación: estado por función, exportación de compras a IM (no existe), pendientes de WhatAlo |
| `9822e1c` | 12/12/2026 | Solo documentación: continuidad completa (`docs/01`–`07`) |
| `d0c9e43` | 11/12/2026 23:26 | Fórmula 3: impuesto de compra en el costo; % impuesto solo para el precio; «Otros cargos» oculto |
| `8776ff2` | 11/12/2026 23:04 | Fórmula 2: costo = neto; envío y empaque aparte |
| `35327b0` | 11/12/2026 22:33 | Inventario, inventario inicial, ajustes, exportación a Excel; protección de datos existentes |
| `9c3b10a` | 11/12/2026 22:13 | Empaque fuera del costo (con una herramienta de corrección retirada después, nunca ejecutada) |
| `f66d9bb` | 11/12/2026 22:04 | Valores de precio por factura |
| `fa13429` | 11/12/2026 21:04 | Foto reducida para la lectura, reglas «como el Excel», paso a buscar código |
| `0dc109a` | 11/12/2026 20:32 | Campo de fecha en el celular |
| `36a7fdb` | 11/12/2026 20:21 | Buscador de códigos Lunett |
| `3b58688` … `59f4ee5` | 11/12/2026 | Docker y Railway |
| `bdb2fbe` | 11/12/2026 15:02 | Pruebas con una compra inventada en lugar de una factura real |
| `37a8f86`, `d8f226d`, `b5c2d78` | 11/12/2026 | Importador del Excel real, fechas día/mes/año, PUR |
| `9e8b176`, `dc3d655` | 11/12/2026 | Versión inicial: servidor, interfaz y documentación |
