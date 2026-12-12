# Lunett Gestión

Aplicación privada de Lunett Studio para cargar facturas de compra, calcular costos con trazabilidad, aprobar precios y llevar esos datos al Excel de inventario, a Simple Invoice Manager y a la tienda www.lunettstudio.com (WhatAlo).

Para retomar el trabajo, lea `CONTINUIDAD.md`: reglas que no se pueden romper, fórmulas vigentes y pendientes.

- **Servidor:** Node.js 22 + TypeScript, Fastify, SQLite (archivo duradero, modo WAL), documentos privados en disco.
- **Interfaz:** React en español, adaptable a celular y computadora.
- **Dinero:** importes en centavos enteros y aritmética decimal (`decimal.js`); los repartos cuadran al centavo.

---

## 1. Qué hace hoy

| Área | Estado |
|---|---|
| Carga de facturas PDF/JPG/PNG y foto desde el celular, original guardado en privado | Operativo |
| Lectura automática de facturas (Claude, Anthropic) | Necesita `ANTHROPIC_API_KEY`. Sin ella: entrada manual con el aviso «Lectura automática pendiente de configuración» |
| Revisión junto al documento, tabla editable, datos dudosos en ámbar, cuadre contra el total | Operativo |
| Duplicados por proveedor + número de factura y por huella del archivo | Operativo |
| Prorrateo del envío por cantidad, por valor o manual, exacto al centavo | Operativo |
| Reglas por proveedor: descuento, moneda, envío, empaque, otros, impuestos, comisión de tarjeta, multiplicador y redondeo | Operativo |
| Aprobación de precios (el sugerido nunca reemplaza al final sin su aprobación) | Operativo |
| Precio vigente: compra confirmada más reciente por fecha y secuencia; sin fecha o empate → «Por revisar» | Operativo |
| Importador del Excel con vista previa, mapeo por hoja, fórmulas y conflictos | Operativo (subiendo el archivo) |
| Catálogo, clases (venta / empaque / uso interno), piezas armadas, fotos | Operativo |
| Existencias propias: inventario inicial (a mano o archivo de Invoice Manager), entradas al confirmar compras, ajustes, historial por código y exportación a Excel | Operativo |
| Existencias y ventas de Invoice Manager | Operativo por archivos exportados (no tiene API pública) |
| Carga de productos en Invoice Manager | Genera el archivo con **su plantilla oficial**; cargarlo en Invoice Manager es manual |
| WhatAlo: leer, vincular, crear, actualizar precios/descripciones/fotos, fijar existencias | Implementado con el SDK oficial; necesita `WHATALO_API_KEY` |
| OneDrive (Excel) y Google Drive (fotos) | Implementado con OAuth oficial de solo lectura; necesita registrar las aplicaciones |

---

> **Para usarla desde el celular**, vea [DESPLIEGUE.md](DESPLIEGUE.md): publicación en Railway, Render o Fly.io con disco persistente, costos y pasos.

## 2. Instalación

Requisitos: Node.js 22 o superior, y en Linux las herramientas de compilación para `better-sqlite3` si no hay binario precompilado (`build-essential`, `python3`).

```bash
git clone <repositorio> lunett-gestion
cd lunett-gestion
npm ci                     # instala todo (también lo necesario para compilar la interfaz)
cp .env.example .env       # y complete los valores (ver sección 3)
npm run build              # compila la interfaz web en dist/web
npm run migrar             # crea o actualiza la base de datos
npm run usuario:crear -- --email "$OWNER_EMAIL" --nombre "Su nombre"
npm start                  # http://127.0.0.1:3000
```

`usuario:crear` pide la contraseña por la terminal (mínimo 12 caracteres); nunca se pasa en la línea de comandos. Ejecutarlo de nuevo restablece la contraseña.

### Desarrollo

```bash
npm run dev       # servidor en :3000 con recarga
npm run dev:web   # interfaz en :5173 (redirige /api al servidor)
npm test          # pruebas automáticas
npm run typecheck
```

---

## 3. Variables de entorno

Todas están en [`.env.example`](.env.example), sin valores. El archivo `.env` vive solo en el servidor; está excluido de git. Los secretos no se escriben en los registros (el registro oculta cookies, cabeceras de autorización y claves).

| Variable | Obligatoria | Para qué |
|---|---|---|
| `SESSION_SECRET` | Sí | Firma de enlaces temporales a documentos. `openssl rand -hex 32` |
| `APP_ENCRYPTION_KEY` | Sí | Cifra (AES-256-GCM) los permisos de OneDrive y Google. `openssl rand -base64 32` |
| `OWNER_EMAIL` | Sí | Única cuenta con acceso |
| `DATA_DIR` | Recomendada | Carpeta duradera de datos, fuera del repositorio (por defecto `./datos`) |
| `APP_URL_PUBLICA` | Para OAuth y fotos web | `https://…` pública de la aplicación |
| `PORT`, `HOST` | No | Por defecto 3000 y 127.0.0.1 |
| `EXTRACCION_PROVEEDOR`, `ANTHROPIC_API_KEY`, `EXTRACCION_MODELO` | Para lectura automática | `EXTRACCION_PROVEEDOR=anthropic`; modelo por defecto `claude-opus-5-5` |
| `WHATALO_API_KEY`, `WHATALO_API_URL` | Para la tienda | Clave de la tienda `wk_live_…` |
| `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_TENANT` | Para OneDrive | Registro en Microsoft Entra |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Para Google Drive | Proyecto en Google Cloud |

En producción la aplicación no arranca sin `OWNER_EMAIL`. Si faltan `SESSION_SECRET` o `APP_ENCRYPTION_KEY`, las genera en el primer arranque y las guarda en `DATA_DIR/claves-servidor.json` (permiso 600). Ese archivo forma parte del respaldo y no debe perderse.

---

## 4. Base de datos y migraciones

- Archivo: `DATA_DIR/lunett.db` (SQLite). Documentos: `DATA_DIR/archivos/` (permisos 0600).
- Migraciones en `src/server/migraciones/NNN_nombre.sql`. Se aplican en orden y quedan anotadas en la tabla `migraciones`; `npm run migrar` (y cada arranque) aplica solo las pendientes.
- Para un cambio de esquema: crear `002_descripcion.sql` nuevo. Nunca editar una migración ya aplicada.

---

## 5. Respaldo y recuperación

```bash
npm run respaldo                               # copia en DATA_DIR/respaldos/AAAA-MM-DD-HH-MM/
npm run respaldo -- --destino /ruta/externa    # recomendado: otro disco o una carpeta sincronizada
```

El respaldo usa la copia en caliente de SQLite (no hace falta detener la aplicación), copia los documentos y comprueba la integridad del resultado. Programe un respaldo diario, por ejemplo con cron:

```
15 3 * * * cd /ruta/lunett-gestion && npm run respaldo -- --destino /respaldos/lunett >> /var/log/lunett-respaldo.log 2>&1
```

**Recuperar:** detenga la aplicación y copie `lunett.db`, la carpeta `archivos/` y `claves-servidor.json` del respaldo dentro de `DATA_DIR`. Después, arranque la aplicación.

---

## 6. Puesta en marcha

1. Servidor con HTTPS: un proxy inverso (Caddy, Nginx) delante de `127.0.0.1:3000`. La cookie de sesión es `Secure` en producción.
2. Variables obligatorias, `npm run build`, `npm run usuario:crear`, `npm start` como servicio (systemd o pm2) con reinicio automático.
3. Primer uso:
   1. **Configuración** → proveedores y sus reglas (sin multiplicador no se sugiere precio).
   2. **Compras y facturas → Importar Excel de inventario**. Revise el mapeo de cada hoja, las fórmulas detectadas y los conflictos, y aplique. Las compras del Excel quedan como **referencias históricas**: no suman inventario.
   3. **Inventario y ventas → Inventario inicial** → registre sus existencias a mano o con el archivo exportado de Invoice Manager (indique la fecha de corte), revise la vista previa y aplíquela.
   4. **Conexiones** → configure WhatAlo, lea el catálogo y **vincule** los productos existentes con su código Lunett antes de proponer cambios.
4. Programe el respaldo diario.

---

## 7. Integraciones

### Lectura automática de facturas (Anthropic)
`EXTRACCION_PROVEEDOR=anthropic` y `ANTHROPIC_API_KEY`. Se envía el documento y se pide un resultado estructurado. Las instrucciones prohíben inventar valores: lo ilegible vuelve vacío y marcado como dudoso. La lectura solo crea un **borrador**. Para confirmar la compra hay que revisarlo, y los datos dudosos impiden confirmar hasta corregirlos o marcarlos como revisados. Está activado el respaldo automático de modelo del servidor (`fallbacks: "default"`) para el caso de que el modelo principal rechace una petición.

Las fotos tomadas con el celular que pesan mucho se reducen en el navegador antes de leerlas (lado máximo 2400 px, menos de 5 MB). Se guarda el **original intacto** y, aparte, la copia usada para la lectura; «Leer de nuevo» usa la misma copia.

Para activarla en Railway: cree una clave en console.anthropic.com → **API Keys** (cuenta de Anthropic Console con saldo; es distinta de la suscripción de claude.ai), añada `EXTRACCION_PROVEEDOR=anthropic` y `ANTHROPIC_API_KEY` en **Variables** y vuelva a publicar. `EXTRACCION_MODELO` es opcional.

### WhatAlo (www.lunettstudio.com)
- Se usa el **SDK oficial** `@whatalo/plugin-sdk` (API REST `https://api.whatalo.com/v1`, cabecera `X-API-Key`). Cree en el panel de WhatAlo una clave con permisos de lectura y escritura de productos, categorías e inventario.
- Nunca se crea otra tienda ni se cambia la página. Los productos existentes se **vinculan** a su código Lunett y conservan su identificador y URL.
- Todo cambio se muestra antes como vista previa y espera su aprobación. Más adelante puede activar la aprobación automática para productos con ficha aprobada.
- La API no admite claves de idempotencia. Antes de crear un producto se busca por SKU (código Lunett). Ante una respuesta incierta (tiempo agotado, error 5xx), se comprueba en la tienda antes de repetir.
- Si el producto cambió en la tienda después de la última lectura, la operación queda en **Conflicto**: no se sobrescribe sin su confirmación.
- **Limitaciones del proveedor:** la API no permite cambiar la categoría de un producto ya creado, así que ese cambio es manual. La API no devuelve la URL pública: se construye con la plantilla que usted indique (`https://…/{slug}`), que debe comprobar con un enlace real. Para enviar fotos, WhatAlo necesita descargarlas: hace falta `APP_URL_PUBLICA`, y solo se exponen las fotos aprobadas (no «Original») de productos para vender marcados para la web, mediante un enlace no adivinable.
- Las existencias se envían solo desde la última exportación de Invoice Manager ya aplicada, como cantidad absoluta, así que reintentar no descuenta dos veces.

### Simple Invoice Manager (Tacktile)
No hay una API pública documentada para esta aplicación. La integración es por archivos, **sin sincronización continua**:
- **Existencias y ventas:** expórtelas desde Invoice Manager y súbalas en *Inventario y ventas*. Las ventas se identifican por documento y línea: volver a importar el mismo archivo no las duplica.
- **Productos:** suba una vez la plantilla oficial de carga masiva que se descarga desde Invoice Manager y confirme sus columnas. La aplicación genera una copia rellenada con los productos que tienen precio vigente. Usted la carga en Invoice Manager y marca el paso como hecho.
- **Compras nuevas:** al confirmar una compra queda un paso manual con sus datos para registrarla en Invoice Manager. Puede anotar la referencia que le asigne Invoice Manager.
- Las compras históricas del Excel son referencias: no vuelven a sumar inventario.

### Excel / OneDrive
- La primera importación **no modifica el original**. Las fórmulas se leen como fórmulas y se distingue el resultado guardado en el archivo de los valores escritos a mano.
- Los precios aprobados en la aplicación quedan pendientes de anotar en el Excel. *Conexiones → Descargar precios pendientes para el Excel* genera una lista con hoja y fila de origen. La aplicación no escribe en su Excel.
- OneDrive: registre una aplicación en Microsoft Entra ID («Cuentas de cualquier directorio organizativo y cuentas personales de Microsoft»), con URL de redirección `APP_URL_PUBLICA/api/oauth/onedrive/callback` y permisos delegados **`Files.Read`, `User.Read`, `offline_access`** (solo lectura). La aplicación indica si la cuenta es personal o de empresa. Detecta cambios por la versión del archivo y crea una nueva vista previa de importación; nunca escribe, así que no hay ciclos de sincronización.

#### Cómo se lee «Inventario LUNETT.xlsx»
- **Columnas:** A = código Lunett; la segunda columna «Codigo…» (Codigo Roel, COD AV…) = código del proveedor. «Precio final» es el precio oficial. «Precio unitario FINAL» (costo × 2) se guarda solo como *precio sugerido*. «Costo final», «Costo unitario final» y «Costo c/desc» ya tienen el descuento aplicado: el descuento se deduce de ellos y no se vuelve a restar. «Regalo» es empaque. «Costo Total…» son importes de línea, no unitarios. «Cantidad actual» no se usa: el inventario viene de Invoice Manager. Impuesto 18 % y Tarjeta no se suman al costo: son gastos de venta, y sus fórmulas varían de fila en fila.
- **Hojas en otra moneda** (ROEL Colombia, FLORIPONDIA, AVE MARIA, ALIEXPRESS): el costo en pesos se toma de la columna «Costo unitario DOP» del Excel, sin recalcular la tasa. La compra queda en DOP y el valor original aparece en la traza.
- **Columna «Suplidor» y las de al lado:** contienen fechas, nombres de proveedor, números **PURnn**: la factura de compra que genera Invoice Manager al registrar los artículos. Se guarda como «Factura de Invoice Manager» de la compra y sirve para agruparla y ordenarla. Una línea con PUR ya está registrada en Invoice Manager; dos compras con el mismo PUR se avisan como duplicado, EXPnn y totales del grupo. Cada valor va a su lugar.
- **Fechas:**
  - Las fechas escritas como texto se leen como día/mes/año.
  - **Regla de Lunett: las fechas son siempre día/mes/año.** Esto vale para el Excel, la interfaz (dd/mm/aaaa, sin depender del idioma del navegador) y la lectura automática de facturas.
  - Las celdas de fecha con día ≤ 12 pueden tener día y mes invertidos por Excel. Se comparan con las compras vecinas (por PUR o por filas). Si solo la lectura día/mes/año encaja, la fecha se **corrige** y queda un aviso en la fila; esto puede desactivarse por hoja. Si no se puede decidir, queda *pendiente*.
  - Una fila sin fecha en un bloque continuo hereda la fecha como sugerencia.
  - Las ambiguas, las fuera de orden y las filas sin fecha nunca se deciden solas. Para las filas sin fecha puede elegir «Usar la fecha de la fila anterior».
  - Si corrige después la fecha en el Excel y vuelve a importar, la compra se reconoce y su fecha se completa sin duplicarla.
- **Piezas armadas:** una fila sin código debajo de un producto, cuando las fórmulas de ganancia suman ambas filas (por ejemplo una cadena bajo un dije), se marca como componente de esa pieza.
- **Hoja «Gastos»:** se sugiere ignorarla porque sus filas PUR son totales de compras que ya están en las hojas de proveedor. Sus fechas sí se usan para revisar el orden.
- **Precio vigente:** con una sola compra no hace falta fecha. Con varias, manda la más reciente por fecha y PUR, nunca la posición de la fila.

### Google Drive (fotos)
Proyecto en Google Cloud con la API de Drive habilitada y un cliente OAuth web. Redirección `APP_URL_PUBLICA/api/oauth/google_drive/callback`, permiso **`drive.readonly`**. Indique la carpeta de fotos en *Conexiones* e importe las imágenes desde *Fotos*.

---

## 8. Seguridad

- Acceso exclusivo para `OWNER_EMAIL`: contraseña con scrypt, sesión en cookie `HttpOnly`, cinco intentos cada 15 minutos.
- Cada operación se comprueba en el servidor: sesión obligatoria en toda la API y protección CSRF (cabecera propia y comprobación de origen en cada escritura).
- Los documentos privados solo se abren con enlaces firmados que caducan a los 5 minutos, están ligados a la sesión y no se guardan en caché.
- Los permisos de OAuth se guardan cifrados. Las claves solo están en el `.env` del servidor y los mensajes de error se limpian de secretos.
- Registro de actividad (auditoría) en *Configuración*.

---

## 9. Pruebas

`npm test` ejecuta 75 pruebas: prorrateo Medcrystal (RD$13 por unidad, total RD$12,000), repartos con centavos, impuestos incluidos, factura duplicada, reposición del mismo producto, selección del precio más reciente, fechas ausentes y compras empatadas, piezas compuestas, credenciales ausentes, fallos y reintentos de sincronización con WhatAlo (simulado), datos dudosos, acceso privado a documentos y datos, importación del Excel (incluida su estructura real: «Precio unitario FINAL», costo con descuento, fechas en «Suplidor», PUR, día/mes invertido, piezas armadas, hojas en COP/USD) y servicio de la interfaz.


### Asignación de códigos Lunett en una compra

Cada línea de la compra tiene un botón **Buscar** que abre el buscador de códigos (pantalla completa en el celular):

- Muestra código Lunett, descripción, proveedor, categoría, costo y precio de venta vigentes.
- Por defecto muestra solo los artículos del mismo proveedor o tienda (por ejemplo, «MED CRYSTAL» y «Medcrystal» cuentan como el mismo). También puede filtrar por categoría.
- Marca como **reutilizable** el código que coincide en proveedor, categoría, costo (neto o total por unidad) y precio de venta, aunque el diseño sea distinto.
- Si la ficha no tiene categoría, la deduce de la primera palabra de la descripción («Aretes larimar» → Arete) y la marca como «deducida». Nunca la guarda en la ficha.
- Antes de crear un código nuevo, muestra la secuencia de ese proveedor (prefijo, último número, siguiente libre y números sin usar). La propuesta solo se copia al campo; no se asigna sola.
- Si falta el precio de venta, la línea puede quedar con la **asignación pendiente**, con su motivo.
- Los cambios quedan en el borrador hasta pulsar «Guardar».
- Reutilizar un código no modifica su ficha. Un código nuevo crea su ficha al confirmar la compra, con la categoría elegida.
- Al aprobar precios, las líneas con precio aprobado y sin código se señalan con «Siguiente paso: Buscar código». Nunca se asigna un código ni se confirma la compra sin que usted lo pida.

### Precio sugerido de cada factura

En cada compra, la sección **«Precio sugerido de esta factura»** guarda en esa factura: envío total y su reparto, empaque por unidad, % de tarjeta y **% impuesto para precio sugerido** (todos aceptan cero). Para cada producto, aunque su código esté pendiente (fórmula vigente, versión 3):

- **Costo unitario** = costo neto de compra + impuesto de compra del proveedor que no esté ya incluido
- **Base** = costo unitario × 2
- **Precio sugerido** = base + envío por unidad + empaque por unidad + base × % tarjeta + base × % impuesto para precio sugerido

Dos impuestos distintos:

1. **Impuesto de compra del proveedor** (cabecera de la compra): forma parte del costo. «Incluido en el precio facturado»: no se suma otra vez. «Cobrado aparte: sumar al costo»: el importe de la factura se reparte entre los productos por valor neto, al centavo y una sola vez (si no hay importe, se usa el %). Cuenta en el total pagado y su cuadre.
2. **% impuesto para precio sugerido** (sección de precio): solo para calcular el sugerido. No aumenta el costo, el inventario ni lo pagado al proveedor.

El envío y el empaque se guardan aparte y no aumentan el costo del inventario. El envío cuenta en el total pagado; el empaque no.

**Otros cargos:** importe en pesos que se reparte con el mismo método que el envío. En las compras anteriores se sumaba al costo unitario; en las fórmulas 2 y 3 no entra en el costo ni en el sugerido. En todas las compras cuenta en el cuadre del total pagado. Como no tiene una función definida en la fórmula vigente, en las compras nuevas el campo está oculto mientras valga cero; un valor guardado se conserva y se muestra.

**Versiones de la fórmula** (columna `compras.formula_precio`; cada compra conserva la suya):

| Versión | Compras | Costo unitario | Base | Sugerido |
|---|---|---|---|---|
| vacía | anteriores | neto + envío + otros (+ empaque si se registró así) + impuesto agregado | (neto + envío) × 2 | base + % tarjeta + % impuesto + empaque |
| 2 | creadas entre el 11 y el 12/12/2026 | neto + impuesto agregado | neto × 2 | base + envío + empaque + porcentajes |
| 3 | nuevas (vigente) | neto + impuesto de compra no incluido | costo × 2 | base + envío + empaque + porcentajes |

Un borrador anterior pasa a la fórmula vigente solo si usted toca «Usar la fórmula vigente en este borrador»: se recalcula con los datos guardados, sin volver a leer la factura, y los precios finales no cambian. Las compras confirmadas no se pueden cambiar.

Ambos porcentajes van sobre la misma base. No hay redondeo comercial; solo se lleva al centavo. «Guardar y recalcular» actualiza los sugeridos y muestra el desglose por producto, sin volver a leer la factura. Los precios finales aprobados y los escritos sin aprobar se conservan.

**El empaque no es costo del producto.** El empaque solo se suma al precio sugerido: no aumenta el costo del inventario, el total de la factura ni su cuadre, y no crea gastos (el gasto real se registra aparte). Se muestra por separado en el desglose y en la exportación de precios para el Excel. Lo mismo vale para el «Regalo» del Excel al importar.

Esta regla vale **solo para compras creadas después del cambio**. Las compras confirmadas, las importadas del Excel y los borradores que ya existían conservan su costo tal como se guardó (con el empaque incluido cuando así se registró), también al consultarlos y exportarlos. La aplicación no corrige ni recalcula registros existentes. En un borrador antiguo, el cálculo con la regla vigente solo se guarda si usted toca «Guardar este cálculo» o edita la compra.

### Datos existentes y reimportación

Reimportar el Excel **no modifica** registros existentes: solo agrega compras nuevas. Las diferencias de precio, fecha, categoría o material, y las líneas nuevas dentro de una compra ya importada, se muestran como avisos («No se cambió»).

### Inventario

- **Existencias** = inventario inicial + entradas de compras confirmadas + ajustes − anulaciones. Cada movimiento tiene una clave única: confirmar dos veces, reintentar o reimportar no duplica cantidades.
- **Compras nuevas:** al tocar «Confirmar compra» se suman las cantidades de las líneas con código Lunett. Los borradores no suman. Una línea a la que se asigna el código después suma en ese momento, una vez. Anular una compra confirmada registra el movimiento inverso.
- **Compras históricas del Excel** y compras confirmadas antes de esta función: no suman existencias.
- **Inventario inicial:** a mano o desde el archivo exportado de Invoice Manager, con vista previa editable (código, descripción, cantidad). Se marcan para revisión los códigos vacíos, desconocidos o repetidos y las cantidades negativas o no enteras; no se resuelven solos y hay que corregirlos o excluirlos para aplicar. Se guarda la fecha de corte y se pueden marcar las compras que ese archivo ya incluye, para no contarlas dos veces. El mismo archivo no se puede aplicar dos veces.
- **Historial por código:** inventario inicial, entradas, anulaciones y ajustes con fecha y origen.
- **Ventas:** todavía no se descuentan de estas existencias. Las ventas importadas de Invoice Manager se muestran aparte.
- **Exportar inventario a Excel:** todo o filtrado por proveedor y categoría. Hoja «Inventario» (código, descripción, categoría, proveedor, cantidad, costo unitario, precio aprobado) y hoja «Conteo físico» sin costos, con columna vacía para contar. Encabezados repetidos en cada página, fecha de exportación y ajuste al ancho de la hoja. Solo lee datos: no cambia existencias ni usa servicios externos.

Esta fórmula se usa siempre que la factura tenga alguno de esos valores, o cuando el proveedor no tenga regla de precio. Solo si la factura los deja vacíos y el proveedor tiene una regla de precio, se usa esa regla (abajo).

### Regla de precio sugerido como en el Excel

En **Configuración → Reglas por proveedor**, «Regla de precio sugerido» ofrece:

- **Como el Excel, proveedor local** (MED CRYSTAL, ROEL SD 2, Valery, Piki…): costo de factura × 2 + regalo + ITBIS (solo si se confirma) + comisión de tarjeta sobre todo lo anterior y el envío por unidad. Reproduce la fila 204 de ROEL SD 2: 200 + 100 + 18 = RD$318.
- **Como el Excel, importación** (AliExpress, Floripondia…): (costo total en pesos + regalo) × ITBIS (solo si se confirma) × (1 + tarjeta) × 2. Reproduce la fila 48 de ALIEXPRESS: (162 + 100) × 1,06 × 2 = RD$555.44.
- **Multiplicador** (comportamiento anterior).

El ITBIS del precio de venta empieza «pendiente de confirmar» y no se suma hasta que usted elija «Sumarlo». El cálculo paso a paso se ve en cada línea. El precio sugerido nunca pasa solo a precio final: hay que copiarlo o escribirlo y pulsar «Aprobar precios finales». Una regla guardada con el nombre de la hoja (por ejemplo «MED CRYSTAL») se aplica también a compras escritas de otra forma («Medcrystal»), salvo que esa forma tenga su propia regla.

