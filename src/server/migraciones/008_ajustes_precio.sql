-- Ajustes de precio guardados por la propietaria antes de aprobar. Solo agrega columnas: los registros existentes
-- quedan con NULL (sin ajuste) y no cambian.
-- precio_sugerido_ajustado_cent: sugerido escrito a mano; recalcular nunca lo sobrescribe. El calculado sigue en precio_sugerido_cent.
-- precio_final_propuesto_cent: precio final escrito y guardado, todavía SIN aprobar. El aprobado sigue en precio_venta_final_cent.
ALTER TABLE lineas_compra ADD COLUMN precio_sugerido_ajustado_cent INTEGER;
ALTER TABLE lineas_compra ADD COLUMN precio_final_propuesto_cent INTEGER;
