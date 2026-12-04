-- Anulación de visitas mal digitadas (el registro se conserva con su motivo).
ALTER TABLE "VISITAS"
  ADD COLUMN "Motivo_Anulacion" TEXT,
  ADD COLUMN "Fecha_Anulacion" TIMESTAMP(3),
  ADD COLUMN "ID_Usuario_Anula" INTEGER;
