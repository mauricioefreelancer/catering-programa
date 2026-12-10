-- El operador confirma que ya cargó en la máquina lo que bodega le despachó.
ALTER TABLE "VISITAS" ADD COLUMN "Despacho_Recibido_En" TIMESTAMP(3), ADD COLUMN "ID_Usuario_Recibe" INTEGER;

-- Lo despachado antes de esta regla se da por recibido, para no bloquear máquinas que ya se surtieron.
UPDATE "VISITAS" v SET "Despacho_Recibido_En" = now()
WHERE EXISTS (
  SELECT 1 FROM "PEDIDOS_OPERADOR" p JOIN "DESPACHOS_BODEGA" d ON d."ID_Pedido" = p."ID_Pedido"
  WHERE p."ID_Grupo" = v."ID_Visita" AND d."Cant_Despachada" <> 0
);
