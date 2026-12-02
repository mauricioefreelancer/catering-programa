-- Nueva categoría de insumo CAPUCHINO_VANILLA, productos terminados "Capuchino vainilla" y "Vaso",
-- y gramaje actualizado según la tabla de dosificación de la empresa (café en grano 8 g -> 7 g).
-- Las recetas de la tabla se cargan o se actualizan por producto, variante e insumo (no se borra nada).
-- Idempotente. La categoría vive en el código (receta-cafe.ts); aquí solo hay datos.

INSERT INTO "PRODUCTOS" ("Codigo_Barras", "Nombre_Producto", "Tipo_Producto", "Unidad_Compra", "Unidad_Consumo", "Equivalencia", "Estado")
SELECT v.codigo, v.nombre, 'DOSIFICADO', 'Unidad', 'Unidad', 1, true
FROM (VALUES
  ('PT-CAPUCHINO-VAINILLA', 'Capuchino vainilla'),
  ('PT-VASO', 'Vaso')
) AS v(codigo, nombre)
ON CONFLICT ("Codigo_Barras") DO NOTHING;

INSERT INTO "RECETAS_ESTANDAR" ("ID_Prod_Term", "Variante_Cafe", "Categoria_Insumo", "Cantidad_Dosis")
SELECT p."ID_Producto", r.variante, r.categoria, r.dosis
FROM (VALUES
  ('PT-TINTO-EXPRESSO', 'SOLUBLE', 'CAFE_SOLUBLE', 2),
  ('PT-TINTO-EXPRESSO', 'SOLUBLE', 'VASO', 1),
  ('PT-TINTO-EXPRESSO', 'SOLUBLE', 'MEZCLADOR', 1),
  ('PT-TINTO-EXPRESSO', 'SOLUBLE', 'AZUCAR', 5),
  ('PT-TINTO-AMERICANO', 'SOLUBLE', 'CAFE_SOLUBLE', 2),
  ('PT-TINTO-AMERICANO', 'SOLUBLE', 'VASO', 1),
  ('PT-TINTO-AMERICANO', 'SOLUBLE', 'MEZCLADOR', 1),
  ('PT-TINTO-AMERICANO', 'SOLUBLE', 'AZUCAR', 5),
  ('PT-CAFE-CON-LECHE', 'SOLUBLE', 'CAFE_SOLUBLE', 2),
  ('PT-CAFE-CON-LECHE', 'SOLUBLE', 'LECHE_POLVO', 14),
  ('PT-CAFE-CON-LECHE', 'SOLUBLE', 'VASO', 1),
  ('PT-CAFE-CON-LECHE', 'SOLUBLE', 'MEZCLADOR', 1),
  ('PT-CAFE-CON-LECHE', 'SOLUBLE', 'AZUCAR', 5),
  ('PT-CAPUCCINO', 'SOLUBLE', 'CAFE_SOLUBLE', 2),
  ('PT-CAPUCCINO', 'SOLUBLE', 'LECHE_POLVO', 12),
  ('PT-CAPUCCINO', 'SOLUBLE', 'CHOCOLATE', 7),
  ('PT-CAPUCCINO', 'SOLUBLE', 'VASO', 1),
  ('PT-CAPUCCINO', 'SOLUBLE', 'MEZCLADOR', 1),
  ('PT-CAPUCCINO', 'SOLUBLE', 'AZUCAR', 5),
  ('PT-MOCACCINO', 'SOLUBLE', 'CAFE_SOLUBLE', 2),
  ('PT-MOCACCINO', 'SOLUBLE', 'LECHE_POLVO', 7),
  ('PT-MOCACCINO', 'SOLUBLE', 'CHOCOLATE', 12),
  ('PT-MOCACCINO', 'SOLUBLE', 'VASO', 1),
  ('PT-MOCACCINO', 'SOLUBLE', 'MEZCLADOR', 1),
  ('PT-MOCACCINO', 'SOLUBLE', 'AZUCAR', 5),
  ('PT-CHOCOLECHE', 'SIN_CAFE', 'LECHE_POLVO', 10),
  ('PT-CHOCOLECHE', 'SIN_CAFE', 'CHOCOLATE', 16),
  ('PT-CHOCOLECHE', 'SIN_CAFE', 'VASO', 1),
  ('PT-CHOCOLECHE', 'SIN_CAFE', 'MEZCLADOR', 1),
  ('PT-CHOCOLATE', 'SIN_CAFE', 'CHOCOLATE', 16),
  ('PT-CHOCOLATE', 'SIN_CAFE', 'VASO', 1),
  ('PT-CHOCOLATE', 'SIN_CAFE', 'MEZCLADOR', 1),
  ('PT-LECHE', 'SIN_CAFE', 'LECHE_POLVO', 17),
  ('PT-LECHE', 'SIN_CAFE', 'VASO', 1),
  ('PT-LECHE', 'SIN_CAFE', 'MEZCLADOR', 1),
  ('PT-AROMATICA', 'SIN_CAFE', 'AROMATICA', 10),
  ('PT-AROMATICA', 'SIN_CAFE', 'VASO', 1),
  ('PT-AROMATICA', 'SIN_CAFE', 'MEZCLADOR', 1),
  ('PT-CAPUCHINO-VAINILLA', 'SIN_CAFE', 'VASO', 1),
  ('PT-CAPUCHINO-VAINILLA', 'SIN_CAFE', 'MEZCLADOR', 1),
  ('PT-CAPUCHINO-VAINILLA', 'SIN_CAFE', 'CAPUCHINO_VANILLA', 20),
  ('PT-VASO', 'SIN_CAFE', 'VASO', 1),
  ('PT-TINTO-EXPRESSO', 'GRANO', 'CAFE_GRANO', 7),
  ('PT-TINTO-EXPRESSO', 'GRANO', 'VASO', 1),
  ('PT-TINTO-EXPRESSO', 'GRANO', 'MEZCLADOR', 1),
  ('PT-TINTO-EXPRESSO', 'GRANO', 'AZUCAR', 5),
  ('PT-TINTO-AMERICANO', 'GRANO', 'CAFE_GRANO', 7),
  ('PT-TINTO-AMERICANO', 'GRANO', 'VASO', 1),
  ('PT-TINTO-AMERICANO', 'GRANO', 'MEZCLADOR', 1),
  ('PT-TINTO-AMERICANO', 'GRANO', 'AZUCAR', 5),
  ('PT-CAFE-CON-LECHE', 'GRANO', 'CAFE_GRANO', 7),
  ('PT-CAFE-CON-LECHE', 'GRANO', 'LECHE_POLVO', 14),
  ('PT-CAFE-CON-LECHE', 'GRANO', 'VASO', 1),
  ('PT-CAFE-CON-LECHE', 'GRANO', 'MEZCLADOR', 1),
  ('PT-CAFE-CON-LECHE', 'GRANO', 'AZUCAR', 5),
  ('PT-CAPUCCINO', 'GRANO', 'CAFE_GRANO', 7),
  ('PT-CAPUCCINO', 'GRANO', 'LECHE_POLVO', 12),
  ('PT-CAPUCCINO', 'GRANO', 'CHOCOLATE', 7),
  ('PT-CAPUCCINO', 'GRANO', 'VASO', 1),
  ('PT-CAPUCCINO', 'GRANO', 'MEZCLADOR', 1),
  ('PT-CAPUCCINO', 'GRANO', 'AZUCAR', 5),
  ('PT-MOCACCINO', 'GRANO', 'CAFE_GRANO', 7),
  ('PT-MOCACCINO', 'GRANO', 'LECHE_POLVO', 7),
  ('PT-MOCACCINO', 'GRANO', 'CHOCOLATE', 12),
  ('PT-MOCACCINO', 'GRANO', 'VASO', 1),
  ('PT-MOCACCINO', 'GRANO', 'MEZCLADOR', 1),
  ('PT-MOCACCINO', 'GRANO', 'AZUCAR', 5)
) AS r(codigo, variante, categoria, dosis)
JOIN "PRODUCTOS" p ON p."Codigo_Barras" = r.codigo AND p."Tipo_Producto" = 'DOSIFICADO'
ON CONFLICT ("ID_Prod_Term", "Variante_Cafe", "Categoria_Insumo") DO UPDATE SET "Cantidad_Dosis" = EXCLUDED."Cantidad_Dosis";

-- Recalcula el costo de los terminados con las dosis nuevas (misma fórmula que costo-receta.ts).
WITH costo_categoria AS (
  SELECT "Categoria_Insumo" AS categoria, AVG("Costo_Base" / "Equivalencia") AS costo
  FROM "PRODUCTOS"
  WHERE "Tipo_Producto" = 'MATERIA_PRIMA' AND "Estado" = true
    AND "Categoria_Insumo" IS NOT NULL AND "Equivalencia" > 0
  GROUP BY "Categoria_Insumo"
),
orden AS (
  SELECT "ID_Prod_Term" AS id, "Categoria_Insumo" AS categoria, "Cantidad_Dosis" AS dosis,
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
    "Costo_Total" = ROUND(COALESCE(t.costo, 0) * (1 + CASE WHEN p."Porcentaje_Imp" > 1 THEN p."Porcentaje_Imp" / 100 ELSE p."Porcentaje_Imp" END), 2)
FROM (SELECT p2."ID_Producto" AS id, ct.costo
      FROM "PRODUCTOS" p2 LEFT JOIN costo_terminado ct ON ct.id = p2."ID_Producto"
      WHERE p2."Tipo_Producto" = 'DOSIFICADO') t
WHERE p."ID_Producto" = t.id
  AND (p."Costo_Base" IS DISTINCT FROM COALESCE(t.costo, 0)
    OR p."Costo_Total" IS DISTINCT FROM
       ROUND(COALESCE(t.costo, 0) * (1 + CASE WHEN p."Porcentaje_Imp" > 1 THEN p."Porcentaje_Imp" / 100 ELSE p."Porcentaje_Imp" END), 2));
