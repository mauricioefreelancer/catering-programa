-- Unifica la ortografía de la categoría de insumo: CAPUCHINO_VANILLA -> CAPUCHINO_VAINILLA
-- (igual que el producto terminado "Capuchino vainilla"). Idempotente.
UPDATE "RECETAS_ESTANDAR" SET "Categoria_Insumo" = 'CAPUCHINO_VAINILLA' WHERE "Categoria_Insumo" = 'CAPUCHINO_VANILLA';
UPDATE "RECETA_BOTON" SET "Categoria_Insumo" = 'CAPUCHINO_VAINILLA' WHERE "Categoria_Insumo" = 'CAPUCHINO_VANILLA';
UPDATE "PRODUCTOS" SET "Categoria_Insumo" = 'CAPUCHINO_VAINILLA' WHERE "Categoria_Insumo" = 'CAPUCHINO_VANILLA';
