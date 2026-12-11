-- Importación del Excel real de Lunett:
-- costo tal como figura en el Excel (clave estable para reconocer una compra ya importada aunque cambie su fecha).
ALTER TABLE lineas_compra ADD COLUMN costo_origen_excel TEXT;
CREATE INDEX IF NOT EXISTS idx_lineas_origen_hoja ON lineas_compra(origen_hoja);
CREATE INDEX IF NOT EXISTS idx_compras_ref_im ON compras(referencia_invoice_manager);
