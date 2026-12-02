-- Recalcula el costo estándar de los productos terminados de café.
-- Al eliminar un insumo no se recalculaba su categoría y los terminados conservaban
-- el costo del insumo borrado. Misma fórmula que backend/src/common/costo-receta.ts:
-- Σ dosis × promedio(costo base / equivalencia) de los insumos activos de la categoría,
-- con la variante grano, luego soluble y luego sin café. Es idempotente.
WITH costo_categoria AS (
  SELECT "Categoria_Insumo" AS categoria, AVG("Costo_Base" / "Equivalencia") AS costo
  FROM "PRODUCTOS"
  WHERE "Tipo_Producto" = 'MATERIA_PRIMA' AND "Estado" = true
    AND "Categoria_Insumo" IS NOT NULL AND "Equivalencia" > 0
  GROUP BY "Categoria_Insumo"
),
orden AS (
  SELECT "ID_Prod_Term" AS id, "Variante_Cafe" AS variante, "Categoria_Insumo" AS categoria, "Cantidad_Dosis" AS dosis,
         CASE "Variante_Cafe" WHEN 'GRANO' THEN 1 WHEN 'SOLUBLE' THEN 2 ELSE 3 END AS o
  FROM "RECETAS_ESTANDAR"
),
elegida AS (
  SELECT id, MIN(o) AS o FROM orden GROUP BY id
),
costo_terminado AS (
  SELECT r.id, ROUND(SUM(r.dosis * COALESCE(c.costo, 0)), 2) AS costo
  FROM orden r
  JOIN elegida e ON e.id = r.id AND e.o = r.o
  LEFT JOIN costo_categoria c ON c.categoria = r.categoria
  GROUP BY r.id
)
UPDATE "PRODUCTOS" p
SET "Costo_Base" = COALESCE(t.costo, 0),
    "Costo_Total" = ROUND(COALESCE(t.costo, 0) * (p."Porcentaje_Imp" / 100 + 1), 2)
FROM (SELECT p2."ID_Producto" AS id, ct.costo
      FROM "PRODUCTOS" p2 LEFT JOIN costo_terminado ct ON ct.id = p2."ID_Producto"
      WHERE p2."Tipo_Producto" = 'DOSIFICADO') t
WHERE p."ID_Producto" = t.id
  AND (p."Costo_Base" IS DISTINCT FROM COALESCE(t.costo, 0)
    OR p."Costo_Total" IS DISTINCT FROM ROUND(COALESCE(t.costo, 0) * (p."Porcentaje_Imp" / 100 + 1), 2));
