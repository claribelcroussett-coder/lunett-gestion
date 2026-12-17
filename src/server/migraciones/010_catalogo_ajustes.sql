-- Catálogo Digital, ajustes. Solo agrega columnas: los datos existentes no cambian.
-- Nombre comercial público (opcional). El nombre interno del inventario y el código Lunett no cambian.
ALTER TABLE productos ADD COLUMN nombre_comercial TEXT;
-- Foto de portada de cada colección (documento privado; se publica optimizada solo si la colección está activa).
ALTER TABLE colecciones ADD COLUMN portada_documento TEXT REFERENCES documentos(id);
