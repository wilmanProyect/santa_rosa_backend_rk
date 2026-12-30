# Santa Rosa API

Referencia de los endpoints del backend. Todo el tráfico es JSON, salvo la subida y descarga del [certificado ABSID](#put-animalsidcertificate-file).

|  |  |
| --- | --- |
| Base local | `http://localhost:3000` |
| Swagger | `/docs` |
| Autenticación | `Authorization: Bearer <accessToken>` |
| Admin inicial | `admin` / `Admin123` (obliga a cambiar la contraseña) |
| CORS | Solo los orígenes listados en `CORS_ORIGINS` del backend (por defecto `http://localhost:5173`) |

Salvo los marcados como **Público**, todos los endpoints exigen un access token. La columna **Permiso** indica el permiso adicional requerido.

## Índice

- [Convenciones](#convenciones)
- [Flujo de autenticación](#flujo-de-autenticación)
- [Errores](#errores)
- [Catálogo de permisos](#catálogo-de-permisos)
- [Resumen de endpoints](#resumen-de-endpoints)
- [Autenticación](#autenticación)
- [Usuarios](#usuarios)
- [Roles y permisos](#roles-y-permisos)
- [Áreas](#áreas)
- [Razas y colores](#razas-y-colores)
- [Animales](#animales)
- [Fotos de animales](#fotos-de-animales)
- [Control de peso](#control-de-peso)
- [Productos veterinarios](#productos-veterinarios)
- [Registro sanitario](#registro-sanitario)
- [Protocolo de recién nacidos](#protocolo-de-recién-nacidos)
- [Reproducción](#reproducción)
- [Recordatorios](#recordatorios)
- [Revisión de datos](#revisión-de-datos)
- [Notificaciones y controles](#notificaciones-y-controles)
- [Copias de seguridad](#copias-de-seguridad)
- [Registro de actividad](#registro-de-actividad)
- [Exportación a Excel](#exportación-a-excel)
- [Ubicaciones y lotes](#ubicaciones-y-lotes)
- [Comercialización](#comercialización)
- [Inventario](#inventario)
- [Indicadores](#indicadores)
- [Sistema](#sistema)
- [Modelos de respuesta](#modelos-de-respuesta)
- [Valores fijos](#valores-fijos)

---

## Convenciones

- **Fechas:** con hora en ISO 8601 UTC (`2026-10-07T15:30:00.000Z`); sin hora como `YYYY-MM-DD` (nacimiento, fecha de baja).
- **IDs:** todos son UUID. Un ID mal formado en la URL devuelve `400`.
- **Campos desconocidos:** se rechazan con `400`. Envíe solo los campos documentados.
- **PATCH** actualiza solo los campos enviados. En los campos *anulables*, enviar `null` los vacía.
- **PUT** sobre `/users/:id/roles` o `/users/:id/permissions` **reemplaza la lista completa**; los IDs repetidos se ignoran.
- **Borrados:** son lógicos. El registro deja de aparecer pero se conserva para auditoría.
- **Auditoría:** los recursos devuelven `createdAt`, `createdBy`, `updatedAt`, `updatedBy` (IDs de usuario; `null` si los creó el sistema).

### Paginación

Los listados paginados aceptan `?page=1&limit=20` (límite máximo 100) y responden:

```json
{ "items": [], "total": 57, "page": 1, "limit": 20 }
```

---

## Flujo de autenticación

1. **Login** con `POST /auth/login`. Guarde `accessToken` (dura 15 min) y `refreshToken` (dura 7 días).
2. Envíe `Authorization: Bearer <accessToken>` en cada petición.
3. Si el login devuelve `mustChangePassword: true`, muestre la pantalla de cambio de contraseña. Hasta cambiarla, el resto de endpoints responde `403`; solo funcionan `GET /auth/me`, `PUT /auth/me/password` y los de logout.
4. Cuando el access token expire (`401`), llame a `POST /auth/refresh`. Devuelve un access token y un refresh token **nuevos**: reemplace ambos. El refresh token anterior deja de servir.
5. Si el refresh también falla con `401`, mande al usuario al login.

> **Efecto inmediato.** Cada petición se valida contra la base de datos. Dar de baja a un usuario, restablecer su contraseña o cerrar su sesión le corta el acceso en la siguiente petición. Los cambios de roles y permisos también rigen de inmediato, sin volver a iniciar sesión.

**Bloqueo por intentos fallidos:** tras 5 contraseñas incorrectas seguidas, la cuenta se bloquea 15 minutos (configurable con `AUTH_MAX_FAILED_ATTEMPTS` y `AUTH_LOCK_MINUTES`). Durante el bloqueo, incluso la contraseña correcta devuelve `401` con el tiempo restante. Un administrador puede desbloquearla restableciendo la contraseña.

**Política de contraseñas:** entre 8 y 72 caracteres, con al menos una mayúscula, una minúscula y un número.

---

## Errores

```json
{
  "statusCode": 409,
  "message": "Ya existe un rol con el nombre \"Contador\"",
  "error": "Conflict"
}
```

En errores de validación, `message` es una lista con un texto por campo:

```json
{
  "statusCode": 400,
  "message": ["El número de CI no tiene un formato válido", "email must be an email"],
  "error": "Bad Request"
}
```

| Código | Significado |
| --- | --- |
| `400` | Datos inválidos, regla de negocio violada (p. ej. editar el rol Administrador) o contraseña que no cumple la política. |
| `401` | Sin token, token inválido o expirado, sesión cerrada, usuario dado de baja o credenciales incorrectas. |
| `403` | Falta un permiso (el mensaje indica cuál) o el usuario debe cambiar su contraseña primero. |
| `404` | El recurso no existe, o el área, raza o color indicado está inactivo. |
| `409` | Duplicado (usuario, correo, CI, nombre de rol, área, raza, color o producto veterinario, arete / registro ABSID de un animal, o un segundo pesaje de nacimiento o destete), recurso en uso que no se puede eliminar, cambio que rompería la genealogía o faena en período de retiro. |
| `413` | El archivo subido supera el tamaño máximo. |

Algunos errores traen además un campo `code` para que el frontend los reconozca sin leer el mensaje:

| `code` | Estado | Cuándo |
| --- | --- | --- |
| `DUPLICATE_IDENTIFIER` | `409` | Arete o ABSID repetido; se puede reintentar como [caso especial](#arete-y-registro-absid-caso-especial). |
| `DUPLICATE_EAR_TAG_AND_ABSID` | `409` | Misma combinación arete + ABSID que otro animal. |
| `DUPLICATE_PHOTO` | `409` | La misma foto ya está en el historial del animal. |
| `DUPLICATE_WEIGHING_TYPE` | `409` | El animal ya tiene un pesaje de nacimiento o de destete. |
| `WITHDRAWAL_PERIOD` | `409` | Faena de un animal en [período de retiro](#período-de-retiro). Trae `withdrawal`. |

En los lotes (`/weighings/batch`, `/health-records/batch`, `/health-records/events`), el `400` trae `errors: [{ animalId, message }]` con cada animal que falló.

---

## Catálogo de permisos

Los define el sistema en [`permission-catalog.ts`](../src/modules/roles-permissions/domain/permission-catalog.ts) y se sincronizan con la base de datos al arrancar. Se asignan a roles o, de forma individual, a usuarios. El rol **Administrador** tiene siempre todos. La lista con IDs se obtiene en `GET /roles/permissions`.

| Código | Módulo | Permite |
| --- | --- | --- |
| `users:read` | Usuarios | Ver usuarios y sus detalles |
| `users:create` | Usuarios | Crear usuarios |
| `users:update` | Usuarios | Editar los datos de los usuarios |
| `users:change-status` | Usuarios | Activar o dar de baja usuarios |
| `users:assign-roles` | Usuarios | Asignar roles a usuarios |
| `users:assign-permissions` | Usuarios | Otorgar o quitar permisos individuales |
| `users:reset-password` | Usuarios | Restablecer la contraseña de otros usuarios |
| `users:delete` | Usuarios | Eliminar usuarios |
| `roles:read` | Roles y permisos | Ver roles y el catálogo de permisos |
| `roles:create` | Roles y permisos | Crear roles |
| `roles:update` | Roles y permisos | Editar roles y sus permisos |
| `roles:delete` | Roles y permisos | Eliminar roles |
| `areas:read` | Áreas | Ver áreas |
| `areas:create` | Áreas | Crear áreas |
| `areas:update` | Áreas | Editar áreas |
| `areas:delete` | Áreas | Eliminar áreas |
| `animals:read` | Animales | Ver animales, su genealogía y los catálogos de razas y colores |
| `animals:create` | Animales | Registrar animales |
| `animals:update` | Animales | Editar los datos de los animales y su certificado ABSID |
| `animals:change-status` | Animales | Registrar la salida de animales (muerte, venta, faena, regalo) |
| `animals:delete` | Animales | Eliminar animales registrados por error |
| `animal-catalogs:manage` | Animales | Administrar los catálogos de razas y colores |
| `animal-photos:upload` | Animales | Subir fotos de animales, corregir su descripción y fecha, y elegir la foto principal |
| `animal-photos:delete` | Animales | Eliminar fotos del historial de los animales |
| `animals:issue-certificate` | Animales | Emitir el certificado (PDF) con toda la información del animal |
| `animals:confirm-genetic-category` | Animales | Confirmar la categoría genética de un animal según ABSID (la esperada al nacer u otra) |
| `animals:read-price` | Animales | Ver el precio (valorización) de los animales, también en el historial de actividad |
| `animals:set-price` | Animales | Asignar, corregir o quitar el precio de los animales (requiere también `animals:create` o `animals:update`) |
| `weighings:write` | Control de peso | Registrar, corregir y eliminar pesajes (verlos solo requiere `animals:read`) |
| `health:read` | Sanidad | Ver el registro sanitario, los eventos generales y el catálogo de productos veterinarios |
| `health:write` | Sanidad | Registrar, corregir y eliminar eventos sanitarios y de manejo |
| `health:override-withdrawal` | Sanidad | Autorizar la faena de un animal en período de retiro |
| `health:protocol` | Sanidad | Configurar el protocolo de recién nacidos (pasos, productos, dosis y desde qué nacimiento se sigue) |
| `veterinary-products:manage` | Sanidad | Administrar el catálogo de productos veterinarios |
| `reproduction:read` | Reproducción | Ver montas, diagnósticos, partos, indicadores y sus recordatorios |
| `reproduction:write` | Reproducción | Registrar y corregir montas, diagnósticos, abortos y partos (el parto crea las crías) |
| `reproduction:override-kinship` | Reproducción | Autorizar una monta entre animales emparentados, con justificación |
| `reviews:read` | Revisión de datos | Ver los avisos de datos por revisar en animales, montas y partos |
| `reviews:create` | Revisión de datos | Crear avisos de revisión |
| `reviews:resolve` | Revisión de datos | Marcar un aviso como corregido (o reabrirlo), indicando qué se hizo |
| `audit:read` | Auditoría | Ver el historial de inicios de sesión y el registro de actividad (datos ingresados, modificados y borrados) |
| `backups:create` | Sistema | Descargar una copia de seguridad completa (base de datos, fotos y archivos) |
| `backups:restore` | Sistema | Restaurar una copia de seguridad (reemplaza todos los datos y archivos; antes se guarda un respaldo del estado actual) |
| `exports:download` | Exportación | Exportar a Excel los animales, el registro sanitario, las montas y los partos (cada sección exige además su permiso de lectura) |
| `locations:manage` | Ubicaciones y lotes | Crear, editar, desactivar y eliminar ubicaciones (corrales, potreros) |
| `animal-groups:manage` | Ubicaciones y lotes | Crear, editar, cerrar y eliminar lotes de manejo |
| `animals:move` | Ubicaciones y lotes | Mover animales entre ubicaciones y lotes, y deshacer un movimiento |
| `sales:read` | Comercialización | Ver clientes, animales en oferta, reservas y ventas (los montos, los recibos y los reportes exigen además `animals:read-price`) |
| `customers:manage` | Comercialización | Crear, editar y eliminar clientes |
| `sales:create` | Comercialización | Poner animales en oferta, reservarlos y registrar ventas (la oferta y la venta exigen además `animals:read-price`) |
| `sales:cancel` | Comercialización | Anular una venta con motivo: sus animales vuelven al inventario |
| `sales:collect` | Comercialización | Registrar y anular pagos (exige además `animals:read-price`) |
| `sales:commissions` | Comercialización | Administrar vendedores, ver sus comisiones y marcarlas como pagadas, y fijar la comisión de una oferta o una venta (los montos exigen además `animals:read-price`) |
| `sales:read-all` | Comercialización | Ver las ventas, cobros y reportes de todos los vendedores (sin él, un vendedor ve solo sus ventas) |
| `sales:override` | Comercialización | Modificar y anular ventas y pagos ajenos o pasados los 20 minutos de registrados |
| `sales:return` | Comercialización | Registrar devoluciones de animales vendidos, con justificación, dentro del plazo de la venta |
| `exchange-rates:manage` | Comercialización | Registrar, corregir y quitar el tipo de cambio diario del dólar (consultarlo no pide permiso) |
| `inventory:read` | Inventario | Ver el inventario de alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos: stock, compras, movimientos y avisos (los montos exigen además `inventory:read-costs`) |
| `inventory:read-costs` | Inventario | Ver los costos del inventario: precio de las compras, valor del stock y reporte de costos |
| `inventory:manage` | Inventario | Crear, editar, desactivar y eliminar artículos del inventario |
| `inventory:purchase` | Inventario | Registrar, corregir y eliminar compras (exige además `inventory:read-costs`) |
| `inventory:move` | Inventario | Registrar y anular consumos de alimentos y medicamentos |
| `inventory:adjust` | Inventario | Registrar y anular ajustes de conteo y bajas (pérdida, rotura, vencimiento), con motivo; cambiar el estado y el responsable de herramientas y equipos |
| `inventory:produce` | Inventario | Registrar y anular elaboraciones (balanceado y otras mezclas): descuenta los insumos del stock y da de alta lo obtenido |
| `indicators:read` | Indicadores | Ver el tablero de indicadores: rebaño, evolución del inventario, crecimiento y mortalidad (los costos sanitarios exigen además `health:read`) |
| `notifications:settings` | Sistema | Configurar los controles (meses entre controles de peso y sanitarios, edad de destete) y la revisión diaria de avisos |

**Permisos efectivos** = permisos de los roles activos del usuario + permisos otorgados individualmente − permisos denegados individualmente. Una denegación gana sobre lo que digan los roles. El frontend puede usar `effectivePermissions` (o `user.permissions` en el login) para mostrar u ocultar opciones.

---

## Resumen de endpoints

| Método | Ruta | Permiso |
| --- | --- | --- |
| `POST` | [`/auth/login`](#post-authlogin) | Público |
| `POST` | [`/auth/refresh`](#post-authrefresh) | Público |
| `POST` | [`/auth/logout`](#post-authlogout) | Autenticado |
| `POST` | [`/auth/logout-all`](#post-authlogout-all) | Autenticado |
| `GET` | [`/auth/me`](#get-authme) | Autenticado |
| `PUT` | [`/auth/me/password`](#put-authmepassword) | Autenticado |
| `GET` | [`/auth/login-history`](#get-authlogin-history) | `audit:read` |
| `GET` | [`/audit/activity`](#get-auditactivity) | `audit:read` |
| `GET` | [`/audit/entities`](#get-auditentities) | `audit:read` |
| `GET` | [`/exports/excel`](#get-exportsexcel) | `exports:download` + lectura de cada sección |
| `GET` | [`/locations`](#get-locations) | `animals:read` |
| `GET` | [`/locations/:id`](#get-locationsid) | `animals:read` |
| `POST` | [`/locations`](#post-locations) | `locations:manage` |
| `PATCH` | [`/locations/:id`](#patch-locationsid) | `locations:manage` |
| `DELETE` | [`/locations/:id`](#delete-locationsid) | `locations:manage` |
| `GET` | [`/animal-groups`](#get-animal-groups) | `animals:read` |
| `GET` | [`/animal-groups/:id`](#get-animal-groupsid) | `animals:read` |
| `POST` | [`/animal-groups`](#post-animal-groups) | `animal-groups:manage` |
| `PATCH` | [`/animal-groups/:id`](#patch-animal-groupsid) | `animal-groups:manage` |
| `POST` | [`/animal-groups/:id/close`](#post-animal-groupsidclose) | `animal-groups:manage` |
| `POST` | [`/animal-groups/:id/reopen`](#post-animal-groupsidreopen) | `animal-groups:manage` |
| `DELETE` | [`/animal-groups/:id`](#delete-animal-groupsid) | `animal-groups:manage` |
| `POST` | [`/movements`](#post-movements) | `animals:move` |
| `GET` | [`/animals/:animalId/movements`](#get-animalsanimalidmovements) | `animals:read` |
| `DELETE` | [`/animals/:animalId/movements/current`](#delete-animalsanimalidmovementscurrent) | `animals:move` |
| `GET` | [`/exchange-rates`](#tipo-de-cambio-exchange-rates) | Autenticado |
| `GET` | [`/exchange-rates/current`](#tipo-de-cambio-exchange-rates) | Autenticado |
| `POST` | [`/exchange-rates/sync`](#tipo-de-cambio-exchange-rates) | `exchange-rates:manage` |
| `PUT` | [`/exchange-rates/:date`](#tipo-de-cambio-exchange-rates) | `exchange-rates:manage` |
| `DELETE` | [`/exchange-rates/:date`](#tipo-de-cambio-exchange-rates) | `exchange-rates:manage` |
| `GET` | [`/customers`](#clientes-customers) | `sales:read` |
| `GET` | [`/customers/:id`](#clientes-customers) | `sales:read` |
| `GET` | [`/customers/:id/statement.pdf`](#estado-de-cuenta) | `sales:read` + `animals:read-price` |
| `POST` | [`/customers`](#clientes-customers) | `customers:manage` |
| `PATCH` | [`/customers/:id`](#clientes-customers) | `customers:manage` |
| `DELETE` | [`/customers/:id`](#clientes-customers) | `customers:manage` |
| `GET` | [`/sellers`](#vendedores-sellers) | `sales:read` |
| `POST` | [`/sellers`](#vendedores-sellers) | `sales:commissions` + `users:assign-roles` |
| `PATCH` | [`/sellers/:id`](#vendedores-sellers) | `sales:commissions` + `users:assign-roles` |
| `DELETE` | [`/sellers/:id`](#vendedores-sellers) | `sales:commissions` + `users:assign-roles` |
| `GET` | [`/sale-offers`](#get-sale-offers) | `sales:read` |
| `GET` | [`/sale-offers/catalog.pdf`](#get-sale-offerscatalogpdf) | `sales:read` (con precios, + `animals:read-price`) |
| `GET` | [`/sale-offers/:id`](#get-sale-offers) | `sales:read` |
| `POST` | [`/sale-offers`](#post-sale-offers) | `sales:create` + `animals:read-price` |
| `PATCH` | [`/sale-offers/:id`](#post-sale-offers) | `sales:create` + `animals:read-price` |
| `POST` | [`/sale-offers/:id/withdraw`](#post-sale-offers) | `sales:create` |
| `GET` | [`/reservations`](#reservas-reservations) | `sales:read` |
| `POST` | [`/reservations`](#reservas-reservations) | `sales:create` |
| `PATCH` | [`/reservations/:id`](#reservas-reservations) | `sales:create` |
| `POST` | [`/reservations/:id/cancel`](#reservas-reservations) | `sales:create` |
| `GET` | [`/sales`](#get-sales) | `sales:read` |
| `GET` | [`/sales/:id`](#get-salesid) | `sales:read` |
| `POST` | [`/sales`](#post-sales) | `sales:create` + `animals:read-price` (con pago, + `sales:collect`) |
| `PATCH` | [`/sales/:id`](#patch-salesid) | `sales:create` |
| `POST` | [`/sales/:id/cancel`](#post-salesidcancel) | `sales:cancel` |
| `POST` | [`/sales/:id/payments`](#pagos) | `sales:collect` + `animals:read-price` |
| `POST` | [`/sales/:id/payments/:paymentId/void`](#pagos) | `sales:collect` + `animals:read-price` |
| `GET` | [`/sales/:id/payments/:paymentId/receipt.pdf`](#pagos) | `sales:read` + `animals:read-price` |
| `GET` | [`/sales/:id/statement.pdf`](#estado-de-cuenta) | `sales:read` + `animals:read-price` |
| `POST` | [`/sales/payment-proofs`](#comprobantes-de-pago) | `sales:collect` |
| `GET` | [`/sales/:id/payments/:paymentId/proof`](#comprobantes-de-pago) | `sales:read` |
| `POST` | [`/sales/:id/refunds`](#devolución-de-dinero) | `sales:collect` + `animals:read-price` |
| `POST` | [`/sales/:id/returns`](#devoluciones) | `sales:return` + `animals:read-price` |
| `GET` | [`/sales/commissions`](#get-salescommissions) | `sales:commissions` + `animals:read-price` |
| `POST` | [`/sales/:id/commission-payment`](#get-salescommissions) | `sales:commissions` + `animals:read-price` |
| `DELETE` | [`/sales/:id/commission-payment`](#get-salescommissions) | `sales:commissions` + `animals:read-price` |
| `GET` | [`/sales/report`](#get-salesreport) | `sales:read` + `sales:read-all` + `animals:read-price` |
| `GET` | [`/animals/:animalId/commercial`](#get-animalsanimalidcommercial) | `sales:read` |
| `GET` | [`/indicators/herd`](#get-indicatorsherd) | `indicators:read` + `animals:read` |
| `GET` | [`/indicators/inventory-flow`](#get-indicatorsinventory-flow) | `indicators:read` + `animals:read` |
| `GET` | [`/indicators/growth`](#get-indicatorsgrowth) | `indicators:read` + `animals:read` |
| `GET` | [`/indicators/mortality`](#get-indicatorsmortality) | `indicators:read` + `animals:read` |
| `GET` | [`/indicators/health-costs`](#get-indicatorshealth-costs) | `indicators:read` + `health:read` |
| `GET` | [`/inventory/summary`](#endpoints) | `inventory:read` |
| `GET` | [`/inventory/items`](#endpoints) | `inventory:read` |
| `GET` | [`/inventory/items/:id`](#endpoints) | `inventory:read` |
| `POST` | [`/inventory/items`](#endpoints) | `inventory:manage` |
| `PATCH` | [`/inventory/items/:id`](#endpoints) | `inventory:manage` |
| `DELETE` | [`/inventory/items/:id`](#endpoints) | `inventory:manage` |
| `POST` | [`/inventory/items/:id/batches`](#endpoints) | `inventory:purchase` + `inventory:read-costs` |
| `PATCH` | [`/inventory/batches/:id`](#endpoints) | `inventory:purchase` + `inventory:read-costs` |
| `DELETE` | [`/inventory/batches/:id`](#endpoints) | `inventory:purchase` + `inventory:read-costs` |
| `POST` | [`/inventory/purchase-proofs`](#endpoints) | `inventory:purchase` + `inventory:read-costs` |
| `GET` | [`/inventory/batches/:id/proof`](#endpoints) | `inventory:read` + `inventory:read-costs` |
| `POST` | [`/inventory/items/:id/movements`](#endpoints) | `inventory:move` o `inventory:adjust` |
| `DELETE` | [`/inventory/movements/:id`](#endpoints) | `inventory:move` o `inventory:adjust` |
| `PATCH` | [`/inventory/batches/:id/custody`](#herramientas-y-equipos) | `inventory:adjust` |
| `POST` | [`/inventory/batches/:id/reviews`](#revisión-periódica) | `inventory:adjust` |
| `DELETE` | [`/inventory/reviews/:id`](#revisión-periódica) | `inventory:adjust` |
| `GET` | [`/inventory/items/:id/photos`](#fotos-del-artículo) | `inventory:read` |
| `POST` | [`/inventory/items/:id/photos`](#fotos-del-artículo) | `inventory:read` + (`inventory:manage` o `inventory:adjust`) |
| `PATCH` | [`/inventory/photos/:id`](#fotos-del-artículo) | `inventory:read` + (`inventory:manage` o `inventory:adjust`) |
| `PUT` | [`/inventory/photos/:id/primary`](#fotos-del-artículo) | `inventory:read` + (`inventory:manage` o `inventory:adjust`) |
| `DELETE` | [`/inventory/photos/:id`](#fotos-del-artículo) | `inventory:read` + (`inventory:manage` o `inventory:adjust`) |
| `GET` | [`/inventory/movements`](#endpoints) | `inventory:read` |
| `GET` | [`/inventory/pen-consumptions`](#consumo-por-corral) | `inventory:read` |
| `GET` | [`/inventory/pen-consumptions/headcount`](#consumo-por-corral) | `inventory:read` |
| `GET` | [`/inventory/pen-consumptions/age-factors`](#consumo-por-edad-factores) | `inventory:read` |
| `PUT` | [`/inventory/pen-consumptions/age-factors`](#consumo-por-edad-factores) | `inventory:read` + `inventory:manage` |
| `GET` | [`/inventory/pen-consumptions/:id`](#consumo-por-corral) | `inventory:read` |
| `POST` | [`/inventory/pen-consumptions`](#consumo-por-corral) | `inventory:read` + `inventory:move` |
| `PATCH` | [`/inventory/pen-consumptions/:id`](#consumo-por-corral) | `inventory:read` + `inventory:move` |
| `DELETE` | [`/inventory/pen-consumptions/:id`](#consumo-por-corral) | `inventory:read` + `inventory:move` |
| `GET` | [`/animals/:animalId/costs`](#costo-por-animal) | `animals:read` + `inventory:read-costs` |
| `PUT` | [`/animals/:animalId/purchase-cost`](#costo-por-animal) | `animals:read` + `inventory:read-costs` + `animals:set-price` |
| `GET` | [`/inventory/recipes`](#elaboración-balanceado) | `inventory:read` |
| `GET` | [`/inventory/recipes/:id`](#elaboración-balanceado) | `inventory:read` |
| `POST` | [`/inventory/recipes`](#elaboración-balanceado) | `inventory:read` + `inventory:manage` |
| `PATCH` | [`/inventory/recipes/:id`](#elaboración-balanceado) | `inventory:read` + `inventory:manage` |
| `DELETE` | [`/inventory/recipes/:id`](#elaboración-balanceado) | `inventory:read` + `inventory:manage` |
| `GET` | [`/inventory/productions`](#elaboración-balanceado) | `inventory:read` |
| `GET` | [`/inventory/productions/:id`](#elaboración-balanceado) | `inventory:read` |
| `POST` | [`/inventory/productions`](#elaboración-balanceado) | `inventory:read` + `inventory:produce` |
| `PATCH` | [`/inventory/productions/:id`](#elaboración-balanceado) | `inventory:read` + `inventory:produce` |
| `DELETE` | [`/inventory/productions/:id`](#elaboración-balanceado) | `inventory:read` + `inventory:produce` |
| `GET` | [`/inventory/costs`](#endpoints) | `inventory:read` + `inventory:read-costs` |
| `GET` | [`/animals/:animalId/activity`](#get-animalsanimalidactivity) | `audit:read` |
| `POST` | [`/users`](#post-users) | `users:create` |
| `GET` | [`/users`](#get-users) | `users:read` |
| `GET` | [`/users/:id`](#get-usersid) | `users:read` |
| `PATCH` | [`/users/:id`](#patch-usersid) | `users:update` |
| `PATCH` | [`/users/:id/status`](#patch-usersidstatus) | `users:change-status` |
| `PUT` | [`/users/:id/roles`](#put-usersidroles) | `users:assign-roles` |
| `PUT` | [`/users/:id/permissions`](#put-usersidpermissions) | `users:assign-permissions` |
| `POST` | [`/users/:id/reset-password`](#post-usersidreset-password) | `users:reset-password` |
| `DELETE` | [`/users/:id`](#delete-usersid) | `users:delete` |
| `POST` | [`/roles`](#post-roles) | `roles:create` |
| `GET` | [`/roles`](#get-roles) | `roles:read` |
| `GET` | [`/roles/permissions`](#get-rolespermissions) | `roles:read` |
| `GET` | [`/roles/:id`](#get-rolesid) | `roles:read` |
| `PATCH` | [`/roles/:id`](#patch-rolesid) | `roles:update` |
| `DELETE` | [`/roles/:id`](#delete-rolesid) | `roles:delete` |
| `POST` | [`/areas`](#post-areas) | `areas:create` |
| `GET` | [`/areas`](#get-areas) | `areas:read` |
| `GET` | [`/areas/:id`](#get-areasid) | `areas:read` |
| `PATCH` | [`/areas/:id`](#patch-areasid) | `areas:update` |
| `DELETE` | [`/areas/:id`](#delete-areasid) | `areas:delete` |
| `POST` | [`/breeds`](#razas-breeds) | `animal-catalogs:manage` |
| `GET` | [`/breeds`](#razas-breeds) | `animals:read` |
| `GET` | [`/breeds/:id`](#razas-breeds) | `animals:read` |
| `PATCH` | [`/breeds/:id`](#razas-breeds) | `animal-catalogs:manage` |
| `DELETE` | [`/breeds/:id`](#razas-breeds) | `animal-catalogs:manage` |
| `POST` | [`/animal-colors`](#colores-animal-colors) | `animal-catalogs:manage` |
| `GET` | [`/animal-colors`](#colores-animal-colors) | `animals:read` |
| `GET` | [`/animal-colors/:id`](#colores-animal-colors) | `animals:read` |
| `PATCH` | [`/animal-colors/:id`](#colores-animal-colors) | `animal-catalogs:manage` |
| `DELETE` | [`/animal-colors/:id`](#colores-animal-colors) | `animal-catalogs:manage` |
| `POST` | [`/animals`](#post-animals) | `animals:create` |
| `GET` | [`/animals`](#get-animals) | `animals:read` |
| `GET` | [`/animals/name-check`](#get-animalsname-check) | `animals:read` |
| `GET` | [`/animals/:id`](#get-animalsid) | `animals:read` |
| `PATCH` | [`/animals/:id`](#patch-animalsid) | `animals:update` |
| `PATCH` | [`/animals/:id/status`](#patch-animalsidstatus) | `animals:change-status` |
| `DELETE` | [`/animals/:id`](#delete-animalsid) | `animals:delete` |
| `PUT` | [`/animals/:id/certificate-file`](#put-animalsidcertificate-file) | `animals:update` |
| `GET` | [`/animals/:id/certificate-file`](#get-animalsidcertificate-file) | `animals:read` |
| `DELETE` | [`/animals/:id/certificate-file`](#delete-animalsidcertificate-file) | `animals:update` |
| `GET` | [`/animals/:id/certificate`](#get-animalsidcertificate) | `animals:issue-certificate` |
| `POST` | [`/animals/:animalId/photos`](#post-animalsanimalidphotos) | `animal-photos:upload` |
| `GET` | [`/animals/:animalId/photos`](#get-animalsanimalidphotos) | `animals:read` |
| `GET` | [`/animals/:animalId/photos/:photoId`](#get-animalsanimalidphotosphotoid) | `animals:read` |
| `PATCH` | [`/animals/:animalId/photos/:photoId`](#patch-animalsanimalidphotosphotoid) | `animal-photos:upload` |
| `PUT` | [`/animals/:animalId/photos/:photoId/primary`](#put-animalsanimalidphotosphotoidprimary) | `animal-photos:upload` |
| `DELETE` | [`/animals/:animalId/photos/:photoId`](#delete-animalsanimalidphotosphotoid) | `animal-photos:delete` |
| `GET` | [`/animals/:animalId/weighings`](#get-animalsanimalidweighings) | `animals:read` |
| `POST` | [`/animals/:animalId/weighings`](#post-animalsanimalidweighings) | `weighings:write` |
| `PATCH` | [`/animals/:animalId/weighings/:id`](#patch--delete-animalsanimalidweighingsid) | `weighings:write` |
| `DELETE` | [`/animals/:animalId/weighings/:id`](#patch--delete-animalsanimalidweighingsid) | `weighings:write` |
| `POST` | [`/weighings/batch`](#post-weighingsbatch) | `weighings:write` |
| `POST` | [`/veterinary-products`](#productos-veterinarios) | `veterinary-products:manage` |
| `GET` | [`/veterinary-products`](#productos-veterinarios) | `health:read` |
| `GET` | [`/veterinary-products/:id`](#productos-veterinarios) | `health:read` |
| `PATCH` | [`/veterinary-products/:id`](#productos-veterinarios) | `veterinary-products:manage` |
| `DELETE` | [`/veterinary-products/:id`](#productos-veterinarios) | `veterinary-products:manage` |
| `POST` | [`/health-records`](#post-health-records) | `health:write` |
| `POST` | [`/health-records/batch`](#post-health-recordsbatch) | `health:write` |
| `POST` | [`/health-records/events`](#post-health-recordsevents) | `health:write` |
| `GET` | [`/health-records`](#get-health-records) | `health:read` |
| `GET` | [`/health-records/:id`](#get--patch--delete-health-recordsid) | `health:read` |
| `PATCH` | [`/health-records/:id`](#get--patch--delete-health-recordsid) | `health:write` |
| `DELETE` | [`/health-records/:id`](#get--patch--delete-health-recordsid) | `health:write` |
| `GET` | [`/newborn-protocol`](#get-newborn-protocol) | `health:read` |
| `PUT` | [`/newborn-protocol/settings`](#configurar-el-protocolo) | `health:protocol` |
| `POST` | [`/newborn-protocol/steps`](#configurar-el-protocolo) | `health:protocol` |
| `PATCH` | [`/newborn-protocol/steps/:id`](#configurar-el-protocolo) | `health:protocol` |
| `DELETE` | [`/newborn-protocol/steps/:id`](#configurar-el-protocolo) | `health:protocol` |
| `GET` | [`/newborn-protocol/pending`](#get-newborn-protocolpending) | `health:read` |
| `GET` | [`/newborn-protocol/animals/:animalId`](#get-newborn-protocolanimalsanimalid) | `health:read` |
| `POST` | [`/newborn-protocol/apply`](#post-newborn-protocolapply) | `health:write` |
| `DELETE` | [`/newborn-protocol/applications/:id`](#delete-newborn-protocolapplicationsid) | `health:write` |
| `GET` | [`/animals/:animalId/genetic-category/history`](#categoría-genética) | `animals:read` |
| `POST` | [`/animals/:animalId/genetic-category/confirm`](#categoría-genética) | `animals:confirm-genetic-category` |
| `POST` | [`/breeding/check`](#post-breedingcheck) | `reproduction:read` |
| `GET` | [`/breeding/services`](#get-breedingservices) | `reproduction:read` |
| `POST` | [`/breeding/services`](#post-breedingservices) | `reproduction:write` (+ `reproduction:override-kinship` para autorizar parentesco) |
| `GET` | [`/breeding/services/:id`](#get--patch--delete-breedingservicesid) | `reproduction:read` |
| `PATCH` | [`/breeding/services/:id`](#get--patch--delete-breedingservicesid) | `reproduction:write` |
| `DELETE` | [`/breeding/services/:id`](#get--patch--delete-breedingservicesid) | `reproduction:write` |
| `POST` | [`/breeding/services/:id/pregnancy-checks`](#diagnósticos-de-preñez) | `reproduction:write` |
| `DELETE` | [`/breeding/services/:id/pregnancy-checks/:checkId`](#diagnósticos-de-preñez) | `reproduction:write` |
| `POST` | [`/breeding/services/:id/abortion`](#aborto) | `reproduction:write` |
| `DELETE` | [`/breeding/services/:id/abortion`](#aborto) | `reproduction:write` |
| `POST` | [`/breeding/services/:id/dam-death`](#muerte-de-la-madre-durante-la-gestación) | `reproduction:write` + `animals:change-status` |
| `DELETE` | [`/breeding/services/:id/dam-death`](#muerte-de-la-madre-durante-la-gestación) | `reproduction:write` + `animals:change-status` |
| `POST` | [`/breeding/services/:id/birth`](#post-breedingservicesidbirth) | `reproduction:write` + `animals:create` |
| `POST` | [`/breeding/births`](#post-breedingbirths) | `reproduction:write` + `animals:create` |
| `GET` | [`/breeding/births`](#get-breedingbirths) | `reproduction:read` |
| `GET` | [`/breeding/births/:id`](#get--patch-breedingbirthsid) | `reproduction:read` |
| `PATCH` | [`/breeding/births/:id`](#get--patch-breedingbirthsid) | `reproduction:write` |
| `GET` | [`/breeding/stats`](#get-breedingstats) | `reproduction:read` |
| `GET` | [`/animals/:animalId/pedigree`](#get-animalsanimalidpedigree) | `animals:read` |
| `GET` | [`/animals/:animalId/reproduction`](#get-animalsanimalidreproduction) | `reproduction:read` |
| `GET` | [`/reminders`](#recordatorios) | `animals:read` + `health:read` (diagnósticos y partos: + `reproduction:read`) |
| `GET` | [`/reviews`](#get-reviews) | `reviews:read` |
| `GET` | [`/reviews/open-targets`](#get-reviewsopen-targets) | `reviews:read` |
| `GET` | [`/reviews/:id`](#get-reviewsid) | `reviews:read` |
| `POST` | [`/reviews`](#post-reviews) | `reviews:create` |
| `POST` | [`/reviews/:id/resolve`](#post-reviewsidresolve) | `reviews:resolve` |
| `POST` | [`/reviews/:id/reopen`](#post-reviewsidreopen) | `reviews:resolve` |
| `GET` | [`/notifications`](#get-notifications) | — |
| `GET` | [`/notifications/unread-count`](#get-notificationsunread-count) | — |
| `PATCH` | [`/notifications/:id/read`](#patch-notificationsidread--post-notificationsread-all) | — |
| `POST` | [`/notifications/read-all`](#patch-notificationsidread--post-notificationsread-all) | — |
| `GET` | [`/notifications/push/public-key`](#notificaciones-push) | — |
| `POST` | [`/notifications/push/subscriptions`](#notificaciones-push) | — |
| `DELETE` | [`/notifications/push/subscriptions`](#notificaciones-push) | — |
| `POST` | [`/notifications/push/test`](#notificaciones-push) | — |
| `GET` | [`/controls`](#get-controls) | `weighings:write` (destete, peso) / `health:write` (sanidad) |
| `GET` | [`/controls/summary`](#get-controlssummary) | — (trae solo los controles permitidos) |
| `POST` | [`/controls/justifications`](#post-controlsjustifications) | el del control |
| `GET` | [`/controls/justifications`](#get-controlsjustifications) | el del control |
| `GET` | [`/notification-settings`](#get--patch-notification-settings) | `notifications:settings` |
| `PATCH` | [`/notification-settings`](#get--patch-notification-settings) | `notifications:settings` |
| `POST` | [`/notification-settings/run`](#post-notification-settingsrun) | `notifications:settings` |
| `GET` | [`/backups/download`](#get-backupsdownload) | `backups:create` |
| `GET` | [`/backups/files`](#get-backupsfiles) | `backups:restore` |
| `POST` | [`/backups/restore/upload`](#post-backupsrestoreupload) | `backups:restore` |
| `POST` | [`/backups/restore/server-file`](#post-backupsrestoreserver-file) | `backups:restore` |
| `POST` | [`/backups/restore/:restoreId/confirm`](#post-backupsrestorerestoreidconfirm) | `backups:restore` |
| `DELETE` | [`/backups/restore/:restoreId`](#delete-backupsrestorerestoreid) | `backups:restore` |
| `GET` | [`/`](#get-) | Público |

---

## Autenticación

### `POST /auth/login`

**Público.** Inicia sesión con usuario y contraseña. El usuario no distingue mayúsculas ni espacios alrededor. Cada intento, exitoso o fallido, queda en el historial.

```json
{ "username": "admin", "password": "Admin123" }
```

**200 OK**

```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOi...",
  "expiresIn": 900,
  "refreshToken": "Qm9c...x7",
  "refreshTokenExpiresAt": "2026-10-14T15:30:00.000Z",
  "mustChangePassword": true,
  "user": {
    "...": "campos de UsuarioResumen",
    "permissions": ["areas:read", "users:read"]
  }
}
```

| Código | Causa |
| --- | --- |
| `401` | Usuario o contraseña incorrectos (mismo mensaje si el usuario no existe). |
| `401` | Cuenta bloqueada por demasiados intentos fallidos, con los minutos restantes. |
| `401` | El usuario está inactivo (solo se informa si la contraseña era correcta). |

### `POST /auth/refresh`

**Público.** Entrega un access token nuevo y **rota** el refresh token: el enviado queda invalidado y se devuelve uno nuevo. Si alguien reutiliza un refresh token ya rotado, se cierran todas las sesiones de ese usuario como medida de seguridad.

```json
{ "refreshToken": "Qm9c...x7" }
```

**200 OK**

```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOi...",
  "expiresIn": 900,
  "refreshToken": "nuevo...",
  "refreshTokenExpiresAt": "2026-10-14T15:45:00.000Z"
}
```

`401` si la sesión es inválida o expiró.

### `POST /auth/logout`

**Autenticado** (permitido con cambio de contraseña pendiente). Cierra la sesión actual; su access token y su refresh token dejan de funcionar al instante. Sin body. Responde `204`.

### `POST /auth/logout-all`

**Autenticado** (permitido con cambio de contraseña pendiente). Cierra todas las sesiones del usuario en todos sus dispositivos, incluida la actual. Sin body. Responde `204`.

### `GET /auth/me`

**Autenticado** (permitido con cambio de contraseña pendiente). Devuelve un [UsuarioDetalle](#usuariodetalle) del usuario autenticado, con sus roles y permisos efectivos.

### `PUT /auth/me/password`

**Autenticado** (permitido con cambio de contraseña pendiente). Cambia la propia contraseña. Cierra todas las sesiones del usuario (también en otros dispositivos) y devuelve tokens nuevos: reemplace los que tenía guardados.

```json
{ "currentPassword": "Admin123", "newPassword": "NuevaClave2026" }
```

**200 OK:** mismos campos que [`/auth/refresh`](#post-authrefresh).

| Código | Causa |
| --- | --- |
| `400` | La contraseña actual es incorrecta. |
| `400` | La nueva contraseña no cumple la política o es igual a la actual. |

### `GET /auth/login-history`

**Permiso:** `audit:read`. Paginado. Historial de intentos de inicio de sesión, del más reciente al más antiguo.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `userId` | uuid | Solo los intentos de ese usuario. |
| `success` | `true` \| `false` | Solo exitosos o solo fallidos. |
| `page`, `limit` | int | Paginación (por defecto 1 y 20). |

Cada item:

```json
{
  "id": "6f1c...",
  "userId": "a3b2...",
  "username": "jperez",
  "success": false,
  "failureReason": "INVALID_CREDENTIALS",
  "ip": "192.168.1.20",
  "userAgent": "Mozilla/5.0 ...",
  "createdAt": "2026-10-07T15:30:00.000Z"
}
```

`userId` es `null` si el usuario escrito no existe. `failureReason` es `null` en los intentos exitosos (ver [valores fijos](#valores-fijos)).

---

## Usuarios

### `POST /users`

**Permiso:** `users:create`. Crea un usuario activo. La contraseña enviada es temporal: el usuario deberá cambiarla en su primer ingreso.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `firstName` **\*** | string | Nombre(s). Máx. 100. |
| `paternalLastName` **\*** | string | Máx. 100. |
| `maternalLastName` | string | Opcional, para personas con un solo apellido. Máx. 100. |
| `ciNumber` **\*** | string | 4 a 12 dígitos, con complemento opcional: `1234567` o `1234567-1B`. Único. |
| `username` **\*** | string | 3 a 30 caracteres: letras, números, `.` `-` `_`. Se guarda en minúsculas. Único. |
| `email` **\*** | string | Correo válido, máx. 150. Se guarda en minúsculas. Único. |
| `password` **\*** | string | Según la [política de contraseñas](#flujo-de-autenticación). |
| `birthDate` **\*** | `YYYY-MM-DD` | No puede ser futura. |
| `phone` | string | 6 a 20 caracteres: dígitos, espacios, guiones y `+` inicial. |
| `position` | string | Cargo. Máx. 100. |
| `areaId` | uuid | Área activa. |
| `roleIds` | uuid[] | Roles activos. |

**\*** obligatorio.

```json
{
  "firstName": "Juan Carlos",
  "paternalLastName": "Pérez",
  "maternalLastName": "Gómez",
  "ciNumber": "1234567",
  "username": "jperez",
  "email": "juan.perez@example.com",
  "password": "Temporal123",
  "birthDate": "1990-05-21",
  "phone": "+591 71234567",
  "position": "Asistente contable",
  "areaId": "8d0e...",
  "roleIds": ["c41a..."]
}
```

**201 Created:** un [UsuarioDetalle](#usuariodetalle) con `mustChangePassword: true`.

| Código | Causa |
| --- | --- |
| `400` | Validación, contraseña débil o rol inactivo. |
| `404` | Área o rol inexistente, o área inactiva. |
| `409` | Usuario, correo o CI ya registrados. |

### `GET /users`

**Permiso:** `users:read`. Paginado. Lista usuarios ordenados por apellido paterno y nombre. No incluye los eliminados.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `search` | string | Busca (sin distinguir mayúsculas) en nombre, apellidos, usuario, CI y correo. |
| `status` | `ACTIVE` \| `INACTIVE` | Filtra por estado. |
| `areaId` | uuid | Filtra por área. |
| `page`, `limit` | int | Paginación (por defecto 1 y 20, máx. 100). |

**200 OK:** `{ items: UsuarioResumen[], total, page, limit }`. Ver [UsuarioResumen](#usuarioresumen).

### `GET /users/:id`

**Permiso:** `users:read`. Devuelve un [UsuarioDetalle](#usuariodetalle) con roles, ajustes individuales de permisos y permisos efectivos. `404` si no existe.

### `PATCH /users/:id`

**Permiso:** `users:update`. Actualiza datos personales, usuario o área. Solo cambian los campos enviados; mismas reglas que en la creación.

- Campos: `firstName`, `paternalLastName`, `ciNumber`, `username`, `email`, `birthDate`.
- Anulables (envíe `null` para vaciarlos): `maternalLastName`, `phone`, `position`, `areaId`.
- La contraseña, el estado y los roles tienen endpoints propios.

```json
{ "position": "Contador", "areaId": null }
```

**200 OK:** el [UsuarioDetalle](#usuariodetalle) actualizado. Errores como en la creación.

### `PATCH /users/:id/status`

**Permiso:** `users:change-status`. Da de baja o reactiva a un usuario. Al darlo de baja pierde el acceso de inmediato. Al reactivarlo se borran el motivo, la fecha y las observaciones.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `status` **\*** | `ACTIVE` \| `INACTIVE` | |
| `reason` | enum | Obligatorio si `status` es `INACTIVE`. Ver [motivos de baja](#valores-fijos). |
| `date` | `YYYY-MM-DD` | Fecha de baja. Por defecto, hoy. |
| `notes` | string | Observaciones. Máx. 500. |

```json
{
  "status": "INACTIVE",
  "reason": "RESIGNATION",
  "date": "2026-10-07",
  "notes": "Renuncia presentada el 30/09"
}
```

**200 OK:** el [UsuarioDetalle](#usuariodetalle) actualizado. `400` si intenta darse de baja a sí mismo.

### `PUT /users/:id/roles`

**Permiso:** `users:assign-roles`. Reemplaza todos los roles del usuario. Una lista vacía le quita todos.

```json
{ "roleIds": ["c41a...", "77be..."] }
```

**200 OK:** el [UsuarioDetalle](#usuariodetalle) actualizado.

| Código | Causa |
| --- | --- |
| `400` | Algún rol está inactivo. |
| `400` | No puede quitarse a sí mismo el rol de Administrador. |
| `404` | Algún rol no existe (el mensaje lista cuáles). |

### `PUT /users/:id/permissions`

**Permiso:** `users:assign-permissions`. Reemplaza los ajustes individuales de permisos del usuario, que se suman o restan a lo que hereda de sus roles. Envíe ambas listas vacías para quitar todos los ajustes.

```json
{
  "grantedPermissionIds": ["<id de audit:read>"],
  "deniedPermissionIds": ["<id de users:delete>"]
}
```

**200 OK:** el [UsuarioDetalle](#usuariodetalle) actualizado.

| Código | Causa |
| --- | --- |
| `400` | El mismo permiso aparece en ambas listas. |
| `404` | Algún permiso no existe. |

### `POST /users/:id/reset-password`

**Permiso:** `users:reset-password`. Asigna una contraseña temporal, desbloquea la cuenta y obliga al usuario a cambiarla en su próximo ingreso. Todas sus sesiones abiertas se cierran.

```json
{ "newPassword": "Temporal123" }
```

Responde `204`. `400` si la contraseña no cumple la política.

### `DELETE /users/:id`

**Permiso:** `users:delete`. Elimina al usuario (borrado lógico). Su usuario, correo y CI quedan libres para un registro nuevo. Para retiros de personal, prefiera [dar de baja](#patch-usersidstatus), que conserva el motivo.

Responde `204`. `400` si intenta eliminarse a sí mismo.

---

## Roles y permisos

El rol **Administrador** (`isSystem: true`) lo crea el sistema: siempre tiene todos los permisos y no se puede renombrar, desactivar, eliminar ni cambiar sus permisos. Intentarlo devuelve `400`.

### `POST /roles`

**Permiso:** `roles:create`. Crea un rol activo, opcionalmente ligado a un área.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` **\*** | string | 3 a 100 caracteres. Único. |
| `description` | string | Máx. 255. |
| `areaId` | uuid | Área activa. |
| `permissionIds` | uuid[] | IDs de [`GET /roles/permissions`](#get-rolespermissions). |

```json
{
  "name": "Contador",
  "description": "Registro de asientos contables",
  "areaId": "8d0e...",
  "permissionIds": ["5a1f...", "9e33..."]
}
```

**201 Created:** un [Rol](#rol).

| Código | Causa |
| --- | --- |
| `404` | Área o permiso inexistente, o área inactiva. |
| `409` | Ya existe un rol con ese nombre. |

### `GET /roles`

**Permiso:** `roles:read`. Lista los roles ordenados por nombre, con sus permisos (sin paginación). Use `areaId` para mostrar solo los roles del área de un usuario al asignarle roles.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `areaId` | uuid | Solo roles de esa área. |
| `isActive` | `true` \| `false` | Solo activos o solo inactivos. |

**200 OK:** [Rol](#rol)[].

### `GET /roles/permissions`

**Permiso:** `roles:read`. Catálogo completo de permisos, ordenado por módulo. Úselo para armar la pantalla de asignación agrupada por `module`.

```json
[
  { "id": "5a1f...", "code": "areas:create", "module": "Áreas", "description": "Crear áreas" }
]
```

### `GET /roles/:id`

**Permiso:** `roles:read`. Devuelve un [Rol](#rol). `404` si no existe.

### `PATCH /roles/:id`

**Permiso:** `roles:update`. Actualiza el rol. `permissionIds` reemplaza la lista completa de permisos. Los cambios rigen de inmediato para todos los usuarios con ese rol. Un rol inactivo deja de aportar permisos.

- Campos: `name`, `description`, `isActive`, `permissionIds`.
- Anulable: `areaId`.

```json
{ "isActive": false }
```

**200 OK:** el [Rol](#rol) actualizado.

| Código | Causa |
| --- | --- |
| `400` | Modificación no permitida sobre el rol Administrador. |
| `404` | Rol, área o permiso inexistente. |
| `409` | Nombre duplicado. |

### `DELETE /roles/:id`

**Permiso:** `roles:delete`. Elimina un rol que no esté asignado a ningún usuario.

| Código | Causa |
| --- | --- |
| `204` | Eliminado. |
| `400` | Es el rol Administrador. |
| `409` | Está asignado a usuarios: desactívelo o reasigne a los usuarios primero. |

---

## Áreas

### `POST /areas`

**Permiso:** `areas:create`.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` **\*** | string | 2 a 100 caracteres. Único. |
| `description` | string | Máx. 255. |

```json
{ "name": "Contabilidad", "description": "Contabilidad general" }
```

**201 Created:** un [Área](#área). `409` si el nombre ya existe.

### `GET /areas`

**Permiso:** `areas:read`. Lista las áreas ordenadas por nombre (sin paginación). Acepta `?isActive=true|false`.

**200 OK:** [Área](#área)[].

### `GET /areas/:id`

**Permiso:** `areas:read`. Devuelve un [Área](#área). `404` si no existe.

### `PATCH /areas/:id`

**Permiso:** `areas:update`. Campos: `name`, `description`, `isActive`. Un área inactiva no se puede asignar a usuarios ni roles nuevos; las asignaciones existentes se mantienen.

**200 OK:** el [Área](#área) actualizada. `409` si el nombre ya existe.

### `DELETE /areas/:id`

**Permiso:** `areas:delete`. Elimina un área sin usuarios ni roles asignados.

| Código | Causa |
| --- | --- |
| `204` | Eliminada. |
| `409` | Tiene usuarios o roles asignados (el mensaje indica cuántos). |

---

## Razas y colores

Catálogos que se usan al registrar animales. Ambos funcionan igual que las áreas: sin paginación, ordenados por nombre, y con `?isActive=true|false`. Un elemento inactivo no se puede asignar a animales nuevos, pero los que ya lo tienen lo conservan. Solo se puede eliminar si ningún animal lo usa; si no, desactívelo.

Los nombres se comparan **sin distinguir mayúsculas** y se guardan sin espacios sobrantes: `" merino "` y `"MERINO"` chocan con `"Merino"`.

### Razas (`/breeds`)

Cada raza pertenece a una especie. El mismo nombre puede existir en las dos especies.

| Método | Ruta | Body / Query | Permiso |
| --- | --- | --- | --- |
| `POST` | `/breeds` | `{ "species": "SHEEP", "name": "Merino" }` | `animal-catalogs:manage` |
| `GET` | `/breeds` | `?species=SHEEP\|GOAT&isActive=true\|false` | `animals:read` |
| `GET` | `/breeds/:id` | | `animals:read` |
| `PATCH` | `/breeds/:id` | `species`, `name`, `isActive` | `animal-catalogs:manage` |
| `DELETE` | `/breeds/:id` | | `animal-catalogs:manage` |

Respuesta: [Raza](#raza). `409` si el nombre ya existe en esa especie, si se intenta cambiar la especie de una raza en uso o si se elimina una raza en uso.

### Colores (`/animal-colors`)

Lista común a ovinos y caprinos, ampliable por el usuario.

| Método | Ruta | Body / Query | Permiso |
| --- | --- | --- | --- |
| `POST` | `/animal-colors` | `{ "name": "Blanco" }` (máx. 50) | `animal-catalogs:manage` |
| `GET` | `/animal-colors` | `?isActive=true\|false` | `animals:read` |
| `GET` | `/animal-colors/:id` | | `animals:read` |
| `PATCH` | `/animal-colors/:id` | `name`, `isActive` | `animal-catalogs:manage` |
| `DELETE` | `/animal-colors/:id` | | `animal-catalogs:manage` |

Respuesta: [Color](#color). `409` si el nombre ya existe o si el color está en uso al eliminarlo.

---

## Animales

Inventario de ovinos y caprinos. Hay dos tipos de registro:

- **Animales de la cabaña** (`isExternal: false`): los del inventario. Exigen origen de ingreso y arete; un animal sin arete registrado se carga como [caso especial](#arete-y-registro-absid-caso-especial). La categoría genética es opcional: se puede completar después.
- **Animales externos** (`isExternal: true`): reproductores ajenos, como un donante de semen o un carnero de otra cabaña. Se registran **solo para la genealogía**, para poder ponerlos como padre o madre. No requieren arete, no tienen datos de ingreso ni estado y no aparecen en el listado por defecto. Deben tener al menos un dato que los identifique: arete, nombre, registro ABSID o registro externo. `isExternal` no se puede cambiar después del alta.

### Arete y registro ABSID: caso especial

Se guardan sin espacios alrededor y en mayúsculas.

- **Por defecto son únicos dentro de cada especie.** Ovinos y caprinos tienen numeración y registro propios, así que un ovino y un caprino pueden tener el mismo arete o ABSID. Dentro de una especie, ningún animal normal puede repetir el arete ni el ABSID de otro animal normal. El arete solo se compara entre animales de la cabaña, porque un animal externo puede traer el arete de su cabaña de origen.
- **Caso especial.** Algunos animales existen en la cabaña con un arete o un ABSID repetido, o sin arete registrado, y, por política, no se corrigen. Se registran con `identifierException: true` y un `identifierExceptionReason` obligatorio. Un caso especial puede repetir el arete, el ABSID o ambos por separado. Nunca bloquea al animal original con el que los comparte.
- **Nunca se repite la combinación arete + ABSID**, ni siquiera como caso especial, porque sería el mismo animal cargado dos veces.

**Flujo sugerido en el frontend (botón "Caso especial"):**

1. Guarde el animal normalmente, sin `identifierException`.
2. Si responde `409` con `code: "DUPLICATE_IDENTIFIER"`, muestre el mensaje y los animales de `conflicts`, y ofrezca el botón **"Registrar como caso especial"**.
3. Al confirmarlo, pida el motivo y reenvíe la misma solicitud con `identifierException: true` e `identifierExceptionReason`.
4. Si responde `409` con `code: "DUPLICATE_EAR_TAG_AND_ABSID"`, **no** ofrezca el botón: ese caso no se permite.

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "DUPLICATE_IDENTIFIER",
  "message": "Ya hay otro animal con el arete \"SR-1\": SR-1 AB-1. Si el animal está registrado así en la cabaña, regístrelo como caso especial indicando el motivo.",
  "fields": ["earTag"],
  "conflicts": [
    { "id": "4c9a...", "earTag": "SR-1", "name": null, "absidRegistry": "AB-1", "isExternal": false }
  ]
}
```

`fields` indica qué se repite: `earTag`, `absidRegistry` o ambos. Para revisar todos los casos especiales use `GET /animals?identifierException=true`.

**Inventario actual** = `GET /animals?status=ALIVE`.

### `POST /animals`

**Permiso:** `animals:create`.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `isExternal` | boolean | Por defecto `false`. |
| `earTag` | string | Arete. Máx. 30. **Obligatorio** en animales de la cabaña, salvo como caso especial (`identifierException`) si no tiene arete registrado. |
| `name` | string | Máx. 100. |
| `species` **\*** | enum | `SHEEP` \| `GOAT`. |
| `breedId` **\*** | uuid | Raza **activa de la misma especie**. |
| `sex` **\*** | enum | `MALE` \| `FEMALE`. |
| `colorId` | uuid | Color activo. |
| `geneticCategory` | enum | Ver [valores fijos](#valores-fijos). Opcional. |
| `absidRegistry` | string | Registro ABSID. Máx. 50. |
| `absidCertificateCode` | string | Código del certificado ABSID. Máx. 50. El archivo escaneado se sube aparte. |
| `externalRegistry` | string | Registro en otra entidad o código del reproductor en el centro de semen. Máx. 100. |
| `identifierException` | boolean | Por defecto `false`. `true` registra un [caso especial](#arete-y-registro-absid-caso-especial) con arete o ABSID repetido. |
| `identifierExceptionReason` | string | Motivo del caso especial. **Obligatorio** si `identifierException` es `true`. Máx. 500. |
| `damId` | uuid | Madre: hembra de la misma especie, nacida antes que la cría. |
| `sireId` | uuid | Padre: macho de la misma especie, nacido antes que la cría. Puede ser un animal externo. |
| `birthDate` | `YYYY-MM-DD` | No futura. **Obligatoria** si `entryOrigin` es `BORN_ON_FARM`. |
| `entryOrigin` | enum | Por defecto `BORN_ON_FARM`. No se envía en animales externos. |
| `entryDate` | `YYYY-MM-DD` | Fecha de ingreso, si se conoce. No anterior al nacimiento. Prohibida si nació en la cabaña. |
| `sourceFarm` | string | Cabaña de procedencia (o centro de semen, en externos). Máx. 150. Prohibida si nació en la cabaña. |
| `notes` | string | Observaciones. Máx. 1000. |
| `price` | number | Precio (valorización), `>= 0`, hasta 2 decimales, en la moneda de `priceCurrency`. **Requiere `animals:set-price`**: sin ese permiso, enviar el campo devuelve `403`. No aplica a animales externos. Ver [Precio del animal](#precio-del-animal). |
| `priceCurrency` | enum | `BOB` (por defecto) \| `USD`. Moneda de `price`. **Requiere `animals:set-price`**. |

**\*** obligatorio.

Cría nacida en la cabaña, hija de un donante externo:

```json
{
  "earTag": "SR-0154",
  "name": "Lucero",
  "species": "SHEEP",
  "breedId": "<id de Merino>",
  "sex": "FEMALE",
  "colorId": "<id de Blanco>",
  "geneticCategory": "G1",
  "damId": "<id de la madre>",
  "sireId": "<id del donante>",
  "birthDate": "2025-08-14"
}
```

Animal comprado a otra cabaña:

```json
{
  "earTag": "SR-0200",
  "species": "GOAT",
  "breedId": "<id de Saanen>",
  "sex": "MALE",
  "geneticCategory": "PO",
  "absidRegistry": "ABSID-2024-0153",
  "entryOrigin": "PURCHASE",
  "entryDate": "2026-03-02",
  "sourceFarm": "Cabaña San Isidro"
}
```

Donante de semen (externo):

```json
{
  "isExternal": true,
  "name": "Donante 55120",
  "species": "SHEEP",
  "breedId": "<id de Merino>",
  "sex": "MALE",
  "externalRegistry": "AUS-MER-55120",
  "sourceFarm": "Centro de semen XYZ"
}
```

**201 Created:** un [AnimalDetalle](#animaldetalle).

| Código | Causa |
| --- | --- |
| `400` | Validación o regla de negocio: raza de otra especie, padre hembra, madre de otra especie, fechas fuera de orden, falta la fecha de ingreso, etc. El mensaje indica cuál. |
| `404` | Raza, color, madre o padre inexistente, o raza/color inactivo. |
| `409` | `DUPLICATE_IDENTIFIER`: arete o ABSID repetido. Se puede reintentar como caso especial. |
| `409` | `DUPLICATE_EAR_TAG_AND_ABSID`: misma combinación arete + ABSID que otro animal. No se permite. |

### Precio del animal

Valorización del animal, en bolivianos (`BOB`) o en dólares (`USD`). Es un dato **reservado**:

- **Verlo:** `animals:read-price` (o `animals:set-price`). Sin permiso, los campos `price`, `priceCurrency`, `priceBs` y `priceRate` **no aparecen** en la respuesta (ni en el listado ni en la ficha). Si `price` aparece con `null`, el usuario puede verlo pero el animal no tiene precio.
- **Cargarlo:** `animals:set-price`, en `POST /animals` o `PATCH /animals/:id` (además de `animals:create` o `animals:update`). Enviar `price` o `priceCurrency` (aunque sea `null`) sin el permiso devuelve `403` "No tiene permiso para asignar el precio del animal" y no se guarda nada.
- `>= 0`, hasta 2 decimales, máx. 9 999 999 999,99. `null` lo quita (y la moneda vuelve a `BOB`). Los animales externos no tienen precio (`400`).
- **Moneda:** `priceCurrency`, por defecto `BOB`. El monto no se convierte solo: para cambiar la moneda de un precio ya cargado envíe también `price` en la nueva moneda; si no, `400` "Para cambiar la moneda del precio indique también el precio en la nueva moneda".
- **Equivalente en Bs:** la respuesta trae `priceBs`. En Bs es igual a `price`. En dólares se calcula con el **último** [tipo de cambio](#tipo-de-cambio-exchange-rates) registrado (`priceRate`: `{ "date", "rate" }`), así que cambia cuando se registra uno nuevo; es `null` si todavía no hay ninguno. No se guarda.
- **Historial:** cada cambio queda en el [registro de actividad](#registro-de-actividad). Quien tiene `audit:read` pero no los permisos de precio ve que el precio cambió, con el valor `"[oculto]"`.
- El rol Administrador tiene los dos permisos. Para otros roles hay que asignarlos.

### `GET /animals`

**Permiso:** `animals:read`. Paginado. Ordenado por arete y luego por nombre. Sin filtros devuelve los **animales de la cabaña**, con todos sus estados.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `search` | string | Busca (sin distinguir mayúsculas) en arete, nombre, registro ABSID y registro externo. |
| `isExternal` | `true` \| `false` | Por defecto `false`. `true` lista los animales externos. |
| `status` | enum | `ALIVE` para el inventario actual. |
| `species` | `SHEEP` \| `GOAT` | |
| `sex` | `MALE` \| `FEMALE` | |
| `geneticCategory` | enum | |
| `breedId`, `colorId` | uuid | |
| `parentId` | uuid | Crías de ese animal, como madre o como padre. |
| `identifierException` | `true` \| `false` | `true`: solo los casos especiales (arete o ABSID repetido). |
| `locationId` | uuid | Animales que **hoy** están en esa [ubicación](#ubicaciones-y-lotes). |
| `groupId` | uuid | Animales que **hoy** están en ese lote. |
| `unplaced` | `true` \| `false` | `true`: sin ubicación ni lote (para ubicarlos por primera vez). `false`: con alguno de los dos. |
| `ageStage` | enum | Etapa por edad (`NEWBORN`, `SUCKLING`, `WEANED`, `REARING`, `YOUNG_ADULT`, `EARLY_ADULT`, `ADULT`, `SENIOR`; ver [Clasificación por edad](#clasificación-por-edad)). |

**Edad en los filtros.** Se mide como en la ficha (`age`): a hoy si el animal está en la cabaña, a la fecha de salida si salió. Sin fecha de nacimiento (o de salida), el animal no aparece al filtrar por edad. Los externos nunca entran en estos filtros.
| `minAgeMonths`, `maxAgeMonths` | int (0–600) | Edad en **meses cumplidos**, ambos incluidos: `maxAgeMonths=12` abarca hasta el día antes de cumplir 13. Mínimo mayor que máximo: `400`. |
| `page`, `limit` | int | Paginación (por defecto 1 y 20, máx. 100). |

**200 OK:** `{ items: AnimalResumen[], total, page, limit }`. Ver [AnimalResumen](#animalresumen).

### `GET /animals/name-check`

**Permiso:** `animals:read`. **Aviso de nombre repetido**, para mostrarlo mientras se escribe. No impide registrar: un nombre repetido se guarda igual.

| Query | Descripción |
| --- | --- |
| `name` **\*** | Nombre a revisar. Se compara sin distinguir mayúsculas, tildes ni espacios alrededor ("Sol", "SOL" y "sól" son el mismo). |
| `species` **\*** | `SHEEP` \| `GOAT`. Solo se compara dentro de la especie. |
| `excludeId` | Al editar: el propio animal. |

```jsonc
{
  "duplicated": true,
  "message": "Ya hay 3 animales llamados \"Sol\". Puede registrarlo igual.",   // null si no se repite
  "animals": [ { "id": "...", "earTag": "161", "name": "SOL", "isExternal": false, "status": "ALIVE" } ]  // hasta 20
}
```

Incluye animales externos y de cualquier estado (vendidos, muertos...), no los eliminados.

### `GET /animals/:id`

**Permiso:** `animals:read`. Devuelve un [AnimalDetalle](#animaldetalle). `404` si no existe.

### `PATCH /animals/:id`

**Permiso:** `animals:update`. Solo cambian los campos enviados, con las mismas reglas que en el alta. Se valida el animal completo resultante.

- Campos: `species`, `breedId`, `sex`, `entryOrigin`, `identifierException`. Poner `identifierException: false` borra el motivo y vuelve a validar que el arete y el ABSID no estén repetidos.
- Anulables (envíe `null` para vaciarlos): `earTag`, `name`, `colorId`, `geneticCategory`, `absidRegistry`, `absidCertificateCode`, `externalRegistry`, `identifierExceptionReason`, `damId`, `sireId`, `birthDate`, `entryDate`, `sourceFarm`, `notes`, `price` (este último solo con `animals:set-price`; ver [Precio del animal](#precio-del-animal)). Con `animals:set-price` también se puede enviar `priceCurrency`. Vaciar un campo obligatorio, como el arete de un animal de la cabaña, devuelve `400`.
- Si cambia `species`, envíe también un `breedId` de la nueva especie.
- `isExternal` no se puede cambiar. El estado y el certificado tienen endpoints propios.
- **Partos históricos:** si cambia la madre, el padre, la fecha de nacimiento, el origen o el sexo de una cría que nació en la cabaña, la API reubica la cría en el parto histórico de su madre y fecha (en la misma transacción):
  - Si ya hay un parto histórico de esa madre en esa fecha, la cría se suma (por ejemplo, unificar la fecha de unos trillizos los deja en un solo parto). Si no lo hay, se crea uno.
  - El parto que se queda sin crías se elimina.
  - El padre del parto es el de sus crías, o ninguno si no coinciden.
  - Una cría a la que se le carga la madre por primera vez pasa a tener su parto.

```json
{ "entryOrigin": "PURCHASE", "entryDate": "2026-03-02", "sourceFarm": "Cabaña San Isidro" }
```

**200 OK:** el [AnimalDetalle](#animaldetalle) actualizado.

| Código | Causa |
| --- | --- |
| `400` | Regla de negocio violada, o la nueva fecha de nacimiento no es anterior a la de su cría más antigua. |
| `403` | Se envió `price` o `priceCurrency` sin el permiso `animals:set-price`. |
| `404` | Raza, color, madre o padre inexistente, o raza/color inactivo. |
| `409` | La madre o el padre indicado es descendiente del animal (ciclo en la genealogía). |
| `409` | Se intenta cambiar la especie o el sexo de un animal que ya tiene crías. |
| `409` | La cría nació en un parto registrado con su formulario (no histórico): su madre, padre y fecha de nacimiento son los del parto. |
| `409` | Arete o ABSID repetido (`DUPLICATE_IDENTIFIER` o `DUPLICATE_EAR_TAG_AND_ABSID`). Solo se valida si cambia el arete, el ABSID o `identifierException`. |

### `PATCH /animals/:id/status`

**Permiso:** `animals:change-status`. Registra la salida del animal del inventario. Volver a `ALIVE` (para corregir un error) borra la fecha y el motivo. No aplica a animales externos (`400`).

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `status` **\*** | enum | `ALIVE` \| `DEAD` \| `SOLD` \| `SLAUGHTERED` \| `GIFTED` \| `EXCHANGED` \| `LOST`. |
| `date` | `YYYY-MM-DD` | **Obligatoria** si el estado no es `ALIVE`. No futura ni anterior al nacimiento o al ingreso. |
| `reason` | string | Motivo o detalle (causa de muerte, comprador, etc.). Máx. 500. |
| `deathCause` | enum | [Causa de muerte](#valores-fijos). **Solo con `DEAD`**: en otro estado responde `400`. Opcional para la API, pero el formulario debería pedirla: sin ella, la muerte cuenta como "sin causa" en los [indicadores de mortalidad](#get-indicatorsmortality). Se borra al pasar a otro estado. |
| `overrideWithdrawal` | boolean | Faenar aunque el animal esté en [período de retiro](#período-de-retiro). Requiere el permiso `health:override-withdrawal`. |
| `overrideReason` | string | Motivo de la autorización. **Obligatorio** si `overrideWithdrawal` es `true`. Máx. 300. |

```json
{ "status": "SOLD", "date": "2026-10-20", "reason": "Vendido a Cabaña El Porvenir" }
```

**200 OK:** el [AnimalDetalle](#animaldetalle) actualizado, más `warnings: string[]` (avisos que no impidieron el cambio, p. ej. una venta en período de retiro).

| Código | Causa |
| --- | --- |
| `409` | `code: "WITHDRAWAL_PERIOD"`: faena de un animal en período de retiro. La respuesta trae `withdrawal` (`endsOn`, `productName`, `appliedAt`). |
| `409` | El animal figura en una [venta](#comercialización): anule la venta. |
| `403` | `overrideWithdrawal` sin el permiso `health:override-withdrawal`. |

```json
{ "status": "DEAD", "date": "2026-10-20", "deathCause": "PREDATOR", "reason": "Ataque de perros en el potrero 2" }
```

**Ubicación y lote.** En la misma transacción, la salida **cierra el movimiento actual** del animal (su [ubicación y lote](#ubicaciones-y-lotes)) en la fecha de salida, con `closedByExit: true`. Si se corrige la fecha, se corrige el cierre; si se anula la salida (vuelve a `ALIVE`), el movimiento se reabre. Una salida con fecha anterior a su ingreso a la ubicación actual responde `400`.

**Ventas.** Para vender use [`POST /sales`](#post-sales), que registra cliente, precio y pago y cambia el estado. Toda salida cierra la oferta y la reserva del animal.

> **Datos históricos.** Los animales importados de la planilla pueden tener una salida sin fecha (`statusDate: null`) o una compra sin fecha de ingreso. La API exige la fecha en cada salida nueva.

### `DELETE /animals/:id`

**Permiso:** `animals:delete`. Borrado lógico, **solo para registros cargados por error**. Para muertes, ventas, etc., use el [cambio de estado](#patch-animalsidstatus), que conserva la historia.

Responde `204`. `409` si el animal tiene crías registradas o figura como madre o padre en montas o partos, o si está en una [venta](#comercialización) vigente. Cierra su oferta y su reserva.

### `PUT /animals/:id/certificate-file`

**Permiso:** `animals:update`. Adjunta el certificado ABSID escaneado o reemplaza el anterior, que se borra. Se envía como `multipart/form-data` con el archivo en el campo `file`.

- Formatos: PDF, JPG, PNG o WEBP. El tipo se detecta por el **contenido** del archivo, no por su extensión.
- Tamaño máximo: 10 MB.

```bash
curl -X PUT http://localhost:3000/animals/<id>/certificate-file \
  -H "Authorization: Bearer <accessToken>" \
  -F "file=@certificado.pdf"
```

**200 OK:** el [AnimalDetalle](#animaldetalle) con `certificateFile` actualizado.

| Código | Causa |
| --- | --- |
| `400` | No se envió el campo `file`, o el archivo no es PDF ni imagen. |
| `413` | El archivo supera los 10 MB. |

### `GET /animals/:id/certificate-file`

**Permiso:** `animals:read`. Devuelve el archivo con su `Content-Type` original y `Content-Disposition: inline`, así el navegador lo muestra en vez de descargarlo. Como exige el token, el frontend debe pedirlo con `fetch` y mostrarlo con un `blob:` URL (no sirve un `<a href>` directo). `404` si el animal no tiene certificado adjunto.

### `DELETE /animals/:id/certificate-file`

**Permiso:** `animals:update`. Quita el archivo del certificado. El código `absidCertificateCode` se conserva. Responde `204`, o `404` si no había archivo.

### `GET /animals/:id/certificate`

**Permiso:** `animals:issue-certificate`. Genera el **certificado del animal**: un PDF (A4) con toda su información, armado en el momento con los datos vigentes. No confundir con el [certificado ABSID escaneado](#put-animalsidcertificate-file) (`/certificate-file`), que es un archivo que se sube.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `download` | `true` \| `false` | Por defecto `false`: el navegador lo muestra (`Content-Disposition: inline`). `true` fuerza la descarga (`attachment`). |

**Contenido del PDF:**

Usa el diseño del "Registro genealógico y certificado de origen" de la cabaña (fondo, logo, lema, cabras, QR a la página informativa). Las imágenes están en `src/modules/animals/infrastructure/certificates/assets/`.

**Página 1 — certificado:**

| Sección | Datos |
| --- | --- |
| I. Identificación del ejemplar | Nombre, registro ABSID, código del certificado ABSID, raza, sexo, fecha de nacimiento, color, categoría, arete, grado de pureza (según la categoría: G1 50 %, G2 75 %, G3 87,5 %, G4 93,75 %, PO 100 %), peso al nacer, peso actual (último pesaje, sin la fecha), fecha de registro (fecha de ingreso, o de nacimiento si nació en la cabaña) y código de la cabaña. |
| II. Genealogía | Árbol de tres generaciones (animal, padres y abuelos; la madre arriba y el padre abajo) unido con líneas. Cada casilla: arete y nombre, categoría abreviada, ABSID (en un reproductor externo, su registro externo) y si es externo. Los que faltan salen como "Madre desconocida" / "Padre desconocido". |
| III. Criador y propietario | Criadores responsables, localidad, quién lo emitió, teléfono, fecha y hora de emisión y número de certificado. |
| Firmas | Un bloque por criador responsable (hasta 3). |

**Páginas siguientes — anexo con el historial:**

| Sección | Datos |
| --- | --- |
| Origen y estado | Foto principal (si tiene), fecha de ingreso, cabaña de procedencia, estado con fecha y motivo (solo si ya salió), registro externo y cantidad de crías. Si es [caso especial](#arete-y-registro-absid-caso-especial), un aviso con el motivo. |
| Pesos | Al nacer, al destete, último pesaje y su fecha, más los 15 pesajes más recientes ordenados por fecha ascendente. |
| Registro sanitario y de manejo | Los 15 eventos más recientes ordenados por fecha ascendente (fecha, tipo, producto, dosis y vía, motivo). |
| Observaciones | Las notas del animal. |
| Pie (desde la página 2) | "Emitido por" y el nombre de la cabaña (`FARM_NAME`), la paginación y el número de certificado. |

**Número de certificado:** es **fijo por animal**. Se asigna en la primera emisión, con el formato `SR-AAAAMMDD-XXXXXX` (fecha de esa primera emisión + 6 caracteres aleatorios), y se repite en todas las emisiones siguientes. Va impreso en el PDF y en el header `X-Certificate-Number`. El PDF **no se guarda**: si se pide otra vez, sale con el **mismo número**, pero con los datos y la fecha de emisión actualizados.

**Respuesta `200`:**

| Header | Valor |
| --- | --- |
| `Content-Type` | `application/pdf` |
| `Content-Disposition` | `inline; filename="certificado-<arete>.pdf"` (o `attachment` con `download=true`). |
| `X-Certificate-Number` | Número del certificado emitido. |
| `Cache-Control` | `no-store` |

CORS expone `Content-Disposition` y `X-Certificate-Number`, así que el frontend puede leerlos.

| Código | Causa |
| --- | --- |
| `400` | El animal es externo: no pertenece a la cabaña y no se le emite certificado. |
| `403` | Falta el permiso `animals:issue-certificate`. |
| `404` | El animal no existe o fue eliminado. |

La fecha y hora de emisión se muestran en la zona horaria `FARM_TIME_ZONE` (por defecto `America/La_Paz`) y los datos de la cabaña salen de estas variables:

| Variable | Por defecto |
| --- | --- |
| `FARM_NAME` | Cabaña Santa Rosa |
| `FARM_CODE` | 28-A |
| `FARM_BREEDERS` (separados por coma) | Ricardo Limpias Mateff, Katlyn Los |
| `FARM_LOCALITY` | Portachuelo |
| `FARM_PHONE` | 69405387 |
| `FARM_REGION` | Santa Cruz - Bolivia |

### Categoría genética

Cada animal tiene `geneticCategory` y `geneticCategoryConfirmed`:

- **Esperada** (`geneticCategoryConfirmed: false`): la calcula el sistema al registrar un parto, según la categoría de los padres ([reglas](#categoría-esperada-de-la-cría)). Falta que ABSID la confirme.
- **Confirmada** (`true`): la confirmó ABSID, o se cargó a mano (`POST`/`PATCH /animals` con `geneticCategory`), porque se toma del certificado. Las categorías cargadas antes del módulo de reproducción quedaron confirmadas.

Cada cambio queda en el historial del animal.

#### `POST /animals/:animalId/genetic-category/confirm`

**Permiso:** `animals:confirm-genetic-category`. Confirma la categoría esperada, o asigna la que dio ABSID si es distinta.

| Campo | Tipo | Detalle |
| --- | --- | --- |
| `category` | enum | Opcional: si se omite, se confirma la categoría actual. `400` si el animal no tiene categoría. |
| `confirmedOn` | `YYYY-MM-DD` | Opcional (por defecto, hoy). No futura ni anterior al nacimiento. |
| `absidCertificateCode` | string ≤ 50 | Opcional. También se guarda en el animal. |
| `notes` | string ≤ 500 | Opcional |

```jsonc
// 201
{ "animalId": "...", "geneticCategory": "G1", "geneticCategoryConfirmed": true,
  "absidCertificateCode": "CERT-01", "change": { /* fila del historial */ } }
```

#### `GET /animals/:animalId/genetic-category/history`

**Permiso:** `animals:read`. Del más antiguo al más reciente.

```jsonc
[
  { "id": "...", "fromCategory": null, "toCategory": "G1", "kind": "EXPECTED_AT_BIRTH",
    "changedOn": "2026-09-25", "absidCertificateCode": null, "notes": "Madre BASE × padre PO",
    "createdAt": "...", "createdBy": "..." },
  { "id": "...", "fromCategory": "G1", "toCategory": "G1", "kind": "CONFIRMED",
    "changedOn": "2026-10-30", "absidCertificateCode": "CERT-01", "notes": null, "createdAt": "...", "createdBy": "..." }
]
```

`kind`: `EXPECTED_AT_BIRTH` (calculada en el parto), `CONFIRMED` (ABSID) o `MANUAL` (editada en la ficha).

---

## Fotos de animales

Cada animal tiene un historial de fotos. Los archivos se guardan en **Garage** (almacenamiento compatible con S3), en un bucket privado. La base de datos registra quién subió cada foto y cuándo, sus datos técnicos y quién la modificó o eliminó.

- **Formatos:** JPG, PNG o WEBP, máx. 15 MB. El formato se detecta por el **contenido**, no por la extensión. Las fotos HEIC de iPhone se rechazan: el frontend debe convertirlas a JPG antes de subirlas.
- **El archivo no se reemplaza nunca.** Una foto nueva es siempre un registro nuevo; de una foto existente solo se corrigen la descripción y la fecha.
- **Miniatura:** por cada foto se genera una miniatura WEBP de máx. 480 px por lado, bien orientada y sin metadatos (EXIF, GPS). Úsela en galerías y listados; el original es solo para verla en grande o descargarla.
- **Fecha de la foto (`takenAt`):** si no se indica, se toma del EXIF de la cámara. `takenAtSource` dice de dónde salió: `USER` o `EXIF`. No puede ser futura ni anterior al nacimiento del animal; una fecha EXIF imposible (reloj de la cámara mal configurado) se ignora.
- **Foto principal:** la primera foto de un animal pasa a ser la principal. Solo hay una por animal. Si se elimina, la más reciente que queda la reemplaza.
- **Duplicados:** la misma imagen (mismo contenido, aunque cambie el nombre) no se puede subir dos veces al mismo animal.
- **Eliminar es un borrado lógico:** la foto desaparece del historial, pero el registro (quién la subió y quién la eliminó) y los archivos se conservan.

### URL temporales

Las respuestas incluyen URL firmadas para que el navegador lea las imágenes **directamente del almacenamiento**, sin pasar por la API ni enviar el token:

| Campo | Uso |
| --- | --- |
| `thumbnailUrl` | Miniatura, para `<img>` en galerías. |
| `url` | Original, para verlo en el navegador. |
| `downloadUrl` | Original, forzando la descarga con su nombre de archivo. |
| `urlsExpireAt` | Momento en que las URL dejan de funcionar (por defecto 15 minutos, `S3_PRESIGNED_URL_TTL_SECONDS`). |

Cuando una URL vence, el almacenamiento responde `403`: vuelva a pedir el listado o la foto para obtener URL nuevas. No guarde estas URL en la base de datos ni en el almacenamiento local del navegador.

### `POST /animals/:animalId/photos`

**Permiso:** `animal-photos:upload`. Se envía como `multipart/form-data`, **una foto por petición**. Para subir varias, envíe una petición por cada una.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `file` **\*** | archivo | JPG, PNG o WEBP, máx. 15 MB. |
| `description` | string | Máx. 500. |
| `takenAt` | `YYYY-MM-DD` | Fecha en que se tomó. Si se omite, se usa la del EXIF (si existe). |

```bash
curl -X POST http://localhost:3000/animals/<animalId>/photos \
  -H "Authorization: Bearer <accessToken>" \
  -F "file=@IMG_2041.jpg" \
  -F "description=Al destete, vista lateral"
```

**201 Created:** una [Foto](#foto).

| Código | Causa |
| --- | --- |
| `400` | Falta el campo `file`, el archivo no es JPG/PNG/WEBP, o la fecha es futura o anterior al nacimiento. |
| `404` | El animal no existe. |
| `409` | `code: "DUPLICATE_PHOTO"`: esa imagen ya está en el historial del animal. La respuesta trae `photoId` con la foto existente. |
| `413` | El archivo supera los 15 MB. |

### `GET /animals/:animalId/photos`

**Permiso:** `animals:read`. Historial paginado (`page`, `limit`), de la más reciente a la más antigua: ordena por `takenAt` y, si una foto no la tiene, por su fecha de subida.

**200 OK:** `{ items: Foto[], total, page, limit }`.

### `GET /animals/:animalId/photos/:photoId`

**Permiso:** `animals:read`. Una [Foto](#foto) con URL temporales nuevas. `404` si no existe, fue eliminada o pertenece a otro animal.

### `PATCH /animals/:animalId/photos/:photoId`

**Permiso:** `animal-photos:upload`. Corrige `description` y/o `takenAt`. Envíe `null` para vaciarlos. Corregir la fecha la marca como `takenAtSource: "USER"`.

```json
{ "description": "Perfil izquierdo", "takenAt": "2025-12-01" }
```

**200 OK:** la [Foto](#foto) actualizada.

### `PUT /animals/:animalId/photos/:photoId/primary`

**Permiso:** `animal-photos:upload`. Marca la foto como principal; la anterior deja de serlo. Sin body. **200 OK:** la [Foto](#foto).

### `DELETE /animals/:animalId/photos/:photoId`

**Permiso:** `animal-photos:delete`. Borrado lógico. Si era la principal, la foto más reciente que queda pasa a serlo. Responde `204`.

---

## Control de peso

Historial de pesajes de cada animal. Es la **única fuente de los pesos**: el peso al nacer y el peso al destete que muestra la ficha del animal salen de aquí (pesajes de tipo `BIRTH` y `WEANING`).

- **Motivo (`type`):** `BIRTH` (nacimiento), `WEANING` (destete), `ROUTINE` (control periódico), `SELECTION` (selección), `ENTRY` (ingreso por compra), `SALE` (venta), `OTHER`. `BIRTH` y `WEANING` se registran **una sola vez** por animal (`409`, `code: "DUPLICATE_WEIGHING_TYPE"`): para cambiarlos, corrija el pesaje existente.
- **Fecha:** no futura, no anterior al nacimiento ni posterior a la salida del animal (el mismo día de la salida sí, para el pesaje de venta). El peso al nacer, dentro de los 7 días del nacimiento. No se pesan animales externos.
- **Peso:** kg, mayor a 0, hasta 999.99, máx. 2 decimales.
- **Condición corporal** (`bodyConditionScore`, opcional): de 1 a 5 en pasos de 0,5.
- **Peso estimado** (`isEstimated`): sin balanza (cinta, a ojo).
- **Próximo pesaje** (`nextWeighingAt`, opcional): posterior a la fecha del pesaje. Aparece en los [recordatorios](#recordatorios) hasta que el animal se vuelve a pesar.
- **Advertencias:** al crear o editar, la respuesta trae `warnings` si el dato parece un error (baja de más del 15 % o ganancia de más de 600 g/día respecto del pesaje anterior). **No impiden guardar**; muéstrelas para que el usuario confirme o corrija.

### `GET /animals/:animalId/weighings`

**Permiso:** `animals:read`. Todos los pesajes, del más antiguo al más reciente (para la curva de crecimiento). Cada uno incluye lo que calcula el sistema:

| Campo | Significado |
| --- | --- |
| `ageDays` | Edad del animal el día del pesaje (`null` si no se conoce su nacimiento). |
| `changeKg` | Diferencia con el pesaje anterior. |
| `dailyGainG` | Ganancia diaria en gramos desde el pesaje anterior. |

### `POST /animals/:animalId/weighings`

**Permiso:** `weighings:write`.

```json
{
  "weighedAt": "2025-02-11",
  "weightKg": 18.7,
  "type": "WEANING",
  "bodyConditionScore": 3.5,
  "nextWeighingAt": "2025-05-11",
  "notes": "Destete"
}
```

**201 Created:** un [Pesaje](#pesaje) con `warnings`.

### `PATCH` / `DELETE /animals/:animalId/weighings/:id`

**Permiso:** `weighings:write`. `PATCH` corrige los campos enviados (`null` vacía `bodyConditionScore`, `nextWeighingAt` y `notes`) y responde el pesaje con `warnings`. `DELETE` es borrado lógico (`204`).

### `POST /weighings/batch`

**Permiso:** `weighings:write`. Jornada de pesaje: varios animales con la misma fecha y motivo, hasta 500. **Todo o nada**: si un animal no cumple las reglas, no se guarda ninguno y la respuesta `400` trae `errors: [{ animalId, message }]` con cada problema.

```json
{
  "weighedAt": "2025-02-11",
  "type": "WEANING",
  "nextWeighingAt": "2025-05-11",
  "notes": "Destete lote 3",
  "items": [
    { "animalId": "4c9a...", "weightKg": 18.7 },
    { "animalId": "7d21...", "weightKg": 10.5, "notes": "Bajo de peso" }
  ]
}
```

**201 Created:** la lista de [Pesajes](#pesaje), cada uno con sus `warnings`. Las notas común y del animal se unen con ` · `.

---

## Productos veterinarios

Catálogo de productos (`/veterinary-products`). Cada medicamento del [inventario](#inventario) se enlaza a su producto, que guarda su tipo, categoría, principio activo, dosis y retiro; el formulario de medicamentos del inventario crea o actualiza el producto. Sin paginación, ordenado por nombre.

| Método | Ruta | Permiso |
| --- | --- | --- |
| `POST` | `/veterinary-products` | `veterinary-products:manage` |
| `GET` | `/veterinary-products?search=&category=&isActive=` | `health:read` |
| `GET` | `/veterinary-products/:id` | `health:read` |
| `PATCH` | `/veterinary-products/:id` (también `isActive`) | `veterinary-products:manage` |
| `DELETE` | `/veterinary-products/:id` | `veterinary-products:manage` |

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` **\*** | string | Nombre comercial, máx. 150. Único sin distinguir mayúsculas (`409`). |
| `category` **\*** | enum | Categoría: `VACCINE` (vacuna), `INTERNAL_ANTIPARASITIC` (desparasitante interno), `EXTERNAL_ANTIPARASITIC` (antiparasitario externo), `ANTIBIOTIC`, `ANTI_INFLAMMATORY` (antiinflamatorio / analgésico), `VITAMIN_MINERAL` (vitaminas y minerales), `DISINFECTANT`, `HORMONAL` (hormonal / reproductivo), `WOUND_CARE` (cicatrizante / curabichera), `OTHER`. |
| `dosageForm` | enum | **Tipo de medicamento** (forma): `INJECTABLE` (inyectable), `ORAL_LIQUID` (oral líquido, drench), `TABLET` (comprimido o bolo), `POWDER` (polvo, premezcla o sales), `POUR_ON`, `SPRAY` (spray o aerosol), `OINTMENT` (pomada, crema o gel), `BATH` (solución para baño o aspersión), `INTRAMAMMARY` (intramamario), `DEVICE` (implante o dispositivo, p. ej. esponja vaginal), `OTHER`. Opcional. |
| `activeIngredient`, `concentration`, `manufacturer`, `presentation` | string | Principio activo, concentración ("1 %"), laboratorio, presentación ("Frasco 500 ml"). |
| `doseUnit` | enum | `ML`, `G`, `MG`, `TABLET`, `DOSE`. Se usa por defecto al registrar una aplicación. |
| `defaultRoute` | enum | `ORAL`, `SUBCUTANEOUS`, `INTRAMUSCULAR`, `INTRAVENOUS`, `TOPICAL`, `INTRANASAL`, `POUR_ON`, `IMMERSION`. |
| `dosageInstructions` | string | Indicaciones, p. ej. "1 ml cada 50 kg". Máx. 500. |
| `forSheep`, `forGoats` | boolean | Especies autorizadas (por defecto ambas; al menos una). |
| `meatWithdrawalDays` | int | **Días de retiro de carne** (0 a 365, por defecto 0). |
| `milkWithdrawalDays` | int | Días de retiro de leche (caprinos), opcional. |
| `requiresPrescription`, `requiresRefrigeration` | boolean | |
| `notes` | string | Máx. 1000. |

**Respuesta:** un [Producto veterinario](#producto-veterinario) (o una lista, en el `GET` sin `:id`).

Un producto inactivo no se puede usar en aplicaciones nuevas. Solo se elimina si no figura en ningún registro sanitario (`409`); si no, desactívelo.

---

## Registro sanitario

Eventos sanitarios y de manejo de cada animal, y eventos generales de instalaciones (`/health-records`).

| Categoría | `type` | Qué es |
| --- | --- | --- |
| Sanitario (`SANITARY`) | `VACCINATION` | Vacunación |
| | `INTERNAL_DEWORMING` | Desparasitación interna |
| | `EXTERNAL_DEWORMING` | Baño / desparasitación externa |
| | `VITAMINS` | Vitaminas |
| | `MINERALS` | Minerales |
| | `VITAMINS_MINERALS` | Vitaminas y minerales: **tipo antiguo**, solo en los registros cargados antes de separarlos. Se conserva y se devuelve en las consultas, pero las altas (`POST /health-records`, `/batch`, `/events`) no lo aceptan (`400`) y ningún registro se puede cambiar a este tipo. Los registros antiguos se pueden corregir sin perderlo. |
| | `TREATMENT` | Tratamiento de una enfermedad |
| | `DIAGNOSIS` | Diagnóstico o examen (ecografía, palpación, laboratorio) |
| Manejo (`MANAGEMENT`) | `SHEARING` | Esquila |
| | `HOOF_TRIMMING` | Recorte de pezuñas |
| | `OTHER_PROCEDURE` | Otro procedimiento (castración, descorne, curación) |
| Instalaciones (`FACILITY`) | `CORRAL_CLEANING` | Limpieza de corral: **evento general, sin animal** |

Cada registro tiene **un solo tipo** y, como mucho, **un producto**. Para varias aplicaciones a la vez (por ejemplo, desparasitación + vitaminas), use [`POST /health-records/events`](#post-health-recordsevents): crea un registro por aplicación, todos con el mismo `eventId`.

### Período de retiro

Si el producto aplicado tiene días de retiro, el evento calcula `meatWithdrawalEndsOn` (y `milkWithdrawalEndsOn`): **la fecha desde la que ya se puede faenar** (o usar la leche). Los días se copian del producto al aplicarlo, así que editar el catálogo después no cambia el historial.

- La ficha del animal muestra el retiro vigente en `withdrawal`.
- **Faena** (`PATCH /animals/:id/status` con `SLAUGHTERED`): **se bloquea** (`409`, `code: "WITHDRAWAL_PERIOD"`). Un usuario con el permiso `health:override-withdrawal` puede forzarla con `overrideWithdrawal: true` y `overrideReason`. La autorización queda escrita en el motivo del estado.
- **Venta** (`SOLD`): se permite y la respuesta trae un aviso en `warnings` (puede venderse en pie para reproducción).

### `POST /health-records`

**Permiso:** `health:write`.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `animalId` | uuid | **Obligatorio**, salvo en `CORRAL_CLEANING` (que no lleva animal). Animal de la cabaña (no externo). |
| `type` **\*** | enum | Ver la tabla anterior. |
| `appliedAt` **\*** | `YYYY-MM-DD` | No futura, no anterior al nacimiento ni posterior a la salida del animal. |
| `isDateEstimated` | boolean | La fecha no es exacta (p. ej. no se anotó en la planilla). |
| `productId` | uuid | Producto activo del catálogo, autorizado para la especie del animal. |
| `productBatch` | string | Lote del producto. Máx. 50. |
| `doseQuantity` + `doseUnit` | number + enum | Van juntos. Si hay producto y se omite la unidad, se usa la del producto. |
| `route` | enum | Vía. Si se omite, se usa la habitual del producto. |
| `targetCondition` | string | Enfermedad que se previene o se trata (Clostridiosis, neumonía…). Máx. 150. |
| `appliedBy` | string | Veterinario o responsable. Máx. 150. |
| `location` | string | Corral o lugar (sobre todo en eventos generales). Máx. 100. |
| `nextDoseAt` | `YYYY-MM-DD` | Próxima dosis o refuerzo, posterior a `appliedAt`. Aparece en los [recordatorios](#recordatorios). |
| `cost` | number | Costo, opcional. |
| `notes` | string | Máx. 1000. |

```json
{
  "animalId": "4c9a...",
  "type": "VACCINATION",
  "appliedAt": "2026-05-10",
  "productId": "<id de la vacuna>",
  "doseQuantity": 2,
  "targetCondition": "Clostridiosis",
  "appliedBy": "Dr. Orlando",
  "nextDoseAt": "2026-11-10"
}
```

**201 Created:** un [Evento sanitario](#evento-sanitario).

### `POST /health-records/batch`

**Permiso:** `health:write`. Aplicación masiva (vacunación, desparasitación de un lote): los mismos campos que el alta, menos `animalId`, más `items: [{ animalId, doseQuantity?, notes? }]` (hasta 500; la dosis de cada animal reemplaza a la común). **Todo o nada**, como el pesaje por lote.

### `POST /health-records/events`

**Permiso:** `health:write`. Registra un **evento con varias aplicaciones** (tipos y productos) a uno o varios animales. Se guarda **un registro por aplicación y por animal**, todos con el mismo `eventId`, así cada producto conserva su dosis, su retiro y su próxima dosis. **Todo o nada.**

| Campo | Tipo | Notas |
| --- | --- | --- |
| `appliedAt` **\*** | `YYYY-MM-DD` | Fecha de todo el evento. |
| `isDateEstimated` | boolean | |
| `animalIds` | uuid[] | 1 a 500, sin repetir. Vacío solo en la limpieza de corral. |
| `applications` **\*** | array | 1 a 10. Cada una: `type` **\***, `productId`, `productBatch`, `doseQuantity`, `doseUnit`, `route`, `targetCondition`, `nextDoseAt`, `cost`, `notes`. Si no se indica, la unidad y la vía se toman del producto. |
| `appliedBy`, `location`, `notes` | string | Comunes a todo el evento. Las `notes` de cada aplicación se suman a las del evento (`"Jornada sanitaria · Lote A"`). |

```json
{
  "appliedAt": "2026-11-30",
  "animalIds": ["<id 1>", "<id 2>"],
  "appliedBy": "Dr. Orlando",
  "applications": [
    { "type": "INTERNAL_DEWORMING", "productId": "<Calbendazol>", "doseQuantity": 2 },
    { "type": "VITAMINS", "productId": "<Olivitasan>", "doseQuantity": 3 },
    { "type": "MINERALS", "productId": "<Selenio>", "doseQuantity": 1 }
  ]
}
```

**201 Created:** `{ "eventId": "...", "records": [Evento sanitario, ...] }` (en el ejemplo, 6 registros: 2 animales × 3 aplicaciones).

| Código | Causa |
| --- | --- |
| `400` | Dos aplicaciones con el mismo tipo y producto; limpieza de corral mezclada con otras aplicaciones o con animales; ningún animal; o algún registro no cumple las reglas (fecha, especie del producto, dosis...). Trae `errors: [{ animalId, message }]`. |
| `404` | Producto inexistente o inactivo. |

Los registros se corrigen o eliminan uno por uno con `PATCH` / `DELETE /health-records/:id`. Para ver el evento completo: `GET /health-records?eventId=...`.

### `GET /health-records`

**Permiso:** `health:read`. Paginado, del más reciente al más antiguo.

| Query | Descripción |
| --- | --- |
| `animalId` | Historial sanitario de un animal. |
| `general=true` | Solo eventos generales (sin animal). |
| `type` / `category` | Por tipo o por categoría (`SANITARY`, `MANAGEMENT`, `FACILITY`). |
| `productId` | Eventos con ese producto. |
| `eventId` | Las aplicaciones de un mismo evento. |
| `targetCondition` | Enfermedad / objetivo (búsqueda parcial). |
| `from`, `to` | Rango de fechas (`YYYY-MM-DD`). |

### `GET` / `PATCH` / `DELETE /health-records/:id`

`GET` (`health:read`) devuelve el evento. `PATCH` (`health:write`) corrige los campos enviados (el animal no se cambia; `null` vacía los opcionales, `productId: null` quita el producto). `DELETE` (`health:write`) es borrado lógico (`204`).

---

## Protocolo de recién nacidos

Manejo sanitario que se hace a **cada cría** según sus días de vida (ovinos y caprinos). Viene cargado el protocolo de la cabaña:

| Paso | Días | Productos |
| --- | --- | --- |
| 24 horas de nacido (Manejo) | 1 | Selenio 0,25 ml |
| 5 días de nacido (Manejo) | 5 | Complejo B 0,5 ml |
| 15 días de nacido (Manejo) | 15 | Porcidin 1 ml · Pasta probiótica 2 ml |
| 60 días de nacido (Manejo) | 60 | Porcidin 2 ml · Minerales y vitaminas Az5 2 ml |
| Destete (90 días) (Destete) | 90 | Pasta probiótica 3 ml · Doramectina 0,5 ml · Vitaminas y minerales (sin dosis) |

- **Qué crías se siguen:** vivas, de la cabaña (no externas) y nacidas desde `trackingFrom`. Al instalar se toma **el día de la migración**, para que las crías viejas no aparezcan atrasadas; se puede mover hacia atrás.
- **Cuándo toca un paso:** nacimiento + `ageDays` (1 = a las 24 horas).
- **Cada producto** se **aplica** o se **omite con motivo** (sin stock, animal débil, indicación del veterinario…). Se puede **cambiar el producto o la dosis** de una aplicación. Un paso está hecho cuando todos sus productos están aplicados u omitidos.
- **Lo aplicado es un registro sanitario** de la cría (con el tipo del producto, la dosis, la fecha y la nota `Protocolo de recién nacidos: <paso>`), igual que uno cargado a mano: respeta el período de retiro y cumple el control sanitario. Todos los de un mismo registro comparten `eventId`.
- **Inventario:** si el producto está ligado al catálogo veterinario **y** cargado como medicamento en el inventario (`veterinaryProductId`), la dosis se descuenta (primero el lote que vence antes) y el registro sanitario toma su `cost`. La dosis se convierte a la unidad del artículo (ml → ml o L; g/mg → g o kg; comprimido y dosis → unidades). Sin stock suficiente no se guarda nada (`400` con el nombre del artículo).
- **Productos del protocolo:** al instalar, cada producto se liga al del catálogo que tenga el **mismo nombre**. Los que no existen quedan solo con el nombre: se registran igual, pero no se descuentan hasta ligarlos (editando el paso).

### `GET /newborn-protocol`

**Permiso:** `health:read`. Devuelve `{ trackingFrom, steps }`. Cada paso: `id`, `name`, `stage`, `ageDays`, `notes`, `isActive`, `applications` (cuántas aplicaciones u omisiones tiene) e `items`. Cada producto (`items[]`):

| Campo | Descripción |
| --- | --- |
| `product` | `{ id, name, isActive }` del catálogo veterinario, o `null` si solo tiene nombre. |
| `productName` | Nombre que se muestra. |
| `type` | Tipo del registro sanitario: `VITAMINS`, `MINERALS`, `INTERNAL_DEWORMING`, `EXTERNAL_DEWORMING`, `VACCINATION`, `TREATMENT`, `DIAGNOSIS`, `OTHER_PROCEDURE`. |
| `doseQuantity`, `doseUnit` | Dosis por cría (o `null`). |
| `stockItem` | `{ id, name, unit }` del medicamento del inventario de donde sale la dosis, o `null`. |
| `isActive` | `false`: se quitó del paso pero ya tenía aplicaciones (queda en la historia). |

### Configurar el protocolo

**Permiso:** `health:protocol`.

- `PUT /newborn-protocol/settings` `{ trackingFrom }`: desde qué fecha de nacimiento se siguen las crías (no futura).
- `POST /newborn-protocol/steps` `{ name, stage?, ageDays, notes?, items }`: agrega un paso. `ageDays` de 0 a 730; de 1 a 10 productos, sin repetir. Cada producto: `{ productId?, productName?, type, doseQuantity?, doseUnit? }` (con `productId`, el nombre es el del catálogo; dosis y unidad van juntas).
- `PATCH /newborn-protocol/steps/:id` `{ name?, stage?, ageDays?, notes?, isActive?, items? }`: `items` reemplaza la lista (los que traen `id` se actualizan; los que faltan se borran, o se desactivan si ya se aplicaron). `isActive: false` saca el paso de pendientes.
- `DELETE /newborn-protocol/steps/:id` (`204`): solo un paso sin aplicaciones; si tiene, `400` (desactívelo).

### `GET /newborn-protocol/pending`

**Permiso:** `health:read`. Crías con pasos **sin resolver** (algún producto ni aplicado ni omitido), ordenadas por fecha.

| Query | Descripción |
| --- | --- |
| `status` | `OVERDUE` (atrasados), `TODAY` (de hoy), `UPCOMING` (próximos) o `ALL` (por defecto, los tres). |
| `days` | Ventana de "próximos", 1 a 60 días (7 por defecto). |
| `stepId`, `species`, `locationId` | Filtros. |

Respuesta: `{ today, trackingFrom, totals: { overdue, today, upcoming }, items }`. Cada fila: `animal` (`id`, `earTag`, `name`, `species`, `sex`, `birthDate`, `location` actual), `step` (`id`, `name`, `stage`, `ageDays`), `dueDate`, `status` e `items: [{ itemId, productName, status: PENDING | APPLIED | SKIPPED, applicationId }]`.

### `GET /newborn-protocol/animals/:animalId`

**Permiso:** `health:read`. El protocolo de una cría: `{ animal, trackingFrom, follows, steps }`. `follows` dice si la cría sigue el protocolo. Cada paso trae `dueDate`, `status` (`DONE`, `OVERDUE`, `TODAY`, `UPCOMING`, `LATER`) y sus productos con `application: { id, status, date, healthRecordId, reason, createdBy } | null`. Los pasos y productos desactivados solo aparecen si la cría tiene algo registrado en ellos.

### `POST /newborn-protocol/apply`

**Permiso:** `health:write`. Registra un paso para una o varias crías, **todo o nada**.

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `stepId` | uuid | Paso (activo). |
| `appliedAt` | date | Fecha (no futura ni anterior al nacimiento). |
| `animalIds` | uuid[] | 1 a 500 crías. |
| `items` | array | Qué se hace con cada producto del paso: `{ itemId, skip?, reason?, productId?, doseQuantity?, doseUnit? }`. `skip: true` lo omite con `reason` (3 o más letras). `productId` cambia el producto (sin dosis nueva, va sin dosis); `doseQuantity` + `doseUnit` cambian la dosis. |
| `appliedBy`, `notes` | string | Opcionales; van a cada registro sanitario. |
| `deductStock` | boolean | `false` registra sin descontar del inventario (por defecto `true`). |

- Lo que una cría ya tiene aplicado u omitido **no se repite** (cuenta en `alreadyDone`).
- `400` con `errors: [{ animalId, message }]` si alguna cría falla (por ejemplo, un producto no autorizado para su especie): no se guarda nada.

Respuesta `201`: `{ eventId, applied, skipped, alreadyDone, stock: [{ productName, quantity, cost }], cost, notDeducted }`. `notDeducted` lista las dosis que no salieron del inventario y por qué (sin producto del catálogo, sin dosis, no está en el inventario).

### `DELETE /newborn-protocol/applications/:id`

**Permiso:** `health:write` (`204`). Deshace: una omisión vuelve a pendiente; una aplicación **borra su registro sanitario** y la dosis vuelve al inventario. Borrar el registro sanitario desde `DELETE /health-records/:id` hace lo mismo.

---

## Reproducción

Ciclo de cada hembra: **monta → diagnóstico de preñez → parto** (o aborto, o vacía). Un parto registra de 1 a 4 crías (2 son gemelos y 3 trillizos). Las **crías vivas se crean como animales**; las nacidas muertas solo cuentan para los indicadores.

| Estado de la monta (`status`) | Cuándo |
| --- | --- |
| `PENDING` | Sin diagnóstico |
| `PREGNANT` | Último diagnóstico: preñada |
| `EMPTY` | Último diagnóstico: vacía |
| `BIRTHED` | Parió |
| `ABORTED` | Abortó |
| `DAM_DIED` | La madre murió durante la gestación |

El sistema actualiza el estado con cada diagnóstico, aborto, parto o muerte de la madre. Una hembra tiene **una sola monta abierta** (`PENDING` o `PREGNANT`) a la vez.

**Gestación:** 147 días en ovinos y 150 en caprinos (`expectedBirthDate`). Un parto fuera de los 140 a 160 días desde la monta se registra con un aviso.

### Reglas de la monta

Estas reglas bloquean la monta:

| Regla | Respuesta |
| --- | --- |
| Hembra de la cabaña; macho propio o externo; misma especie | `400` |
| La hembra estaba en la cabaña en esa fecha; la fecha no es futura | `400` |
| En inseminación artificial (`ARTIFICIAL_INSEMINATION`), el padre es un reproductor **externo** | `400` |
| La hembra ya tiene una monta abierta | `409` `code: "OPEN_SERVICE"` (trae `serviceId`) |
| **Parentesco** hasta 3 generaciones | `409` `code: "KINSHIP_CONFLICT"` |

#### Parentesco

El sistema busca ancestros comunes de la pareja en **3 generaciones** (padres, abuelos y bisabuelos), incluida la relación directa (padre e hija, abuelo y nieta). Cualquier ancestro común bloquea la monta: hermanos, medio hermanos, tíos y sobrinos, primos.

La respuesta `409` trae el detalle:

```jsonc
{
  "statusCode": 409, "code": "KINSHIP_CONFLICT",
  "message": "No se puede registrar la monta: La hembra y el macho están emparentados (medio hermanos): MA es padre de la hembra y padre del macho. Consanguinidad de la cría: 12.50 %.",
  "kinship": {
    "relationship": "medio hermanos",
    "inbreedingCoefficient": 0.125,     // de la cría (Wright), de 0 a 1
    "commonAncestors": [
      { "id": "...", "earTag": "MA", "name": null, "damGeneration": 1, "sireGeneration": 1,
        "description": "MA es padre de la hembra y padre del macho" }
    ]
  },
  "canOverride": true                   // el usuario tiene reproduction:override-kinship
}
```

**Autorizar:** un usuario con `reproduction:override-kinship` vuelve a enviar la monta con `overrideKinship: true` y una justificación en `overrideReason` (de 10 a 500 caracteres). La monta guarda la justificación, quién la autorizó y cuándo (`kinshipOverride`). Sin el permiso, la respuesta es `403`.

> El control solo ve la genealogía registrada. Si a la hembra o al macho les falta la madre o el padre, la revisión lo avisa en `warnings`.

#### Categoría esperada de la cría

| Madre × Padre | Cría |
| --- | --- |
| Misma categoría | La misma (G1 × G1 = G1, PO × PO = PO) |
| Distintas | Un escalón arriba del padre de **menor** categoría: BASE × PO = G1, G1 × PO = G2, G2 × PO = G3, G3 × PO = G4, **G4 × PO = PO**, G3 × BASE = G1 |
| COMMERCIAL × G1, G2, G3, G4 o PO | BASE |
| COMMERCIAL × BASE, o un padre sin categoría | No se calcula: se carga a mano |

El orden es BASE < G1 < G2 < G3 < G4 < PO. La categoría calculada queda como **esperada** hasta que ABSID la confirme (ver [Categoría genética](#categoría-genética)).

### `POST /breeding/check`

**Permiso:** `reproduction:read`. Revisa una pareja **sin guardar nada**. El formulario lo usa mientras se eligen los animales.

```jsonc
// Cuerpo (type y serviceDate son opcionales)
{ "damId": "...", "sireId": "...", "type": "DIRECTED", "serviceDate": "2026-11-11" }

// 200
{
  "allowed": false,
  "blocks": [
    { "code": "KINSHIP_CONFLICT", "message": "...", "overridable": true }
    // También: INVALID_PAIR (overridable: false) y OPEN_SERVICE (overridable: false, con serviceId)
  ],
  "warnings": ["No se conoce el padre de la hembra: ..."],
  "dam": { "id": "...", "earTag": "0287", "name": null, "isExternal": false, "geneticCategory": "BASE" },
  "sire": { "id": "...", "earTag": "135", "name": "HERCULES", "isExternal": false, "geneticCategory": "PO" },
  "type": "DIRECTED",
  "serviceDate": "2026-11-11",
  "expectedBirthDate": "2027-04-07",
  "expectedOffspringCategory": "G1",   // null si no se calcula
  "categoryUpgrade": true,             // la cría sube de categoría respecto de la madre
  "kinship": { "related": true, "relationship": "...", "inbreedingCoefficient": 0.25,
               "commonAncestors": [ /* ... */ ], "knownAncestors": { "dam": 6, "sire": 14, "possible": 14 } }
}
```

### `POST /breeding/services`

**Permiso:** `reproduction:write`.

| Campo | Tipo | Detalle |
| --- | --- | --- |
| `damId` | uuid | Hembra de la cabaña |
| `sireId` | uuid | Macho propio o externo |
| `type` | enum | `DIRECTED` (monta dirigida) o `ARTIFICIAL_INSEMINATION` |
| `serviceDate` | `YYYY-MM-DD` | **Fecha de ingreso**: el día en que se juntó la pareja (o de la inseminación). El parto probable se cuenta desde ella. |
| `exitDate` | `YYYY-MM-DD` | Opcional. **Fecha de salida**: la monta puede durar varios días. No anterior al ingreso, no futura y hasta 30 días después del ingreso. |
| `strawCode` | string ≤ 50 | Código de la pajuela. Solo en inseminación. |
| `notes` | string ≤ 1000 | |
| `overrideKinship` / `overrideReason` | boolean / string | Ver [Parentesco](#parentesco) |

Responde `201` con la [Monta](#monta) y sus `warnings`.

### `GET /breeding/services`

**Permiso:** `reproduction:read`. Paginado, las más recientes primero. Filtros:
- `status`, `type`, `species`;
- `animalId` (como madre o padre), `damId`, `sireId`;
- `from` / `to` (fecha de ingreso);
- `kinshipOverride` (`true`: solo las autorizadas pese al parentesco).

### `GET` / `PATCH` / `DELETE /breeding/services/:id`

- **`PATCH`:** corrige `serviceDate`, `exitDate`, `strawCode` y `notes` (`null` vacía los opcionales). La pareja y el tipo no cambian: si están mal, elimine la monta y regístrela de nuevo. No se puede cambiar la fecha de ingreso de una monta con parto o aborto; la de salida, sí. Si cambia el ingreso, la salida vigente debe seguir siendo válida (o envíe una nueva).
- **`DELETE`:** borrado lógico de la monta y sus diagnósticos. Responde `204`, o `409` si la monta tiene parto.

### Diagnósticos de preñez

`POST /breeding/services/:id/pregnancy-checks`:

| Campo | Tipo | Detalle |
| --- | --- | --- |
| `checkedAt` | `YYYY-MM-DD` | Ni futura ni anterior a la monta |
| `method` | enum | `ULTRASOUND` (ecografía) u `OBSERVATION` |
| `result` | enum | `PREGNANT` o `EMPTY` |
| `fetusCount` | 1 a 4 | Opcional, solo si `PREGNANT` |
| `notes` | string ≤ 500 | |

Responde `201` con `{ check, service }`. El estado de la monta sigue al diagnóstico más reciente.

`DELETE /breeding/services/:id/pregnancy-checks/:checkId` quita un diagnóstico cargado por error y devuelve la monta. Si al quitarlo la monta vuelve a quedar abierta y la hembra ya tiene otra abierta, responde `409 OPEN_SERVICE`.

### Aborto

- `POST /breeding/services/:id/abortion` con `{ "date": "YYYY-MM-DD", "cause": "..." }` (`cause` es opcional): la monta pasa a `ABORTED`.
- `DELETE /breeding/services/:id/abortion` lo anula si se registró por error.

### Muerte de la madre durante la gestación

**Permisos:** `reproduction:write` y `animals:change-status`.

- `POST /breeding/services/:id/dam-death` con `{ "date": "YYYY-MM-DD", "cause": "...", "deathCause": "DISEASE" }` (`cause` y `deathCause` son opcionales; `deathCause` es la [causa de muerte](#valores-fijos) que queda en el inventario). **En la misma transacción**:
  - la monta pasa a `DAM_DIED` y queda cerrada: no admite diagnósticos, aborto ni parto;
  - la hembra pasa a `DEAD` en el inventario, con esa fecha y la causa como motivo.
- Solo en una monta abierta (`PENDING` o `PREGNANT`). Si la monta está vacía, parió o abortó, la muerte se registra en el inventario (`PATCH /animals/:id/status`) y la monta no cambia.
- La fecha no puede ser futura, ni anterior a la monta o a su último diagnóstico (`400`).
- La respuesta incluye `damDeath`: `{ date, cause, confirmedPregnancy, lostFetuses }`. `confirmedPregnancy` es `true` si el último diagnóstico era "preñada", y `lostFetuses` son los fetos que contó esa ecografía (`null` si no se contaron).
- `DELETE /breeding/services/:id/dam-death` la anula si se registró por error: la monta vuelve al estado de su último diagnóstico y la hembra a `ALIVE`. Responde `409` si la hembra ya no figura como muerta en el inventario.

**Desde el inventario:** si se registra la muerte de una hembra con `PATCH /animals/:id/status` (`DEAD`) y tiene una monta abierta, la monta se cierra igual como `DAM_DIED`. Si la fecha es anterior a la monta o a su último diagnóstico, se rechaza **todo** el cambio de estado (`400`). Si después se corrige el estado (deja de ser `DEAD`), la monta se reabre; si la hembra ya tiene otra monta abierta, el cambio se rechaza (`400`).

### `POST /breeding/services/:id/birth`

**Permisos:** `reproduction:write` y `animals:create`. Registra el parto de la monta. **En la misma transacción** crea cada cría viva como animal, con:

- la madre y el padre de la monta, la fecha de nacimiento, el origen `BORN_ON_FARM` y la raza de la madre (salvo que se indique `breedId`);
- la `geneticCategory` esperada (ver [reglas](#categoría-esperada-de-la-cría)), con `geneticCategoryConfirmed: false`;
- un pesaje `BIRTH`, si se indica `birthWeightKg`;
- la **ubicación de la madre**: si la madre está en un corral, la cría entra a ese corral el día del nacimiento (sin lote). Si la madre no tiene ubicación, la cría tampoco.

```jsonc
{
  "birthDate": "2026-09-25",
  "assistance": "NORMAL",              // opcional: NORMAL | ASSISTED | CESAREAN
  "notes": null,
  "offspring": [                       // de 1 a 4, en orden de nacimiento
    { "bornAlive": true, "sex": "FEMALE", "earTag": "0412", "birthWeightKg": 3.9 },
    { "bornAlive": true, "sex": "MALE", "earTag": "0413", "name": "Trueno", "breedId": "...", "colorId": "..." },
    { "bornAlive": false, "birthWeightKg": 2.1 }   // nacida muerta: sexo opcional, sin arete
  ]
}
```

Cada cría viva necesita `sex` y `earTag`. Los aretes se validan igual que al crear un animal (`409 DUPLICATE_IDENTIFIER`) y no pueden repetirse dentro del mismo parto (`400`).

| Respuesta | Cuándo |
| --- | --- |
| `201` | [Parto](#parto) con sus `warnings`; cada cría viva trae `animal` con su categoría |
| `409` | La monta ya tiene parto (trae `birthId`), o `code: "BIRTH_TOO_CLOSE"`: la madre tiene otro parto a menos de 140 días |
| `400` | Fecha anterior a la monta o futura, cría viva sin sexo o sin arete, o más de 4 crías |

Estos avisos (`warnings`) no bloquean el parto:
- el parto cae fuera de los 140 a 160 días desde la monta;
- tiene más de 3 crías;
- la ecografía contó otro número de fetos;
- el último diagnóstico de la monta decía "vacía";
- una cría pesó más de 10 kg al nacer.

### `POST /breeding/births`

**Permisos:** `reproduction:write` y `animals:create`. Registra un parto **sin monta registrada**. El cuerpo es el mismo, más `damId` y `sireId` (opcional, si se conoce el padre).
- Si la hembra tiene una monta abierta, responde `409 OPEN_SERVICE` con `serviceId`, para que el parto se registre en esa monta.
- Si los padres están emparentados, el parto se registra igual, con un aviso.

### `GET /breeding/births`

**Permiso:** `reproduction:read`. Paginado, los más recientes primero. Filtros:
- `species`;
- `animalId` (como madre, padre o cría), `damId`, `sireId`;
- `from` / `to`;
- `litterSize` (1 simple, 2 gemelos, 3 trillizos);
- `isHistorical`.

### `GET` / `PATCH /breeding/births/:id`

`PATCH` corrige `assistance` y `notes`. Las crías y los padres se corrigen en la ficha de cada animal.

> **Partos históricos** (`isHistorical: true`): los reconstruyó la migración a partir de los animales ya cargados, agrupando las crías nacidas en la cabaña que tienen la misma madre y la misma fecha. No tienen monta, y todas sus crías figuran como vivas.

### `GET /breeding/stats`

**Permiso:** `reproduction:read`. Filtros opcionales: `species`, `from` y `to`. En las montas se filtra por la fecha de la monta, y en los partos por la fecha del parto.

```jsonc
{
  "filters": { "species": "SHEEP" },
  "services": {
    "total": 40, "withResult": 32, "conceptions": 27, "kinshipOverrides": 1,
    "byStatus": { "PENDING": 8, "PREGNANT": 9, "EMPTY": 5, "BIRTHED": 16, "ABORTED": 1, "DAM_DIED": 1 },
    // Madres muertas durante la gestación: total, con preñez confirmada y fetos perdidos.
    "damDeaths": { "total": 1, "confirmedPregnant": 1, "lostFetuses": 2 },
    "byType": { "DIRECTED": 35, "ARTIFICIAL_INSEMINATION": 5 }
  },
  "births": {
    "total": 172, "historical": 171, "offspring": 186, "bornAlive": 185, "bornDead": 1,
    "byLitterSize": { "1": 159, "2": 12, "3": 1, "4": 0 },
    "averageIntervalDays": 274, "intervalsCounted": 77
  },
  "sires": [
    { "sire": { "id": "...", "earTag": "SA-611", "name": "VESUVIO" }, "services": 3, "servicesWithResult": 3,
      "conceptions": 2, "births": 71, "offspring": 78, "bornAlive": 78 }
  ],
  "indicators": {
    "fertilityRate": 84.4,          // % de concepciones sobre las montas con resultado
    "prolificacy": 1.08,            // crías por parto
    "multipleBirthRate": 7.6,       // % de partos con 2 o más crías
    "stillbirthRate": 0.5,          // % de crías nacidas muertas
    "averageBirthIntervalDays": 274
  }
}
```

Una monta `DAM_DIED` cuenta como concepción si la preñez estaba confirmada (`confirmedPregnancy`). Si la madre murió antes de saber si estaba preñada, la monta no cuenta en `withResult`, así que no baja la fertilidad.

### `GET /animals/:animalId/pedigree`

**Permiso:** `animals:read`. Árbol genealógico del animal en **una sola consulta**. `?generations=` va de 1 a 6; por defecto, 4:

| `generations` | Llega hasta | Ancestros posibles |
| --- | --- | --- |
| 1 | Padres | 2 |
| 2 | Abuelos | 6 |
| 3 | Bisabuelos | 14 |
| 4 | Tatarabuelos | 30 |
| 6 | 6 generaciones | 126 |

Incluye los ancestros externos. Un ancestro que aparece por dos ramas (consanguinidad) se repite en cada una.

```jsonc
{
  "generations": 4,
  "tree": {
    "id": "...", "earTag": "303", "name": "ANDROMEDA", "sex": "FEMALE",
    "birthDate": "2024-08-31", "isExternal": false, "status": "ALIVE",
    "geneticCategory": "PO", "absidRegistry": "1234", "breedName": "Santa Inés",
    "generation": 0,                    // 0 = el animal, 1 = padres, 2 = abuelos...
    "dam": {                            // null = madre desconocida
      "id": "...", "earTag": null, "name": "Artemisa Perales", "isExternal": true, "generation": 1,
      "dam": { "...": "...", "generation": 2, "dam": null, "sire": null },
      "sire": { "...": "..." }
    },
    "sire": { "...": "..." }
    // En la última generación pedida no vienen "dam" ni "sire":
    // viene "hasMoreAncestors": true si ese animal tiene padres registrados.
  },
  // Ancestros conocidos por generación, sobre los posibles.
  "completeness": [
    { "generation": 1, "known": 2, "possible": 2 },
    { "generation": 2, "known": 4, "possible": 4 },
    { "generation": 3, "known": 2, "possible": 8 },
    { "generation": 4, "known": 0, "possible": 16 }
  ],
  // Ancestros que aparecen más de una vez (señal de consanguinidad).
  "repeatedAncestors": [{ "id": "...", "earTag": "SA-611", "name": "VESUVIO", "occurrences": 2 }],
  // Consanguinidad del animal (Wright): parentesco entre su madre y su padre,
  // dentro de las generaciones pedidas. null si falta la madre o el padre, o con generations=1.
  "inbreeding": {
    "coefficient": 0.25,                 // 25 %
    "relationship": "padre/madre e hijo/a",
    "commonAncestors": [{ "id": "...", "earTag": "SA-611", "name": "VESUVIO", "description": "..." }]
  }
}
```

`404` si el animal no existe. Los animales eliminados no aparecen en el árbol.

### `GET /animals/:animalId/reproduction`

**Permiso:** `reproduction:read`. Historial reproductivo del animal: sus montas como madre o padre, sus partos como madre o padre, y el parto en el que nació.

```jsonc
{
  "summary": {
    "births": 3, "offspring": 5, "bornAlive": 4, "multipleBirths": 1, "averageLitterSize": 1.67,
    "lastBirthDate": "2026-09-25",
    "openService": null   // en hembras: { id, status, serviceDate, expectedBirthDate, sire }
  },
  "services": [ /* Monta */ ],
  "births": [ /* Parto */ ]
}
```

---

## Recordatorios

### `GET /reminders`

**Permisos:** `animals:read` y `health:read`. Lo programado hasta `?until=YYYY-MM-DD` (por defecto, dentro de 7 días; los partos, dentro de 15), **incluidos los atrasados** (`overdue: true`). Pensado para mostrar alertas en la pantalla de inicio.

`pregnancyChecks` y `upcomingBirths` solo se llenan si el usuario tiene `reproduction:read` (si no, llegan vacíos).

```jsonc
{
  "weighings": [
    // Animales vivos cuyo último pesaje programó uno nuevo que aún no se hizo.
    { "animalId": "...", "earTag": "CSR-27", "name": null, "nextWeighingAt": "2026-11-05",
      "lastWeighedAt": "2026-08-05", "lastWeightKg": 32.4, "overdue": false }
  ],
  "healthDoses": [
    // Próximas dosis o refuerzos que aún no se aplicaron (sin un evento posterior del mismo tipo).
    { "recordId": "...", "animalId": "...", "earTag": "10", "name": null, "type": "VACCINATION",
      "productName": "Vacuna clostridial", "targetCondition": "Clostridiosis", "location": null,
      "lastAppliedAt": "2026-05-10", "nextDoseAt": "2026-11-10", "overdue": false }
  ],
  "pregnancyChecks": [
    // Montas sin diagnóstico desde los 30 días. overdue: pasaron 45 días.
    { "serviceId": "...", "dam": { "id": "...", "earTag": "0330", "name": null },
      "sire": { "id": "...", "earTag": null, "name": "Donante 55120" },
      "serviceDate": "2026-06-01", "checkFrom": "2026-07-01", "overdue": true }
  ],
  "upcomingBirths": [
    // Montas abiertas (PENDING o PREGNANT) con parto probable hasta la fecha. overdue: ya pasó.
    { "serviceId": "...", "dam": { /* ... */ }, "sire": { /* ... */ }, "serviceDate": "2026-05-01",
      "status": "PREGNANT", "expectedBirthDate": "2026-09-25", "expectedFetusCount": 2, "overdue": false }
  ]
}
```

---

## Revisión de datos

Avisos sobre datos que el personal tiene que verificar y corregir. Por ejemplo, las diferencias encontradas al cruzar la planilla de montas con el sistema. Un aviso se asocia a uno o más registros (animales, partos o montas) y se muestra en la ficha de cada uno mientras esté pendiente (`OPEN`). Cuando alguien lo marca como corregido (`RESOLVED`), indicando qué hizo, deja de mostrarse. No se borran: quedan en el historial con la resolución.

La migración `ProductionSheetReviews` cargó 46 avisos con las diferencias entre la planilla de montas (`Produccion.csv`) y el sistema, más los partos de una misma madre demasiado cercanos.

Corregir el dato no cierra el aviso solo: después de corregirlo, márquelo como corregido.

### `GET /reviews`

**Permiso:** `reviews:read`. Paginado; primero los pendientes, después los más recientes.

| Parámetro | Descripción |
| --- | --- |
| `status` | `OPEN` o `RESOLVED` |
| `category` | `PARENTAGE`, `MISSING_RECORD`, `DATES`, `IDENTIFIER` u `OTHER` |
| `entityType` + `entityId` | Avisos de un registro (`ANIMAL`, `BIRTH` o `BREEDING_SERVICE`). Es lo que usa el aviso de cada ficha, con `status=OPEN`. |
| `search` | Texto dentro del aviso, por ejemplo un arete |

**200 OK:** página de [Aviso de revisión](#aviso-de-revisión).

### `GET /reviews/open-targets`

**Permiso:** `reviews:read`. `?entityType=ANIMAL` (obligatorio). Registros de ese tipo con avisos pendientes, para marcar las filas de los listados sin consultar cada una.

```json
{ "entityType": "ANIMAL", "totalOpen": 46, "items": [{ "entityId": "...", "count": 2 }] }
```

`totalOpen` es el total de avisos pendientes de cualquier tipo.

### `GET /reviews/:id`

**Permiso:** `reviews:read`. **200 OK:** el [Aviso de revisión](#aviso-de-revisión). `404` si no existe.

### `POST /reviews`

**Permiso:** `reviews:create`.

```json
{
  "category": "PARENTAGE",
  "message": "La planilla dice que la madre de CSR-12 es 55 JADE; en el sistema figura 0385 VALENTE.",
  "source": "Planilla de montas",
  "targets": [
    { "entityType": "ANIMAL", "entityId": "...", "role": "Cría" },
    { "entityType": "BIRTH", "entityId": "...", "role": "Parto" }
  ]
}
```

- `message`: de 10 a 1000 caracteres. `source`: opcional, hasta 150.
- `targets`: de 1 a 10 registros, sin repetir. `role` (opcional, hasta 60 caracteres) dice qué papel cumple cada uno.

**201 Created:** el [Aviso de revisión](#aviso-de-revisión). `400` si un registro no existe o está repetido.

### `POST /reviews/:id/resolve`

**Permiso:** `reviews:resolve`.

```json
{ "resolution": "Madre corregida a 55 JADE según la planilla" }
```

`resolution`: de 5 a 1000 caracteres. **200 OK:** el aviso con `status: "RESOLVED"`, `resolution`, `resolvedAt` y `resolvedBy`. `400` si ya estaba corregido.

### `POST /reviews/:id/reopen`

**Permiso:** `reviews:resolve`. Lo vuelve a dejar pendiente y borra la resolución. `400` si ya estaba pendiente.

---

## Notificaciones y controles

El sistema avisa en la **campana** de la web y, si el usuario lo acepta, con **notificaciones push** del navegador (aparecen aunque la página esté cerrada). Todo corre en el servidor propio: no usa servicios pagos.

**Qué avisa y a quién** (usuarios activos con el permiso):

| Aviso (`type`) | Cuándo | Destinatarios |
| --- | --- | --- |
| `BIRTH_UPCOMING` | Parto probable a **10, 5, 2 y 1 días**, y el **día** del parto. Un aviso por monta en cada etapa (montas sin diagnóstico o preñadas, de hembras vivas). | `reproduction:read` |
| `WEANING_DUE` | Resumen de **destetes**: a los N meses de nacer (3 por defecto), si no tiene pesaje de destete. | `weighings:write` |
| `WEIGHING_DUE` | Resumen de **controles de peso**: cada N meses desde el último pesaje (3 por defecto). | `weighings:write` |
| `HEALTH_DUE` | Resumen de **controles sanitarios**: cada N meses desde el último registro sanitario (3 por defecto). | `health:write` |
| `GENERAL_VACCINATION` | **Vacunación general** de todos los animales a **30, 7 y 1 días**, y el **día** programado. Solo si hay fecha programada (`generalVaccinationDate`). | `health:write` |
| `QUARANTINE_DONE` | **Cuarentena cumplida**: animales que llevan **21 días** en una ubicación o un lote con `purpose: QUARANTINE`. Un aviso por grupo (lugar y fecha de ingreso), con los aretes. Lleva a la ubicación (`LOCATION`) o al lote (`ANIMAL_GROUP`). | `animals:move` |
| `INSTALLMENT_DUE` | **Cuota de un plan de pagos** con saldo: a **3 días** de vencer, el **día** que vence y **una vez vencida**. Un aviso por cuota en cada etapa, con el cliente y lo pendiente. Lleva a la venta (`SALE`). | `sales:read-all` |
| `NEWBORN_PROTOCOL_DUE` | Resumen del [protocolo de recién nacidos](#protocolo-de-recién-nacidos): el día que hay pasos **para hoy** o alguno **se atrasó**, y **los lunes** si queda algo atrasado. Lleva a los pendientes (`NEWBORN_PROTOCOL`, `filter`: `OVERDUE` o `TODAY`). | `health:write` |

- **Revisión diaria:** a la hora configurada (`runHour`, 06:00 por defecto, hora de la cabaña). Si el servidor estuvo apagado a esa hora, corre apenas vuelve. Un mismo aviso **nunca se repite** al mismo usuario.
- **Partos:** si un día la revisión no corrió, al siguiente se envía la etapa pendiente (por ejemplo, con 4 días se envía la de 5). Si se corrige la fecha de la monta, se vuelve a avisar con la fecha nueva.
- **Vacunación general:** una fecha aproximada para vacunar a todo el hato, que se repite cada `generalVaccinationIntervalMonths` (12 por defecto). Cuando la fecha pasa, la próxima se calcula sola (por ejemplo, 15/03/2026 → 15/03/2027); para correrla, se cambia la fecha. Si se reprograma, se vuelve a avisar con la fecha nueva. El aviso no lleva a ninguna pantalla (`targetType: null`). Es independiente del control sanitario de cada animal, que sigue igual.
- **Resúmenes de controles:** uno por tipo, el día en que hay novedades: un control entra en "próximos" (faltan `upcomingDays` días), vence hoy o se atrasó (venció ayer). Además, **los lunes** se recuerda lo atrasado aunque no haya novedades.
- **Plan de pagos:** antes de los avisos de cuotas, la revisión aplica el recargo por mora a las cuotas vencidas sin pagar.
- Las notificaciones leídas se borran a los 90 días, y todas a los 180.

### Controles y justificaciones

Cada animal vivo de la cabaña tiene un vencimiento por control:

| Control (`type`) | Vence | Se cumple al registrar |
| --- | --- | --- |
| `WEANING` | Nacimiento + `weaningAgeMonths`. Solo los nacidos desde `weaningTrackingFrom`. | Un pesaje de tipo `WEANING` |
| `WEIGHING` | Último pesaje (o nacimiento, o ingreso) + `weighingIntervalMonths` | Cualquier pesaje |
| `HEALTH` | Último registro sanitario (o nacimiento, o ingreso) + `healthIntervalMonths` | Vacuna, desparasitación, vitaminas, tratamiento o diagnóstico |

Si un control no se hizo, se **justifica** con un motivo:

- **Peso y sanidad:** se reprograma a una nueva fecha (`nextDueDate`, obligatoria).
- **Destete:** se puede reprogramar, o **cerrar** sin fecha (por ejemplo, "Destetado antes de usar el sistema"). Cerrado, deja de aparecer.
- La justificación vale para el vencimiento de ese momento. Cuando se registra el control, el siguiente vencimiento se calcula normalmente.

### `GET /notifications`

**Permiso:** solo sesión. Notificaciones del usuario, las más nuevas primero. Paginado; `?unreadOnly=true` trae solo las no leídas.

```jsonc
{
  "items": [
    {
      "id": "...",
      "type": "BIRTH_UPCOMING",
      "title": "Parto probable en 5 días",
      "body": "0 — NALA · Preñada (2 fetos) · Macho: 135 — TORO · Fecha probable: 29/11/2026",
      // A qué pantalla lleva. BREEDING_SERVICE: id = monta. CONTROLS: filter = WEANING | WEIGHING | HEALTH.
      // LOCATION: id = ubicación. ANIMAL_GROUP: id = lote. SALE: id = venta.
      "target": { "type": "BREEDING_SERVICE", "id": "...", "filter": null },
      "createdAt": "2026-11-24T10:05:00.000Z",
      "readAt": null
    }
  ],
  "total": 12, "page": 1, "limit": 20
}
```

### `GET /notifications/unread-count`

**Permiso:** solo sesión. `{ "count": 3 }`, para el número de la campana.

### `PATCH /notifications/:id/read` · `POST /notifications/read-all`

**Permiso:** solo sesión. Marca una (`204`; `404` si no es del usuario) o todas (`{ "updated": 5 }`) como leídas.

### Notificaciones push

**Permiso:** solo sesión.

- `GET /notifications/push/public-key` → `{ "publicKey": "BP4z9..." }`. Clave VAPID para `pushManager.subscribe({ applicationServerKey })`. Se genera sola la primera vez y no cambia.
- `POST /notifications/push/subscriptions` con lo que devuelve `subscription.toJSON()`: `{ "endpoint": "https://fcm.googleapis.com/...", "keys": { "p256dh": "...", "auth": "..." } }` → `204`. Solo se aceptan servicios de push conocidos por `https` (Chrome, Edge, Firefox, Safari); si no, `400`. Si el navegador ya estaba suscrito con otro usuario, pasa al usuario actual.
- `DELETE /notifications/push/subscriptions` con `{ "endpoint": "..." }` → `204`. Úselo al desactivar las notificaciones y **al cerrar sesión**.
- `POST /notifications/push/test` → `{ "sent": 1, "failed": 0 }`. Envía un push de prueba a los navegadores del usuario (no queda en la campana). `400` si no tiene ninguno suscrito.

El mensaje push llega cifrado al navegador y el service worker lo recibe como JSON: `{ id, type, title, body, target }`, con el mismo `target` de `GET /notifications`. Si el navegador anula la suscripción, el servidor la borra solo.

### `GET /controls`

**Permiso:** `weighings:write` para `WEANING` y `WEIGHING`; `health:write` para `HEALTH` (si no, `403`). Animales con su vencimiento vigente, del más atrasado al más lejano. Paginado.

| Parámetro | Valores |
| --- | --- |
| `type` | `WEANING`, `WEIGHING` o `HEALTH` (obligatorio) |
| `state` | `PENDING` (por defecto: atrasados + hoy + próximos), `OVERDUE`, `TODAY`, `UPCOMING`, `LATER` (más adelante) |
| `search` | Arete o nombre |

```jsonc
{
  "today": "2026-11-24",       // fecha de la cabaña
  "items": [
    {
      "animalId": "...", "earTag": "CSR-508", "name": "LUNA", "species": "SHEEP", "sex": "FEMALE",
      "birthDate": "2026-05-27",
      "lastDate": null,              // último pesaje o registro sanitario (null en el destete)
      "baseDueDate": "2026-08-27",   // vencimiento calculado
      "dueDate": "2026-08-27",       // vencimiento vigente (el reprogramado si hay justificación)
      "state": "OVERDUE",            // OVERDUE | TODAY | UPCOMING | LATER
      "daysOverdue": 89,
      "justification": null          // { reason, nextDueDate, createdAt, createdBy } si se reprogramó
    }
  ],
  "total": 30, "page": 1, "limit": 20
}
```

### `GET /controls/summary`

**Permiso:** solo sesión. Conteos de los controles que el usuario puede ver (los demás no vienen):

```jsonc
{
  "today": "2026-11-24",
  "controls": {
    "WEANING":  { "overdue": 26, "today": 2, "upcoming": 2, "enteringUpcoming": 2, "newlyOverdue": 0 },
    "HEALTH":   { "overdue": 21, "today": 2, "upcoming": 2, "enteringUpcoming": 2, "newlyOverdue": 0 },
    "WEIGHING": { "overdue": 0, "today": 0, "upcoming": 0, "enteringUpcoming": 0, "newlyOverdue": 0 }
  },
  // Solo con health:write. null si no hay fecha programada.
  "generalVaccination": { "date": "2027-03-15", "daysLeft": 105, "intervalMonths": 12 }
}
```

### `POST /controls/justifications`

**Permiso:** el del control (ver `GET /controls`). Justifica uno o varios animales a la vez (hasta 500).

| Campo | Tipo | Notas |
| --- | --- | --- |
| `type` | `WEANING` / `WEIGHING` / `HEALTH` | |
| `animalIds` | uuid[] | 1 a 500, sin repetir |
| `reason` | string 5–500 | Por qué no se hizo |
| `nextDueDate` | `YYYY-MM-DD` | Nueva fecha: posterior a hoy y al vencimiento original, a menos de un año. **Obligatoria** en `WEIGHING` y `HEALTH`. En `WEANING`, sin fecha **se cierra** el destete. |

Responde `201` con `{ "justified": 3, "items": [...] }` (`items`: los controles reprogramados, con su nuevo `dueDate`). Si algún animal no tiene ese control pendiente (no existe, no está vivo, ya se registró o el destete ya está cerrado), responde `400` con `animalIds` (los que fallaron) y no guarda nada.

### `GET /controls/justifications`

**Permiso:** el de cada control. Historial (hasta 200, las más nuevas primero), filtrable por `animalId` y `type`. Solo trae los tipos que el usuario puede ver.

```jsonc
[
  {
    "id": "...", "animalId": "...", "type": "WEIGHING",
    "resolvedDueDate": "2026-12-10",  // vencimiento que se justificó
    "nextDueDate": "2026-12-20",      // null = destete cerrado
    "reason": "Balanza en reparación",
    "createdAt": "...", "createdBy": "...", "createdByName": "Administrador del Sistema"
  }
]
```

### `GET` / `PATCH /notification-settings`

**Permiso:** `notifications:settings`. Configuración de los controles y de la revisión diaria. El `PATCH` recibe solo lo que cambia:

| Campo | Rango | Por defecto | Qué es |
| --- | --- | --- | --- |
| `weighingIntervalMonths` | 1–24 | 3 | Meses entre controles de peso |
| `healthIntervalMonths` | 1–24 | 3 | Meses entre controles sanitarios |
| `weaningAgeMonths` | 1–12 | 3 | Edad de destete |
| `weaningTrackingFrom` | fecha, no futura | 6 meses antes de instalar el módulo | Se sigue el destete de los nacidos desde esta fecha |
| `upcomingDays` | 1–30 | 7 | Días antes del vencimiento en que un control pasa a "próximo" |
| `runHour` | 0–23 | 6 | Hora de la revisión diaria (hora de la cabaña) |
| `generalVaccinationDate` | fecha o `null` | `null` | Fecha aproximada de la **vacunación general** de todos los animales. `null`: sin programar. Puede ser pasada: se toma la siguiente de la serie. |
| `generalVaccinationIntervalMonths` | 1–36 | 12 | Meses entre vacunaciones generales (12 = una vez al año) |

La respuesta incluye además `nextGeneralVaccinationDate` (la próxima vacunación general: la programada o, si ya pasó, la siguiente de la serie; `null` si no hay fecha), `lastRunOn` (última revisión), `updatedAt` y `updatedBy`. Los cambios se aplican de inmediato en `GET /controls` y en la próxima revisión.

### `POST /notification-settings/run`

**Permiso:** `notifications:settings`. Ejecuta la revisión diaria ahora (por ejemplo, después de cambiar la configuración). No repite los avisos ya enviados hoy.

```jsonc
{
  "date": "2026-11-24", "births": 1, "created": 4, "purged": 0,
  "quarantines": 0,
  "lateFees": 1,        // cuotas que recibieron recargo por mora
  "installments": 2,    // cuotas pendientes avisadas (o ya avisadas) hoy
  "newbornProtocol": { "today": 1, "overdue": 5, "newlyOverdue": 0, "animals": 3, "notified": true },  // pasos (cría × paso) del protocolo de crías
  "generalVaccination": { "date": "2026-12-01", "daysLeft": 7, "notified": true },  // null sin fecha programada
  "controls": {
    "WEANING": { "overdue": 26, "today": 2, "upcoming": 2, "enteringUpcoming": 2, "newlyOverdue": 0, "notified": true },
    "WEIGHING": { "...": 0, "notified": false },
    "HEALTH": { "...": 0, "notified": true }
  }
}
```

## Copias de seguridad

### `GET /backups/download`

**Permiso:** `backups:create` (el rol **Administrador** lo tiene). Descarga una **copia de seguridad completa** del sistema en un archivo `.tar.gz`:

| Contenido | Detalle |
| --- | --- |
| Base de datos | Volcado completo de PostgreSQL: animales, pesajes, registro sanitario, usuarios, roles, catálogos, etc. |
| Archivos | Todo el almacenamiento (Garage): fotos de animales, miniaturas y certificados ABSID escaneados. |
| Manifiesto | Fecha, usuario que la generó, versión de la base, y tamaño y SHA-256 de cada archivo, para verificar el respaldo antes de restaurarlo. |

**Respuesta `200`:** el archivo, con estas cabeceras:

| Cabecera | Valor |
| --- | --- |
| `Content-Type` | `application/gzip` |
| `Content-Disposition` | `attachment; filename="santa-rosa-respaldo-AAAAMMDD-HHMMSS.tar.gz"` (fecha y hora de la cabaña, `FARM_TIME_ZONE`) |
| `Cache-Control` | `no-store` |

No se envía `Content-Length`: el archivo se genera mientras se descarga. La base se vuelca **antes** de empezar a enviar, así que un error de la base responde `500` en vez de una descarga cortada. Si falla un archivo a mitad de camino, la conexión se corta y el navegador marca la descarga como fallida: no queda un respaldo roto con apariencia de bueno.

**Errores:**

| Código | Cuándo |
| --- | --- |
| `401` | Sin token o token vencido. |
| `403` | Falta el permiso `backups:create`. |
| `409` | Ya se está generando otra copia de seguridad. Reintente cuando termine. |

El archivo que descarga este endpoint sirve tal cual para restaurar, desde la API (abajo) o por terminal (`pnpm restore`, ver el README del backend).

### Restaurar

**Permiso:** `backups:restore` (el rol **Administrador** lo tiene). Reemplaza **todos** los datos y archivos por los del respaldo. Son dos pasos, para que el usuario vea de cuándo es el respaldo antes de confirmar:

1. **Preparar:** se sube el respaldo (`POST /backups/restore/upload`) o se elige uno de la carpeta del servidor (`POST /backups/restore/server-file`). La API lo lee completo y verifica el formato y el SHA-256 de cada pieza. **No modifica nada.** Responde con una vista previa y un `restoreId`.
2. **Confirmar:** `POST /backups/restore/:restoreId/confirm` con `"confirmation": "RESTAURAR"`. La API hace esto, en orden:
   1. Guarda un respaldo del estado actual en la carpeta del servidor (`BACKUP_DIR`), como `antes-de-restaurar-santa-rosa-respaldo-….tar.gz`. Si falla, no restaura nada.
   2. Restaura la base en **una sola transacción**: si algo falla, la base queda como estaba.
   3. Sube los archivos del respaldo y borra de Garage los que no estaban en él.
   4. Aplica las migraciones pendientes (si el respaldo es de una versión anterior) y sincroniza el catálogo de permisos. No hace falta reiniciar la API.

Otras reglas:

- Hay una sola restauración preparada a la vez: preparar otra descarta la anterior. Vence a los **30 minutos**.
- Solo la confirma o la cancela el usuario que la preparó.
- Al terminar, los usuarios, roles y sesiones son los del respaldo. El frontend debe cerrar la sesión y pedir que se vuelva a ingresar.
- Un respaldo de una versión **más nueva** del sistema (con una migración que esta versión no conoce) se rechaza con `409 BACKUP_FROM_NEWER_VERSION`.
- Mientras se genera un respaldo o se restaura otro, responde `409`.

#### Vista previa (respuesta del paso 1)

```jsonc
{
  "restoreId": "...",
  "expiresAt": "2026-11-11T20:05:00.000Z",
  "origin": { "kind": "UPLOAD", "fileName": "santa-rosa-respaldo-20261110-111918.tar.gz" }, // o SERVER_FILE
  "backup": {
    "createdAt": "2026-11-10T15:19:18.000Z",
    "createdBy": "admin",               // "terminal del servidor" si se generó por terminal
    "database": { "size": 228812, "serverVersion": "17.6", "lastMigration": "AnimalStatusLost1793750400000" },
    "files": 4,
    "totalFileBytes": 8912345
  },
  // Migraciones que se aplicarán después de restaurar; [] si el respaldo es de esta versión.
  "pendingMigrations": ["Reproduction1794409623224", "DataReviews1794422956697", "ProductionSheetReviews1794422956698"]
}
```

### `GET /backups/files`

Respaldos (`.tar.gz`) de la carpeta del servidor, del más reciente al más antiguo: los generados por terminal y los que se guardan antes de cada restauración.

```json
[{ "fileName": "antes-de-restaurar-santa-rosa-respaldo-20261111-153157.tar.gz", "size": 8901234, "modifiedAt": "2026-11-11T19:31:57.000Z" }]
```

### `POST /backups/restore/upload`

`multipart/form-data` con el campo `file` (el `.tar.gz`). Hasta `BACKUP_UPLOAD_MAX_MB` (2048 MB por defecto). El archivo se guarda en disco, no en memoria. **201:** la [vista previa](#vista-previa-respuesta-del-paso-1).

| Código | Cuándo |
| --- | --- |
| `400` | Falta el archivo, o no es un respaldo de Santa Rosa, o está dañado o incompleto (el mensaje dice cuál). |
| `409` | `BACKUP_FROM_NEWER_VERSION`: el respaldo es de una versión más nueva del sistema. |
| `413` | El archivo supera el tamaño máximo. Cópielo a la carpeta del servidor y use `server-file`. |

### `POST /backups/restore/server-file`

```json
{ "fileName": "antes-de-restaurar-santa-rosa-respaldo-20261111-153157.tar.gz" }
```

Solo nombres de `GET /backups/files`: sin rutas. **201:** la [vista previa](#vista-previa-respuesta-del-paso-1). `400` si el nombre es inválido, `404` si no existe, y `400` o `409` como en `upload`.

### `POST /backups/restore/:restoreId/confirm`

```json
{ "confirmation": "RESTAURAR" }
```

**200 OK:**

```jsonc
{
  "restoredFrom": "2026-11-10T15:19:18.000Z",   // fecha del respaldo restaurado
  "origin": { "kind": "UPLOAD", "fileName": "..." },
  "uploadedFiles": 4,
  "deletedFiles": 2,                            // archivos de Garage que no estaban en el respaldo
  "safetyCopy": { "fileName": "antes-de-restaurar-santa-rosa-respaldo-20261111-153157.tar.gz", "size": 8901234 },
  "migrationsApplied": [],
  "sessionEnded": true                          // cerrar la sesión y volver a ingresar
}
```

| Código | Cuándo |
| --- | --- |
| `400` | `confirmation` no es exactamente `RESTAURAR`. |
| `404` | La restauración preparada no existe, venció, ya se usó o la preparó otro usuario. |
| `409` | Se está generando un respaldo en ese momento. La restauración preparada se conserva: reintente. |
| `500` | Falló la restauración. Si falló la base, quedó como estaba. Si el mensaje dice que la base se restauró pero falló la actualización, reinicie la API para que aplique las migraciones. |

### `DELETE /backups/restore/:restoreId`

Descarta la restauración preparada y borra su copia temporal. **204.** `404` como en `confirm`.

---

## Registro de actividad

Cada alta, modificación y borrado de datos queda registrado con el usuario, la fecha y hora, la IP y los valores anteriores y nuevos. También se registran algunas acciones que no cambian datos (eventos). No se registran las consultas.

- **Lo guarda la base de datos** (triggers de PostgreSQL), en la misma transacción que el cambio: si la operación falla, no queda registro. Cubre todos los endpoints, incluidos los que se agreguen.
- **No se puede modificar ni borrar.** Se guarda para siempre y entra en las copias de seguridad.
- **Nunca guarda secretos.** La contraseña aparece como `"[oculto]"`. El precio del animal sí se guarda, pero solo lo ve quien tiene `animals:read-price` o `animals:set-price`; para los demás aparece como `"[oculto]"`. Lo mismo pasa con los montos de ofertas, ventas y pagos (`animals:read-price`) y con las comisiones (`sales:commissions`). No se registran las sesiones, los intentos de inicio de sesión (están en [`/auth/login-history`](#get-authlogin-history)), las notificaciones ni las suscripciones push.
- **Columnas que no se registran**, porque son técnicas: `created_at`, `created_by`, `updated_at`, `updated_by` y `deleted_at` (el borrado se ve en `action`). En usuarios tampoco se registran `failed_login_attempts`, `locked_until`, `last_login_at` ni `password_changed_at`; en fotos, los datos del archivo guardado (claves, tamaño, checksum).
- **Restaurar una copia de seguridad** reemplaza también el registro por el del respaldo. Después de restaurar queda un evento `BACKUP_RESTORED`.
- **La importación de planillas** (`pnpm import:animals`) queda como un solo evento `ANIMALS_IMPORTED`, no una fila por animal.
- Los cambios hechos fuera de una petición (tareas programadas, migraciones, terminal) quedan con `source: "SYSTEM"` y `actorId: null`.

### `GET /audit/activity`

**Permiso:** `audit:read`. Paginado, del más reciente al más antiguo.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `userId` | uuid | Solo lo que hizo ese usuario. |
| `entity` | texto | Tabla: un `code` de [`GET /audit/entities`](#get-auditentities). |
| `recordId` | texto | Un registro (usar con `entity`). En las tablas sin id propio es la clave compuesta, por ejemplo `<permission_id>:<role_id>`. |
| `animalId` | uuid | Todo lo relacionado con ese animal (igual que [`/animals/:animalId/activity`](#get-animalsanimalidactivity)). |
| `action` | `CREATE` \| `UPDATE` \| `DELETE` \| `RESTORE` \| `EVENT` | Tipo de cambio. |
| `event` | `CERTIFICATE_ISSUED` \| `BACKUP_DOWNLOADED` \| `BACKUP_RESTORED` \| `ANIMALS_IMPORTED` \| `DATA_EXPORTED` | Solo ese evento. |
| `source` | `API` \| `SYSTEM` | Origen. |
| `requestId` | uuid | Todos los cambios de una misma operación (por ejemplo, un parto con sus crías y el cambio de estado de la monta). |
| `from`, `to` | `YYYY-MM-DD` | Rango de fechas, ambas incluidas, en la zona horaria de la cabaña (`FARM_TIME_ZONE`). |
| `page`, `limit` | int | Paginación (por defecto 1 y 20, máximo 100). |

Respuesta: el formato paginado de siempre, más `refs`.

```json
{
  "items": [
    {
      "id": "1532",
      "occurredAt": "2026-11-25T18:10:04.120Z",
      "actorId": "a3b2...",
      "actorUsername": "jperez",
      "actorFullName": "Juan Pérez López",
      "requestId": "9c1d...",
      "ip": "192.168.1.20",
      "source": "API",
      "action": "UPDATE",
      "entity": "animals",
      "entityLabel": "Animal",
      "recordId": "5e0f...",
      "animalIds": ["5e0f..."],
      "changes": {
        "notes": ["Nota anterior", "Nota nueva"],
        "breed_id": ["b1...", "b2..."]
      },
      "event": null,
      "eventLabel": null,
      "summary": null
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 20,
  "refs": {
    "5e0f...": { "type": "animal", "label": "148 COQUETA" },
    "b1...": { "type": "breed", "label": "Dorper" },
    "b2...": { "type": "breed", "label": "Santa Inés" }
  }
}
```

| Campo | Descripción |
| --- | --- |
| `id` | Número correlativo, como texto. |
| `actorId`, `actorUsername`, `actorFullName` | Quién lo hizo. `null` si fue el sistema o si es un intento sin sesión. |
| `action` | `CREATE` alta, `UPDATE` modificación, `DELETE` borrado (lógico o físico), `RESTORE` recuperación de un borrado lógico, `EVENT` acción. |
| `entity`, `entityLabel` | Tabla y su nombre en pantalla. |
| `animalIds` | Animales relacionados: el animal mismo, la madre y el padre de una monta o un parto, las crías, el animal de un pesaje o registro sanitario. |
| `changes` | Según `action`: **`CREATE`** y **`DELETE`** dan `{ "campo": valor }` (los datos ingresados o los del registro borrado; en un borrado lógico, `{}`); **`UPDATE`** da `{ "campo": [anterior, nuevo] }`, solo los campos que cambiaron; **`EVENT`** da los detalles de la acción. Los nombres son los de la base (`snake_case`). |
| `event`, `eventLabel`, `summary` | Solo en los eventos: tipo, nombre y descripción ("Certificado N.º SR-20261125-06A2E1"). |
| `refs` | Nombre de cada id que aparece en la página (en `changes`, `recordId` o `animalIds`): animales, razas, colores, áreas, productos veterinarios, roles, permisos y usuarios. Un id sin entrada en `refs` se muestra tal cual. |

Errores: `400` si un filtro no es válido.

### `GET /audit/entities`

**Permiso:** `audit:read`. Tablas registradas, para el filtro: `[{ "code": "animals", "label": "Animal" }, ...]`. `system` agrupa los eventos que no son de un registro (copias de seguridad, importación).

### `GET /animals/:animalId/activity`

**Permiso:** `audit:read`. Historial de cambios de un animal: su ficha, fotos, pesajes, registro sanitario, cambios de categoría genética, justificaciones de controles, montas y diagnósticos (como madre o padre), partos y crías, y los certificados emitidos. Incluye los animales borrados.

Query: `action`, `from`, `to`, `page`, `limit`, como en [`GET /audit/activity`](#get-auditactivity). Misma respuesta. `404` si el animal no existe.

---

## Exportación a Excel

### `GET /exports/excel`

**Permiso:** `exports:download`, y además el de lectura de cada sección que se exporta:

| Sección (`sections`) | Hojas | Permiso de lectura |
| --- | --- | --- |
| `animals` | Animales | `animals:read` |
| `health` | Registro sanitario | `health:read` |
| `services` | Montas, Diagnósticos | `reproduction:read` |
| `births` | Partos, Crías | `reproduction:read` |

Descarga un archivo `.xlsx` (`santa-rosa-datos-AAAAMMDD-HHMM.xlsx`, con la hora de la cabaña). Siempre trae primero la hoja **Resumen**: quién lo generó, cuándo, los filtros y cuántos registros tiene cada hoja.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `sections` | texto | Secciones separadas por coma, p. ej. `animals,health`. Por defecto, **todas las que el usuario puede ver**. Pedir una sin su permiso de lectura devuelve `403`. |
| `species` | `SHEEP` \| `GOAT` | Todas las hojas. Los eventos generales sin animal (limpieza de corral) solo salen sin este filtro. |
| `from`, `to` | `YYYY-MM-DD` | Ambas incluidas. Filtran sanidad (fecha de aplicación), montas (fecha de la monta), diagnósticos (fecha del diagnóstico), partos y crías (fecha del parto). **No** filtran la hoja de animales. |
| `status` | enum | Solo la hoja de animales. `ALIVE` para el inventario actual. |
| `includeExternal` | `true` \| `false` | Solo la hoja de animales. Por defecto `false`: solo los animales de la cabaña. |

Contenido:

- **Animales:** identificación, raza, sexo, color, categoría genética, registros ABSID, nacimiento, madre y padre (arete y nombre), ingreso, estado, causa de muerte, ubicación y lote actuales, peso al nacer, al destete y último pesaje, caso especial y observaciones. Las columnas **Precio**, **Moneda** y **Precio (Bs)** (en dólares, al último tipo de cambio) solo aparecen con `animals:read-price` o `animals:set-price`.
- **Registro sanitario:** fecha, tipo, animal, producto, lote, dosis, vía, enfermedad, quién lo aplicó, lugar, próxima dosis, retiro, costo y observaciones.
- **Montas:** fechas, tipo, madre, padre, pajuela, parto esperado, estado, categoría esperada, consanguinidad, último diagnóstico, fecha del parto, aborto, muerte de la madre y observaciones. **Diagnósticos:** uno por fila.
- **Partos:** fecha, madre, padre, monta, asistencia, histórico, crías y nacidas vivas. **Crías:** una por fila, con sexo, si nació viva, peso y el animal registrado.

Los valores fijos salen en español (Ovino, Hembra, Vacunación...), las fechas como fechas de Excel y los números como números. Cada hoja tiene la primera fila fija y filtros. No incluye registros borrados.

Cada descarga queda en el [registro de actividad](#registro-de-actividad) como evento `DATA_EXPORTED`, con las secciones, los filtros y la cantidad de filas.

| Código | Causa |
| --- | --- |
| `400` | `sections` con un valor desconocido, fecha mal escrita o `from` posterior a `to`. |
| `403` | Sin `exports:download`, o se pidió una sección sin su permiso de lectura. |

---

## Ubicaciones y lotes

Dónde está cada animal y con qué grupo se trabaja.

- **Ubicación:** una instalación (corral, potrero, galpón), con capacidad y uso opcionales.
- **Lote de manejo:** un grupo con nombre y propósito (servicio, recría, venta...), que se abre y se cierra. Es independiente de la ubicación: un lote puede estar en un corral o repartido en varios.
- **Movimiento:** cada animal tiene un historial; en cada movimiento figura su ubicación, su lote o ambos, desde `enteredOn` hasta `leftOn`. El movimiento abierto (`leftOn: null`) es su situación actual, y hay **uno como máximo por animal**. La ubicación actual **no se edita**: se registra un movimiento con [`POST /movements`](#post-movements).

Lo actualizan solos:

| Hecho | Efecto en el movimiento |
| --- | --- |
| [Salida del animal](#patch-animalsidstatus) (muerte, venta...) | Se cierra en la fecha de salida (`closedByExit: true`). Si se anula la salida, se reabre. |
| [Parto](#post-breedingservicesidbirth) | Cada cría viva entra al corral de la madre el día del nacimiento. |
| 21 días en una ubicación o lote de cuarentena | [Aviso](#notificaciones-y-controles) `QUARANTINE_DONE`. |

Los animales existentes empiezan **sin ubicación**. Para ubicarlos la primera vez, use `GET /animals?unplaced=true&status=ALIVE` y muévalos por grupos.

### Ubicación

```jsonc
{
  "id": "...",
  "name": "Corral 3",                   // único, sin distinguir mayúsculas
  "type": "CORRAL",                     // CORRAL | PADDOCK | SHED | OTHER
  "purpose": "QUARANTINE",              // ver Valores fijos; GENERAL por defecto
  "capacity": 40,                       // null: sin límite definido
  "description": null,
  "isActive": true,                     // false: no admite animales nuevos
  "occupancy": {                        // animales vivos que están hoy en ella
    "animals": 32, "males": 2, "females": 30,
    "rate": 80                          // % de la capacidad; null sin capacidad
  },
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "..."
}
```

### `GET /locations`

**Permiso:** `animals:read`. Todas las ubicaciones, por nombre, con su ocupación.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `isActive` | `true` \| `false` | Solo activas o inactivas |
| `purpose` | enum | Por uso (ver [Valores fijos](#valores-fijos)) |

### `GET /locations/:id`

**Permiso:** `animals:read`. La [ubicación](#ubicación) más `animals`: los animales que están hoy en ella (sirve para "seleccionar corral" en la jornada de pesaje o la aplicación sanitaria masiva).

```jsonc
"animals": [
  {
    "id": "...", "earTag": "CSR-216", "name": null, "species": "SHEEP", "sex": "FEMALE", "birthDate": "2026-01-01",
    "location": { "id": "...", "name": "Corral 3" },
    "group": { "id": "...", "name": "Destetados 2026" },  // null
    "since": "2026-12-01"
  }
]
```

### `POST /locations`

**Permiso:** `locations:manage`. Cuerpo: `name` (obligatorio, máx. 100), `type` (por defecto `CORRAL`), `purpose` (por defecto `GENERAL`), `capacity` (entero ≥ 1 o `null`), `description` (máx. 255). **201:** la [ubicación](#ubicación). `409` si el nombre ya existe.

### `PATCH /locations/:id`

**Permiso:** `locations:manage`. Los mismos campos, todos opcionales, más `isActive`. Desactivar (`isActive: false`) exige que esté **vacía** (`409` con la cantidad de animales). **200:** como `GET /locations/:id`.

### `DELETE /locations/:id`

**Permiso:** `locations:manage`. Solo si **nunca** tuvo animales (`204`). Con historial responde `409`: desactívela.

### Lote

```jsonc
{
  "id": "...",
  "name": "Destetados 2026",            // único entre los lotes abiertos
  "purpose": "REARING",
  "description": null,
  "openedOn": "2026-12-01",
  "closedOn": null,
  "status": "OPEN",                     // OPEN | CLOSED
  "occupancy": { "animals": 18, "males": 9, "females": 9 },
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "..."
}
```

### `GET /animal-groups`

**Permiso:** `animals:read`. Primero los abiertos, por nombre. Query: `status` (`OPEN` \| `CLOSED`), `purpose`.

### `GET /animal-groups/:id`

**Permiso:** `animals:read`. El [lote](#lote) más `animals` (mismo formato que en [`GET /locations/:id`](#get-locationsid)).

### `POST /animal-groups`

**Permiso:** `animal-groups:manage`. Cuerpo: `name` y `purpose` (obligatorios), `description`, `openedOn` (por defecto hoy; no futura). `409` si ya hay un lote abierto con ese nombre.

### `PATCH /animal-groups/:id`

**Permiso:** `animal-groups:manage`. `name`, `purpose`, `description`, `openedOn`. La apertura no puede quedar después del primer ingreso de un animal al lote (`400`).

### `POST /animal-groups/:id/close`

**Permiso:** `animal-groups:manage`. Cuerpo opcional `{ "date": "YYYY-MM-DD" }` (por defecto hoy). El lote debe estar **vacío**: si tiene animales responde `409`; sáquelos antes con `POST /movements` y `groupId: null`. La fecha no puede ser anterior a la apertura ni a la última salida de un animal del lote (`400`).

### `POST /animal-groups/:id/reopen`

**Permiso:** `animal-groups:manage`. Reabre un lote cerrado. `409` si ya hay otro abierto con el mismo nombre.

### `DELETE /animal-groups/:id`

**Permiso:** `animal-groups:manage`. Solo si **nunca** tuvo animales (`204`); si no, `409`: ciérrelo.

### `POST /movements`

**Permiso:** `animals:move`. Mueve animales en **una sola operación**: se registran todos o ninguno.

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `animalIds` | uuid[] | Una selección (1 a 1000). |
| `fromLocationId` | uuid | O todos los que hoy están en esa ubicación. |
| `fromGroupId` | uuid | O todos los que hoy están en ese lote. |
| `locationId` | uuid \| `null` | Ubicación de destino. `null`: sacarlos de su ubicación. **Omitido: no cambia.** |
| `groupId` | uuid \| `null` | Lote de destino. `null`: sacarlos del lote. **Omitido: no cambia.** |
| `date` | `YYYY-MM-DD` | Por defecto hoy. No futura, ni anterior al nacimiento o al ingreso a su ubicación actual. |
| `reason` | string | Opcional, máx. 255 (por ejemplo, "Destete"). |

Indique **un solo** origen (`animalIds`, `fromLocationId` o `fromGroupId`) y al menos un destino (`locationId` o `groupId`).

```jsonc
// Pasar todo el lote "Destetados" al corral 5, sin cambiar el lote:
{ "fromGroupId": "...", "locationId": "<corral 5>", "reason": "Rotación" }
// Sacar a dos animales del lote (siguen en su corral):
{ "animalIds": ["...", "..."], "groupId": null }
```

**201:**

```jsonc
{
  "moved": 18,         // con un movimiento nuevo o corregido
  "unchanged": 2,      // ya estaban en el destino
  "warnings": ["Corral 5 queda con 45 animales y su capacidad es de 40"]  // no impiden el movimiento
}
```

- **Mismo día:** si el animal ingresó a su situación actual ese mismo día, se **corrige** ese movimiento en lugar de agregar uno de cero días.
- Sin ubicación ni lote de destino (los dos quedan en `null`), solo se cierra el movimiento actual.

| Código | Causa |
| --- | --- |
| `400` | Varios orígenes o ninguno, sin destino, fecha inválida, animal externo o que ya salió de la cabaña, ubicación desactivada, lote cerrado o fecha anterior a su apertura. El mensaje lista hasta 10 animales con problema. |
| `404` | Algún animal, ubicación o lote no existe. |

### `GET /animals/:animalId/movements`

**Permiso:** `animals:read`. Historial del animal, del más reciente al más antiguo:

```jsonc
[
  {
    "id": "...",
    "location": { "id": "...", "name": "Corral 5" },  // null
    "group": { "id": "...", "name": "Destetados 2026" }, // null
    "enteredOn": "2026-12-10",
    "leftOn": null,             // null: es su situación actual
    "closedByExit": false,      // true: lo cerró la salida del animal (muerte, venta...)
    "reason": "Rotación",
    "createdAt": "...", "createdBy": "..."
  }
]
```

### `DELETE /animals/:animalId/movements/current`

**Permiso:** `animals:move`. Deshace el movimiento actual (registrado por error): lo borra y reabre el anterior si se había cerrado ese mismo día. **200:** el historial actualizado. `409` si el animal no tiene un movimiento abierto.

---

## Comercialización

Clientes, vendedores, animales en oferta, reservas, ventas con sus pagos y comisiones, y los documentos en PDF (catálogo y recibo de pago). Montos en bolivianos o en dólares, con 2 decimales como máximo: ver [Monedas](#monedas).

- **La venta es la que saca al animal.** Al registrarla, sus animales pasan a `SOLD` en la misma transacción: se guarda todo o nada. Un animal solo puede estar en una venta vigente.
- **Un animal vendido con una venta no se corrige desde su ficha.** Cambiar su estado, su fecha de salida o eliminarlo responde `409` con el número de la venta: hay que [anular la venta](#post-salesidcancel).
- **Vender con el cambio de estado manual** (`PATCH /animals/:id/status` con `SOLD`) todavía se permite, pero no deja cliente, precio ni recibo. El frontend debe usar la venta. Los animales vendidos antes de este módulo quedan como están, sin venta.
- **Si el animal sale por otro motivo** (muerte, faena, venta manual...) o se elimina, su oferta y su reserva se cierran solas. No se reabren al corregir la salida.
- **Montos y permisos.** Sin `animals:read-price`, las respuestas **omiten** los montos (`listPrice`, `listPriceBs`, `price`, `amount`, `appliedAmount`, `amounts`) y los endpoints que los escriben o los informan responden `403`. La comisión (`commission`) exige además `sales:commissions`.
- **No es factura fiscal:** el recibo es un comprobante interno.
- **Cada vendedor vende con su usuario.** El administrador asigna un usuario del sistema como [vendedor](#vendedores-sellers) (`POST /sellers` con `userId`) y la API le da el rol **Vendedor**. Sus ventas quedan siempre a su nombre y su comisión se calcula sola.
- **Qué ve cada uno.** Sin `sales:read-all`, un usuario ve **solo sus ventas**: las de su vendedor y las que registró él. Una venta ajena responde `404`. Los clientes, las ofertas y las reservas los ven todos.
- **20 minutos para corregir.** Una venta o un pago se puede editar o anular solo por **quien lo registró** y durante **20 minutos**. Después (o si es de otro) hace falta `sales:override`; si no, `403` con el motivo. Las respuestas traen `canModify` (venta) y `canVoid` (pago) para mostrar u ocultar los botones.

### Monedas

`currency` es `BOB` (bolivianos) o `USD` (dólares). Es opcional en todos los envíos: **sin ella, todo sigue en Bs**.

- **Oferta:** su precio de lista está en Bs o en USD. En USD, `listPriceBs` es su equivalente con el **último** tipo de cambio registrado: cambia cada día y es solo de referencia.
- **Venta:** una sola moneda para sus precios, descuento, total y saldo. Guarda en `exchangeRate` el tipo de cambio **de la fecha de la venta**.
- **Pago:** en cualquiera de las dos monedas. Si no es la de la venta, se convierte con el tipo de cambio **de la fecha del pago**. Una deuda en dólares sigue en dólares: si el dólar sube, se necesitan más Bs para cancelarla.
- **Hace falta el tipo de cambio de esa fecha exacta** para vender en USD, para vender en una moneda un animal cuyo precio está en la otra y para cobrar en una moneda distinta a la de la venta. Si nadie lo registró, `400` (`Falta registrar el tipo de cambio del 21/12/2026 (el último es del 20/12/2026: Bs 9,5)`) y no se guarda nada.
- **Venta a crédito (con [plan de pagos](#plan-de-pagos)):** el tipo de cambio de la venta queda como **tipo de cambio del contrato**. Cada cuota pagada en la otra moneda usa el **menor** entre el del contrato y el del día: si el dólar sube, se respeta el del contrato; si baja, se usa el del día. Solo en las ventas a crédito; al contado rige el del día.
- **Corregir o borrar un tipo de cambio no modifica** las ventas ni los pagos ya registrados.
- **Siempre en Bs:** las comisiones y el reporte de ventas. Una venta en USD entra con el tipo de cambio de su fecha.
- **Precio del animal:** en Bs o en USD (ver [Precio del animal](#precio-del-animal)). Cuando una oferta o una venta lo usa por defecto, lo convierte si hace falta: la oferta con el último tipo de cambio, la venta con el de su fecha.

### Tipo de cambio (`/exchange-rates`)

Bolivianos por 1 dólar, uno por día. Es único para todo el sistema.

- **Se trae solo** el tipo de cambio oficial del BCB (TCO), de la API pública `https://apibcb.cucu.bo/api/v1/tc/oficial` (independiente, no la publica el BCB; se cambia con la variable `EXCHANGE_RATE_API_URL`). Mientras falte el de hoy, la API lo intenta cada 30 minutos. El BCB lo publica cada día hábil a las 23:30 y rige al día siguiente; una publicación que rige varios días (fin de semana, feriado) se registra en cada uno, a medida que llegan.
- **Lo registrado a mano nunca se pisa.** Para volver al oficial, borre el del día y use `POST /exchange-rates/sync`.
- Si la API externa no responde o el valor es dudoso (marcado como desactualizado, fuera de rango), no se registra nada: se carga a mano como siempre.
- `source`: `MANUAL` (lo registró una persona) o `BCB` (oficial). `updatedBy` es `null` cuando se trajo solo.
- `EXCHANGE_RATE_SYNC=false` apaga la consulta automática.

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /exchange-rates/current` | Autenticado | El de hoy y el último registrado. |
| `GET /exchange-rates` | Autenticado | Historial [paginado](#paginación), del más reciente al más antiguo. Filtros `from` y `to`. |
| `POST /exchange-rates/sync` | `exchange-rates:manage` | Trae ya el oficial y lo registra en los días en que rige, hasta hoy. `200` con `{ "rate", "from", "to", "registered": [fechas], "unchanged": [fechas], "keptManual": [{ "date", "rate" }] }` (`keptManual`: días cargados a mano con otro valor, que no se tocaron). `503` si la API externa no responde o no trae un valor válido. |
| `PUT /exchange-rates/:date` | `exchange-rates:manage` | Registra o corrige el de esa fecha: `{ "rate": 9.97 }`. Queda como `MANUAL`. |
| `DELETE /exchange-rates/:date` | `exchange-rates:manage` | `204`. Lo quita (registrado por error). `404` si no existe. |

```json
// GET /exchange-rates/current
{
  "date": "2026-12-21",  // hoy, en hora de Bolivia
  "today": null,         // todavía no se registró el de hoy
  "latest": {
    "date": "2026-12-20", "rate": 9.5, "source": "MANUAL", "updatedAt": "...",
    "updatedBy": { "id": "...", "name": "Ana Pérez" }
  }
}
```

`:date` es `YYYY-MM-DD`, no futura; se pueden cargar fechas pasadas. `rate`: mayor a 0, hasta 100 y con 4 decimales como máximo. `PUT` devuelve el registro, con la forma de `latest`. Los cambios quedan en la [actividad](#get-auditactivity) como `exchange_rates`.

### Clientes (`/customers`)

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /customers` | `sales:read` | [Paginado](#paginación). Filtros: `search` (nombre, documento, contacto, teléfono, localidad) y `type`. Cada cliente trae `sales`, la cantidad de ventas vigentes. |
| `GET /customers/:id` | `sales:read` | El cliente, más `summary` (`sales`, `animals`, `total`, `balance`: lo que debe, los dos en Bs con el tipo de cambio de cada venta; `balances`: `{ "BOB": 1150, "USD": 973.68 }`, lo que debe en cada moneda) y `purchases` (sus [ventas](#venta), incluidas las anuladas). Sin `sales:read-all`, solo las ventas del usuario. |
| `POST /customers` | `customers:manage` | Crear. |
| `PATCH /customers/:id` | `customers:manage` | Editar; `null` borra un dato opcional. |
| `DELETE /customers/:id` | `customers:manage` | `204`. `409` si tiene ventas (también anuladas) o reservas. |

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` **\*** | string | Máx. 150. |
| `type` | enum | `PERSON` (por defecto) \| `FARM` (otra cabaña, estancia o empresa). |
| `documentType` | enum | `CI` \| `NIT` \| `OTHER`. Obligatorio si hay `documentNumber`. |
| `documentNumber` | string | Máx. 30. `409` si otro cliente tiene el mismo documento. |
| `contactName`, `phone`, `email`, `locality`, `notes` | string | Opcionales. `email` debe ser válido. |

### Vendedores (`/sellers`)

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /sellers` | `sales:read` | Lista (sin paginar). Filtro `isActive`. Cada vendedor: `{ id, name, phone, isActive, user }`; `name` y `phone` son los de su usuario, y `user` es `{ id, username, name }` (`null` solo en vendedores antiguos sin usuario). |
| `POST /sellers` | `sales:commissions` + `users:assign-roles` | `{ "userId": "..." }` **\***: asigna un usuario del sistema como vendedor. Su usuario **recibe el rol Vendedor** (los accesos para vender). |
| `PATCH /sellers/:id` | `sales:commissions` + `users:assign-roles` | `userId` (otro usuario: el anterior pierde el rol Vendedor) e `isActive` (`false`: no se usa en ventas nuevas y su usuario pierde el rol; `true` se lo devuelve). |
| `DELETE /sellers/:id` | `sales:commissions` + `users:assign-roles` | `204`, y su usuario pierde el rol Vendedor. `409` si tiene ventas: desactívelo. |

Los datos personales (nombre, CI, teléfono) se cargan en el [usuario](#usuarios); el vendedor no tiene datos ni comisión propios. `userId`: `404` si el usuario no existe; `400` si está inactivo; `409` si ya es vendedor. `commissionType`, `commissionValue`, `name` o `phone` en el cuerpo responden `400`.

**Comisión por animal.** `commissionType`: `PERCENT` (porcentaje del precio del animal, ya con su parte del descuento; 0 a 100) o `FIXED` (monto fijo en Bs **por animal**). Se fija en la [oferta](#post-sale-offers), por animal o por lote, o al vender. Para cada animal de una venta se toma, en este orden:

1. la indicada para ese animal en la venta (`lines[].commission`);
2. la indicada para toda la venta (`commission`);
3. la de su [oferta](#post-sale-offers) (fijada por animal o por lote);
4. si no hay ninguna, **10 %**.

El monto está siempre en Bs, también en las ventas en dólares, y **queda fijo al registrar la venta**: cambiar la de la oferta solo afecta a las siguientes. La comisión de la venta es la suma de la de sus animales. Si un animal se [devuelve](#devoluciones), su comisión pasa a 0.

### `GET /sale-offers`

**Permiso:** `sales:read`. Catálogo de animales en oferta, [paginado](#paginación). Filtros: `species`, `sex`, `reserved` (`true` / `false`) y `search` (arete, nombre, ABSID).

```json
{
  "id": "...",
  "currency": "BOB",                    // BOB | USD: moneda de listPrice
  "listPrice": 4500.5,                  // solo con animals:read-price
  "listPriceBs": 4500.5,                // en Bs con el último tipo de cambio; null: en USD y sin ninguno registrado
  "notes": "Campeón de su categoría",
  "offeredOn": "2026-12-21",
  "closedOn": null, "closeReason": null, // WITHDRAWN | SOLD | EXITED
  "animal": {
    "id": "...", "earTag": "45", "name": "AKIRA", "species": "SHEEP", "sex": "FEMALE",
    "birthDate": "2022-12-29", "breed": "Santa Ines",
    "geneticCategory": "G1", "geneticCategoryConfirmed": true, "absidRegistry": "98"
  },
  "dam": null,                           // { id, earTag, name }
  "sire": { "id": "...", "earTag": "SA-611", "name": "VESUVIO" },
  "reservation": { "id": "...", "customer": { "id": "...", "name": "Ana" }, "expiresOn": "2027-01-15" }, // null: libre
  "age": { "ageMonths": 47, "showCategory": "SENIOR" },      // como en la ficha del animal
  "lastWeight": { "weighedAt": "2026-11-19", "weightKg": 56, "isEstimated": false }, // null: sin pesajes
  "adjustedWeights": { "weaning": null, "sixMonths": null, "yearling": null },       // ver Peso ajustado
  "photo": { "id": "...", "thumbnailUrl": "...", "urlsExpireAt": "..." }             // null: sin foto
}
```

`GET /sale-offers/:id` (`sales:read`) devuelve una oferta, abierta o cerrada.

### `POST /sale-offers`

**Permiso:** `sales:create` + `animals:read-price`. Pone en oferta de 1 a 200 animales: entran todos o ninguno.

```json
{
  "commission": { "type": "PERCENT", "value": 8 },   // opcional: la del lote (todos los animales de este envío)
  "items": [
    { "animalId": "...", "currency": "USD", "listPrice": 1000, "notes": "Campeón", "commission": { "type": "FIXED", "value": 500 } },
    { "animalId": "..." }
  ]
}
```

`commission` (de cada animal o del lote; la del animal gana) es la comisión del vendedor cuando ese animal se venda: `type` `PERCENT` (0 a 100) o `FIXED` (Bs). Fijarla exige `sales:commissions` (`403`). Sin comisión, se usa el 10 %. La oferta la devuelve en `commission` (`{ type, value }` o `null`), solo con `sales:commissions` y `animals:read-price`.

Sin `listPrice` se usa el [precio del animal](#precio-del-animal); si no tiene, `400`. Sin `currency` ni `listPrice`, la oferta queda en la moneda del precio del animal. Si se pide otra moneda, el precio del animal se convierte con el último tipo de cambio (`400` si no hay ninguno: envíe `listPrice`). Con `listPrice` y sin `currency`, la oferta va en Bs. El precio de lista no cambia el del animal. `409` si alguno ya está en oferta o ya no está en la cabaña; `400` si es externo. **201:** las ofertas creadas.

- `PATCH /sale-offers/:id` (`sales:create` + `animals:read-price`): `currency`, `listPrice`, `notes` y `commission` (`null` la quita; exige `sales:commissions`). Al cambiar la moneda hay que enviar también `listPrice`.
- `POST /sale-offers/:id/withdraw` (`sales:create`): retira el animal de la oferta. No cancela su reserva.

Las dos responden `409` si la oferta ya está cerrada.

### `GET /sale-offers/catalog.pdf`

**Permiso:** `sales:read` (con precios, + `animals:read-price`). Catálogo A4 en PDF para ferias y remates, con 4 animales por página: foto, precio, edad, categoría de pista y genética, ABSID, pesos y padres. Los precios en dólares llevan debajo su equivalente referencial en Bs, y el pie dice el tipo de cambio usado.

| Parámetro | Descripción |
| --- | --- |
| `title` | Título, p. ej. `Expocruz 2027`. Por defecto, "Catálogo de reproductores". |
| `species`, `sex` | Filtros. |
| `prices` | `false`: sin precios (remates). Por defecto `true`. |
| `includeReserved` | `true`: incluye los reservados, marcados como tales. Por defecto se omiten. |

`400` si no hay animales con esos filtros o si son más de 200.

### Reservas (`/reservations`)

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /reservations` | `sales:read` | [Paginado](#paginación), primero las activas. Filtros: `status`, `customerId`, `animalId`. |
| `POST /reservations` | `sales:create` | `animalId` **\***, `customerId` **\***, `expiresOn` **\*** (último día, incluido; desde hoy), `notes`. |
| `PATCH /reservations/:id` | `sales:create` | Prorrogar (`expiresOn`) o cambiar `notes`. |
| `POST /reservations/:id/cancel` | `sales:create` | `{ "reason": "..." }`, obligatorio. |

```json
{
  "id": "...",
  "animal": { "id": "...", "earTag": "45", "name": "AKIRA", "species": "SHEEP", "sex": "FEMALE" },
  "customer": { "id": "...", "name": "Ana" },
  "reservedOn": "2026-12-21", "expiresOn": "2027-01-15",
  "status": "ACTIVE",        // ACTIVE | FULFILLED (se vendió) | CANCELLED | EXPIRED
  "saleId": null,            // la venta, si es FULFILLED
  "notes": null, "cancelReason": null
}
```

Un animal con una reserva activa no se puede reservar ni vender a otro cliente (`409`). Al pasar `expiresOn` la reserva queda `EXPIRED` sola y deja de bloquear. No hace falta que el animal esté en oferta. `PATCH` y `cancel` responden `409` si ya no está activa.

### Venta

```json
{
  "id": "...",
  "number": 1,                      // correlativo, sin saltos
  "status": "CONFIRMED",            // CONFIRMED | CANCELLED
  "channel": "FAIR",                // DIRECT | FAIR | AUCTION
  "eventName": "Expocruz",          // null en venta directa
  "customer": { "id": "...", "name": "Cabaña El Porvenir" },
  "seller": { "id": "...", "name": "Juan" }, // null: sin vendedor
  "soldOn": "2026-12-21",
  "dueOn": "2027-03-21",            // a crédito: vencimiento de la última cuota; si no, la fecha prevista de pago (opcional); null: sin fecha
  "notes": null,
  "animals": 2,                     // los que siguen vendidos (sin los devueltos)
  "collectionStatus": "PARTIAL",    // PENDING | PARTIAL | PAID; null si está anulada
  "overdue": false,                 // tiene cuotas vencidas sin pagar
  "currency": "USD",                // moneda de amounts y de los precios
  "exchangeRate": 9.97,             // Bs por dólar en la fecha de la venta (en crédito, el del contrato); null: no hizo falta
  "credit": { "interestPercent": 10, "lateFeePercent": 5 }, // plan de pagos; null: al contado
  "returnTerms": { "days": 7, "penaltyPercent": 10, "deadline": "2026-12-28", "open": true }, // null: sin plazo de devolución
  "amounts": {                      // con animals:read-price
    "subtotal": 2000, "discount": 0,
    "returned": 0,                  // precio (neto) de los animales devueltos
    "charges": 0,                   // multas y daños de las devoluciones
    "interest": 150,                // interés del plan
    "lateFees": 0,                  // recargos por mora aplicados
    "total": 2150,                  // subtotal − discount − returned + charges + interest + lateFees
    "paid": 500,                    // pagos − devoluciones de dinero
    "discounts": 0,                 // descuentos hechos en los pagos
    "balance": 1650,                // total − paid − discounts. Negativo: saldo a favor del cliente
    "totalBs": 21435.5
  },
  "commission": { "type": "PERCENT", "value": 10, "amount": 2000, "paidOn": null }, // con sales:commissions o si es venta del usuario; amount en Bs; null: sin vendedor
  "canModify": true,                // el usuario la puede editar o anular (ver 20 minutos)
  "cancelledAt": null, "cancelReason": null,
  "createdAt": "...", "createdBy": "..."
}
```

El total, lo pagado y el estado de cobro se calculan con los animales y los pagos: no se pueden editar.

### `GET /sales`

**Permiso:** `sales:read`. [Paginado](#paginación), de la más reciente a la más antigua. Sin `sales:read-all`, solo las del usuario.

| Filtro | Descripción |
| --- | --- |
| `search` | Número de venta, cliente, evento, arete o nombre del animal. |
| `status`, `channel`, `customerId`, `sellerId` | Valor exacto. |
| `collectionStatus` | Estado de cobro (excluye las anuladas). |
| `overdue` | `true`: con cuotas vencidas sin pagar, o (sin plan de pagos) con la fecha prevista de pago `dueOn` vencida y saldo. |
| `from`, `to` | Fecha de la venta, incluidas. |

### `GET /sales/:id`

**Permiso:** `sales:read`. La [venta](#venta), más sus animales, todos sus pagos (también los anulados), sus cuotas y sus devoluciones. `404` si es de otro vendedor y el usuario no tiene `sales:read-all`.

```json
{
  "lines": [{
    "id": "...", "animal": { "id": "...", "earTag": "45", "name": "AKIRA", "species": "SHEEP", "sex": "FEMALE" },
    "price": 1000,
    "isActive": true, "returnId": null,        // devuelto: isActive false y el id de la devolución
    "commission": { "type": "PERCENT", "value": 10, "amount": 1000 } // como commission de la venta; amount en Bs
  }],
  "payments": [{
    "id": "...", "receiptNumber": 1,
    "kind": "PAYMENT",                         // PAYMENT: pago del cliente. REFUND: dinero devuelto al cliente
    "paidOn": "2026-12-21",
    "amount": 5250, "currency": "BOB",         // lo que se entregó
    "exchangeRate": 10.5,                      // null: se pagó en la moneda de la venta
    "appliedAmount": 500,                      // lo que descontó del saldo, en la moneda de la venta
    "discount": 0,                             // descuento hecho en este pago, en la moneda de la venta
    "method": "QR", "reference": "TX-1", "notes": null,
    "goods": null,                             // pago en especie (IN_KIND): lo entregado, ver Pago en especie
    "proof": { "fileName": "qr.jpg", "mimeType": "image/jpeg", "sizeBytes": 81234 }, // null: sin comprobante
    "voidedAt": null, "voidReason": null, "createdAt": "...",
    "canVoid": true                            // el usuario lo puede anular ahora
  }],
  "installments": [                            // plan de pagos; [] al contado
    { "id": "...", "number": 0, "dueOn": "2026-12-21", "status": "PAID", "amount": 500, "lateFee": 0, "covered": 500, "pending": 0 },
    { "id": "...", "number": 1, "dueOn": "2027-01-21", "status": "PENDING", "amount": 550, "lateFee": 0, "covered": 0, "pending": 550 }
  ],
  "returns": [{
    "id": "...", "returnedOn": "2026-12-23", "reason": "Cojera al llegar",
    "penaltyPercent": 10, "creditAmount": 1000, "penaltyAmount": 100,
    "damagesAmount": 50, "damagesDetail": "Transporte",
    "animals": [{ "id": "...", "earTag": "46", "name": "LUNA", "species": "SHEEP", "sex": "FEMALE" }],
    "createdAt": "...", "createdBy": "..."
  }]
}
```

Sin `animals:read-price` se omiten `price`, `commission`, `amount`, `appliedAmount`, `discount`, los montos de las cuotas (`amount`, `lateFee`, `covered`, `pending`) y los de las devoluciones.

### `POST /sales`

**Permiso:** `sales:create` + `animals:read-price` (con `payment`, + `sales:collect`).

```json
{
  "channel": "FAIR", "eventName": "Expocruz",
  "customerId": "...", "sellerId": "...",
  "soldOn": "2026-12-21",
  "currency": "USD",
  "lines": [{ "animalId": "..." }, { "animalId": "...", "price": 3000, "commission": { "type": "FIXED", "value": 300 } }],
  "discount": 500.5,
  "payment": { "amount": 2000, "method": "QR", "reference": "TX-1", "proofId": "..." },
  "paymentPlan": { "count": 6, "frequency": "MONTHLY", "interestPercent": 10, "lateFeePercent": 5 },
  "returnTerms": { "days": 7, "penaltyPercent": 10 }
}
```

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `customerId` **\*** | UUID | Cliente. |
| `currency` | enum | `BOB` (por defecto) \| `USD`. Moneda de los precios y del descuento. En `USD` tiene que existir el [tipo de cambio](#monedas) de `soldOn`. |
| `lines` **\*** | array | 1 a 200 animales, sin repetir. Sin `price` se usa el de su oferta y, si no está en oferta, el precio del animal, convertidos a la moneda de la venta; si no hay ninguno, `400`. |
| `channel` | enum | `DIRECT` (por defecto) \| `FAIR` \| `AUCTION`. |
| `eventName` | string | **Obligatorio** en feria o remate; en venta directa no se envía. |
| `sellerId` | UUID | Vendedor activo; la comisión queda a su nombre. Si el usuario es un vendedor, la venta queda a su nombre: puede omitirlo, y otro vendedor responde `403` (salvo con `sales:override`). |
| `soldOn` | `YYYY-MM-DD` | Por defecto hoy. No futura, ni anterior al nacimiento o ingreso de los animales. |
| `discount` | number | Sobre el subtotal, en la moneda de la venta; menor que el subtotal. Sin límite. |
| `notes` | string | Máx. 1000. |
| `payment` | objeto | Pago en el momento, con los campos de [Pagos](#pagos). En una venta a crédito es el **pago inicial** (obligatorio). |
| `commission` | objeto | `{ type, value }`: comisión para todos los animales de esta venta (ver [comisión por animal](#vendedores-sellers)). `lines[].commission`, la de uno. Exigen `sales:commissions` y vendedor. |
| `paymentPlan` | objeto | Venta a crédito: ver [Plan de pagos](#plan-de-pagos). |
| `returnTerms` | objeto | Plazo para devolver animales: `days` (1 a 365, desde `soldOn`) y `penaltyPercent` (0 a 100, multa sobre el precio de cada animal devuelto). Sin él, la venta no admite [devoluciones](#devoluciones). |

`dueOn` (`YYYY-MM-DD`, opcional): **fecha prevista de pago** de una venta sin plan de pagos que no queda pagada (el cliente paga después, todo o una parte). No antes de `soldOn` (`400`); no se envía en una venta a crédito (sus fechas son las de las cuotas) ni si el pago inicial la deja pagada (`400`). Si pasa sin que se pague, la venta sale como vencida (`overdue`, filtro `OVERDUE`). Se puede indicar o cambiar después con `PATCH`.

**201 Created:** `{ "sale": { ...detalle }, "warnings": [] }`. `warnings` avisa, por ejemplo, de animales en [período de retiro](#período-de-retiro): la venta **ya se guardó**.

`409` si algún animal ya no está en la cabaña o está reservado para otro cliente; el mensaje dice cuál. Si estaba en oferta, la oferta se cierra (`SOLD`); si estaba reservado para este cliente, la reserva pasa a `FULFILLED`.

### Plan de pagos

Una venta con `paymentPlan` es **a crédito**. Necesita un pago inicial (`payment`) y el [tipo de cambio](#monedas) de `soldOn`, que queda como el del contrato. Lo que falta después del pago inicial (y de su descuento) es lo **financiado**.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `count` + `frequency` | int + enum | Cuotas iguales: `count` de 1 a 120; `frequency` `WEEKLY` (semanal) \| `BIWEEKLY` (quincenal) \| `MONTHLY` (mensual) \| `QUARTERLY` (trimestral) \| `SEMIANNUAL` (semestral). La primera vence un período después de `soldOn`, o en `firstDueOn`. Los centavos que sobran van a las primeras. |
| `firstDueOn` | `YYYY-MM-DD` | Opcional, con `count`: vencimiento de la primera cuota. |
| `installments` | array | En lugar de `count`: cuotas escritas a mano, `[{ "dueOn": "2027-01-21", "amount": 550 }]`. Cada una vence después de la anterior (y de la venta) y tienen que sumar lo financiado más el interés (`400` con lo que suman y lo que deben sumar). |
| `interestPercent` | number | Opcional, 0 a 100. Interés simple sobre lo financiado, **una sola vez**: se suma a las cuotas. Va en `amounts.interest`. |
| `lateFeePercent` | number | Opcional, 0 a 100. **Recargo por mora**: porcentaje de la cuota que se suma una sola vez a cada cuota que vence sin pagarse. |

- El pago inicial es la cuota `number: 0`. Lo pagado (más los descuentos de los pagos) cubre las cuotas **en orden**, de la más antigua a la más nueva.
- `status` de cada cuota: `PAID`, `PARTIAL` (pagada en parte, no vencida), `PENDING`, `OVERDUE` (venció y falta pagar) o `CANCELLED` (una devolución la dejó en 0).
- El recargo por mora se aplica en la revisión diaria y al registrar un pago, con la fecha de hoy. Queda en la cuota (`lateFee`) y en `amounts.lateFees`.
- Un pago no puede pasar del saldo; el excedente no se guarda como saldo a favor. Use el **descuento** del pago para ajustar.
- **Avisos:** cada cuota pendiente se avisa a 3 días de vencer, el día que vence y una vez vencida (aviso `INSTALLMENT_DUE`, a quienes tienen `sales:read-all`).

### `PATCH /sales/:id`

**Permiso:** `sales:create`. Solo `notes`, `returnTerms` y `dueOn` (`null` lo quita). Los animales, precios, cliente, vendedor y plan de pagos se corrigen anulando la venta y registrando otra. Rige la regla de los 20 minutos (`403`).

- **Solo `dueOn`** (la fecha prevista de pago): pide `sales:collect` (no `sales:create`) y **no** rige la regla de los 20 minutos, porque al vender muchas veces no se sabe cuándo pagará. `400` en una venta a crédito o con una fecha anterior a la venta.

### `POST /sales/:id/cancel`

**Permiso:** `sales:cancel`. `{ "reason": "..." }`, obligatorio. Los animales vuelven a `ALIVE` (con su ubicación y lote) y se pueden vender otra vez; la venta queda como `CANCELLED`, con su número. Las ofertas y reservas no se reabren.

`409` si tiene pagos vigentes (anúlelos primero), devoluciones, si la comisión figura como pagada (quite ese pago) o si ya está anulada. Rige la regla de los 20 minutos (`403`).

### Pagos

| Método | Permiso | Descripción |
| --- | --- | --- |
| `POST /sales/:id/payments` | `sales:collect` + `animals:read-price` | Registrar un pago, total o parcial. |
| `POST /sales/:id/payments/:paymentId/void` | `sales:collect` + `animals:read-price` | Anular un pago: `{ "reason": "..." }`. Conserva su número de recibo. |
| `GET /sales/:id/payments/:paymentId/receipt.pdf` | `sales:read` + `animals:read-price` | Recibo en PDF (A5): cliente, monto en números y letras, concepto, forma de pago y saldo. El de un pago anulado sale con la marca ANULADO. |

Campos del pago: `amount` **\*** (no mayor que el saldo, `400`), `currency` (por defecto, la de la venta; ver [Monedas](#monedas)), `method` **\*** (`CASH` \| `TRANSFER` \| `QR` \| `CHECK` \| `OTHER` \| `IN_KIND`), `paidOn` (por defecto hoy; no futura), `reference` (n.º de transferencia o cheque), `notes`, `proofId` y `discount`. Cada pago recibe un `receiptNumber` correlativo. Los dos `POST` devuelven el detalle actualizado de la venta.

- `proofId`: [comprobante](#comprobantes-de-pago) ya subido. **Obligatorio en `QR` y `TRANSFER`** (`400`). Un comprobante va en un solo pago.
- `discount`: descuento hecho al cobrar, en la moneda de la venta. Baja el saldo y sale en el recibo. `amount + discount` no puede pasar del saldo.
- **Anular:** solo quien lo registró y en los 20 minutos siguientes, o con `sales:override` (`403`). Para cambiar el comprobante, anule el pago y regístrelo de nuevo.
- El recibo muestra el descuento, la nota del tipo de cambio de crédito y el avance del plan de pagos (cuotas pagadas y la próxima o la vencida).

#### Pago en especie

`method: "IN_KIND"`: el cliente paga con productos o bienes (soya, sorgo, silo, balanceado, un terreno, un vehículo…). Cada uno **entra al inventario** como un ingreso, al valor acordado; si el artículo no existe, se crea al guardar el pago. Va en `POST /sales/:id/payments` y en el `payment` de `POST /sales`.

```json
{
  "method": "IN_KIND", "amount": 34000, "paidOn": "2026-12-30",
  "goods": [
    { "itemId": "...", "purchaseQuantity": 2, "purchaseUnit": "TON", "value": 4000 },
    { "item": { "category": "OTHER", "name": "Terreno Km 12", "unit": "HA" },
      "purchaseQuantity": 3, "value": 30000, "condition": "GOOD", "notes": "Con papeles" }
  ]
}
```

- `goods` **\*** (1 a 30): cada bien lleva **o** `itemId` (artículo activo del inventario) **o** `item` (artículo nuevo, con los campos de `POST /inventory/items`), y además `value` **\*** (valor acordado, en la moneda del pago) y los del ingreso: `purchaseQuantity` **\***, `purchaseUnit`, `kgPerUnit`, `batchNumber`, `expiresOn` (obligatorio en medicamentos), `condition`, `responsible` y `notes`, con las reglas de las [compras](#inventario) (medidas de compra, vencimiento, estado). Un artículo no se repite; un `item` con el nombre de uno que ya existe en ese rubro responde `400` (elíjalo con `itemId`).
- `amount` **tiene que ser la suma de los `value`** (`400`). No lleva `reference` ni `proofId` y no va en devoluciones. `goods` solo se admite en `IN_KIND`.
- Cada ingreso queda con proveedor = el cliente, documento = "Venta N.º X, recibo N.º Y", fecha = `paidOn` y costo = su valor (en Bs, al tipo de cambio si el pago es en dólares), y trae `salePayment` (ver [Artículo](#artículo)). Ese ingreso **no se corrige ni se elimina** desde el inventario (`400`): se anula el pago. Los bienes durables recibidos así no piden foto.
- **Anular** el pago quita esos ingresos del stock. `400` si de alguno ya hay consumos, ajustes, bajas o revisiones: anúlelos primero. Los artículos creados por el pago quedan (sin stock).
- En el detalle, `goods` conserva lo entregado aunque el pago se anule: `[{ name, category, purchaseQuantity, purchaseUnit, kgPerUnit, quantity, unit, value }]` (`value`, solo con `animals:read-price`). El recibo lo lista en «Forma de pago».
- Crear artículos así solo pide los permisos de cobrar: quien cobra no necesita permisos de inventario.

### Estado de cuenta

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /sales/:id/statement.pdf` | `sales:read` + `animals:read-price` | Estado de cuenta de una venta, a hoy (A4). |
| `GET /customers/:id/statement.pdf` | `sales:read` + `animals:read-price` | Estado de cuenta de un cliente, a hoy (A4). |

**De una venta:** cabecera con el cliente; total debe, total haber y saldo (deudor o acreedor); libro de la cuenta en formato contable, en orden de fecha: Fecha · Documento (Venta N, Recibo 00006, Cuota N, Devolución) · Concepto · **Debe** · **Haber** · Saldo, con el saldo después de cada asiento marcado **D** (deudor: el cliente debe) o **A** (acreedor: a favor del cliente) y la fila de sumas; y el **plan de pagos** (si es a crédito) con el estado de cada cuota. Los movimientos son:

- Debe: la venta (subtotal menos descuento), el interés del crédito, cada recargo por mora (en la fecha en que se aplicó), la multa y los daños de una devolución, y el dinero devuelto al cliente.
- Haber: cada cobro (con su n.º de recibo, forma de pago, referencia y, si se pagó en otra moneda, el monto y el tipo de cambio), el descuento hecho en un pago y lo que baja la deuda una devolución.
- Los pagos anulados no aparecen. El saldo final es el mismo `balance` de la venta. Los importes de las tablas van sin símbolo; la moneda está en el encabezado de cada columna. El plan de pagos muestra importe, recargo (si hay), amortizado, pendiente y estado, con fila de sumas.

`400` si la venta está anulada. `404` si no existe o, sin `sales:read-all`, si no es del usuario.

**De un cliente:** una cuenta por moneda (bolivianos y dólares no se suman entre sí), cada una con su resumen (ventas, total debe, total haber y saldo) y la lista de sus ventas vigentes (las anuladas no salen) con Debe (total), Haber (cobrado más descuentos), Saldo D/A y estado (Pagada, Pendiente, Vencida o A favor) y, después, los movimientos y el plan de pagos de cada venta con saldo distinto de 0. Sin `sales:read-all`, solo las ventas del usuario. `404` si el cliente no existe.

Los dos se piden como los recibos (`fetch` con el token y se abre el blob) y se generan en el momento (`Cache-Control: no-store`).

### Comprobantes de pago

- `POST /sales/payment-proofs` (`sales:collect`): `multipart/form-data` con el archivo en `file`. PDF, JPG, PNG o WEBP de hasta 10 MB (`400`). Responde `201` con `{ "id", "fileName", "mimeType", "sizeBytes" }`: use `id` como `proofId` del pago. Un comprobante que no se usa en un día se borra.
- Solo lo puede usar quien lo subió (o alguien con `sales:override`; si no, `403`).
- `GET /sales/:id/payments/:paymentId/proof` (`sales:read`): descarga el archivo. `404` si el pago no tiene.

### Devolución de dinero

`POST /sales/:id/refunds` (`sales:collect` + `animals:read-price`): registra dinero **entregado al cliente** cuando el saldo es negativo (después de una [devolución](#devoluciones) de una venta ya pagada). Mismos campos que el pago, sin `discount`; `amount` no puede pasar de lo que está a favor del cliente (`400`). Queda como un pago con `kind: "REFUND"`, con su número de recibo; el recibo sale como **DEVOLUCIÓN**.

### Devoluciones

`POST /sales/:id/returns` (`sales:return` + `animals:read-price`): devuelve uno o más animales de la venta, dentro de su plazo (`returnTerms`).

```json
{ "lineIds": ["..."], "reason": "Cojera al llegar", "damages": 50, "damagesDetail": "Transporte", "returnedOn": "2026-12-23" }
```

| Campo | Reglas |
| --- | --- |
| `lineIds` **\*** | Animales (`lines[].id`) de la venta, todavía no devueltos. |
| `reason` **\*** | Justificación, máx. 1000. |
| `damages` | Resarcimiento por daños y perjuicios, en la moneda de la venta. |
| `damagesDetail` | Máx. 500. |
| `returnedOn` | Por defecto hoy. No futura, ni anterior a la venta. |

- `400` si la venta no tiene plazo de devolución o si el plazo venció (`deadline` = `soldOn` + `days`).
- Se descuenta el precio neto del animal (con su parte del descuento) y se cobra la **multa**: `penaltyPercent` de ese precio, más los daños. En una venta a crédito la diferencia se quita de las últimas cuotas impagas.
- El animal vuelve a `ALIVE` y se puede vender de nuevo; su comisión pasa a 0. `409` si la comisión de la venta ya figura como pagada.
- Si el cliente ya había pagado más que el nuevo total, el saldo queda negativo: registre la [devolución de dinero](#devolución-de-dinero).
- Una venta con devoluciones no se puede anular.


Para cancelar todo el saldo en la otra moneda, envíe el saldo convertido y redondeado a 2 decimales: la venta queda en 0 aunque el redondeo no sea exacto. El recibo sale en la moneda del pago, con el tipo de cambio y el saldo en la moneda de la venta.

### `GET /sales/commissions`

**Permiso:** `sales:commissions` + `animals:read-price`. Comisiones de las ventas vigentes con vendedor. Filtros: `sellerId`, `paid` (`false`: por pagar), `from`, `to` (fecha de la venta).

```json
{
  "totals": { "pending": 350, "paid": 0 },
  "sellers": [{ "seller": { "id": "...", "name": "Juan" }, "sales": 1, "pending": 350, "paid": 0 }],
  "sales": [ /* Venta */ ]
}
```

- `POST /sales/:id/commission-payment` con `{ "paidOn": "2026-12-21" }` (opcional, por defecto hoy): marca la comisión como pagada. `409` si ya lo estaba o si la venta no tiene vendedor.
- `DELETE /sales/:id/commission-payment`: quita ese pago, registrado por error.

Los dos piden los mismos permisos y devuelven el detalle de la venta. La comisión se puede pagar aunque el cliente todavía deba. La comisión de los animales devueltos no cuenta.

### `GET /sales/report`

**Permiso:** `sales:read` + `sales:read-all` + `animals:read-price`. Ventas vigentes por fecha de venta, **en Bs**: las ventas en dólares, y lo cobrado de ellas, entran con el tipo de cambio de la fecha de la venta. Filtros: `from`, `to`, `species`.

```json
{
  "totals": { "sales": 5, "animals": 6, "amount": 12518, "averagePrice": 2086.33, "collected": 7000, "outstanding": 5518 },
  "byMonth": [{ "month": "2026-12", "sales": 5, "animals": 6, "amount": 12518, "averagePrice": 2086.33 }],
  "byChannel": [{ "channel": "FAIR", "...": "..." }],
  "byEvent": [{ "channel": "FAIR", "eventName": "Expocruz", "...": "..." }],
  "byCustomer": [{ "customer": { "id": "...", "name": "..." }, "...": "..." }],
  "bySpecies": [{ "species": "SHEEP", "...": "..." }],
  "byGeneticCategory": [{ "geneticCategory": "G1", "...": "..." }]
}
```

- `amount` ya tiene descontado el descuento, repartido entre los animales de la venta en proporción a su precio. `averagePrice` es por animal.
- `byMonth` va en orden de fecha y trae solo los meses con ventas; los demás, de mayor a menor ingreso. `geneticCategory: null` es "sin categoría".
- `collected` y `outstanding` son lo cobrado y lo que falta cobrar **de esas ventas**. La lista de deudores sale de `GET /sales` con `collectionStatus`.
- Una venta con animales de dos especies cuenta en los dos grupos: la suma de `sales` puede pasar del total.
- Los animales devueltos no cuentan. El total de la venta (con interés, recargos y multas) se reparte entre los que siguen vendidos; una venta devuelta entera no aparece.

### `GET /animals/:animalId/commercial`

**Permiso:** `sales:read`. Situación comercial del animal, para su ficha: `{ "offer": {...} | null, "reservation": {...} | null, "sale": {...} | null }`. `offer` trae `id`, `offeredOn`, `notes`, `currency`, `listPrice` y `listPriceBs`; `reservation` es la activa y `sale` la [venta](#venta) vigente (`null` si es de otro vendedor y el usuario no tiene `sales:read-all`). Un animal vendido sin este módulo tiene los tres en `null`.

---

## Inventario

Existencias y costo de **alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos**. Todo en `/inventory`.

- **Artículo:** lo que se guarda (balanceado, ivermectina, jeringas, tijera de esquila, balanza). Tiene rubro, unidad y stock mínimo.
- **Compra (lote):** cada entrada de stock es un lote, con la cantidad y la medida en que se compró, el **monto total pagado**, vencimiento, n.º de lote o de serie, proveedor, factura y un **comprobante opcional**. La API calcula lo que entra al stock (en la unidad del artículo) y el costo unitario.
- **Movimiento:** consumo, ajuste o baja. Siempre sale de un lote: así **cada salida vale lo que costó su compra**.
- **El stock y su valor nunca se envían para editar**: la API los calcula de las compras y los movimientos.
- **Montos reservados:** sin `inventory:read-costs` la API **no envía** `stockValue`, `averageCost`, `unitCost`, `unitPrice`, `totalPrice`, `exchangeRate`, `currency`, `value`, `totalCost`, `proof` ni `hasProof`, ni deja ver los comprobantes. El resto (cantidades, vencimientos, avisos) sí.

### Rubros y reglas

| Rubro | `category` | Vencimiento | Movimientos |
| --- | --- | --- | --- |
| Alimentos | `FEED` | Opcional | Consumo, ajustes, baja, vencido |
| Medicamentos veterinarios | `MEDICINE` | **Obligatorio** | Consumo, ajustes, baja, vencido |
| Insumos veterinarios consumibles | `VET_SUPPLY` + `supplyType: CONSUMABLE` | Opcional | Consumo, ajustes, baja, vencido |
| Insumos veterinarios: equipos, instrumental, accesorios | `VET_SUPPLY` + `supplyType` `EQUIPMENT`, `INSTRUMENT`, `ACCESSORY` | No se admite | Ajustes y baja (no se consumen) |
| Herramientas | `TOOL` | No se admite | Ajustes y baja (no se consumen) |
| Equipos | `EQUIPMENT` | No se admite | Ajustes y baja (no se consumen) |
| Otros bienes: terrenos, vehículos y demás | `OTHER` | No se admite | Ajustes y baja (no se consumen) |

**Sanidad** son los dos rubros veterinarios:

- **Medicamentos veterinarios** (`MEDICINE`): vacunas, desparasitantes, vitaminas, antibióticos... Cada uno se enlaza a su **producto del catálogo veterinario** (`veterinaryProduct`), que guarda el tipo de medicamento (`dosageForm`: inyectable, oral, pour-on...), la categoría (desparasitante interno, vitaminas...), principio activo, concentración, laboratorio, presentación, vía, dosis, retiro de carne y leche, especies, receta y refrigeración. Ver [Datos del medicamento](#datos-del-medicamento).
- **Otros bienes** (`OTHER`): terrenos (en hectáreas, `HA`), vehículos y demás bienes que no son alimentos, sanidad, herramientas ni equipos, p. ej. los recibidos como [pago en especie](#pago-en-especie). Se tratan como herramientas y equipos (estado, responsable, uso, fotos), sin intervalo de revisión por defecto.
- **Insumos veterinarios** (`VET_SUPPLY`): lo que no es medicamento. `supplyType` es **obligatorio** (y solo va en este rubro): `EQUIPMENT` (equipo veterinario: termómetro, pistola dosificadora, ecógrafo), `INSTRUMENT` (instrumental: mango de bisturí, pinzas, tijeras), `ACCESSORY` (accesorio: aplicador de aretes, bozal, botiquín) o `CONSUMABLE` (descartables: hojas de bisturí, jeringas, agujas, guantes, gasa). Con compras, no cambia entre consumible y no consumible.

### Herramientas y equipos

Herramientas, equipos, otros bienes e insumos veterinarios **no consumibles** (equipo, instrumental, accesorio) llevan, además:

- **En el artículo:** `purpose`, para qué se utiliza (hasta 300; `400` en lo que se consume). `description` es su marca y modelo.
- **En cada ingreso (compra):** `receivedOn` (fecha de ingreso), `totalPrice` (costo; si no se compró, su valor estimado o 0), `batchNumber` (n.º de serie), `purchaseQuantity` (cantidad) y:
  - `condition` — estado, **obligatorio** (si falta al registrar: `NEW`): `NEW` (nuevo), `GOOD` (bueno), `FAIR` (regular), `NEEDS_REPAIR` (necesita reparación), `IN_REPAIR` (en reparación), `OUT_OF_SERVICE` (fuera de servicio).
  - `responsible` — quién la tiene a cargo (texto libre, hasta 120).

  En lo que se consume (alimentos, medicamentos, consumibles) `condition` y `responsible` no se admiten (`400`). Si cada unidad tiene su n.º de serie, se registra un ingreso por unidad (cantidad 1).
- **Cambiar estado o responsable** sin tocar la compra: `PATCH /inventory/batches/:id/custody` `{ condition?, responsible? }` (`responsible: null` lo quita). Pide `inventory:adjust`, no los permisos de compra ni de costos. `400` si el ingreso ya no tiene saldo. Lo que se rompe del todo o se pierde se registra como baja (`LOSS`).
- El artículo trae `conditions` (unidades con saldo en cada estado, p. ej. `{ "GOOD": 3, "NEEDS_REPAIR": 1 }`, o `null`) y `responsibles` (de las unidades con saldo). La lista se filtra con `condition` (artículos con unidades en ese estado) y `search` busca también en uso, responsable y n.º de serie.
- `GET /inventory/responsibles` devuelve los responsables ya usados, para sugerirlos al escribir.

Los ingresos anteriores a este cambio quedan en `GOOD`.

#### Fotos del artículo

Todo artículo puede tener hasta **10 fotos** (JPG, PNG o WEBP, hasta 15 MB), una de ellas **principal** (la primera que se sube; se cambia con `PUT /inventory/photos/:id/primary`).

- **Obligatoria en herramientas, equipos e insumos veterinarios no consumibles:** el artículo se crea sin foto, pero `POST /inventory/items/:id/batches` responde `400` ("Agregue una foto de la herramienta o equipo antes de registrar su ingreso") hasta que tenga una. Con ingresos, no se puede borrar la última (`400`).
- `POST /inventory/items/:id/photos` — multipart: `file` y `description?` (hasta 300). `409` con `code: "DUPLICATE_PHOTO"` si esa misma imagen ya está en el artículo; `400` si pasa de 10 o no es imagen.
- `PATCH /inventory/photos/:id` `{ description }`; `DELETE /inventory/photos/:id` (`204`; si era la principal, pasa a serlo la más reciente).
- Subir, editar y borrar pide `inventory:manage` **o** `inventory:adjust` (además de `inventory:read`); `403` sin ninguno.
- Cada foto: `{ id, isPrimary, description, originalName, mimeType, sizeBytes, width, height, reviewId, reviewedOn, uploadedAt, uploadedBy, url, downloadUrl, thumbnailUrl, urlsExpireAt }`. Las URL son temporales: al vencer (`urlsExpireAt`), pida el artículo de nuevo.
- La lista trae `primaryPhoto` (`{ id, thumbnailUrl } | null`) y `photos` (cantidad); la ficha, `photoList` (la principal primero).

#### Revisión periódica

Herramientas, equipos e insumos veterinarios no consumibles se **revisan** cada `reviewIntervalMonths` meses (1 a 60; por defecto 6 al crearlos; `null` = sin revisión periódica; en lo que se consume, `400`). Los artículos ya existentes quedaron en 6.

- `POST /inventory/batches/:id/reviews` `{ reviewedOn, condition, responsible?, notes?, photoId? }` — registra la revisión de un ingreso con saldo: fecha (no futura ni anterior al ingreso), estado encontrado, responsable (sin el campo se conserva; `null` lo quita), observaciones (hasta 500) y una foto ya subida al artículo (`photoId`; `400` si es de otro artículo o ya está en otra revisión). **Actualiza el estado y el responsable del ingreso**, salvo que sea anterior a la última revisión. Devuelve el artículo.
- `DELETE /inventory/reviews/:id` — anula una revisión cargada por error (`204`). No revierte el estado; la foto queda en el artículo.
- **Próxima revisión** = última revisión (o fecha de ingreso) + el intervalo. Cada ingreso de `batchList` trae `lastReviewOn`, `nextReviewOn` y `reviewStatus` (`OK`, `DUE_SOON` si faltan 15 días o menos, `OVERDUE` si ya pasó); el artículo, `reviewIntervalMonths`, `nextReview` (la más próxima) y `overdueReviews` (ingresos vencidos).
- La ficha trae `reviewList`: `{ id, batchId, batchNumber, reviewedOn, condition, responsible, notes, photo: { id, url, thumbnailUrl, urlsExpireAt } | null, createdAt, createdBy }`, de la más reciente a la más antigua.
- Avisos: `alert=REVIEW_DUE` en la lista (revisión vencida o en los próximos 15 días) y `reviewDue` en `GET /inventory/summary` (`[{ itemId, name, category, nextReview, overdue }]`, con `reviewSoonDays`).
- Fotos y revisiones quedan en la auditoría (`inventory_item_photos`, `inventory_reviews`).

#### Consumo por corral

Varios productos dados a **un corral** en una fecha (la ración, sales, un desparasitante en el agua). Cada producto sale como un consumo normal (`CONSUMPTION`, primero lo que vence antes, al costo de su compra) con el corral como `location`, y queda ligado al registro: aparece en `GET /inventory/movements` con `penConsumptionId` y cuenta en el reporte de costos por ubicación. **El costo se reparte entre los animales** y queda en el [costo de cada animal](#costo-por-animal).

**Reparto.** Lo hace la base de datos (`pen_consumption_allocations`) y se rehace solo:

- **Período:** desde el día siguiente al consumo anterior del mismo corral hasta la fecha del consumo (`periodFrom` … `date`). El primer consumo de un corral cubre solo su día. Dos consumos del mismo día cubren el mismo período.
- **Quiénes:** los animales que estuvieron en el corral en ese período según sus [movimientos](#ubicaciones-y-lotes) (entrada inclusive, salida exclusive: el día que sale ya no cuenta ahí).
- **Cuánto:** cada animal suma, por cada día que estuvo, su **factor de consumo por edad** ([tabla](#consumo-por-edad-factores); adulto = 1, sin fecha de nacimiento = 1). Su parte (`share`) = sus puntos ÷ los de todos. El monto (`cost`) = `share` × costo del consumo, calculado al leer (si se corrige el costo de una compra, el reparto no queda viejo).
- **Se rehace** al registrar o anular un consumo, al registrar, corregir o deshacer un movimiento (también con fecha pasada, salidas y partos), al cambiar la fecha de nacimiento de un animal y al cambiar la tabla de factores.
- Si en el período no hubo animales (o solo crías de factor 0), el consumo queda **sin repartir** (`allocatedShare: 0`).
- Los consumos registrados antes de esta función se repartieron con el historial de movimientos al migrar.

**Endpoints:**

- `GET /inventory/pen-consumptions/headcount?locationId=&date=` → `{ location: { id, name, type }, date, animals, present }`: los animales que había en el corral ese día (entraron ese día o antes y no habían salido). `present`: `[{ id, earTag, name, species, sex, birthDate, factor }]` con el factor de consumo de ese día. `400` si la fecha es futura o el corral no existe.
- `POST /inventory/pen-consumptions` `{ locationId, date, animalCount?, addAnimalIds?, removeAnimalIds?, removedToLocationId?, notes?, lines: [{ itemId, quantity }] }` (`201`, devuelve el detalle y `moved: { added, removed, warnings }`):
  - `lines`: de 1 a 30 productos, **uno por línea** (`400` "Hay un producto repetido"). Solo lo que se consume: alimentos, medicamentos e insumos veterinarios consumibles. `quantity` en la unidad del artículo.
  - `animalCount`: los animales que comieron. **Tiene que coincidir con los del corral:** los que cuenta el sistema ese día + `addAnimalIds` − `removeAnimalIds`. Si no coincide, `400` ("…elija los N que faltan" o "…marque los N que ya no están"). Sin el campo, se toma ese cálculo.
  - `addAnimalIds`: animales que comieron y el sistema no tenía en el corral. **Entran al corral en la fecha del consumo**; si estaban en otro, esa estadía se cierra. `400` si ya estaban en el corral.
  - `removeAnimalIds`: animales que el sistema tenía en el corral y ya no están. **Salen del corral en la fecha del consumo** hacia `removedToLocationId` (otro corral) o, sin él, quedan sin corral. `400` si no estaban o si el destino es el mismo corral.
  - Mover exige `animals:move` (`403` sin él). Valen las reglas del [diálogo Mover](#ubicaciones-y-lotes): fecha no anterior a su ubicación actual, solo animales presentes, etc. Un animal que entró al corral ese mismo día y se saca, se corrige (no queda una estadía de cero días).
  - Si el corral no tenía animales y no se eligió ninguno, `400` ("…elija los animales que comieron").
  - Todo o nada: si a un producto le falta stock, `400` con su nombre adelante ("Heno: Stock insuficiente al …"), no se descuenta nada **ni se mueve ningún animal**.
  - Fecha no futura; corral existente y activo. `countedAnimals` guarda lo que contaba el sistema.
- `GET /inventory/pen-consumptions` — [paginado](#paginación), del más reciente al más antiguo. Filtros: `locationId`, `itemId` (registros que incluyen ese producto), `from`, `to`. Además de `items` trae `totals: { records, animalCount, totalCost, costPerAnimal }` del filtro completo; `costPerAnimal` es la **suma** del promedio por animal de cada registro (tiene sentido filtrando un corral; el costo real de cada animal está en [Costo por animal](#costo-por-animal)).
- Cada registro: `{ id, date, periodFrom, location, allocatedAnimals, allocatedShare, animalCount, countedAnimals, notes, products, productNames, totalCost, costPerAnimal, createdAt, createdBy, updatedAt }`. `costPerAnimal` = costo ÷ `animalCount` (promedio simple).
- `GET /inventory/pen-consumptions/:id` agrega `lines`: `{ itemId, name, category, unit, quantity, quantityPerAnimal, cost, costPerAnimal, batches: [{ batchId, batchNumber, expiresOn, quantity, unitCost }] }` y `allocations`: `[{ animal: { id, earTag, name, species, birthDate }, days, points, share, cost }]` (de la parte mayor a la menor; `points` = días × factor).
- `PATCH /inventory/pen-consumptions/:id` `{ notes? }` — corrige las observaciones. Los productos no se editan, y **los animales tampoco** (`400` si se envía `animalCount`): se corrigen con sus movimientos y el reparto se rehace solo.
- `DELETE /inventory/pen-consumptions/:id` — anula el registro (`204`): sus consumos se borran, el stock vuelve a sus compras y el consumo siguiente del corral pasa a cubrir también ese período. Un consumo del registro **no** se anula suelto con `DELETE /inventory/movements/:id` (`400`).
- Sin `inventory:read-costs` no se envían `totalCost`, `costPerAnimal`, `cost` ni `unitCost` (el reparto llega con días, puntos y parte, sin montos). Queda en la auditoría (`inventory_pen_consumptions`); los movimientos del cuadre, en los de cada animal.

#### Consumo por edad (factores)

Cuánto come un animal según su edad, comparado con un adulto (= 1). Es una tabla de escalones: cada fila vale desde `fromDay` días de vida (0 = el día que nace) hasta la fila siguiente; la última vale para siempre. Una sola tabla para ovinos y caprinos.

Viene cargada con la planilla de prorrateo de la cabaña (factor = % de la cría ÷ % de la madre) y después sube de a poco hasta 1 al año:

| Desde el día | Edad | Factor |
|---|---|---|
| 0 | Semana 1 | 0 |
| 7 | Semana 2 | 0,010 |
| 14 | Semana 3 | 0,031 |
| 21 | Semana 4 | 0,064 |
| 28 | Semana 5 | 0,111 |
| 35 | Semana 6 | 0,163 |
| 42 | Semana 7 | 0,220 |
| 49 | Semana 8 | 0,266 |
| 56 | Semana 9 | 0,316 |
| 63 | Semana 10 | 0,351 |
| 70 | Semana 11 | 0,389 |
| 77 | Semana 12 | 0,429 |
| 91 · 122 · 152 · 183 · 213 · 244 · 274 · 304 · 335 | 3 a 11 meses | 0,443 · 0,506 · 0,567 · 0,630 · 0,691 · 0,754 · 0,815 · 0,876 · 0,939 |
| 365 | 1 año | 1 |

- `GET /inventory/pen-consumptions/age-factors` → `[{ id, fromDay, factor, note }]`, por `fromDay`.
- `PUT /inventory/pen-consumptions/age-factors` `{ rows: [{ fromDay, factor, note? }] }` — reemplaza la tabla completa (hasta 60 filas; `fromDay` 0–3650; `factor` 0–5 con hasta 3 decimales). Tiene que empezar en el día 0 y no repetir días (`400`). Rehace el reparto de **todos** los consumos y devuelve `{ rows, consumptions }` (cuántos se rehicieron). Queda en la auditoría (`pen_cost_age_factors`).

#### Costo por animal

Lo que lleva gastado cada animal, en bolivianos: **compra + sanidad + alimento**.

- `GET /animals/:animalId/costs` →
  - `since` / `until` / `days`: desde que nació (nacidos en la cabaña) o entró, hasta su salida o hoy.
  - `purchase: { cost, applies }`: costo de compra (`applies` = entró de afuera; los nacidos en la cabaña no tienen).
  - `health: { cost, records, withoutCost, lines: [{ id, date, type, product, cost }] }`: suma del `cost` de sus registros sanitarios (el protocolo de crías lo carga al descontar del inventario; en los demás, el que se cargó). `withoutCost` = registros sin costo.
  - `feed: { cost, days, costPerDay, byMonth: [{ month, cost, days }], lines: [{ id, date, periodFrom, location, days, points, share, totalCost, cost }] }`: su parte de cada consumo por corral. El alimento **sigue al animal** aunque cambie de corral.
  - `total`, `costPerDay` (total ÷ `days`).
  - `sale: { saleId, number, soldOn, price, margin }` si se vendió y el usuario tiene `sales:read` (`margin` = precio − total; si no, `null`).
- `PUT /animals/:animalId/purchase-cost` `{ purchaseCost }` — carga o corrige lo que costó comprarlo (`null` lo quita; hasta 2 decimales). `400` para los nacidos en la cabaña y los externos. Exige `animals:set-price`. Queda en la auditoría del animal (`animals.purchase_cost`).

#### Elaboración (balanceado)

La cabaña mezcla insumos del stock (maíz, soya, núcleo vitamínico…) para hacer **balanceado** u otro producto. Sirve para cualquier mezcla: el producto elaborado es un artículo más del inventario (consumible: alimento, medicamento o insumo veterinario consumible), creado antes en Existencias.

- Cada insumo sale como `PRODUCTION` ("Salida a elaboración"), primero lo que vence antes y sin lotes vencidos, al costo de su compra.
- Lo obtenido entra como un **lote nuevo** del producto elaborado. Su costo es lo que costaron los insumos: `inputCost = Σ cantidad × costo del lote de cada insumo`, y `unitCost = inputCost / producedQuantity`. **No incluye mano de obra** ni otros gastos.
- Ese lote se consume, se da de baja o se usa por corral como cualquier compra, a su costo. En el historial aparece como `PRODUCED` ("Elaboración").

**Fórmulas** (`inventory_recipes`): cuánto de cada insumo lleva para una `baseQuantity` del producto (p. ej. 100 kg). Al elaborar, el front las escala a lo que se quiere producir y deja ajustar las cantidades.

- `GET /inventory/recipes?outputItemId=&status=ACTIVE|INACTIVE|ALL` (por defecto `ACTIVE`) → lista sin paginar, por nombre.
- `GET /inventory/recipes/:id`. Cada fórmula trae:
  - `{ id, name, output: { id, name, category, unit }, baseQuantity, notes, isActive, productions, lastProduction, createdAt, createdBy, updatedAt }`;
  - `lines: [{ itemId, name, category, unit, isActive, quantity, stock, averageCost, estimatedCost }]`;
  - `estimatedCost` y `estimatedUnitCost`: con el **costo promedio actual** del stock de cada insumo. `null` si a algún insumo no le queda stock con costo.
  - `inputQuantity`: suma de los insumos, si todos van en la unidad del producto; si no, `null`.
- `POST /inventory/recipes` `{ outputItemId, name, baseQuantity, notes?, lines: [{ itemId, quantity }] }` (`201`). `PATCH /inventory/recipes/:id` acepta los mismos campos más `isActive`; si viene `lines`, **reemplaza** los insumos.
  - `name` único (`400` "Ya existe una fórmula «…»").
  - El producto, consumible y activo (`400` "solo se elaboran productos que se consumen").
  - Los insumos: de 1 a 30, consumibles (`400` "Pala: Las herramientas no se usan como insumo de una elaboración"), uno por línea, y nunca el producto mismo (`400` "no puede ser insumo de sí mismo").
  - `baseQuantity` en la unidad del producto; cada `quantity`, en la unidad de su insumo.
- `DELETE /inventory/recipes/:id` (`204`) solo si **nunca se usó**; si se usó, `400`: se desactiva con `PATCH { isActive: false }`.

**Elaboraciones** (`inventory_productions`):

- `POST /inventory/productions` (`201`, devuelve el detalle). Cuerpo: `{ recipeId?, outputItemId, date, plannedQuantity?, producedQuantity, expiresOn?, batchNumber?, notes?, lines: [{ itemId, quantity }] }`.
  - `lines`: lo que **realmente** se usó.
  - `producedQuantity`: lo que se obtuvo (se pesa al terminar), en la unidad del producto.
  - `plannedQuantity`: lo que se quiso elaborar (referencia).
  - `recipeId` opcional: debe ser una fórmula activa del mismo producto. Sin fórmula se eligen los insumos a mano.
  - Todo o nada: si a un insumo le falta stock, `400` con su nombre adelante y no se descuenta nada.
  - Fecha no futura. `expiresOn` opcional (obligatorio si el producto es un medicamento), posterior a la fecha.
- `GET /inventory/productions` — [paginado](#paginación), del más reciente al más antiguo.
  - Filtros: `outputItemId`, `recipeId`, `inputItemId` (las que usaron ese insumo), `from`, `to`.
  - Trae `totals: { productions, producedQuantity, inputCost }` del filtro completo.
  - Cada una: `{ id, date, recipe: { id, name } | null, output, batch: { id, batchNumber, expiresOn, remaining, movements }, plannedQuantity, producedQuantity, inputCost, unitCost, inputs, inputNames, notes, createdAt, createdBy }`.
- `GET /inventory/productions/:id` agrega:
  - `lines: [{ itemId, name, category, unit, quantity, cost, batches: [{ batchId, batchNumber, expiresOn, quantity, unitCost }] }]`;
  - `shrinkage: { inputQuantity, percent } | null`: la **merma**, es decir cuánto menos se obtuvo que la suma de insumos. Es `null` si algún insumo va en otra unidad.
- `PATCH /inventory/productions/:id` `{ notes }`: solo las observaciones. Si un insumo o lo obtenido están mal, se anula y se registra de nuevo.
- `DELETE /inventory/productions/:id` anula la elaboración (`204`): los insumos vuelven a sus compras y se borra el lote elaborado.
  - `400` si ya hay movimientos con lo elaborado (consumos, bajas): primero hay que anularlos.
  - Una salida `PRODUCTION` no se anula suelta con `DELETE /inventory/movements/:id` (`400`), ni se registra a mano con `POST /inventory/items/:id/movements` (`400`).
  - El lote elaborado no se corrige ni se borra con `PATCH`/`DELETE /inventory/batches/:id` (`400`). Trae `productionId` en `batchList` y no cuenta como "última compra" (`lastPurchase`).
- En `GET /inventory/movements` las salidas y el lote elaborado traen `productionId`; `type=PRODUCED` filtra lo elaborado y `type=PRODUCTION` las salidas.

**Dosis de sanidad.** Una aplicación del [protocolo de recién nacidos](#protocolo-de-recién-nacidos) descuenta la dosis como un consumo (`CONSUMPTION`) que trae `healthRecordId`. No se anula con `DELETE /inventory/movements/:id` (`400`): se borra el registro sanitario y el stock vuelve solo.
- En `GET /inventory/costs` lo elaborado **no** cuenta como compra:
  - van aparte `produced` (lo elaborado, a su costo) y `usedInProduction` (insumos que salieron a elaboraciones), en `totals`, `byCategory` y `byMonth`;
  - en `byItem` van además `producedQuantity` y `usedInProductionQuantity`;
  - el consumo real se cuenta cuando se consume lo elaborado.
- Sin `inventory:read-costs` no se envían `inputCost`, `unitCost`, `cost`, `averageCost`, `estimatedCost` ni `estimatedUnitCost`.
- Queda en la auditoría (`inventory_recipes`, `inventory_recipe_lines`, `inventory_productions`).
**Unidades** (`unit`): `KG`, `G`, `L`, `ML`, `M` (metros), `UNIT` (unidades), `DOSE` (dosis), `TABLET` (comprimidos), `BAG` (bolsas), `BALE` (fardos), `HA` (hectáreas). En `UNIT`, `DOSE`, `TABLET`, `BAG` y `BALE` la cantidad debe ser **entera**; en las demás, hasta 3 decimales.

**Los alimentos se llevan siempre en kg** (`400` si se crea o cambia un alimento a otra unidad). Un alimento que ya tenía compras en otra unidad antes de este cambio la conserva.

**Medidas de compra** (`purchaseUnit`). Un artículo en kg (todos los alimentos) se puede comprar en otras medidas; la API lo convierte a kg (medidas bolivianas):

| `purchaseUnit` | Equivale a |
| --- | --- |
| `KG` | 1 kg |
| `G` | 0,001 kg |
| `QUINTAL` | 46 kg (100 libras) |
| `ARROBA` | 11,5 kg (25 libras) |
| `POUND` | 0,46 kg (libra) |
| `TON` | 1000 kg |
| `BAG` / `BALE` | `kgPerUnit` kg cada bolsa o fardo (obligatorio; la cantidad, entera) |

Los demás artículos se compran en su propia unidad (`400` con otra medida). Sin `purchaseUnit` se toma la unidad del artículo.

**Tipos de movimiento** (`type`):

| `type` | Significa | Permiso | Lote |
| --- | --- | --- | --- |
| `CONSUMPTION` | Uso o consumo (alimentar, aplicar). Opcional: `locationId` (corral, potrero) y `groupId` (lote de manejo) para repartir el costo. | `inventory:move` | Opcional |
| `ADJUSTMENT_IN` | Ajuste a favor: el conteo encontró más. Toma el costo del lote. | `inventory:adjust` | **Obligatorio** |
| `ADJUSTMENT_OUT` | Ajuste en contra: el conteo encontró menos. | `inventory:adjust` | Opcional |
| `LOSS` | Baja: pérdida, rotura, robo, desgaste. | `inventory:adjust` | Opcional |
| `EXPIRED` | Baja por vencimiento. Solo un lote ya vencido. | `inventory:adjust` | **Obligatorio** |

En el historial aparecen además `PURCHASE` (las compras), `PRODUCTION` (salida de un insumo a una elaboración) y `PRODUCED` (lo elaborado que entró). Estos dos se registran solo desde [Elaboración](#elaboración-balanceado). `reason` es obligatorio salvo en `CONSUMPTION` y `PRODUCTION`.

**Salidas sin lote: primero lo que vence antes (FEFO).** Si no se indica `batchId`, la API reparte la cantidad entre los lotes con saldo: primero el que vence antes, los que no vencen al final y, a igual vencimiento, el más antiguo. Solo toma lotes comprados hasta la fecha del movimiento y, en un consumo, **no toma lotes vencidos** (lo vencido se da de baja, no se usa). Una salida repartida entre varios lotes crea un movimiento por lote con el mismo `operationId`.

**Validaciones (`400`):**

- No sale más de lo que hay: `Stock insuficiente al 22/12/2026: hay 50 kg disponibles` (y "sin contar lotes vencidos" si los hay). En un lote elegido: `El lote L-7 tiene 4 kg: no alcanza`.
- Fechas: ni la compra ni el movimiento pueden ser futuros; un movimiento no puede ser anterior a la compra del lote. El vencimiento debe ser posterior a la compra.
- No se consume de un lote vencido (`El lote venció el 15/01/2027: no se puede usar, regístrelo como vencido`); no se registra como vencido un lote que todavía no venció.
- Un artículo **desactivado** no recibe compras (sí salidas, para usar lo que queda).
- Con compras registradas, el artículo **no cambia de rubro ni de unidad**, y **no se elimina** (se desactiva).
- Una compra **con movimientos no se elimina**; su cantidad no puede quedar por debajo de lo que ya salió; su fecha no puede pasar a ser posterior a sus movimientos; su vencimiento no puede quedar antes de un consumo ya registrado.
- La ubicación y el lote de manejo deben existir y son solo para consumos.

Dos salidas a la vez sobre el mismo artículo no pueden gastar el mismo saldo: la API bloquea sus lotes mientras registra.

### Costo y moneda

- El costo de todo está en **Bs**. Se registra el **monto total pagado** (`totalPrice`, en la moneda de la compra). La API calcula `totalCost` (el total en Bs), `unitPrice = totalPrice / quantity` y `unitCost = totalCost / quantity`, con 8 decimales para que el total no pierda centavos. `quantity` es lo que entró al stock (en kg, si se compró en quintales, bolsas, etc.).
- Una compra puede registrarse en dólares: `currency: "USD"` y `totalPrice` en dólares. La API usa el [tipo de cambio](#tipo-de-cambio-exchange-rates) **de la fecha de compra** (`400` si falta) y guarda `exchangeRate` y `totalCost = totalPrice × exchangeRate` (redondeado a centavos). Corregir otro dato de la compra conserva su tipo de cambio; cambiar la fecha o la moneda lo recalcula.
- **Valor del stock** (`stockValue`) = saldo de cada lote × su costo, redondeado a centavos por lote. **Costo promedio** (`averageCost`) = valor / stock.
- **Costo de una salida** (`totalCost`) = cantidad × costo de su lote. Si se corrige el costo de una compra, se corrigen también sus salidas. En el historial y el reporte, **una compra vale su total exacto** (`totalCost`).

### Comprobante de compra

Opcional: foto o PDF de la factura, nota o recibo (PDF, JPG, PNG o WEBP, hasta 10 MB; se reconoce por su contenido, no por el nombre).

1. `POST /inventory/purchase-proofs` (multipart, campo `file`) → `{ id, fileName, mimeType, sizeBytes }`.
2. Ese `id` va como `proofId` al registrar o corregir la compra. Cada comprobante sirve para una sola compra y solo lo usa quien lo subió (`400`). Al corregir, `proofId: null` lo quita y otro `id` lo reemplaza; el anterior se borra, igual que al eliminar la compra.
3. `GET /inventory/batches/:id/proof` devuelve el archivo (`404` si la compra no tiene).

Un comprobante subido que no se usa se borra al día siguiente.

### Datos del medicamento

Al crear o editar un medicamento (`category: "MEDICINE"`) se envía `medicine` con sus datos; la API los guarda en el producto del catálogo veterinario, en la misma operación que el artículo:

- **Producto nuevo:** sin `veterinaryProductId`, `medicine` crea el producto (`medicine.category` obligatorio). Su nombre es el del artículo.
- **Producto existente:** `veterinaryProductId` enlaza un producto del catálogo que todavía no tenga artículo (`400` si ya tiene uno o está inactivo); si además va `medicine`, lo actualiza.
- Al editar, el producto enlazado se actualiza con `medicine` y **toma el nombre del artículo**. `409` si ya hay otro producto con ese nombre (elíjalo como `veterinaryProductId`).
- Un medicamento nuevo necesita `medicine` o `veterinaryProductId` (`400`). Los creados antes de este cambio sin producto se pueden editar igual; al enviarles `medicine` se les crea.
- En otros rubros no se admite ni `medicine` ni `veterinaryProductId` (`400`); al pasar un medicamento a otro rubro se quita el enlace (el producto queda en el catálogo).

`medicine` acepta los campos del [producto veterinario](#productos-veterinarios) salvo `name` e `isActive`: `category`, `dosageForm`, `activeIngredient`, `concentration`, `manufacturer`, `presentation`, `doseUnit`, `defaultRoute`, `dosageInstructions`, `forSheep`, `forGoats`, `meatWithdrawalDays`, `milkWithdrawalDays`, `requiresPrescription`, `requiresRefrigeration`, `notes`. Solo cambian los enviados; los anulables aceptan `null`.

```json
{
  "category": "MEDICINE", "name": "Ivomec", "unit": "ML", "minStock": 500,
  "medicine": {
    "category": "INTERNAL_ANTIPARASITIC", "dosageForm": "INJECTABLE",
    "activeIngredient": "Ivermectina", "concentration": "1 %",
    "manufacturer": "Boehringer Ingelheim", "presentation": "Frasco 500 ml",
    "defaultRoute": "SUBCUTANEOUS", "doseUnit": "ML", "dosageInstructions": "1 ml cada 50 kg",
    "meatWithdrawalDays": 35, "milkWithdrawalDays": null,
    "requiresPrescription": false, "requiresRefrigeration": false
  }
}
```

Basta `inventory:manage`: el formulario del inventario escribe el catálogo sin pedir `veterinary-products:manage`.

### Artículo

```json
{
  "id": "uuid",
  "category": "MEDICINE",
  "supplyType": null,           // solo insumos veterinarios: EQUIPMENT | INSTRUMENT | ACCESSORY | CONSUMABLE
  "name": "Ivomec",
  "unit": "ML",
  "description": null,          // en herramientas y equipos: marca y modelo
  "purpose": null,              // herramientas y equipos: para qué se utiliza
  "veterinaryProduct": {        // o null; solo medicamentos
    "id": "uuid", "name": "Ivomec", "category": "INTERNAL_ANTIPARASITIC", "dosageForm": "INJECTABLE",
    "activeIngredient": "Ivermectina", "concentration": "1 %", "manufacturer": "Boehringer Ingelheim",
    "presentation": "Frasco 500 ml", "doseUnit": "ML", "defaultRoute": "SUBCUTANEOUS",
    "dosageInstructions": "1 ml cada 50 kg", "forSheep": true, "forGoats": true,
    "meatWithdrawalDays": 35, "milkWithdrawalDays": null,
    "requiresPrescription": false, "requiresRefrigeration": false, "isActive": true
  },
  "minStock": 500,              // o null
  "isActive": true,
  "stock": 450,
  "stockValue": 1125,           // con inventory:read-costs
  "averageCost": 2.5,           // con inventory:read-costs; null sin stock
  "nextExpiry": "2027-08-01",   // vencimiento más próximo con saldo, sin contar lo vencido
  "expiringBatches": 0,         // lotes con saldo que vencen en los próximos 30 días
  "expiredBatches": 0,          // lotes vencidos con saldo
  "expiredQuantity": 0,
  "lastPurchase": "2026-12-01",
  "batches": 2,                 // compras registradas
  "lowStock": true,             // stock en el mínimo o por debajo
  "conditions": null,           // herramientas y equipos: { "GOOD": 3, "NEEDS_REPAIR": 1 } (unidades con saldo)
  "responsibles": [],           // herramientas y equipos: responsables de las unidades con saldo
  "reviewIntervalMonths": null, // herramientas y equipos: revisar cada N meses
  "nextReview": null,           // próxima revisión de sus ingresos con saldo
  "overdueReviews": 0,          // ingresos con la revisión vencida
  "primaryPhoto": null,         // { id, thumbnailUrl }
  "photos": 0,
  "createdAt": "...", "updatedAt": "..."
}
```

`GET /inventory/items/:id` agrega `batchList`, las compras de la más reciente a la más antigua:

```json
{
  "id": "uuid", "itemId": "uuid",
  "receivedOn": "2026-12-01", "batchNumber": "L-B", "expiresOn": "2027-08-01",
  "quantity": 500,        // entró al stock, en la unidad del artículo
  "remaining": 450,       // saldo
  "purchaseQuantity": 500, "purchaseUnit": "ML", "kgPerUnit": null, // lo que se escribió al comprar
  "currency": "BOB", "exchangeRate": null,
  "totalPrice": 1250, "totalCost": 1250,                // total pagado (moneda de la compra) y en Bs
  "unitPrice": 2.5, "unitCost": 2.5, "value": 1125,
  "proof": { "fileName": "factura.pdf", "mimeType": "application/pdf", "sizeBytes": 48211 }, // o null
  "supplier": "Agrovet", "documentNumber": "F-1234", "notes": null,
  "condition": null,      // herramientas y equipos: NEW | GOOD | FAIR | NEEDS_REPAIR | IN_REPAIR | OUT_OF_SERVICE
  "responsible": null,    // herramientas y equipos: quién la tiene a cargo
  "movements": 1,         // si es > 0 la compra no se elimina
  "reviews": 0,           // revisiones registradas
  "salePayment": null,    // recibido como pago en especie: { paymentId, saleId, saleNumber, receiptNumber, customer }; no se corrige ni elimina
  "status": "OK",         // OK | EXPIRING (vence en 30 días) | EXPIRED (vencido con saldo) | EMPTY (sin saldo)
  "createdAt": "...", "createdBy": { "id": "uuid", "name": "Ana Pérez" }
}
```

### Endpoints

| Método | Permiso | Descripción |
| --- | --- | --- |
| `GET /inventory/summary` | `inventory:read` | Valor del stock (total y por rubro), cantidad de artículos y avisos: `lowStock` (artículos activos en el mínimo o debajo), `expiring` (lotes con saldo que vencen en `expiringDays` días, con `daysLeft`) , `expired` (lotes vencidos con saldo) y `reviewDue` (herramientas y equipos con la revisión vencida o próxima). |
| `GET /inventory/items` | `inventory:read` | Artículos [paginados](#paginación), por rubro y nombre. Filtros: `category`, `supplyType` (insumos veterinarios), `productCategory` (medicamentos de esa categoría: `INTERNAL_ANTIPARASITIC`, `VITAMIN_MINERAL`...), `condition` (herramientas y equipos con unidades en ese estado), `search` (nombre, descripción, uso, responsable, n.º de serie o principio activo), `status` (`ACTIVE` por defecto, `INACTIVE`, `ALL`), `alert` (`LOW_STOCK`, `EXPIRING`, `EXPIRED`, `REVIEW_DUE`). |
| `GET /inventory/items/:id` | `inventory:read` | Artículo con `batchList`, `photoList` y `reviewList`. |
| `POST /inventory/items` | `inventory:manage` | `{ category, supplyType?, name, unit, description?, purpose?, reviewIntervalMonths?, veterinaryProductId?, medicine?, minStock?, isActive? }`. `409` si ya hay otro con ese nombre en el rubro. `supplyType` obligatorio en insumos veterinarios; `medicine` o `veterinaryProductId` obligatorio en medicamentos (ver [Datos del medicamento](#datos-del-medicamento)). |
| `PATCH /inventory/items/:id` | `inventory:manage` | Lo modificado; `null` vacía. Desactivar: `{ "isActive": false }`. |
| `DELETE /inventory/items/:id` | `inventory:manage` | `204`. Solo sin compras. |
| `POST /inventory/items/:id/batches` | `inventory:purchase` + `inventory:read-costs` | Registra una compra: `{ receivedOn, purchaseQuantity, purchaseUnit?, kgPerUnit?, totalPrice, currency?, batchNumber?, expiresOn?, supplier?, documentNumber?, notes?, proofId?, condition?, responsible? }` (`condition` y `responsible`, solo [herramientas y equipos](#herramientas-y-equipos)). Ej.: 2 quintales por Bs 500 → `{ "purchaseQuantity": 2, "purchaseUnit": "QUINTAL", "totalPrice": 500 }` (entran 92 kg a Bs 5,43478261 el kg). |
| `PATCH /inventory/batches/:id` | `inventory:purchase` + `inventory:read-costs` | Corrige una compra (mismos campos; `proofId: null` quita el comprobante). |
| `PATCH /inventory/batches/:id/custody` | `inventory:adjust` | Estado y responsable de un ingreso de herramientas o equipos: `{ condition?, responsible? }`. |
| `GET /inventory/responsibles` | `inventory:read` | Responsables ya usados (sugerencias). |
| `POST /inventory/batches/:id/reviews` | `inventory:adjust` | Revisión de un ingreso: `{ reviewedOn, condition, responsible?, notes?, photoId? }`. Ver [Revisión periódica](#revisión-periódica). |
| `DELETE /inventory/reviews/:id` | `inventory:adjust` | Anula una revisión. |
| `GET /inventory/items/:id/photos` | `inventory:read` | Fotos del artículo. Ver [Fotos del artículo](#fotos-del-artículo). |
| `POST /inventory/items/:id/photos` | `inventory:manage` o `inventory:adjust` | Sube una foto (multipart: `file`, `description?`). |
| `PATCH /inventory/photos/:id` · `PUT /inventory/photos/:id/primary` · `DELETE /inventory/photos/:id` | `inventory:manage` o `inventory:adjust` | Descripción, foto principal, eliminar. |
| `DELETE /inventory/batches/:id` | `inventory:purchase` + `inventory:read-costs` | Elimina una compra sin movimientos (y su comprobante). |
| `POST /inventory/purchase-proofs` | `inventory:purchase` + `inventory:read-costs` | Sube un comprobante (multipart, `file`). Ver [Comprobante de compra](#comprobante-de-compra). |
| `GET /inventory/batches/:id/proof` | `inventory:read` + `inventory:read-costs` | Archivo del comprobante de la compra. |
| `POST /inventory/items/:id/movements` | `inventory:move` (consumo) o `inventory:adjust` (el resto) | `{ type, quantity, date, batchId?, reason?, notes?, locationId?, groupId? }`. |
| `DELETE /inventory/movements/:id` | Igual que al registrarlo | Anula el movimiento; si se repartió entre lotes, **toda la operación**. Un ajuste a favor del que ya se usó parte no se anula (`400`). |
| `GET /inventory/movements` | `inventory:read` | Historial [paginado](#paginación) de compras y movimientos, del más reciente al más antiguo. Filtros: `itemId`, `category`, `type` (incluye `PURCHASE`), `from`, `to`. |
| `GET /inventory/costs` | `inventory:read` + `inventory:read-costs` | Reporte de costos del período (`from` y `to` obligatorios, `category` opcional). |
| `GET /inventory/pen-consumptions` · `GET /inventory/pen-consumptions/:id` · `GET /inventory/pen-consumptions/headcount` · `GET /inventory/pen-consumptions/age-factors` | `inventory:read` | Consumos por corral, su detalle con el reparto, los animales del corral en una fecha y la tabla de consumo por edad. Ver [Consumo por corral](#consumo-por-corral). |
| `POST` · `PATCH` · `DELETE /inventory/pen-consumptions[/:id]` | `inventory:move` (+ `animals:move` para agregar o sacar animales del corral) | Registrar varios productos en un corral (cuadrando los animales), corregir las observaciones, anular. |
| `PUT /inventory/pen-consumptions/age-factors` | `inventory:manage` | Cambiar la tabla de consumo por edad (rehace todos los repartos). |
| `GET /animals/:animalId/costs` | `animals:read` + `inventory:read-costs` | [Costo del animal](#costo-por-animal): compra + sanidad + alimento. |
| `PUT /animals/:animalId/purchase-cost` | + `animals:set-price` | Costo de compra del animal. |
| `GET /inventory/recipes[/:id]` · `GET /inventory/productions[/:id]` | `inventory:read` | Fórmulas y elaboraciones. Ver [Elaboración](#elaboración-balanceado). |
| `POST` · `PATCH` · `DELETE /inventory/recipes[/:id]` | `inventory:manage` | Crear, editar, desactivar y borrar (sin uso) fórmulas. |
| `POST` · `PATCH` · `DELETE /inventory/productions[/:id]` | `inventory:produce` | Elaborar (descuenta insumos y da de alta lo obtenido), corregir observaciones, anular. |

Las compras, los movimientos y los cambios de compras y artículos devuelven el **artículo actualizado** (con `batchList`). El eliminar artículo responde `204`.

**Movimiento** (`GET /inventory/movements`):

```json
{
  "id": "uuid",
  "operationId": "uuid",     // null en las compras
  "type": "CONSUMPTION",     // o PURCHASE, ADJUSTMENT_IN, ...
  "direction": "OUT",        // IN: compras y ajustes a favor
  "date": "2026-12-22",
  "item": { "id": "uuid", "name": "Balanceado ovino", "category": "FEED", "unit": "KG" },
  "batch": { "id": "uuid", "batchNumber": null, "expiresOn": null },
  "quantity": 200,
  "unitCost": 3.48, "totalCost": 696,                       // con inventory:read-costs
  "reason": null, "notes": null,
  "location": { "id": "uuid", "name": "Corral 1" },          // o null
  "group": null,
  "supplier": null, "documentNumber": null,                  // solo compras
  "salePayment": null,                                       // compra recibida como pago en especie (como en el ingreso)
  "purchaseQuantity": null, "purchaseUnit": null, "kgPerUnit": null, // solo compras: lo que se escribió
  "currency": null, "unitPrice": null, "exchangeRate": null, // solo compras, con inventory:read-costs
  "totalPrice": null, "hasProof": false,                     // solo compras, con inventory:read-costs
  "createdAt": "...", "createdBy": { "id": "uuid", "name": "Ana Pérez" }
}
```

**Reporte de costos** (`GET /inventory/costs?from=2026-12-01&to=2026-12-31`). Todo en Bs. `purchases`: compras del período. `consumption`: costo de lo consumido. `losses`: ajustes en contra, bajas y vencidos. `adjustmentsIn`: ajustes a favor. `produced`: lo elaborado en la cabaña, a su costo. `usedInProduction`: insumos que salieron a elaboraciones. Estos dos no suman a compras ni a consumo.

```json
{
  "from": "2026-12-01", "to": "2026-12-31", "category": null,
  "totals": { "purchases": 6146, "consumption": 1621, "losses": 150, "adjustmentsIn": 0 },
  "byCategory": [{ "category": "FEED", "label": "alimentos", "purchases": 1096, "consumption": 896, "losses": 0, "adjustmentsIn": 0 }],
  "byMonth": [{ "month": "2026-12", "purchases": 6146, "consumption": 1621, "losses": 150, "adjustmentsIn": 0 }],
  "byItem": [{
    "itemId": "uuid", "name": "Balanceado ovino", "category": "FEED", "unit": "KG",
    "purchasedQuantity": 300, "consumedQuantity": 250, "lostQuantity": 0,
    "purchases": 1096, "consumption": 896, "losses": 0, "adjustmentsIn": 0
  }],
  "byLocation": [{ "id": "uuid", "name": "Corral 1", "consumption": 896 }],   // id null: "Sin ubicación"
  "byGroup": [{ "id": null, "name": "Sin lote de manejo", "consumption": 896 }]
}
```

`byItem` viene ordenado por costo (consumo + bajas) de mayor a menor; `byLocation` y `byGroup`, por consumo. `400` si `from` es posterior a `to`.

Los cambios quedan en la [actividad](#get-auditactivity) como `inventory_items`, `inventory_batches` e `inventory_movements`. En las compras, el precio, el costo y el tipo de cambio se ven como `[oculto]` sin `inventory:read-costs`.

## Indicadores

Tablero calculado con los datos ya registrados: no guarda nada ni pide datos nuevos. Siempre sobre los animales de la cabaña (no externos) y sin registros borrados. "Hoy" es la fecha en la zona horaria de la cabaña (`FARM_TIME_ZONE`).

### Clasificación por edad

Según la tabla de la cabaña, con meses calendario cumplidos (nacido el 15/01 cumple 1 mes el 15/02). Destete a los **3 meses**.

| Meses cumplidos | `stage` (etapa de campo) | `showCategory` (pista) | Subcategorías | `expectedDentition` |
| --- | --- | --- | --- | --- |
| 0 a 7 días | `NEWBORN` | — | — | `ERUPTING` |
| 8 días a 2 | `SUCKLING` | — | — | `MILK_TEETH` |
| 3 a 5 | `WEANED` | `PRE_SHOW` | 3–5 | `MILK_TEETH` |
| 6 a 10 | `REARING` | `FUTURE_JUNIOR` | 6–8 / 9–10 | `MILK_TEETH` |
| 11 a 12 | `REARING` | `FUTURE_SENIOR` | 11–12 | `MILK_TEETH` |
| 13 a 20 | `YOUNG_ADULT` | `JUNIOR` | 13–16 / 17–20 | `TWO_TEETH` |
| 21 a 28 | `EARLY_ADULT` | `YOUNG` | 21–24 / 25–28 | `FOUR_TEETH` |
| 29 a 36 | `ADULT` | `ADULT` | 29–32 / 33–36 | `SIX_TO_FULL_MOUTH` |
| 37 o más | `SENIOR` | `SENIOR` | 37+ | `FULL_MOUTH_WORN` |

La tabla de la cabaña dejaba sin etapa el tramo de 2 a 3 meses: se incluyó en `SUCKLING`, porque el destete es a los 3 meses. La API no valida los requisitos de pista (hembras `YOUNG` preñadas o paridas, `ADULT` con cría al pie): queda pendiente hasta conocer los requisitos de cada feria.

### Peso ajustado

Lleva el peso a una edad estándar para comparar animales pesados a edades distintas. Solo usa pesajes con balanza (`isEstimated: false`).

| Campo | Edad estándar | Pesajes que se usan |
| --- | --- | --- |
| `weaning` | 90 días (destete) | entre 60 y 120 días |
| `sixMonths` | 180 días | entre 135 y 225 días |
| `yearling` | 365 días | entre 305 y 425 días |

`method`: `EXACT` (pesado justo a esa edad), `INTERPOLATED` (entre el pesaje anterior y el posterior más cercanos) o `PROJECTED` (un solo pesaje en la ventana, proyectado con la ganancia media desde el peso al nacer; requiere el pesaje `BIRTH`). Sin pesajes en la ventana, `null`. No se corrige por tipo de parto ni por edad de la madre: el reporte de crecimiento los muestra por separado.

### Pico de crecimiento

`peak` es el tramo entre dos pesajes con la **mayor ganancia diaria**: cuánto y a qué edad creció más rápido el animal. Usa los pesajes con balanza y, si no hay pesaje en el día 0, el peso al nacer como primer punto.

- Un tramo de menos de **14 días** se extiende hasta el pesaje siguiente: entre pesajes muy cercanos, el error de la balanza pesa más que la ganancia real.
- La edad del pico es la **mitad del tramo** (`ageDays`), con sus meses cumplidos (`ageMonths`) y su etapa (`stage`).
- Ante un empate gana el tramo más temprano. `null` con menos de dos pesajes o si ningún tramo ganó peso.
- La precisión depende de la frecuencia de pesaje: con un pesaje cada 3 meses, el pico solo dice en qué trimestre creció más.

```jsonc
"peak": {
  "dailyGainG": 267,   // g/día en el tramo
  "fromAgeDays": 30,   // edad (días) del pesaje al inicio
  "toAgeDays": 60,     // edad (días) del pesaje al final
  "ageDays": 45,       // edad del pico (mitad del tramo)
  "ageMonths": 1,
  "stage": "SUCKLING"
}
```

### `GET /indicators/herd`

**Permisos:** `indicators:read` + `animals:read`. Composición de los animales vivos **hoy**.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `species` | `SHEEP` \| `GOAT` | Opcional |

```jsonc
{
  "date": "2026-12-17",
  "total": 312,
  "bySpecies": [ { "key": "SHEEP", "males": 80, "females": 190, "total": 270 }, { "key": "GOAT", ... } ],
  "byStage": [ { "key": "NEWBORN", "males": 0, "females": 1, "total": 1 }, ..., { "key": null, ... } ],  // null: sin fecha de nacimiento (solo si hay)
  "byShowCategory": [ { "key": "PRE_SHOW", ... }, ... ],   // solo animales desde el destete
  "byGeneticCategory": [ { "key": "PO", ... }, { "key": null, ... } ]  // solo los grupos con animales
}
```

Todas las etapas y categorías de pista aparecen en orden de edad, aunque tengan 0.

### `GET /indicators/inventory-flow`

**Permisos:** `indicators:read` + `animals:read`. Existencias, entradas y salidas de cada mes.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `species` | `SHEEP` \| `GOAT` | Opcional |
| `from`, `to` | `YYYY-MM` | Primer y último mes. Por defecto, los últimos 12 meses (incluye el actual). Máximo 60 meses. |

```jsonc
{
  "months": [
    {
      "month": "2026-01",
      "opening": 290,                     // existencias el día 1
      "entries": { "total": 12, "byOrigin": { "BORN_ON_FARM": 10, "PURCHASE": 2, "DONATION": 0, "GIFT": 0, "INITIAL_STOCK": 0 } },
      "exits": { "total": 5, "byStatus": { "SOLD": 3, "DEAD": 2 } },  // solo los motivos con salidas
      "closing": 297                      // = opening + entradas − salidas = opening del mes siguiente
    }
  ],
  "excludedWithoutExitDate": 32           // salidas históricas sin fecha: no se cuentan en ningún mes
}
```

La entrada es el nacimiento (nacidos en la cabaña) o la fecha de ingreso (si falta, la de nacimiento). Un animal sin ninguna de las dos cuenta como presente desde antes de cualquier período. El cierre del mes actual coincide con los vivos de [`/indicators/herd`](#get-indicatorsherd).

### `GET /indicators/growth`

**Permisos:** `indicators:read` + `animals:read`. Crecimiento de los animales **nacidos** en el período.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `species` **\*** | `SHEEP` \| `GOAT` | Obligatoria: ovinos y caprinos crecen distinto |
| `sex` | `MALE` \| `FEMALE` | Opcional |
| `bornFrom`, `bornTo` | `YYYY-MM-DD` | Por defecto, los nacidos en los últimos 2 años |

```jsonc
{
  "species": "SHEEP", "bornFrom": "2024-12-17", "bornTo": "2026-12-17",
  "summary": {                            // GrowthStats
    "animals": 120,
    "birthWeightKg":         { "n": 98, "mean": 3.9, "min": 2.1, "max": 5.6 },   // n: animales con dato
    "weaningWeightKg":       { "n": 71, "mean": 21.4, "min": 12, "max": 31.2 },
    "sixMonthsWeightKg":     { ... }, "yearlingWeightKg": { ... },
    "preWeaningDailyGainG":  { ... }, "postWeaningDailyGainG": { ... },
    "peakDailyGainG":        { "n": 80, "mean": 251.3, "min": 120, "max": 410 },  // g/día en el pico de cada animal
    "peakAgeDays":           { "n": 80, "mean": 52.4, "min": 15, "max": 160 }     // edad (días) del pico
  },
  "bySex":       [ { "sex": "MALE", ...GrowthStats }, ... ],
  "byBirthType": [ { "birthType": "SINGLE", ...GrowthStats }, ... ],   // SINGLE, TWIN, TRIPLE_OR_MORE, UNKNOWN
  "bySire":      [ { "sire": { "id": "...", "earTag": "611", "name": "VESUVIO" }, ...GrowthStats } ],  // de mayor a menor peso al destete; sire null: sin padre
  // Etapa en que los animales tuvieron su pico, en orden de edad (solo etapas con animales).
  "peakByStage": [
    { "stage": "SUCKLING", "animals": 58, "share": 72.5, "meanDailyGainG": 268 },  // share: % de los animales con pico
    { "stage": "WEANED", "animals": 19, "share": 23.8, "meanDailyGainG": 214 },
    ...
  ],
  "animals": [
    {
      "id": "...", "earTag": "CSR-216", "name": null, "sex": "MALE", "status": "ALIVE",
      "birthDate": "2026-01-01", "birthType": "TWIN",
      "sire": { "id": "...", "earTag": "611", "name": "VESUVIO" },
      "birthWeightKg": 4,
      "weaning": { "ageDays": 90, "weightKg": 20, "method": "INTERPOLATED" },
      "sixMonths": null, "yearling": null,
      "preWeaningDailyGainG": 178, "postWeaningDailyGainG": null,
      "peak": { "dailyGainG": 245, "fromAgeDays": 28, "toAgeDays": 59, "ageDays": 44, "ageMonths": 1, "stage": "SUCKLING" }  // null
    }
  ]
}
```

`birthType` sale de las crías del parto en que nació (vivas y muertas). `UNKNOWN`: sin parto registrado (compras, inventario inicial).

### `GET /indicators/mortality`

**Permisos:** `indicators:read` + `animals:read`.

| Query | Tipo | Descripción |
| --- | --- | --- |
| `species` | `SHEEP` \| `GOAT` | Opcional |
| `from`, `to` | `YYYY-MM-DD` | Por defecto, el último año hasta hoy |

```jsonc
{
  "from": "2025-12-17", "to": "2026-12-17",
  "deaths": {
    "total": 14,
    "byCause": [ { "cause": "NEONATAL_WEAKNESS", "total": 6 }, { "cause": null, "total": 3 } ],  // null: sin causa registrada
    "byStage": [ { "stage": "SUCKLING", "total": 8 }, ... ],   // etapa a la fecha de la muerte
    "bySex": { "key": "ALL", "males": 6, "females": 8, "total": 14 },
    "byMonth": [ { "month": "2025-12", "total": 1 }, ... ]      // todos los meses del período
  },
  "exposed": 340,          // animales que estuvieron en la cabaña en algún momento del período
  "mortalityRate": 4.1,    // % de muertes sobre expuestos; null sin expuestos
  "lost": 1,               // perdidos (LOST) en el período
  "preWeaning": {          // cohorte de nacidos en la cabaña dentro del período
    "born": 60, "diedBeforeWeaning": 7, "rate": 11.7,
    "stillSuckling": 9     // todavía no cumplen 3 meses: la tasa puede subir
  },
  "atBirth": { "births": 40, "offspring": 63, "stillborn": 3, "rate": 4.8 }  // partos del período
}
```

### `GET /indicators/health-costs`

**Permisos:** `indicators:read` + `health:read`. Costos del registro sanitario (Bs).

| Query | Tipo | Descripción |
| --- | --- | --- |
| `species` | `SHEEP` \| `GOAT` | Opcional. Con especie no se incluyen los eventos generales (limpieza de corral). |
| `from`, `to` | `YYYY-MM-DD` | Por defecto, el último año hasta hoy |

```jsonc
{
  "from": "2025-12-17", "to": "2026-12-17",
  "totalCost": 4820.5,
  "generalEventsCost": 300,      // parte de eventos sin animal
  "records": 950,
  "recordsWithoutCost": 410,     // sin costo cargado: el total puede estar subestimado
  "costPerAnimal": 13.29,        // (total − eventos generales) / animales expuestos en el período
  "byType": [ { "type": "VACCINATION", "records": 300, "cost": 2100 }, ... ],
  "byMonth": [ { "month": "2026-01", "cost": 410 }, ... ],   // solo meses con registros
  "topProducts": [ { "productId": "...", "name": "Ivomec", "records": 120, "cost": 960 } ]  // 10 de mayor costo
}
```

| Código (todos los indicadores) | Causa |
| --- | --- |
| `400` | Fecha o mes mal escrito, `from` posterior a `to`, o más de 60 meses en `inventory-flow`. |
| `403` | Falta alguno de los permisos. |

---

## Sistema

### `GET /`

**Público.** Comprobación de que el servidor responde. Devuelve el texto `Hello World!`.

---

## Modelos de respuesta

### UsuarioResumen

Se usa en listados y en la respuesta del login.

```jsonc
{
  "id": "a3b2...",
  "firstName": "Juan Carlos",
  "paternalLastName": "Pérez",
  "maternalLastName": "Gómez",                         // null
  "fullName": "Juan Carlos Pérez Gómez",
  "username": "jperez",
  "email": "juan.perez@example.com",                   // null en la cuenta admin
  "ciNumber": "1234567",                               // null en la cuenta admin
  "position": "Asistente contable",                    // null
  "area": { "id": "8d0e...", "name": "Contabilidad" }, // null
  "status": "ACTIVE",                                  // ACTIVE | INACTIVE
  "inactiveReason": null,                              // ver valores fijos
  "lastLoginAt": "2026-10-07T15:30:00.000Z",           // null si nunca ingresó
  "roles": [
    { "id": "c41a...", "name": "Contador", "isActive": true, "isSystem": false }
  ]
}
```

### UsuarioDetalle

UsuarioResumen más estos campos:

```jsonc
{
  "birthDate": "1990-05-21",
  "phone": "+591 71234567",
  "inactiveDate": null,                  // "YYYY-MM-DD" si está de baja
  "inactiveNotes": null,
  "mustChangePassword": false,
  "passwordChangedAt": "2026-10-07T15:31:00.000Z",
  "lockedUntil": null,                   // fecha si la cuenta está bloqueada
  "permissionOverrides": [
    {
      "effect": "GRANT",                 // GRANT | DENY
      "permission": { "id": "...", "code": "audit:read", "module": "Auditoría", "description": "..." }
    }
  ],
  "effectivePermissions": ["audit:read", "users:read", "users:update"],
  "createdAt": "2026-10-01T12:00:00.000Z",
  "createdBy": "<id del admin>",
  "updatedAt": "2026-10-07T15:31:00.000Z",
  "updatedBy": "<id del admin>"
}
```

### Rol

```jsonc
{
  "id": "c41a...",
  "name": "Contador",
  "description": "Registro de asientos contables",
  "area": { "id": "8d0e...", "name": "Contabilidad" }, // null
  "isActive": true,
  "isSystem": false,
  "permissions": [
    { "id": "...", "code": "users:read", "module": "Usuarios", "description": "..." }
  ],
  "createdAt": "...", "createdBy": "...",
  "updatedAt": "...", "updatedBy": "..."
}
```

### Área

```json
{
  "id": "8d0e...",
  "name": "Contabilidad",
  "description": "Contabilidad general",
  "isActive": true,
  "createdAt": "...", "createdBy": "...",
  "updatedAt": "...", "updatedBy": "..."
}
```

### Raza

```json
{
  "id": "b71c...",
  "species": "SHEEP",
  "name": "Merino",
  "isActive": true,
  "createdAt": "...", "createdBy": "...",
  "updatedAt": "...", "updatedBy": "..."
}
```

### Color

```json
{
  "id": "e02d...",
  "name": "Blanco",
  "isActive": true,
  "createdAt": "...", "createdBy": "...",
  "updatedAt": "...", "updatedBy": "..."
}
```

### AnimalResumen

Se usa en los listados.

```jsonc
{
  "id": "4c9a...",
  "isExternal": false,
  "earTag": "SR-0154",                                 // null en externos y en casos especiales sin arete
  "name": "Lucero",                                    // null
  "species": "SHEEP",                                  // SHEEP | GOAT
  "breed": { "id": "b71c...", "name": "Merino" },
  "sex": "FEMALE",                                     // MALE | FEMALE
  "color": { "id": "e02d...", "name": "Blanco" },      // null
  "geneticCategory": "G1",                             // null si aún no se clasificó
  "geneticCategoryConfirmed": true,                    // false: esperada (calculada al nacer), falta ABSID
  "absidRegistry": "ABSID-2025-0311",                  // null
  "identifierException": false,                        // true: caso especial (arete o ABSID repetido)
  "birthDate": "2025-08-14",                           // null si se desconoce
  "status": "ALIVE",                                   // ver valores fijos
  "dam":  { "id": "...", "earTag": "SR-0098", "name": "Estrella", "isExternal": false }, // null
  "sire": { "id": "...", "earTag": null, "name": "Donante 55120", "isExternal": true },  // null
  "primaryPhoto": {                                    // null si no tiene fotos
    "id": "5e1f...",
    "thumbnailUrl": "http://localhost:3900/santa-rosa/animals/...?X-Amz-Signature=...",
    "urlsExpireAt": "2026-10-24T12:45:00.000Z"
  },
  // Los 4 campos de precio, solo con animals:read-price o animals:set-price.
  "price": 800,                                        // null si no tiene
  "priceCurrency": "USD",                              // BOB | USD
  "priceBs": 7976,                                     // equivalente en Bs; null si está en USD y no hay tipo de cambio
  "priceRate": { "date": "2026-12-22", "rate": 9.97 }, // tipo de cambio usado; null si está en Bs
  // Ubicación y lote actuales (solo en GET /animals y en la ficha). null: sin ubicar.
  "placement": {
    "location": { "id": "...", "name": "Corral 3" },   // null: sin ubicación
    "group": { "id": "...", "name": "Destetados 2026" }, // null: sin lote
    "since": "2026-12-01"                              // desde cuándo está así
  }
}
```

`primaryPhoto.thumbnailUrl` es una miniatura para usar como avatar en listados y fichas. Ver [URL temporales](#url-temporales).

### AnimalDetalle

AnimalResumen más estos campos:

```jsonc
{
  "absidCertificateCode": "CERT-88412",   // null
  "certificateFile": {                    // null si no hay archivo adjunto
    "fileName": "certificado.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 245120,
    "uploadedAt": "2026-10-20T15:30:00.000Z"
  },
  "externalRegistry": null,
  "identifierExceptionReason": null,      // motivo, si es caso especial
  // Pesos: tomados del historial de pesajes (no se envían al crear o editar el animal).
  "birthWeightKg": 4.35,                  // pesaje BIRTH, null
  "weaningDate": "2025-11-20",            // pesaje WEANING, null
  "weaningWeightKg": 22.5,                // pesaje WEANING, null
  "lastWeighing": { "weighedAt": "2026-01-15", "weightKg": 35 },  // null
  "withdrawal": {                         // período de retiro vigente hoy; null si no hay
    "meat": { "endsOn": "2026-12-01", "productName": "Ivomec", "appliedAt": "2026-11-03" },  // null
    "milk": null
  },
  "entryOrigin": "BORN_ON_FARM",          // null solo en externos
  "entryDate": null,                      // "YYYY-MM-DD" si no nació en la cabaña
  "sourceFarm": null,
  "statusDate": null,                     // "YYYY-MM-DD" si no está ALIVE
  "statusReason": null,
  "deathCause": null,                     // solo en DEAD: ver Valores fijos
  "notes": null,
  // Edad: hoy si está en la cabaña; si salió, a la fecha de salida. null sin fecha
  // de nacimiento. Meses = meses calendario cumplidos. Ver "Clasificación por edad".
  "age": {
    "at": "2026-12-17",
    "ageDays": 350,
    "ageMonths": 11,
    "stage": "REARING",                   // etapa de manejo
    "showCategory": "FUTURE_SENIOR",      // categoría de pista; null antes del destete
    "showSubcategory": { "fromMonths": 11, "toMonths": 12 },  // toMonths null: sin límite
    "expectedDentition": "MILK_TEETH"
  },
  // Crecimiento (null sin fecha de nacimiento). Ver "Peso ajustado".
  "growth": {
    "birthWeightKg": 4,
    "weaning":   { "ageDays": 90,  "weightKg": 20, "method": "INTERPOLATED" },  // null
    "sixMonths": { "ageDays": 180, "weightKg": 33, "method": "PROJECTED" },     // null
    "yearling":  null,
    "preWeaningDailyGainG": 178,          // g/día del nacimiento al destete; null
    "postWeaningDailyGainG": 144,         // g/día del destete a los 180 días; null
    // Pico de crecimiento: tramo de mayor ganancia diaria. Ver "Pico de crecimiento". null
    "peak": { "dailyGainG": 245, "fromAgeDays": 28, "toAgeDays": 59, "ageDays": 44, "ageMonths": 1, "stage": "SUCKLING" }
  },
  // Aviso de nombre repetido (no impide guardar): otros animales de la especie con el
  // mismo nombre, como en GET /animals/name-check. [] si no se repite o no tiene nombre.
  "nameDuplicates": [ { "id": "...", "earTag": "161", "name": "SOL", "isExternal": false, "status": "ALIVE" } ],
  "createdAt": "...", "createdBy": "...",
  "updatedAt": "...", "updatedBy": "..."
}
```

### Foto

```jsonc
{
  "id": "5e1f...",
  "animalId": "4c9a...",
  "isPrimary": true,
  "description": "Al destete, vista lateral",      // null
  "takenAt": "2025-06-10",                         // null si no se conoce
  "takenAtSource": "EXIF",                         // USER | EXIF | null
  "uploadedAt": "2026-10-24T12:30:06.000Z",
  "uploadedBy": { "id": "8b74...", "username": "jperez", "fullName": "Juan Pérez Gómez" },
  "file": {
    "fileName": "IMG_2041.jpg",                    // nombre original
    "mimeType": "image/jpeg",                      // image/jpeg | image/png | image/webp
    "sizeBytes": 3482115,
    "width": 3024,                                 // px, ya corregidos según la orientación
    "height": 4032,
    "checksumSha256": "8a8c43a7..."                // huella del archivo original
  },
  "url": "http://localhost:3900/santa-rosa/animals/...?X-Amz-...",
  "downloadUrl": "http://localhost:3900/santa-rosa/animals/...?X-Amz-...",
  "thumbnailUrl": "http://localhost:3900/santa-rosa/animals/...?X-Amz-...",
  "urlsExpireAt": "2026-10-24T12:45:06.000Z",
  "updatedAt": "...",
  "updatedBy": "..."                               // último usuario que la modificó
}
```

### Pesaje

```jsonc
{
  "id": "...",
  "animalId": "...",
  "weighedAt": "2025-02-11",
  "weightKg": 18.7,
  "type": "WEANING",
  "bodyConditionScore": 3.5,        // null
  "isEstimated": false,
  "nextWeighingAt": "2025-05-11",   // null
  "notes": "Destete",               // null
  "warnings": [],                   // solo al crear o editar
  "ageDays": 230, "changeKg": 15.2, "dailyGainG": 185,  // solo en el historial
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "..."
}
```

### Producto veterinario

```jsonc
{
  "id": "...",
  "name": "Ivomec",
  "category": "INTERNAL_ANTIPARASITIC",
  "dosageForm": "INJECTABLE",              // null
  "activeIngredient": "Ivermectina",       // null
  "concentration": "1 %",                  // null
  "manufacturer": null,
  "presentation": "Frasco 500 ml",         // null
  "doseUnit": "ML",                        // null
  "defaultRoute": "SUBCUTANEOUS",          // null
  "dosageInstructions": "1 ml cada 50 kg", // null
  "forSheep": true,
  "forGoats": true,
  "meatWithdrawalDays": 28,
  "milkWithdrawalDays": null,
  "requiresPrescription": false,
  "requiresRefrigeration": false,
  "notes": null,
  "isActive": true,
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "..."
}
```

### Evento sanitario

```jsonc
{
  "id": "...",
  "animalId": "...",                       // null en eventos generales
  "category": "SANITARY",                  // SANITARY | MANAGEMENT | FACILITY
  "type": "INTERNAL_DEWORMING",
  "appliedAt": "2026-05-05",
  "isDateEstimated": false,
  "product": { "id": "...", "name": "Ivomec" },  // null
  "productBatch": null,
  "doseQuantity": 2, "doseUnit": "ML",     // null
  "route": "SUBCUTANEOUS",                 // null
  "targetCondition": null,
  "appliedBy": "Dr. Orlando",
  "location": null,
  "meatWithdrawalDays": 28,
  "meatWithdrawalEndsOn": "2026-06-02",    // desde esta fecha se puede faenar; null si no hay retiro
  "milkWithdrawalEndsOn": null,
  "nextDoseAt": null,
  "cost": null,
  "notes": null,
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "..."
}
```

---

### Monta

```jsonc
{
  "id": "...",
  "dam":  { "id": "...", "earTag": "0287", "name": null, "isExternal": false, "geneticCategory": "BASE" },
  "sire": { "id": "...", "earTag": "135", "name": "HERCULES", "isExternal": false, "geneticCategory": "PO" },
  "species": "SHEEP",
  "type": "DIRECTED",                    // DIRECTED | ARTIFICIAL_INSEMINATION
  "serviceDate": "2026-05-01",
  "exitDate": "2026-05-03",            // fecha de salida; null si no se registró
  "strawCode": null,                     // pajuela (inseminación)
  "expectedBirthDate": "2026-09-25",
  "status": "PREGNANT",                  // ver estados de la monta
  "expectedOffspringCategory": "G1",     // calculada al registrar la monta; null si no se calcula
  "expectedFetusCount": 2,               // del último diagnóstico, si la ecografía los contó
  "inbreedingCoefficient": 0,            // consanguinidad de la cría (0 a 1)
  "kinshipOverride": null,               // { reason, authorizedBy, authorizedAt } si se autorizó pese al parentesco
  "abortion": null,                      // { date, cause }
  "damDeath": null,                      // { date, cause, confirmedPregnancy, lostFetuses }
  "checks": [
    { "id": "...", "checkedAt": "2026-06-10", "method": "ULTRASOUND", "result": "PREGNANT",
      "fetusCount": 2, "notes": null, "createdAt": "...", "createdBy": "..." }
  ],
  "notes": null,
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "...",
  "registeredBy": { "id": "...", "username": "admin", "fullName": "Juan Pérez" }, // quién la registró (automático); null si no se conoce
  "warnings": []                         // solo al crear
}
```

### Parto

```jsonc
{
  "id": "...",
  "serviceId": "...",                    // null: parto sin monta o histórico
  "dam":  { "id": "...", "earTag": "0287", "name": null, "isExternal": false, "geneticCategory": "BASE" },
  "sire": { "id": "...", "earTag": "135", "name": "HERCULES", "isExternal": false, "geneticCategory": "PO" }, // null si no se conoce
  "species": "SHEEP",
  "birthDate": "2026-09-25",
  "assistance": "NORMAL",                // null
  "litterSize": 3,
  "litterType": "TRIPLETS",              // SINGLE | TWINS | TRIPLETS | QUADRUPLETS
  "bornAlive": 2,
  "bornDead": 1,
  "isHistorical": false,
  "offspring": [
    { "position": 1, "sex": "FEMALE", "bornAlive": true, "birthWeightKg": 3.9,
      "animal": { "id": "...", "earTag": "0412", "name": null,
                  "geneticCategory": "G1", "geneticCategoryConfirmed": false } }, // la categoría viene solo al registrar
    { "position": 3, "sex": null, "bornAlive": false, "birthWeightKg": 2.1, "animal": null }
  ],
  "notes": null,
  "createdAt": "...", "createdBy": "...", "updatedAt": "...", "updatedBy": "...",
  "warnings": []                         // solo al registrar
}
```

### Aviso de revisión

```jsonc
{
  "id": "...",
  "category": "PARENTAGE",             // PARENTAGE | MISSING_RECORD | DATES | IDENTIFIER | OTHER
  "message": "Madre dudosa de CSR-12 FOEMA. La planilla dice que es hija de 55 JADE…",
  "source": "Planilla de montas (Produccion.csv), cruzada el 11/11/2026", // null
  "status": "OPEN",                    // OPEN | RESOLVED
  "resolution": null,                  // qué se corrigió
  "resolvedAt": null,
  "resolvedBy": null,
  "targets": [
    { "entityType": "ANIMAL", "entityId": "...", "role": "Cría", "label": "CSR-12 FOEMA", "exists": true },
    { "entityType": "ANIMAL", "entityId": "...", "role": "Madre en el sistema", "label": "0385 VALENTE", "exists": true },
    { "entityType": "BIRTH", "entityId": "...", "role": "Parto",
      "label": "Parto de 0385 VALENTE del 13/09/2025", "exists": false } // false: el registro se eliminó
  ],
  "createdAt": "...", "createdBy": null, "updatedAt": "...", "updatedBy": null
}
```

`label` es un texto listo para mostrar: arete y nombre del animal (con "(externo)" si corresponde), "Parto de … del …" o "Monta de … × … del …".

## Valores fijos

| Valor | Campo | Significado |
| --- | --- | --- |
| `ACTIVE` / `INACTIVE` | `status` | Usuario activo o dado de baja |
| `RESIGNATION` | `inactiveReason` | Renuncia |
| `DISMISSAL` | `inactiveReason` | Despido |
| `MEDICAL_LEAVE` | `inactiveReason` | Baja médica |
| `SUSPENSION` | `inactiveReason` | Suspensión |
| `OTHER` | `inactiveReason` | Otro motivo (detallar en observaciones) |
| `GRANT` / `DENY` | `permissionOverrides.effect` | Permiso otorgado o quitado individualmente |
| `INVALID_CREDENTIALS` | `failureReason` | Usuario o contraseña incorrectos |
| `ACCOUNT_LOCKED` | `failureReason` | Cuenta bloqueada por intentos fallidos |
| `USER_INACTIVE` | `failureReason` | Usuario dado de baja |
| `SHEEP` / `GOAT` | `species` | Ovino / Caprino |
| `MALE` / `FEMALE` | `sex` | Macho / Hembra |
| `ALIVE` | `status` (animal) | Vivo, en la cabaña (inventario actual) |
| `DEAD` | `status` (animal) | Muerto |
| `SOLD` | `status` (animal) | Vendido |
| `SLAUGHTERED` | `status` (animal) | Faenado |
| `GIFTED` | `status` (animal) | Regalado |
| `EXCHANGED` | `status` (animal) | Intercambiado por otro animal |
| `LOST` | `status` (animal) | Perdido o extraviado |
| `DISEASE` / `PARASITISM` / `BIRTH_COMPLICATION` / `NEONATAL_WEAKNESS` / `PREDATOR` / `ACCIDENT` / `POISONING` / `OLD_AGE` / `UNKNOWN` / `OTHER` | `deathCause` | Enfermedad / Parasitosis / Complicación del parto / Debilidad del recién nacido / Predador / Accidente / Intoxicación / Vejez / Desconocida / Otra |
| `PERSON` / `FARM` | `type` (cliente) | Persona / Cabaña o empresa |
| `CI` / `NIT` / `OTHER` | `documentType` | Cédula de identidad / NIT / Otro |
| `PERCENT` / `FIXED` | `commissionType`, `commission.type` | Porcentaje del total / Monto fijo por venta |
| `DIRECT` / `FAIR` / `AUCTION` | `channel` | Venta directa / Feria / Remate |
| `CONFIRMED` / `CANCELLED` | `status` (venta) | Vigente / Anulada |
| `PENDING` / `PARTIAL` / `PAID` | `collectionStatus` | Sin pagos / Pago parcial / Pagada |
| `BOB` / `USD` | `currency` (oferta, venta, pago) | Bolivianos (Bs) / Dólares (USD) |
| `CASH` / `TRANSFER` / `QR` / `CHECK` / `OTHER` / `IN_KIND` | `method` (pago) | Efectivo / Transferencia bancaria / Pago por QR / Cheque / Otro / En especie |
| `ACTIVE` / `FULFILLED` / `CANCELLED` / `EXPIRED` | `status` (reserva) | Activa / Terminó en venta / Cancelada / Vencida |
| `WITHDRAWN` / `SOLD` / `EXITED` | `closeReason` (oferta) | Retirada / Vendido / El animal salió por otro motivo |
| `BORN_ON_FARM` | `entryOrigin` | Nacido en la cabaña |
| `PURCHASE` | `entryOrigin` | Comprado a otra cabaña |
| `DONATION` | `entryOrigin` | Recibido en donación |
| `GIFT` | `entryOrigin` | Recibido como regalo |
| `INITIAL_STOCK` | `entryOrigin` | Inventario inicial: ya estaba en la cabaña al empezar a usar el sistema; no se sabe si nació en ella |
| `COMMERCIAL` | `geneticCategory` | Comercial / General |
| `BASE` | `geneticCategory` | Base |
| `G1` … `G4` | `geneticCategory` | Grado 1 a Grado 4 |
| `PO` | `geneticCategory` | Puro de origen |
| `BIRTH` | `type` (pesaje) | Nacimiento (uno por animal) |
| `WEANING` | `type` (pesaje) | Destete (uno por animal) |
| `ROUTINE` | `type` (pesaje) | Control periódico |
| `SELECTION` | `type` (pesaje) | Selección |
| `ENTRY` | `type` (pesaje) | Ingreso por compra |
| `SALE` | `type` (pesaje) | Venta |
| `OTHER` | `type` (pesaje) | Otro |
| `SANITARY` / `MANAGEMENT` / `FACILITY` | `category` (evento sanitario) | Sanitario / Manejo / Instalaciones |
| `VACCINATION` | `type` (evento sanitario) | Vacunación |
| `INTERNAL_DEWORMING` | `type` (evento sanitario) | Desparasitación interna |
| `EXTERNAL_DEWORMING` | `type` (evento sanitario) | Baño / desparasitación externa |
| `VITAMINS` | `type` (evento sanitario) | Vitaminas |
| `MINERALS` | `type` (evento sanitario) | Minerales |
| `VITAMINS_MINERALS` | `type` (evento sanitario, solo registros antiguos) | Vitaminas y minerales |
| `TREATMENT` | `type` (evento sanitario) | Tratamiento |
| `DIAGNOSIS` | `type` (evento sanitario) | Diagnóstico o examen |
| `SHEARING` | `type` (evento sanitario) | Esquila |
| `HOOF_TRIMMING` | `type` (evento sanitario) | Recorte de pezuñas |
| `OTHER_PROCEDURE` | `type` (evento sanitario) | Otro procedimiento |
| `CORRAL_CLEANING` | `type` (evento sanitario) | Limpieza de corral (sin animal) |
| `VACCINE` | `category` (producto) | Vacuna |
| `INTERNAL_ANTIPARASITIC` | `category` (producto) | Antiparasitario interno |
| `EXTERNAL_ANTIPARASITIC` | `category` (producto) | Antiparasitario externo |
| `ANTIBIOTIC` | `category` (producto) | Antibiótico |
| `ANTI_INFLAMMATORY` | `category` (producto) | Antiinflamatorio |
| `VITAMIN_MINERAL` | `category` (producto) | Vitaminas y minerales |
| `DISINFECTANT` | `category` (producto) | Desinfectante |
| `OTHER` | `category` (producto) | Otro |
| `ML` / `G` / `MG` / `TABLET` / `DOSE` | `doseUnit` | ml / g / mg / comprimido / dosis |
| `ORAL` | `route`, `defaultRoute` | Oral |
| `SUBCUTANEOUS` | `route`, `defaultRoute` | Subcutánea |
| `INTRAMUSCULAR` | `route`, `defaultRoute` | Intramuscular |
| `INTRAVENOUS` | `route`, `defaultRoute` | Intravenosa |
| `TOPICAL` | `route`, `defaultRoute` | Tópica |
| `INTRANASAL` | `route`, `defaultRoute` | Intranasal |
| `POUR_ON` | `route`, `defaultRoute` | Pour-on (sobre el lomo) |
| `IMMERSION` | `route`, `defaultRoute` | Inmersión (baño) |
| `DIRECTED` | `type` (monta) | Monta dirigida (macho propio o externo) |
| `ARTIFICIAL_INSEMINATION` | `type` (monta) | Inseminación artificial (reproductor externo) |
| `PENDING` / `PREGNANT` / `EMPTY` / `BIRTHED` / `ABORTED` / `DAM_DIED` | `status` (monta) | Sin diagnóstico / Preñada / Vacía / Parió / Abortó / Madre muerta |
| `ULTRASOUND` / `OBSERVATION` | `method` (diagnóstico) | Ecografía / Observación |
| `PREGNANT` / `EMPTY` | `result` (diagnóstico) | Preñada / Vacía |
| `NORMAL` / `ASSISTED` / `CESAREAN` | `assistance` (parto) | Normal / Asistido / Cesárea |
| `SINGLE` / `TWINS` / `TRIPLETS` / `QUADRUPLETS` | `litterType` (parto) | Simple / Gemelos / Trillizos / Cuatrillizos |
| `EXPECTED_AT_BIRTH` / `CONFIRMED` / `MANUAL` | `kind` (historial de categoría) | Esperada al nacer / Confirmada por ABSID / Editada a mano |
| `PARENTAGE` / `MISSING_RECORD` / `DATES` / `IDENTIFIER` / `OTHER` | `category` (aviso de revisión) | Madre o padre / Falta un registro / Fechas / Identificación / Otro |
| `OPEN` / `RESOLVED` | `status` (aviso de revisión) | Pendiente / Corregido |
| `ANIMAL` / `BIRTH` / `BREEDING_SERVICE` | `entityType` (aviso de revisión) | Animal / Parto / Monta |
| `NEWBORN` / `SUCKLING` / `WEANED` / `REARING` / `YOUNG_ADULT` / `EARLY_ADULT` / `ADULT` / `SENIOR` | `stage` (edad) | Recién nacido / Lactante / Destetado / Recría (borrego, chivato) / Joven adulto / Adulto joven / Adulto pleno / Adulto sénior |
| `PRE_SHOW` / `FUTURE_JUNIOR` / `FUTURE_SENIOR` / `JUNIOR` / `YOUNG` / `ADULT` / `SENIOR` | `showCategory` (pista) | Pre-pista / Futuro menor / Futuro mayor / Borrego (joven menor) / Ovino o caprino joven / Adulto / Adulto mayor (sénior) |
| `ERUPTING` / `MILK_TEETH` / `TWO_TEETH` / `FOUR_TEETH` / `SIX_TO_FULL_MOUTH` / `FULL_MOUTH_WORN` | `expectedDentition` | Sin dientes o brotando / Dientes de leche / 2 dientes / 4 dientes / 6 dientes a boca llena / Boca llena o rasamiento |
| `EXACT` / `INTERPOLATED` / `PROJECTED` | `method` (peso ajustado) | Pesado a esa edad / Interpolado entre dos pesajes / Proyectado desde el peso al nacer |
| `SINGLE` / `TWIN` / `TRIPLE_OR_MORE` / `UNKNOWN` | `birthType` (indicadores) | Parto simple / Mellizos / Trillizos o más / Sin parto registrado |
| `CORRAL` / `PADDOCK` / `SHED` / `OTHER` | `type` (ubicación) | Corral / Potrero / Galpón / Otro |
| `GENERAL` / `BREEDING` / `MATERNITY` / `REARING` / `FATTENING` / `SALE` / `QUARANTINE` / `INFIRMARY` | `purpose` (ubicación y lote) | General / Servicio (monta) / Parición / Recría / Engorde / Venta / Cuarentena / Enfermería |
| `OPEN` / `CLOSED` | `status` (lote) | Abierto (en uso) / Cerrado |
