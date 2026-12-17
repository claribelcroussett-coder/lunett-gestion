# 7. Validación y entrega

## Comandos

```bash
npm ci
npm test                          # vitest run: 15 archivos, 136 pruebas
npx tsc -p tsconfig.json --noEmit # tipos del servidor, la interfaz y las pruebas
npm run build                     # compila la interfaz
```

- Las pruebas usan una base SQLite **en memoria** (`tests/ayuda.ts → crearEntorno()`) con una cuenta de prueba. No tocan `DATA_DIR` ni servicios externos.
- WhatAlo usa una API simulada (`tests/whatalo-simulado.ts`).
- La lectura de facturas usa extractores simulados.

## Qué verifica cada archivo

| Archivo | Verifica |
|---|---|
| `tests/dominio.test.ts` | Prorrateo Medcrystal (RD$13 por unidad, total RD$12,000), reparto de centavos exacto, impuestos incluidos sin doble suma, impuesto agregado una sola vez, descuentos sin duplicar, importe total puesto como unitario, moneda y tasa, selección del precio vigente (reposición, fecha, secuencia, empates, fechas ausentes), piezas compuestas y ciclos |
| `tests/compras.test.ts` | Flujo por la API: confirmar una sola vez, impuesto ambiguo bloquea, aceptar diferencias, factura duplicada, mismo archivo dos veces, tipos de archivo, reposición y precio más reciente, lectura automática con datos dudosos y fallos |
| `tests/factura-precio.test.ts` | Reglas «como el Excel» (ROEL fila 204 = RD$318; ALIEXPRESS fila 48 = RD$555.44), factura → borrador → precio → código sin pasos automáticos, foto pesada, fórmulas por factura (versiones 1, 2 y 3), botón de fórmula vigente que solo cambia ese borrador y conserva el precio aprobado, impuesto de compra cobrado aparte repartido una vez |
| `tests/codigos.test.ts` | Buscador de códigos: reutilizable solo si coinciden proveedor, categoría, costo y precio; secuencia y siguiente libre sin asignar; asignación pendiente; no modifica fichas existentes |
| `tests/excel.test.ts` | Importador del Excel con la estructura real (columnas, fórmulas sin modificar el original, PUR, fechas día/mes/año, filas heredadas, costos sin doble descuento), reimportar sin modificar, Invoice Manager por archivos, catálogo, fotos |
| `tests/inventario.test.ts` | Consultar no guarda; los borradores anteriores conservan su criterio; las compras confirmadas no generan movimientos retroactivos; entradas al confirmar, anulación inversa, código asignado después; inventario inicial a mano y con archivo (revisión, conciliación, no aplicar dos veces); exportación a Excel (dos hojas, filtros, encabezados repetidos, solo lectura) |
| `tests/borrador-ajustes.test.ts` | Borrador con fórmula anterior como el de Medcrystal: antes 730 (empaque en el costo); con la vigente costo 600 y sugerido 1,630 + envío; tabla y desglose iguales y partes que suman el sugerido; RD$390 repartidos solo entre las cantidades del borrador, aun con una línea incompleta; otras compras e históricas intactas; envío por valor neto exacto (RD$390), redistribuido al quitar una línea, fuera del costo y de la base; compras nuevas por valor neto; sugerido y precio final guardados sin aprobar, conservados al recalcular y al pasar a la fórmula vigente, sin exigir código |
| `tests/respaldos.test.ts` | ZIP completo verificado con base, facturas, fotos y logotipo sin cambiar datos; claves solo si se piden; rutas cerradas sin sesión y nombres inseguros rechazados; comprobación de ZIP correcto, alterado y no-ZIP; restauración en carpeta nueva con la aplicación funcionando y sin sobrescribir en silencio; no restaura un respaldo dañado; al arrancar con una migración pendiente copia primero y luego migra; si la copia falla no migra |
| `tests/catalogo-ajustes.test.ts` | Foto autorizada obligatoria; nombre comercial (sin exponer el interno); categorías en bloque y sugerencia que no se guarda sola; colecciones con descripción, orden, visibilidad y portada; enlaces del pie y dominio público; precios sin decimales; diferencias de existencias de Invoice Manager sin tocar productos, fotos, precios ni publicación; alerta de antigüedad; persistencia de fotos, logotipo y configuración tras reiniciar |
| `tests/catalogo-digital.test.ts` | Catálogo público: solo publicados con precio final vigente y existencia; lista blanca de campos (sin costos, proveedores, facturas, notas ni cantidades); rutas administrativas cerradas sin sesión; cerrado/vista previa; requisitos para abrirlo; verificar selección sin revelar cantidades; precio, descripción, agotado, reposición, ocultar y archivar al momento; fuente Invoice Manager; no altera compras ni inventario; fotos visibles, optimizadas (1600/640 px) y sin metadatos; reemplazar y ocultar retiran el enlace; empaques no publicables; respaldo antes de migrar |
| `tests/pdf-compra.test.ts` | PDF interno de compra: costo de compra y precio de venta aprobado separados, totales sin precios de venta, «Pendiente» en lo que falta; descargarlo no cambia ninguna tabla; compra confirmada con valores guardados; rechazo para históricas, anuladas y sin sesión |
| `tests/integraciones.test.ts` | Credenciales ausentes, OAuth con PKCE, WhatAlo simulado (vincular, crear sin duplicar, respuesta incierta, reintentos, conflictos, existencias), secretos fuera de los errores |
| `tests/acceso.test.ts` | Sin sesión no hay datos, CSRF, solo la cuenta propietaria, documentos con enlace firmado, cerrar sesión, panel sin datos inventados |
| `tests/fechas-web.test.ts` | Campo de fecha del celular: solo números, barras automáticas, fechas imposibles |
| `tests/interfaz.test.ts` | El servidor entrega la interfaz compilada |

**No hay pruebas automáticas de:** la API real de Anthropic, WhatAlo real, OneDrive o Google reales, ni el despliegue en Railway.

**Recorridos manuales:** se hicieron con Playwright (iPhone 13 simulado) sobre copias locales de los datos. Los guiones no forman parte del repositorio.

**Comprobación de que un cambio no toca datos existentes:**
1. Tomar una copia de la base.
2. Recorrer la aplicación.
3. Comparar, fila por fila, `compras`, `lineas_compra` y `productos` antes y después.

## Ejemplos ficticios

### Compra de prueba Medcrystal (prorrateo)

Archivo `tests/fixtures/compra-prueba-medcrystal.json`. Son líneas **inventadas**: solo reproducen los totales del caso de la especificación.

- Mercancía RD$11,610; envío RD$390 por cantidad entre 30 unidades = **RD$13** por unidad.
- Total con envío: **RD$12,000**. Impuesto incluido: no se suma otro 18 %.

### Fórmula vigente

Ver el ejemplo completo en [02-reglas-de-negocio.md](02-reglas-de-negocio.md#ejemplo-ficticio-versión-3). Caso corto, con impuesto incluido:
- Datos: neto RD$350, envío RD$10, empaque RD$25, tarjeta 5 %, impuesto para precio 18 %.
- Costo = 350. Base = 700.
- Sugerido = 700 + 10 + 25 + 35 + 126 = **RD$896.00**.

### Inventario inicial (vista previa ficticia)

| Código | Cantidad | Revisión |
|---|---|---|
| M17 | 3 | Bien |
| ZZ999 | 2 | Código desconocido → corregir o excluir |
| M18 | −1 | Cantidad negativa → corregir |
| (vacío) | 4 | Código vacío → corregir o excluir |
| M17 | 1 | Código repetido → excluir una |

«Aplicar» se rechaza con la lista de problemas hasta que se resuelven. La aplicación no los corrige sola.

### Importación del Excel (ficticia)

Una hoja de proveedor con las columnas «Código», «Codigo proveedor», «Descripción», «Cantidad», «Costo», «Precio final» y «Fecha». Las filas con el mismo código y fechas distintas se importan como **reposiciones** del mismo producto. El precio vigente es el de la compra más reciente por fecha y secuencia.

## Commit documentado

- Código documentado: commit **`d0c9e43`**, del 11/12/2026 a las 23:26 UTC, en la rama `main`.
- Fecha de esta documentación: 12/12/2026. Esta tarea solo agregó documentación: no cambió el comportamiento ni los datos.
