-- Inventario real: historial (kardex) de stock, devoluciones de operadores, anulación de ingresos y
-- despachos, y bloqueo de facturas repetidas por proveedor. Solo agrega: no modifica datos existentes.

-- 1) Historial de movimientos de stock
CREATE TABLE "MOVIMIENTOS_INVENTARIO" (
    "ID_Movimiento" SERIAL PRIMARY KEY,
    "ID_Producto" INTEGER NOT NULL,
    "Fecha_Hora" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "Tipo" VARCHAR(30) NOT NULL,
    "Cantidad" INTEGER NOT NULL,
    "Stock_Antes" INTEGER NOT NULL,
    "Stock_Despues" INTEGER NOT NULL,
    "ID_Usuario" INTEGER,
    "Ref_Tipo" VARCHAR(30),
    "Ref_Id" INTEGER,
    "Motivo" TEXT,
    CONSTRAINT "MOVIMIENTOS_INVENTARIO_ID_Producto_fkey" FOREIGN KEY ("ID_Producto")
      REFERENCES "PRODUCTOS"("ID_Producto") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "MOVIMIENTOS_INVENTARIO_ID_Producto_Fecha_Hora_idx" ON "MOVIMIENTOS_INVENTARIO"("ID_Producto", "Fecha_Hora");

-- El trigger registra TODO cambio de PRODUCTOS.Stock_Actual (aplicación, editor de tablas o SQL directo).
-- La aplicación indica el tipo y la referencia con set_config('app.mov_tipo' | 'app.mov_ref_tipo' |
-- 'app.mov_ref_id' | 'app.mov_motivo', ..., true); sin eso el cambio queda como MANUAL (o INICIAL si el
-- producto nace con stock).
CREATE OR REPLACE FUNCTION public.fn_kardex_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_antes INTEGER;
  v_tipo TEXT;
  v_usuario INTEGER;
  v_ref_id INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN v_antes := 0; ELSE v_antes := OLD."Stock_Actual"; END IF;
  IF NEW."Stock_Actual" = v_antes THEN RETURN NEW; END IF;
  v_tipo := COALESCE(NULLIF(current_setting('app.mov_tipo', TRUE), ''),
                     CASE WHEN TG_OP = 'INSERT' THEN 'INICIAL' ELSE 'MANUAL' END);
  v_usuario := NULLIF(current_setting('app.current_user_id', TRUE), '')::INTEGER;
  v_ref_id := NULLIF(current_setting('app.mov_ref_id', TRUE), '')::INTEGER;
  INSERT INTO "MOVIMIENTOS_INVENTARIO"
    ("ID_Producto", "Tipo", "Cantidad", "Stock_Antes", "Stock_Despues", "ID_Usuario", "Ref_Tipo", "Ref_Id", "Motivo")
  VALUES
    (NEW."ID_Producto", v_tipo, NEW."Stock_Actual" - v_antes, v_antes, NEW."Stock_Actual", v_usuario,
     NULLIF(current_setting('app.mov_ref_tipo', TRUE), ''), v_ref_id,
     NULLIF(current_setting('app.mov_motivo', TRUE), ''));
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_kardex_stock
AFTER INSERT OR UPDATE OF "Stock_Actual" ON "PRODUCTOS"
FOR EACH ROW EXECUTE FUNCTION public.fn_kardex_stock();

-- El stock que ya exista al activar el historial queda como movimiento inicial (hoy debe ser 0).
INSERT INTO "MOVIMIENTOS_INVENTARIO" ("ID_Producto", "Tipo", "Cantidad", "Stock_Antes", "Stock_Despues", "Ref_Tipo", "Motivo")
SELECT "ID_Producto", 'INICIAL', "Stock_Actual", 0, "Stock_Actual", 'MIGRACION', 'Stock existente al activar el historial de movimientos'
FROM "PRODUCTOS" WHERE "Stock_Actual" <> 0;

-- 2) Devoluciones de producto de los operadores a bodega
CREATE TABLE "DEVOLUCIONES_OPERADOR" (
    "ID_Devolucion" SERIAL PRIMARY KEY,
    "ID_Operador" INTEGER NOT NULL,
    "ID_Producto" INTEGER NOT NULL,
    "ID_Maquina" INTEGER,
    "Cantidad" INTEGER NOT NULL CHECK ("Cantidad" > 0),
    "Motivo" TEXT NOT NULL,
    "Fecha_Hora" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ID_Usuario" INTEGER NOT NULL,
    CONSTRAINT "DEVOLUCIONES_OPERADOR_ID_Operador_fkey" FOREIGN KEY ("ID_Operador") REFERENCES "OPERADORES"("ID_Operador") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DEVOLUCIONES_OPERADOR_ID_Producto_fkey" FOREIGN KEY ("ID_Producto") REFERENCES "PRODUCTOS"("ID_Producto") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DEVOLUCIONES_OPERADOR_ID_Maquina_fkey" FOREIGN KEY ("ID_Maquina") REFERENCES "MAQUINAS_Y_TIENDAS"("ID_Maquina") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DEVOLUCIONES_OPERADOR_ID_Usuario_fkey" FOREIGN KEY ("ID_Usuario") REFERENCES "USUARIOS_SISTEMA"("ID_Usuario") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 3) Anulación de ingresos (el registro se conserva)
ALTER TABLE "INGRESOS_BODEGA"
  ADD COLUMN "Anulado" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "Motivo_Anulacion" TEXT,
  ADD COLUMN "Fecha_Anulacion" TIMESTAMP(3),
  ADD COLUMN "ID_Usuario_Anula" INTEGER;

-- La misma factura del mismo proveedor no puede registrarse dos veces (salvo que la anterior esté anulada).
CREATE UNIQUE INDEX "uq_ingreso_factura_proveedor"
  ON "INGRESOS_BODEGA" ("ID_Proveedor", upper(btrim("Factura_Num")))
  WHERE NOT "Anulado";

-- 4) Anulación de despachos: una fila compensatoria (cantidad negativa) que apunta al despacho anulado
ALTER TABLE "DESPACHOS_BODEGA" ADD COLUMN "ID_Despacho_Anulado" INTEGER;
CREATE UNIQUE INDEX "DESPACHOS_BODEGA_ID_Despacho_Anulado_key" ON "DESPACHOS_BODEGA"("ID_Despacho_Anulado");
