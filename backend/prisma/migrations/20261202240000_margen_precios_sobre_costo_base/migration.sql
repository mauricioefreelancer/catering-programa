-- Los precios de venta por cliente se manejan SIN IVA, así que el margen se calcula contra el costo
-- base (sin IVA) y no contra el costo total con IVA. Margen = (precio - costo base) / precio.
-- Recalcula el margen y la alerta (umbral 30 %) de los precios ya cargados. Es idempotente.
UPDATE "PRECIOS_CLIENTE" pc
SET "Margen_Actual" = CASE WHEN pc."Precio_Venta" > 0
      THEN ROUND(((pc."Precio_Venta" - p."Costo_Base") / pc."Precio_Venta" * 100)::numeric, 4) ELSE 0 END,
    "Alerta_Margen" = (CASE WHEN pc."Precio_Venta" > 0
      THEN (pc."Precio_Venta" - p."Costo_Base") / pc."Precio_Venta" * 100 ELSE 0 END) < 30
FROM "PRODUCTOS" p
WHERE p."ID_Producto" = pc."ID_Producto";
