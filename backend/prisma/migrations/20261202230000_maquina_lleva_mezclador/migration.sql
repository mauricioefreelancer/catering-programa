-- Cada cafetera decide si dispensa con mezclador. Por defecto sí (comportamiento actual).
ALTER TABLE "MAQUINAS_Y_TIENDAS" ADD COLUMN IF NOT EXISTS "Lleva_Mezclador" BOOLEAN NOT NULL DEFAULT true;
