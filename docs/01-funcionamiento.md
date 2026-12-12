# 1. Objetivo y funcionamiento

## Qué resuelve

Lunett Studio vende accesorios y joyería. Antes de esta aplicación, la propietaria trabajaba con cuatro herramientas separadas:

- **«Inventario LUNETT.xlsx»** (en OneDrive): compras, costos y precios. Es la fuente oficial del precio final.
- **Simple Invoice Manager** (de Tacktile): compras, inventario, facturación y ventas. Es la fuente oficial de las existencias y las ventas.
- **WhatAlo**: administra la tienda www.lunettstudio.com.
- **Google Drive**: fotos de los productos.

Lunett Gestión permite cargar cada factura de compra una sola vez, revisarla, calcular costos con trazabilidad, aprobar precios y asignar códigos Lunett. Después, esos datos se llevan a los demás sistemas con vista previa y aprobación manual. Es una aplicación privada: solo entra una cuenta.

## Conceptos y cómo se relacionan

| Concepto | Qué es | Dónde vive |
|---|---|---|
| **Compra** | Cabecera de una factura de proveedor: proveedor, número, fecha, moneda, envío, totales y estado. | Tabla `compras` |
| **Línea de compra** | Cada artículo de la factura: cantidad, costo, descuento, cálculo, código y precio. | Tabla `lineas_compra` |
| **Código Lunett** | Identifica un producto (por ejemplo `M87`). Es distinto del código del proveedor. Un mismo código puede tener muchas compras (reposiciones). | Tabla `productos` (campo `codigo`); `lineas_compra.codigo_producto` |
| **Producto** | Ficha única por código Lunett: nombre, categoría, material, tipo (venta, empaque o uso interno), fotos, publicación. | `productos`, `fotos`, `componentes`, `identificadores_externos` |
| **Precio vigente** | Precio final aprobado de la compra confirmada más reciente de ese código, elegida por fecha y secuencia, no por fila. Si falta la fecha o hay un empate ambiguo, queda pendiente de revisión. | Se calcula en `src/server/dominio/precios.ts` |
| **Inventario** | Libro de movimientos: inventario inicial, entradas por compras confirmadas, anulaciones y ajustes. | `movimientos_inventario`, `inventario_cortes*` |
| **Ventas** | Se importan desde archivos exportados de Invoice Manager. **Todavía no se descuentan de las existencias.** | Tabla `ventas` |
| **Gastos** | Solo existe la tabla y la importación de filas de gastos del Excel. **No existe la pantalla de «Gastos operacionales».** | Tabla `gastos` |

Un producto se crea cuando se confirma una compra con un código nuevo, al importar el Excel o desde la pantalla Productos. Reutilizar un código existente solo agrega la compra a su historial y no modifica su ficha.

## Flujo completo de una factura

1. **Subir la factura** en *Nueva compra*: PDF, JPG o PNG, o foto con la cámara del celular.
   - El original se guarda en el almacenamiento privado, con su huella SHA-256.
   - Si la foto es pesada, el navegador prepara además una copia reducida solo para la lectura. El original se conserva intacto.
   - Si se vuelve a subir el mismo archivo mientras su borrador existe, se abre ese borrador y no se crea otro.
2. **Lectura automática** (opcional): solo si `EXTRACCION_PROVEEDOR=anthropic` y `ANTHROPIC_API_KEY` están configuradas.
   - Extrae proveedor, fecha, número, moneda, líneas, descuentos, impuestos y totales.
   - Marca los datos dudosos y deja vacíos los ilegibles.
   - Sin configuración aparece «Lectura automática pendiente de configuración» y los datos se escriben a mano.
   - Resultado: una compra en estado `borrador` o `en_revision`.
3. **Revisar** en el detalle de la compra:
   - Corregir la cabecera; añadir, editar o quitar líneas.
   - Elegir el tratamiento del impuesto de compra.
   - Ver los avisos: total que no cuadra, posible factura duplicada, importe unitario confundido con el total, etc.
4. **Precio sugerido de esta factura**: escribir envío total y su reparto, empaque por unidad, % tarjeta y % impuesto para precio sugerido. Todos aceptan cero. Luego tocar «Guardar y recalcular». Cada producto muestra su desglose (ver [reglas](02-reglas-de-negocio.md)).
5. **Aprobar precios**: el sugerido no pasa solo a precio final. La propietaria lo copia o escribe otro y toca «Aprobar precios finales».
6. **Asignar códigos Lunett** con el botón «Buscar» de cada línea.
   - Muestra código, descripción, proveedor, categoría, costo y precio.
   - Marca como reutilizables los del mismo proveedor y categoría con igual costo y precio.
   - Muestra la secuencia de códigos del proveedor y el siguiente libre, sin asignarlo.
   - Si falta el precio de venta, la línea puede quedar «pendiente» con su motivo.
7. **Confirmar la compra**. Antes, debe resolverse todo lo que bloquea:
   - el impuesto sin definir;
   - un total que no cuadra (la diferencia también se puede aceptar de forma expresa);
   - una factura duplicada.

   Al confirmar:
   - los costos quedan congelados;
   - las líneas con código suman al inventario una sola vez;
   - se crean las fichas de los códigos nuevos.
8. **Después de confirmar**:
   - Una línea sin código puede recibirlo más tarde, y en ese momento suma al inventario.
   - Cada precio aprobado queda como operación «pendiente manual» hacia el Excel: se descarga una lista para anotarlo en el archivo oficial.
   - Confirmar la compra registra el paso manual «registrar compra en Invoice Manager», con los datos a la vista.
   - Los cambios en WhatAlo se proponen aparte, desde *Conexiones*, y se ejecutan solo después de aprobarlos.

Nada de esto ocurre solo: no se asignan códigos, no se aprueban precios, no se confirman compras y no se sincroniza nada sin una acción de la propietaria.

## Pantallas (menú)

Inicio · Nueva compra · Compras y facturas · Productos · Fotos · Componentes · Inventario y ventas · Conexiones · Configuración. La interfaz está en español y se adapta al celular.
