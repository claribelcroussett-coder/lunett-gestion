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
4. Tiene **precio final vigente**: el precio final aprobado de la compra confirmada más reciente, la misma regla del resto de la aplicación. **Nunca el precio sugerido.**
5. Tiene **existencia mayor que cero** en la fuente elegida.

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

## Pendiente

- Subir el logotipo original.
- Elegir la fuente de existencias.
- Escribir el WhatsApp comercial.
- Revisar la vista previa y abrir el catálogo.
- Elegir las fotos visibles de cada artículo.
- Si la fuente es el inventario de Lunett Gestión: decidir cómo se descuentan las ventas (hoy, con ajustes).
