-- Solo hay dos tipos de máquina: SNACKS y CAFE. Las de bebida, combinada, refrigerada
-- o tienda pasan a SNACKS (no se borra ningún dato de sus mapas).
UPDATE "MAQUINAS_Y_TIENDAS" SET "Tipo" = 'SNACKS' WHERE "Tipo" NOT IN ('SNACKS', 'CAFE');

ALTER TABLE "MAQUINAS_Y_TIENDAS"
  ADD CONSTRAINT "chk_maquina_tipo" CHECK ("Tipo" IN ('SNACKS', 'CAFE'));
