-- Un despacho = todo lo que se despachó a una máquina en una misma confirmación (lote).
CREATE SEQUENCE "DESPACHO_LOTE_SEQ";
ALTER TABLE "DESPACHOS_BODEGA" ADD COLUMN "Lote" INTEGER;

-- Los despachos que ya existen se agrupan por visita, usuario y minuto.
WITH g AS (
  SELECT d."ID_Despacho", dense_rank() OVER (ORDER BY p."ID_Grupo", d."ID_Usuario", date_trunc('minute', d."Fecha_Hora")) AS n
  FROM "DESPACHOS_BODEGA" d JOIN "PEDIDOS_OPERADOR" p ON p."ID_Pedido" = d."ID_Pedido"
  WHERE d."ID_Despacho_Anulado" IS NULL
)
UPDATE "DESPACHOS_BODEGA" d SET "Lote" = g.n FROM g WHERE g."ID_Despacho" = d."ID_Despacho";

-- Cada anulación queda en el lote del despacho que anula.
UPDATE "DESPACHOS_BODEGA" a SET "Lote" = o."Lote"
FROM "DESPACHOS_BODEGA" o WHERE a."ID_Despacho_Anulado" = o."ID_Despacho";

SELECT setval('"DESPACHO_LOTE_SEQ"', COALESCE((SELECT max("Lote") FROM "DESPACHOS_BODEGA"), 0) + 1, false);
CREATE INDEX "DESPACHOS_BODEGA_Lote_idx" ON "DESPACHOS_BODEGA"("Lote");

-- La anulación apunta al despacho que anula.
ALTER TABLE "DESPACHOS_BODEGA" ADD CONSTRAINT "DESPACHOS_BODEGA_ID_Despacho_Anulado_fkey"
  FOREIGN KEY ("ID_Despacho_Anulado") REFERENCES "DESPACHOS_BODEGA"("ID_Despacho") ON DELETE RESTRICT ON UPDATE CASCADE;
