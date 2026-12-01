-- Permisos por perfil: nivel Desarrollador (Engenitix) y nivel Administrador.
-- Aditiva e idempotente: no borra ni sobrescribe permisos existentes.

-- 1) Permiso nuevo "recetasCafe" para el perfil Desarrollador (Engenitix).
UPDATE "ROLES_PERFILES"
SET "Permisos_CRUD" = jsonb_set("Permisos_CRUD", '{recetasCafe}',
  '{"ver": true, "crear": true, "editar": true, "eliminar": true}'::jsonb, true)
WHERE "Nombre_Rol" = 'Engenitix' AND NOT ("Permisos_CRUD" ? 'recetasCafe');

-- 2) El panel del operador consulta la lista de operadores para ubicar al operador
--    que inició sesión: el perfil Operador necesita "ver" en operadores.
UPDATE "ROLES_PERFILES"
SET "Permisos_CRUD" = jsonb_set("Permisos_CRUD", '{operadores}',
  coalesce("Permisos_CRUD"->'operadores', '{}'::jsonb) || '{"ver": true}'::jsonb, true)
WHERE "Nombre_Rol" = 'Operador';

-- 3) Perfil Administrador: ve y modifica todo salvo Recetas café y Administración.
INSERT INTO "ROLES_PERFILES" ("Nombre_Rol", "Permisos_CRUD", "Estado")
VALUES ('Administrador', '{
  "dashboard":       {"ver": true,  "crear": false, "editar": false, "eliminar": false},
  "clientes":        {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "proveedores":     {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "productos":       {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "precios":         {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "operadores":      {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "maquinas":        {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "inventario":      {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "pedidosOperador": {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "despachos":       {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "tesoreria":       {"ver": true,  "crear": true,  "editar": true,  "eliminar": true},
  "recetasCafe":     {"ver": false, "crear": false, "editar": false, "eliminar": false},
  "admin":           {"ver": false, "crear": false, "editar": false, "eliminar": false}
}'::jsonb, true)
ON CONFLICT ("Nombre_Rol") DO NOTHING;
