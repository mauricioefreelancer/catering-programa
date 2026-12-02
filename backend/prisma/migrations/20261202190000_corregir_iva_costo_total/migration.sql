-- El costo total de los productos terminados y de los insumos se calculaba dividiendo el IVA
-- entre 100, pero el IVA se guarda como fracción (0,19 = 19 %): 0,19 daba ×1,0019 y no ×1,19.
-- Recalcula el costo total con el factor correcto. Los productos estándar no se tocan.
-- Si el IVA llega como porcentaje entero (mayor que 1) se divide entre 100. Es idempotente.
UPDATE "PRODUCTOS"
SET "Costo_Total" = ROUND("Costo_Base" * (1 + CASE WHEN "Porcentaje_Imp" > 1 THEN "Porcentaje_Imp" / 100 ELSE "Porcentaje_Imp" END), 2)
WHERE "Tipo_Producto" IN ('DOSIFICADO', 'MATERIA_PRIMA')
  AND "Costo_Total" IS DISTINCT FROM
      ROUND("Costo_Base" * (1 + CASE WHEN "Porcentaje_Imp" > 1 THEN "Porcentaje_Imp" / 100 ELSE "Porcentaje_Imp" END), 2);
