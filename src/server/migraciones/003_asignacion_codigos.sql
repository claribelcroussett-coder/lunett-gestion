-- Asignación de códigos Lunett en las líneas de compra (solo columnas nuevas: los datos existentes no cambian).
-- categoria_propuesta: categoría elegida para la línea al buscar códigos; solo se copia a fichas NUEVAS.
-- codigo_pendiente_motivo: la asignación se dejó pendiente a propósito (p. ej., falta el precio de venta).
ALTER TABLE lineas_compra ADD COLUMN categoria_propuesta TEXT;
ALTER TABLE lineas_compra ADD COLUMN codigo_pendiente_motivo TEXT;
