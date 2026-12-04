-- Valor de lo despachado a precio de venta del cliente (sin IVA), guardado al despachar.
ALTER TABLE "DESPACHOS_BODEGA"
  ADD COLUMN "Precio_Unitario" DECIMAL(18,2),
  ADD COLUMN "Valor" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "VENTAS_POR_VISITA"
  ADD COLUMN "Valor_Despachado" DECIMAL(18,2) NOT NULL DEFAULT 0;
