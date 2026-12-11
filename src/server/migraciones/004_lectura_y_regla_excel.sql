-- Solo columnas nuevas: compras, líneas y reglas existentes no cambian.

-- Copia reducida de una foto de factura usada solo para la lectura automática (el original se conserva intacto).
ALTER TABLE compras ADD COLUMN documento_lectura TEXT REFERENCES documentos(id);

-- Regla de precio sugerido reproducida del Excel, por proveedor.
--   modelo_precio: 'multiplicador' (regla anterior), 'excel_local' o 'excel_importacion'.
--   base_precio: costo del que parte el ×2 ('costo_factura', 'costo_neto' o 'costo_total').
--   regalo_precio_cent: columna «Regalo» del Excel, sumada al precio.
--   itbis_venta: 'pendiente' (no se suma hasta confirmarlo), 'sumar' o 'no_sumar'.
ALTER TABLE reglas_proveedor ADD COLUMN modelo_precio TEXT;
ALTER TABLE reglas_proveedor ADD COLUMN base_precio TEXT;
ALTER TABLE reglas_proveedor ADD COLUMN regalo_precio_cent INTEGER;
ALTER TABLE reglas_proveedor ADD COLUMN itbis_venta TEXT;
ALTER TABLE reglas_proveedor ADD COLUMN itbis_venta_pct TEXT;
