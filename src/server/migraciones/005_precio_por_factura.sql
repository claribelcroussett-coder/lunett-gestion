-- Valores de precio que se escriben en cada factura (aceptan cero). Solo añade columnas: no toca datos existentes.
ALTER TABLE compras ADD COLUMN empaque_unitario_cent INTEGER;
ALTER TABLE compras ADD COLUMN tarjeta_pct TEXT;
ALTER TABLE compras ADD COLUMN impuesto_venta_pct TEXT;
