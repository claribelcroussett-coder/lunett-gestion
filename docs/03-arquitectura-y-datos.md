# 3. Arquitectura y datos

## Tecnologías

| Parte | Tecnología |
|---|---|
| Lenguaje | TypeScript (ESM), Node.js 22 o superior; se ejecuta con `tsx`, sin compilar el servidor |
| Servidor HTTP | Fastify 5, con `@fastify/cookie`, `@fastify/multipart` y `@fastify/static` |
| Validación | zod 4 |
| Base de datos | SQLite con `better-sqlite3`, en modo WAL y con claves foráneas activas |
| Dinero | `decimal.js`. Los importes se guardan en **centavos enteros** (`*_cent`) y los porcentajes como texto decimal |
| Excel | `exceljs`; CSV con `csv-parse` |
| Interfaz | React 19 + React Router 7, compilada con Vite 8 a `dist/web` |
| Lectura de facturas | `@anthropic-ai/sdk` (API de Claude) |
| WhatAlo | SDK oficial `@whatalo/plugin-sdk` 1.5.0 |
| Pruebas | vitest 5 (más Playwright para recorridos manuales en celular simulado; no forma parte de `npm test`) |

## Estructura de carpetas

```
src/server/
  index.ts             arranque: configuración, claves del servidor, cuenta inicial, escucha
  app.ts               crea Fastify, sesión, CSRF, registra rutas y sirve la interfaz
  config.ts            lee variables de entorno (.env opcional) y genera claves del servidor
  contexto.ts          objeto compartido: db, config, almacén de documentos, extractor, firmador
  db.ts                abre SQLite y aplica las migraciones pendientes
  migraciones/         001…007 *.sql (solo se agregan; nunca se editan las aplicadas)
  cli/                 crear-usuario, migrar, respaldo
  dominio/             cálculo puro, sin base de datos:
    costos.ts            costos, prorrateo, impuestos, fórmulas de precio (versiones 1, 2 y 3)
    precioExcel.ts       reglas de precio que reproducen las fórmulas del Excel
    precios.ts           selección del precio vigente (fecha + secuencia)
    dinero.ts            centavos, reparto exacto por mayor residuo
    fechas.ts            fechas día/mes/año y números PUR
    componentes.ts       piezas armadas: costo y ciclos
  servicios/           lógica con base de datos:
    compras.ts           crear, editar, recalcular, confirmar, anular, aprobar precios, fórmula vigente
    facturas.ts          recibir una factura, deduplicar por huella, lectura automática
    extraccion.ts        cliente de lectura con Claude (salida JSON estructurada)
    codigos.ts           buscador de códigos y secuencias por proveedor
    excel.ts             importador del Excel histórico (análisis, mapeo, vista previa, aplicar)
    inventario.ts        movimientos, existencias, inventario inicial (cortes), ajustes
    exportarInventario.ts  libro Excel de inventario y conteo físico
    invoiceManager.ts    plantilla oficial de productos y archivo de carga
    productos.ts, documentos.ts, seguridad.ts, sync.ts, tablas.ts
  integraciones/
    whatalo.ts           catálogo, vincular, crear, actualizar, existencias (con verificación remota)
    oauth.ts             OneDrive y Google Drive (OAuth con PKCE, solo lectura)
  rutas/               endpoints HTTP: auth, compras, catalogo, importaciones, inventario, conexiones, panel
src/web/
  main.tsx             menú y rutas de la interfaz
  api.ts               cliente HTTP (cabecera x-lunett) y copia reducida de fotos
  util.tsx             formatos (RD$, fechas d/m/a), campos de fecha y pesos, avisos
  paginas/             Inicio, NuevaCompra, Compras, CompraDetalle, Productos, ProductoDetalle,
                       Fotos, Componentes, Inventario, InventarioInicial, Importacion, Conexiones, Configuracion
  componentes/         SelectorCodigo (buscador de códigos), ExistenciasLunett
  estilos.css          estilo marfil, beige, negro y dorado
tests/                 pruebas vitest y ayuda.ts (entorno con base en memoria)
Dockerfile, docker-entrypoint.sh, .env.example, README.md, DESPLIEGUE.md, CONTINUIDAD.md, docs/
```

## Base de datos

- **Archivo:** `DATA_DIR/lunett.db`. En Railway, `DATA_DIR=/data`, sobre un volumen persistente montado en `/data`.
- **Migraciones:**
  - Al arrancar, `db.ts` aplica en orden los archivos `NNN_*.sql` que falten y los anota en la tabla `migraciones`.
  - **Regla:** nunca editar una migración ya publicada. Crear otra nueva, con número siguiente, que solo **agregue** columnas o tablas.
  - `npm run migrar` las aplica a mano.

| Migración | Qué agrega |
|---|---|
| 001_inicial | Esquema base: usuarios, sesiones, configuración, proveedores, reglas, documentos, compras, líneas, productos, componentes, fotos, identificadores externos, catálogo WhatAlo, importaciones, existencias de IM, ventas, gastos, operaciones de sincronización, conexiones, auditoría |
| 002_excel_real | `lineas_compra.costo_origen_excel` e índices por hoja y PUR |
| 003_asignacion_codigos | `lineas_compra.categoria_propuesta` y `codigo_pendiente_motivo` |
| 004_lectura_y_regla_excel | `compras.documento_lectura` (copia reducida) y columnas de regla de precio por proveedor |
| 005_precio_por_factura | `compras.empaque_unitario_cent`, `tarjeta_pct`, `impuesto_venta_pct` |
| 006_inventario | `compras.empaque_separado`, `inventario_cortes`, `inventario_corte_lineas`, `inventario_corte_compras`, `movimientos_inventario` |
| 007_formula_precio_2 | `compras.formula_precio` (vacío = anterior, 2, 3) |
| 010_catalogo_ajustes | `productos.nombre_comercial` (nombre público) y `colecciones.portada_documento`. Solo agrega |
| 009_catalogo_digital | Catálogo Digital: columnas de publicación en `productos`, visibilidad y enlace propio en `fotos`, tablas `colecciones` y `producto_colecciones`. Solo agrega. Antes de aplicar migraciones pendientes se guarda una copia completa de la base en `DATA_DIR/respaldos/` |
| 008_ajustes_precio | `lineas_compra.precio_sugerido_ajustado_cent` (sugerido escrito a mano; recalcular no lo pisa) y `precio_final_propuesto_cent` (precio final guardado sin aprobar). Solo agrega columnas |

### Tablas y relaciones principales

```
proveedores 1─* compras 1─* lineas_compra *─1 productos (por codigo_producto, sin FK estricta)
proveedores 1─1 reglas_proveedor
compras *─1 documentos (documento_original, documento_lectura)
productos 1─* fotos *─1 documentos
productos 1─* componentes (producto final ↔ componente, con cantidad)
productos 1─* identificadores_externos (whatalo / invoice_manager: id externo y URL)
importaciones 1─* filas_importadas (hoja, fila, archivo, clasificación)
importaciones 1─* existencias (instantánea de IM)   importaciones 1─* ventas
inventario_cortes 1─* inventario_corte_lineas;  inventario_cortes *─* compras (inventario_corte_compras)
movimientos_inventario *─1 productos, compras, lineas_compra, inventario_cortes
operaciones_sync (registro de cada operación externa, con clave de idempotencia única)
auditoria (quién hizo qué y cuándo)
```

**Estados de una compra:**

| Estado | Significado |
|---|---|
| `borrador` / `en_revision` | Editable |
| `confirmada` | Congelada; suma al inventario |
| `referencia_historica` | Importada del Excel; congelada; no suma al inventario |
| `anulada` | Anulada; registra la resta en el inventario si había sumado |

**Columnas clave de `lineas_compra`:**
- `costo_unitario_neto_cent`
- `envio_unitario_cent`
- `empaque_unitario_cent`
- `impuesto_unitario_cent`
- `costo_unitario_total_cent`: el costo del producto según la versión de fórmula de su compra.
- `precio_sugerido_cent`
- `precio_venta_final_cent` y `precio_estado` (pendiente o aprobado)
- `calculo_traza`: la traza paso a paso, en JSON.
- `origen_hoja`, `origen_fila`, `origen_archivo`: el origen en el Excel.

## Documentos

- **Ubicación y escritura:** `DATA_DIR/archivos/<categoría>/<2 primeros caracteres del id>/<id>.<ext>`. La escritura es atómica: se crea un archivo temporal y luego se renombra.
- **Metadatos:** en `documentos` (nombre original, tipo, tamaño, SHA-256, categoría).
- **Categorías:** factura, foto, excel, plantilla, exportacion, otro.
- **Acceso:** con sesión iniciada y un **enlace firmado que vence a los 5 minutos** (`GET /api/documentos/:id/enlace` → `/api/archivos/:id?e=…&f=…`).
- **Fotos para WhatAlo:** las fotos aprobadas tienen un token público aleatorio (`/publico/fotos/:token`), porque WhatAlo tiene que descargarlas.
- **Lecturas de facturas:**
  - El JSON extraído se guarda en `compras.extraccion_json` y las alertas en `extraccion_alertas`.
  - La copia reducida de una foto se guarda como documento aparte, en `compras.documento_lectura`.
  - El original no se modifica.

## Inventario

- **Libro de movimientos:** `movimientos_inventario`, con `clave` única (el reintento usa `ON CONFLICT DO NOTHING`). Claves:
  - Entrada por compra: `compra:{id}:linea:{id_linea}:entrada`.
  - Anulación: `…:anulacion`, con cantidad negativa.
  - Inventario inicial: `corte:{id}:{código}`.
  - Ajuste: `ajuste:{clave generada en el navegador}`.
- **Existencia de un código:**
  - Se parte del inventario inicial más reciente.
  - Se suman los ajustes posteriores a la fecha de corte.
  - Se suman las entradas de compras **no** conciliadas con ese corte.
  - Una compra conciliada (marcada como ya incluida en el archivo) solo cuenta si es posterior al corte.
  - Sin inventario inicial, la existencia es la suma de todos los movimientos.
- **Instantáneas de Invoice Manager (consulta):** la tabla `existencias` guarda los archivos de IM importados antes de esta función. Se usa en el panel y para enviar existencias a WhatAlo. Esas instantáneas **no** son las existencias de Lunett Gestión (ver pendientes).

## Qué modifica datos y qué solo consulta

**Solo consulta (no escribe nada):**
- Todos los `GET`, incluido `GET /api/compras/:id`, que recalcula en memoria.
- La exportación de inventario a Excel.
- Buscar códigos.
- El historial de un código.

**Escribe, siempre por una acción de la propietaria:**

| Acción | Efecto |
|---|---|
| Subir factura (`POST /api/compras/factura`) | Crea documento y borrador; puede llamar a la API de lectura |
| «Leer de nuevo» (`POST /api/compras/:id/extraer`) | Llama a la API y **reemplaza las líneas del borrador** |
| Editar cabecera o líneas, «Guardar y recalcular» | Guarda el borrador y su cálculo |
| «Guardar este cálculo» (`/recalcular`) | Guarda el cálculo actual de un borrador |
| «Usar la fórmula vigente» (`/formula-vigente`) | Pasa ese borrador a la versión 3 y lo recalcula |
| Aprobar precios (`/precios`) | Fija precios finales; crea una operación «pendiente manual» hacia el Excel |
| Confirmar (`/confirmar`) | Congela la compra, crea fichas nuevas, suma inventario, registra el paso manual de IM |
| Anular (`/anular`) | Marca anulada y registra la resta en el inventario |
| Asignar código en una compra confirmada | Solo el código, y su entrada de inventario si no la tenía |
| Importar el Excel (aplicar) | Agrega compras históricas, productos, ventas, gastos y componentes **nuevos**; no modifica los existentes |
| Inventario inicial (aplicar), ajustes | Agregan movimientos |
| Importaciones de IM (existencias y ventas) | Agregan instantáneas y ventas, sin duplicarlas |
| Productos, fotos, componentes, reglas por proveedor | Editan esas fichas |
| WhatAlo: ejecutar operaciones aprobadas | Escribe en la tienda remota |

Cada acción que escribe queda en `auditoria`.

## Seguridad

- **Acceso:** una sola cuenta (`OWNER_EMAIL`). Las contraseñas se guardan con hash scrypt.
- **Sesión:** cookie `httpOnly`, marcada como `secure` en producción.
- **CSRF:** toda escritura exige la cabecera `x-lunett: 1`, y se comprueba el origen con `APP_URL_PUBLICA` si está definida.
- **Permisos:** se verifican en el servidor en cada ruta.
- **Credenciales OAuth:** se guardan cifradas con `APP_ENCRYPTION_KEY`.
- **Secretos:** nunca se escriben en los registros ni en los errores guardados (lo comprueba `tests/integraciones.test.ts`).
