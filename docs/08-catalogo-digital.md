# 8. Catálogo Digital Lunett

Catálogo público para clientes, conectado al inventario de Lunett Gestión. **No hay una segunda base de productos**: el catálogo es una vista de solo lectura de `productos`, `fotos`, el precio final vigente (compras confirmadas) y las existencias.

## Dirección y acceso

| Dirección | Para quién | Qué muestra |
|---|---|---|
| `/catalogo` | Clientes, sin cuenta ni aplicación | Inicio: búsqueda, categorías, filtros, orden, destacados, colecciones y todas las piezas |
| `/catalogo/p/<código>` | Clientes | Ficha del artículo, con galería, ampliación, cantidad, favoritos y compartir |
| `/catalogo/categoria/<slug>` | Clientes | Piezas de una categoría (enlace para compartir) |
| `/catalogo/coleccion/<slug>` | Clientes | Piezas de una colección (enlace para compartir) |
| `/catalogo/favoritos`, `/catalogo/seleccion` | Clientes | Favoritos y selección: se guardan solo en el teléfono del cliente (`localStorage`) |
| «Catálogo Digital» (menú de administración) | Propietaria | Configuración, artículos publicados y pendientes, publicación en bloque, colecciones, enlaces |

- **Cerrado por defecto.** Mientras no se abra, los clientes ven «El catálogo no está disponible por ahora». La propietaria, con su sesión iniciada, ve todo como vista previa.
- **Para abrirlo hacen falta:** la fuente de existencias elegida y el WhatsApp comercial. El servidor lo exige.

## Qué artículo aparece

Aparece si cumple todo esto, en el momento de la consulta (`servicios/catalogoDigital.ts`, `motivosNoVisible`):

1. Está publicado (`productos.catalogo_publicado = 1`).
2. Es «producto para vender»; los empaques y los artículos de uso interno no se publican.
3. No está archivado y tiene nombre.
4. Tiene **al menos una foto autorizada** («Visible en el catálogo»).
5. Tiene **precio final vigente**: el precio final aprobado de la compra confirmada más reciente, la misma regla del resto de la aplicación. **Nunca el precio sugerido.**
6. Tiene **existencia mayor que cero** en la fuente elegida.

Los agotados se ocultan solos y vuelven a aparecer cuando tienen existencia, si siguen publicados. No hay sincronización que ejecutar: cada cambio de precio, foto, descripción, existencia o publicación se ve en la siguiente consulta. La página del cliente vuelve a pedir los datos al volver a ella y cada dos minutos.

## Fuente de existencias (decisión de la propietaria)

| Opción | De dónde sale | Ventaja | Límite |
|---|---|---|---|
| Inventario de Lunett Gestión (`lunett`) | Libro de movimientos: inventario inicial + compras confirmadas + ajustes | Se actualiza al momento | Las ventas de Invoice Manager **no** se descuentan solas: hay que registrar un ajuste |
| Existencias de Invoice Manager (`invoice_manager`) | Último archivo de existencias de IM aplicado | Refleja las ventas de IM | Solo cambia al importar un archivo nuevo |

Enviar una selección por WhatsApp **no** descuenta inventario. El descuento sigue el proceso administrativo de siempre.

## Seguridad (en el servidor, no solo en la pantalla)

- **Rutas públicas:** `GET /api/publico/catalogo`, `GET /api/publico/catalogo/productos/:codigo`, `POST /api/publico/catalogo/verificar`, `GET /publico/catalogo/fotos/:token/:variante`, `GET /publico/catalogo/logo` y la página `/catalogo/*`. Todo lo demás bajo `/api` sigue exigiendo sesión.
- **Lista blanca de campos.** Cada producto público se arma campo por campo (`aPublico`) con: código, nombre, descripción comercial, material, categoría, colecciones, temporada, precio final, disponible (sí/no), destacado, novedad, fecha de publicación y fotos.
- **Nunca salen** costos, proveedores, facturas, márgenes, notas internas, compras ni cantidades exactas.
- **Verificar la selección** responde solo «disponible» y «cantidad suficiente» (sí/no). No dice cuántas unidades hay.
- **Fotos:** solo las marcadas «Visible en el catálogo», de productos publicados.
  - Cada una tiene un enlace propio (`token_catalogo`) que se retira al ocultarla y cambia al reemplazarla.
  - Los originales siguen siendo privados.
- **Límite de solicitudes** por dirección en las rutas públicas.
- **Pruebas:** `tests/catalogo-digital.test.ts` comprueba todo lo anterior.

## Fotos

- **Carga:** se suben varias a la vez desde la ficha del producto, en el celular o la computadora. Se valida que sean imágenes reales: JPG, PNG o WebP.
- **Opciones por foto:** principal, orden (← →), reemplazar (conserva lugar y opciones), eliminar, «Visible en el catálogo» y ampliar.
- **Optimización automática** (`servicios/imagenes.ts`, con la librería `sharp`):
  - El original no se toca.
  - Se generan versiones WebP de 640 px (miniatura) y de 1600 px (web y ampliación).
  - Se corrige la orientación y se quitan los metadatos: cámara, GPS y fecha.
  - La caché se guarda en `DATA_DIR/cache-imagenes/` y se puede borrar sin perder nada.
- **Las fotos existentes se conservan.** Empiezan como no visibles en el catálogo: se eligen una por una.

## WhatsApp

El cliente arma su selección (hasta 10 unidades por artículo). La aplicación comprueba en el servidor la disponibilidad y el precio vigente. Después, el botón abre `https://wa.me/<número>?text=…` con este mensaje:

```
Hola, Lunett. Me gustaría pedir esta selección:

1. <nombre>
Código: <código>
Cantidad: <n>
Precio unitario: RD$…
Subtotal: RD$…
<enlace del artículo>

Total: RD$…
```

## Identidad visual

- **Logotipo:**
  - Se usa solo el logotipo original que suba la propietaria en «Catálogo Digital → Logotipo».
  - Se sirve tal cual: sin recortar, recolorear ni cambiar proporciones.
  - Sin logotipo, el encabezado muestra solo la palabra «Catálogo»; no se inventa ningún logotipo.
- **Estilo:** blanco, marfil, beige y dorado champán; tipografías Cormorant Garamond e Inter, incluidas en la aplicación (sin servicios externos).
- **Celular primero:** dos columnas en el celular, tres o cuatro en la computadora.
- **Enlaces compartidos:** llevan vista previa (título, precio y foto) mediante etiquetas Open Graph generadas por el servidor.

## Datos y migración

- **Migración `009_catalogo_digital.sql`** (solo agrega):
  - `productos`: `catalogo_publicado`, `catalogo_publicado_en`, `catalogo_destacado`, `catalogo_novedad`, `temporada`;
  - `fotos`: `visible_catalogo`, `token_catalogo`;
  - tablas nuevas `colecciones` y `producto_colecciones`.
- **Valores iniciales:** nada publicado y ninguna foto visible.
- **Descripción comercial:** es el campo existente `descripcion_web`, el mismo para el catálogo y para WhatAlo.
- **Configuración** en la tabla `configuracion`:
  - `catalogo_habilitado`, `catalogo_whatsapp`, `catalogo_fuente_existencias`, `catalogo_titulo`;
  - `catalogo_logo_documento`.
- **Respaldo automático antes de migrar** (`db.ts`, `respaldarAntesDeMigrar`): si hay migraciones pendientes en una base con datos, primero se guarda una copia completa en `DATA_DIR/respaldos/antes-de-migrar_<fecha>_<migración>.db`. Si la copia falla, no se migra.

## Ajustes del 17/12/2026

- **Logotipo:** el que suba la propietaria reemplaza la palabra «Catálogo» en el encabezado y aparece en el pie. Se sirve tal cual.
- **Pie de página:** enlaces configurables a Instagram (`@usuario` o enlace), WhatsApp (el número comercial) y sitio web (por defecto `https://www.lunettstudio.com`). Se cambian en Catálogo Digital → Configuración.
- **Precios para el público** sin decimales cuando son enteros (RD$700), con dos si no (RD$700.50). La administración conserva los decimales.
- **Nombre comercial** (`productos.nombre_comercial`): el que ven los clientes. Si está vacío se usa el nombre de la ficha. El nombre interno y el código no cambian, y el nombre interno no se envía al público cuando hay comercial.
- **Categorías:**
  - se corrigen una por una en la ficha o en bloque en Catálogo Digital (seleccionar → «Cambiar categoría»);
  - para los artículos sin categoría, la tabla muestra una sugerida a partir del nombre («¿Arete?»). La sugerencia no se guarda sola: solo con «Aplicar categoría sugerida», que pide confirmación;
  - todos los cambios quedan en la auditoría.
- **Fotos:**
  - Fotos → «Subir y asignar fotos» permite elegir muchas a la vez y asignar cada una a su código. Si el nombre del archivo contiene el código («A001-2.jpg»), se propone solo;
  - se puede marcar la visibilidad en el catálogo y hacer principal la primera foto de cada artículo.
- **Editar desde la tabla:** el botón «Editar» abre la ficha del producto directamente en su sección «Catálogo digital».
- **Colecciones:** nombre, descripción, orden, visibilidad y portada propia (optimizada; si no hay, se usa la primera foto de sus artículos). La portada de una colección inactiva no se sirve.
- **Enlaces:**
  - **Fijos:** se pueden copiar los de productos, categorías y colecciones.
  - **Con filtros:** se arman con el constructor «Enlace con filtros» (por ejemplo `/catalogo/categoria/broches?max=1500`). En el catálogo, el botón de compartir junto a «Filtrar» comparte la búsqueda actual.
  - **Dominio:** usan `APP_URL_PUBLICA` si está configurada; si no, el dominio desde el que se abre la aplicación (en Railway, el público). En un equipo local se avisa que los enlaces dirían «localhost».
- **Existencias de Invoice Manager:**
  - antes de confirmar una importación se muestran las diferencias con la anterior: cuántos cambian, se agotan, vuelven a tener existencia, son nuevos, ya no aparecen o no existen en Lunett Gestión;
  - al confirmar solo se guarda la foto de existencias del archivo: no se crean ni modifican productos, fotos, descripciones, nombres comerciales, precios ni la publicación (`aplicarIM`, comprobado en `tests/catalogo-ajustes.test.ts`).
- **Fecha de la última importación y alerta:** Catálogo Digital muestra la fecha y la hora de la última importación. Catálogo Digital e Inicio avisan cuando las existencias llevan más días sin actualizarse que los configurados (por defecto 7).
- **Persistencia:** la base de datos, los documentos (fotos, logotipo, portadas) y la caché de imágenes están en `DATA_DIR` (`/data` en Railway, el volumen). Una prueba reinicia la aplicación con la misma carpeta y comprueba que la configuración, las fotos y el logotipo siguen disponibles.

## Preparación para un módulo de ventas propio (no desarrollado)

La arquitectura queda lista para agregarlo sin rehacer lo existente:

- **Existencias:** `disponibilidad()` (`servicios/catalogoDigital.ts`) es el único punto que decide cuántas unidades hay. Una venta propia sería un movimiento nuevo en `movimientos_inventario` (por ejemplo, tipo `venta`, con clave única para no descontar dos veces), y bastaría con elegir la fuente «Inventario de Lunett Gestión».
- **Ventas:** ya existe la tabla `ventas` (hoy, ventas importadas de Invoice Manager, sin duplicados por documento y línea). Un módulo propio agregaría las tablas `clientes`, `facturas_venta` y `lineas_venta` (con descuentos y método de pago) y generaría el PDF con `pdfkit`, como el PDF interno de compras.
- **Pedidos del catálogo:** el mensaje de WhatsApp ya lleva código, cantidad y precio unitario vigente. Un pedido podría convertirse en un borrador de venta sin volver a escribir los artículos.
- **Mientras tanto:** las ventas se siguen registrando en Invoice Manager y el catálogo usa sus existencias.

## Pendiente

- Subir el logotipo original.
- Elegir la fuente de existencias.
- Escribir el WhatsApp comercial.
- Revisar la vista previa y abrir el catálogo.
- Elegir las fotos visibles de cada artículo.
- Si la fuente es el inventario de Lunett Gestión: decidir cómo se descuentan las ventas (hoy, con ajustes).
