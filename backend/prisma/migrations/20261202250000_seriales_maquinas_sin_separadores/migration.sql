-- Seriales de máquinas sin guiones, comas ni otros separadores (solo letras y números).
-- No hay seriales que choquen al limpiarlos; el WHERE evita tocar los que ya están limpios.
UPDATE "MAQUINAS_Y_TIENDAS"
   SET "Serial" = regexp_replace("Serial", '[^0-9A-Za-z]', '', 'g')
 WHERE "Serial" ~ '[^0-9A-Za-z]'
   AND regexp_replace("Serial", '[^0-9A-Za-z]', '', 'g') <> '';

-- Copia del serial en el historial de medios de pago, para que siga coincidiendo con la máquina.
UPDATE "HISTORIAL_MEDIOS_PAGO"
   SET "Serial_Maquina" = regexp_replace("Serial_Maquina", '[^0-9A-Za-z]', '', 'g')
 WHERE "Serial_Maquina" ~ '[^0-9A-Za-z]'
   AND regexp_replace("Serial_Maquina", '[^0-9A-Za-z]', '', 'g') <> '';
