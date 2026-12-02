-- Limpieza de datos de prueba de la carga masiva (fase de construcción):
--  1. Las espirales quedaron cargadas "llenas" (Capacidad_Actual = Capacidad_Max): stock falso
--     dentro de las máquinas que distorsiona lo que hay que despachar. Se deja en 0.
--  2. Se vacían la bitácora de auditoría y el historial de medios de pago, que solo contienen
--     los registros generados por esa carga. Los precios por cliente NO se tocan.
-- El UPDATE va primero porque su trigger de auditoría escribe en AUDITORIA_LOG.
UPDATE "MAPA_MATERIA_PRIMA" SET "Capacidad_Actual" = 0 WHERE "Capacidad_Actual" <> 0;

TRUNCATE TABLE "AUDITORIA_LOG", "HISTORIAL_MEDIOS_PAGO" RESTART IDENTITY;
