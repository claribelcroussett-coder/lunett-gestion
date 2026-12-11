-- Versión de la fórmula de costo y precio de cada compra.
-- NULL: criterio con el que se registró (no se cambia). 2: costo = neto; envío y empaque aparte, solo para el precio sugerido.
ALTER TABLE compras ADD COLUMN formula_precio INTEGER;
