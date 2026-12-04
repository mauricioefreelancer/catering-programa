-- Sesión única de los operadores y despacho adelantado de pedidos hechos después del corte.
ALTER TABLE "USUARIOS_SISTEMA" ADD COLUMN "Sesion_Activa" VARCHAR(64);

ALTER TABLE "VISITAS"
  ADD COLUMN "Despacho_Adelantado_En" TIMESTAMP(3),
  ADD COLUMN "ID_Usuario_Adelanta" INTEGER;
