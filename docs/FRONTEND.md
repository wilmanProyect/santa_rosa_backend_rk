# Guía de integración para el frontend

Cómo implementar en el frontend cada módulo del backend de Santa Rosa: pantallas, endpoints, tipos, validaciones y flujos.

El contrato completo de cada endpoint (todos los campos, todos los códigos de error) está en [API.md](API.md); esta guía no lo repite entero, se enfoca en **qué construir y cómo**. Swagger, con todos los endpoints para probarlos, está en `http://localhost:3000/docs`.

## Índice

1. [Puesta en marcha](#1-puesta-en-marcha)
2. [Cliente HTTP: tokens, refresh y errores](#2-cliente-http-tokens-refresh-y-errores)
3. [Permisos en la interfaz](#3-permisos-en-la-interfaz)
4. [Tipos TypeScript](#4-tipos-typescript)
5. [Etiquetas de los valores fijos](#5-etiquetas-de-los-valores-fijos)
6. [Módulo: Autenticación y perfil](#6-módulo-autenticación-y-perfil)
7. [Módulo: Usuarios](#7-módulo-usuarios)
8. [Módulo: Roles y permisos](#8-módulo-roles-y-permisos)
9. [Módulo: Áreas](#9-módulo-áreas)
10. [Módulo: Auditoría de accesos y actividad](#10-módulo-auditoría-de-accesos-y-actividad)
11. [Módulo: Catálogos de razas y colores](#11-módulo-catálogos-de-razas-y-colores)
12. [Módulo: Animales](#12-módulo-animales)
13. [Módulo: Fotos de animales](#13-módulo-fotos-de-animales)
14. [Módulo: Control de peso](#14-módulo-control-de-peso)
15. [Módulo: Registro sanitario y productos veterinarios](#15-módulo-registro-sanitario-y-productos-veterinarios)
16. [Recordatorios en el inicio](#16-recordatorios-en-el-inicio)
17. [Módulo: Reproducción](#17-módulo-reproducción)
18. [Módulo: Datos por revisar](#18-módulo-datos-por-revisar)
19. [Módulo: Copias de seguridad](#19-módulo-copias-de-seguridad)
20. [Módulo: Notificaciones y controles](#20-módulo-notificaciones-y-controles)
21. [Módulo: Indicadores](#21-módulo-indicadores)
22. [Módulo: Ubicaciones y lotes](#22-módulo-ubicaciones-y-lotes)
23. [Módulo: Comercialización](#23-módulo-comercialización)
24. [Módulo: Inventario](#24-módulo-inventario)
25. [Orden sugerido de implementación](#25-orden-sugerido-de-implementación)

---

## 1. Puesta en marcha

| | |
| --- | --- |
| API local | `http://localhost:3000` |
| Swagger | `http://localhost:3000/docs` |
| Origen permitido por CORS | `http://localhost:5173` (cámbielo en `CORS_ORIGINS` del backend si usa otro puerto) |
| Usuario inicial | `admin` / `Admin123` (pide cambiar la contraseña en el primer ingreso) |
| Fotos y archivos | Se leen directo de Garage en `http://localhost:3900` con URL firmadas (ver [sección 13](#13-módulo-fotos-de-animales)) |

Defina la URL de la API como variable de entorno, nunca fija en el código:

```bash
# .env del frontend (Vite)
VITE_API_URL=http://localhost:3000
```

### Convenciones de la API

- **JSON** en todo, salvo la subida de archivos (`multipart/form-data`).
- **IDs:** UUID. Un ID mal formado en la URL devuelve `400`.
- **Fechas sin hora** (nacimiento, fecha de foto, fecha de baja): `"YYYY-MM-DD"`. Manéjelas como texto; no las convierta a `Date`, porque la zona horaria puede correrlas un día.
- **Fechas con hora** (`createdAt`, `uploadedAt`, `lastLoginAt`): ISO 8601 en UTC. Muéstrelas en la hora local del usuario.
- **Campos desconocidos se rechazan** con `400`. Envíe solo los campos del formulario; no reenvíe el objeto completo que devolvió el `GET` (con `id`, `createdAt`, etc.).
- **PATCH** cambia solo los campos enviados. En los campos *anulables*, enviar `null` vacía el valor; omitir el campo lo deja como estaba.
- **Paginación:** `?page=1&limit=20` (máx. 100). Respuesta: `{ items, total, page, limit }`.
- **Booleanos en query:** `?isActive=true` o `?isActive=false` (texto).

---

## 2. Cliente HTTP: tokens, refresh y errores

### Tokens

| Token | Duración | Uso |
| --- | --- | --- |
| `accessToken` | 15 min | Header `Authorization: Bearer <accessToken>` en cada petición. |
| `refreshToken` | 7 días | Solo para `POST /auth/refresh`. **Rota:** cada refresh devuelve uno nuevo y el anterior deja de servir. |

Reglas que el cliente debe cumplir:

1. **Reemplace ambos tokens** cada vez que llegan (login, refresh, cambio de contraseña).
2. **Un solo refresh a la vez.** Si varias peticiones reciben `401` juntas, solo una debe llamar a `/auth/refresh`; las demás esperan su resultado. Reusar un refresh token ya rotado **cierra todas las sesiones del usuario** por seguridad.
3. Si el refresh responde `401`, la sesión terminó: limpie los tokens y mande al login.
4. No reintente con refresh las peticiones a `/auth/login`, `/auth/refresh` ni `/auth/me/password`.

### Ejemplo de cliente (fetch, sin dependencias)

```ts
// api/client.ts
const API_URL = import.meta.env.VITE_API_URL;

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

let tokens: Tokens | null = loadTokens();
let refreshing: Promise<Tokens | null> | null = null;
let onSessionExpired: () => void = () => {};

export function setTokens(next: Tokens | null) {
  tokens = next;
  if (next) localStorage.setItem('tokens', JSON.stringify(next));
  else localStorage.removeItem('tokens');
}
export function setOnSessionExpired(handler: () => void) {
  onSessionExpired = handler;
}
function loadTokens(): Tokens | null {
  try {
    return JSON.parse(localStorage.getItem('tokens') ?? 'null');
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: ApiErrorBody,
  ) {
    super(Array.isArray(body.message) ? body.message.join('\n') : body.message);
  }
  /** Código de negocio (DUPLICATE_IDENTIFIER, DUPLICATE_PHOTO, ...), si lo hay. */
  get code(): string | undefined {
    return this.body.code;
  }
}

export interface ApiErrorBody {
  statusCode: number;
  message: string | string[]; // lista en errores de validación
  error?: string;
  code?: string;
  [extra: string]: unknown; // fields, conflicts, photoId...
}

const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/me/password'];

export async function api<T>(
  path: string,
  options: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const response = await send(path, options);

  if (response.status === 401 && tokens && !NO_REFRESH.includes(path)) {
    const renewed = await refreshOnce();
    if (!renewed) {
      onSessionExpired();
      throw await toError(response);
    }
    return parse<T>(await send(path, options));
  }
  return parse<T>(response);
}

function send(path: string, { json, headers, ...init }: RequestInit & { json?: unknown }) {
  const h = new Headers(headers);
  if (tokens) h.set('Authorization', `Bearer ${tokens.accessToken}`);
  if (json !== undefined) h.set('Content-Type', 'application/json');
  return fetch(API_URL + path, {
    ...init,
    headers: h,
    body: json !== undefined ? JSON.stringify(json) : init.body,
  });
}

function refreshOnce(): Promise<Tokens | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: tokens!.refreshToken }),
      });
      if (!res.ok) {
        setTokens(null);
        return null;
      }
      const data = await res.json();
      setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
      return tokens;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function parse<T>(response: Response): Promise<T> {
  if (!response.ok) throw await toError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function toError(response: Response): Promise<ApiError> {
  let data: ApiErrorBody;
  try {
    data = await response.json();
  } catch {
    data = { statusCode: response.status, message: response.statusText };
  }
  return new ApiError(response.status, data);
}
```

Uso:

```ts
const animal = await api<AnimalDetail>(`/animals/${id}`);
await api(`/animals/${id}`, { method: 'PATCH', json: { name: 'Lucero' } });
```

### Errores

```json
{ "statusCode": 409, "message": "Ya existe un rol con el nombre \"Contador\"", "error": "Conflict" }
```

En errores de validación, `message` es una **lista** (un texto por campo). Los mensajes de reglas de negocio vienen en español y se pueden mostrar tal cual.

| Código | Qué hacer en la interfaz |
| --- | --- |
| `400` | Mostrar el mensaje junto al formulario. |
| `401` | El cliente intenta el refresh; si falla, mandar al login. En `/auth/login` significa credenciales incorrectas, cuenta bloqueada o usuario inactivo: mostrar el mensaje. |
| `403` | Falta un permiso (el mensaje dice cuál) **o** el usuario debe cambiar su contraseña. Ver [6.2](#62-cambio-de-contraseña-obligatorio). |
| `404` | El recurso no existe o fue eliminado. También cuando un área, raza o color elegido está inactivo. |
| `409` | Duplicado o conflicto. Algunos traen `code` para un flujo especial (ver tabla abajo). |
| `413` | Archivo demasiado grande. Valide el tamaño antes de subir. |

Códigos de negocio (`body.code`) que el frontend debe reconocer:

| `code` | Dónde | Flujo |
| --- | --- | --- |
| `DUPLICATE_IDENTIFIER` | Alta / edición de animal | Ofrecer el botón "Registrar como caso especial" ([12.4](#124-caso-especial-arete-o-absid-repetido)). |
| `DUPLICATE_EAR_TAG_AND_ABSID` | Alta / edición de animal | Error definitivo: **no** ofrecer el caso especial. |
| `DUPLICATE_PHOTO` | Subida de foto | Avisar que ya está; `body.photoId` es la foto existente ([13.3](#133-subir-fotos)). |
| `DUPLICATE_WEIGHING_TYPE` | Pesaje | El animal ya tiene peso al nacer o al destete: abrir ese pesaje para corregirlo. |
| `WITHDRAWAL_PERIOD` | Faena | En período de retiro: mostrar desde cuándo se puede faenar y, con permiso, ofrecer autorizar ([12.5](#125-registrar-salida-cambio-de-estado)). |

### Efecto inmediato

Cada petición se valida contra la base de datos. Si a un usuario lo dan de baja, le restablecen la contraseña o le cierran la sesión, su **siguiente petición** responde `401`. Si le cambian roles o permisos, rigen en la siguiente petición. El frontend no necesita hacer nada especial: el manejo de `401` y `403` ya lo cubre.

---

## 3. Permisos en la interfaz

El backend siempre valida los permisos; el frontend los usa para **ocultar o deshabilitar** lo que el usuario no puede hacer.

- Al iniciar sesión: `user.permissions` en la respuesta del login.
- Al recargar la aplicación: `GET /auth/me` → `effectivePermissions`. Llámelo al arrancar si hay tokens guardados.

Ya vienen calculados (roles activos + permisos otorgados − permisos denegados): úselos tal cual, no los recalcule.

```ts
// auth/permissions.ts
export const PERMISSIONS = {
  USERS_READ: 'users:read',
  USERS_CREATE: 'users:create',
  USERS_UPDATE: 'users:update',
  USERS_CHANGE_STATUS: 'users:change-status',
  USERS_ASSIGN_ROLES: 'users:assign-roles',
  USERS_ASSIGN_PERMISSIONS: 'users:assign-permissions',
  USERS_RESET_PASSWORD: 'users:reset-password',
  USERS_DELETE: 'users:delete',
  ROLES_READ: 'roles:read',
  ROLES_CREATE: 'roles:create',
  ROLES_UPDATE: 'roles:update',
  ROLES_DELETE: 'roles:delete',
  AREAS_READ: 'areas:read',
  AREAS_CREATE: 'areas:create',
  AREAS_UPDATE: 'areas:update',
  AREAS_DELETE: 'areas:delete',
  ANIMALS_READ: 'animals:read',
  ANIMALS_CREATE: 'animals:create',
  ANIMALS_UPDATE: 'animals:update',
  ANIMALS_CHANGE_STATUS: 'animals:change-status',
  ANIMALS_DELETE: 'animals:delete',
  ANIMAL_CATALOGS_MANAGE: 'animal-catalogs:manage',
  ANIMAL_PHOTOS_UPLOAD: 'animal-photos:upload',
  ANIMAL_PHOTOS_DELETE: 'animal-photos:delete',
  ANIMALS_ISSUE_CERTIFICATE: 'animals:issue-certificate',
  ANIMALS_CONFIRM_GENETIC_CATEGORY: 'animals:confirm-genetic-category',
  ANIMALS_READ_PRICE: 'animals:read-price',
  ANIMALS_SET_PRICE: 'animals:set-price',
  WEIGHINGS_WRITE: 'weighings:write',
  HEALTH_READ: 'health:read',
  HEALTH_WRITE: 'health:write',
  HEALTH_OVERRIDE_WITHDRAWAL: 'health:override-withdrawal',
  VETERINARY_PRODUCTS_MANAGE: 'veterinary-products:manage',
  REPRODUCTION_READ: 'reproduction:read',
  REPRODUCTION_WRITE: 'reproduction:write',
  REPRODUCTION_OVERRIDE_KINSHIP: 'reproduction:override-kinship',
  REVIEWS_READ: 'reviews:read',
  REVIEWS_CREATE: 'reviews:create',
  REVIEWS_RESOLVE: 'reviews:resolve',
  AUDIT_READ: 'audit:read',
  CUSTOMERS_MANAGE: 'customers:manage',
  SALES_READ: 'sales:read',
  SALES_CREATE: 'sales:create',
  SALES_CANCEL: 'sales:cancel',
  SALES_COLLECT: 'sales:collect',
  SALES_COMMISSIONS: 'sales:commissions',
  SALES_READ_ALL: 'sales:read-all',
  SALES_OVERRIDE: 'sales:override',
  SALES_RETURN: 'sales:return',
  EXCHANGE_RATES_MANAGE: 'exchange-rates:manage',
  BACKUPS_CREATE: 'backups:create',
  BACKUPS_RESTORE: 'backups:restore',
  NOTIFICATIONS_SETTINGS: 'notifications:settings',
} as const;
export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const can = (granted: string[], ...required: Permission[]) =>
  required.every((p) => granted.includes(p));
```

### Qué permiso pide cada pantalla y acción

| Pantalla / acción | Permiso |
| --- | --- |
| Menú **Usuarios** (listado y ficha) | `users:read` |
| Botón "Nuevo usuario" | `users:create` |
| Editar datos del usuario | `users:update` |
| Dar de baja / reactivar | `users:change-status` |
| Pestaña "Roles" del usuario | `users:assign-roles` (para listar los roles disponibles también necesita `roles:read`) |
| Pestaña "Permisos individuales" | `users:assign-permissions` (y `roles:read` para el catálogo) |
| Restablecer contraseña | `users:reset-password` |
| Eliminar usuario | `users:delete` |
| Menú **Roles** | `roles:read` · crear `roles:create` · editar `roles:update` · eliminar `roles:delete` |
| Menú **Áreas** | `areas:read` · crear `areas:create` · editar `areas:update` · eliminar `areas:delete` |
| Menú **Auditoría** (accesos y actividad) y pestaña "Historial de cambios" de la ficha del animal | `audit:read` |
| Botón **Exportar a Excel** | `exports:download` (cada sección, además, su permiso de lectura) |
| Botón **Descargar copia de seguridad** | `backups:create` |
| Sección **Restaurar una copia de seguridad** | `backups:create` (para ver la pantalla) + `backups:restore` |
| Campana, lista de notificaciones y notificaciones push | Solo sesión |
| Pantalla **Controles**: pestañas Destete y Control de peso (ver y justificar) | `weighings:write` |
| Pantalla **Controles**: pestaña Control sanitario (ver y justificar) | `health:write` |
| Sección **Controles y avisos** en Configuración | `notifications:settings` |
| Menú **Animales** (listado, ficha, genealogía, galería) | `animals:read` |
| Registrar animal | `animals:create` |
| Editar animal, subir/quitar certificado | `animals:update` |
| Registrar salida (muerte, venta...) | `animals:change-status` |
| Eliminar animal | `animals:delete` |
| Administrar razas y colores | `animal-catalogs:manage` (verlos solo pide `animals:read`) |
| Subir fotos, editarlas, elegir la principal | `animal-photos:upload` |
| Eliminar fotos | `animal-photos:delete` |
| Botón "Emitir certificado" (PDF del animal) | `animals:issue-certificate` |
| Ver el precio del animal (listado y ficha) | `animals:read-price` o `animals:set-price` |
| Campo "Precio" en el formulario del animal | `animals:set-price` (más `animals:create` o `animals:update`) |
| Ver pesajes (pestaña de la ficha) | `animals:read` |
| Registrar, corregir o eliminar pesajes; jornada de pesaje | `weighings:write` |
| Ver el registro sanitario y el catálogo de productos | `health:read` |
| Registrar, corregir o eliminar eventos sanitarios; aplicación masiva | `health:write` |
| Autorizar una faena en período de retiro | `health:override-withdrawal` |
| Menú **Sanidad › Protocolo de crías** (pendientes y protocolo) y tarjeta del protocolo en la ficha | `health:read` |
| Registrar, omitir o deshacer pasos del protocolo de crías | `health:write` |
| Editar el protocolo de crías (pasos, productos, dosis, fecha de inicio) | `health:protocol` |
| Administrar productos veterinarios | `veterinary-products:manage` |
| Botón "Confirmar categoría ABSID" en la ficha | `animals:confirm-genetic-category` |
| Menú **Producción** (montas, partos, indicadores) y pestaña "Reproducción" de la ficha | `reproduction:read` |
| Registrar o corregir montas, diagnósticos y abortos | `reproduction:write` |
| Registrar un parto (crea las crías) | `reproduction:write` + `animals:create` |
| Autorizar una monta entre parientes | `reproduction:override-kinship` |
| Aviso "Datos por revisar" en fichas y listados, y menú **Datos por revisar** | `reviews:read` |
| Botón "Marcar como corregido" y "Reabrir" | `reviews:resolve` |
| Recordatorios en el inicio | `animals:read` + `health:read` (diagnósticos y partos: + `reproduction:read`) |
| Menú **Dashboard › Indicadores** (rebaño, inventario, crecimiento, mortalidad) | `indicators:read` + `animals:read` |
| Pestaña **Costos sanitarios** de Indicadores | `indicators:read` + `health:read` |
| Menú **Ubicaciones y lotes**, filtros por corral y lote, pestaña "Movimientos" de la ficha | `animals:read` |
| Crear, editar, desactivar y eliminar ubicaciones | `locations:manage` |
| Crear, editar, cerrar, reabrir y eliminar lotes | `animal-groups:manage` |
| Botón "Mover" (en listados, ficha, ubicación y lote) y "Deshacer movimiento" | `animals:move` |
| Menú **Comercialización** (ventas, oferta, reservas, clientes) y situación comercial en la ficha | `sales:read` |
| Ver precios, totales y saldos de ofertas y ventas; recibos; **Reporte de ventas** | + `animals:read-price` |
| Crear, editar y eliminar clientes | `customers:manage` |
| Poner en oferta, cambiar el precio de lista, **Nueva venta** | `sales:create` + `animals:read-price` |
| Retirar de la oferta, reservar, editar plazo y notas de la venta | `sales:create` |
| Registrar y anular pagos (también el pago al vender) | `sales:collect` + `animals:read-price` |
| Anular una venta | `sales:cancel` |
| **Vendedores y comisiones**; fijar la comisión de una oferta o una venta | `sales:commissions` (los montos de las ventas, + `animals:read-price`) |
| Ver las ventas de **todos** los vendedores, **Reporte de ventas**, avisos de cuotas | `sales:read-all` (sin él, solo sus ventas) |
| Editar o anular ventas y pagos ajenos o pasados los 20 minutos | `sales:override` (para los botones, use `canModify` y `canVoid`) |
| **Devolver** animales vendidos | `sales:return` + `animals:read-price` |
| Ver el tipo de cambio del dólar | Cualquier usuario |
| Registrar, corregir y quitar el **tipo de cambio** | `exchange-rates:manage` |

Proteja también las **rutas**, no solo los botones: si el usuario entra a una URL sin el permiso, muestre "No tiene acceso" en lugar de una pantalla vacía.

---

## 4. Tipos TypeScript

Cópielos al frontend (por ejemplo `src/api/types.ts`).

```ts
// ---------- Comunes ----------
export type Uuid = string;
/** "YYYY-MM-DD" */
export type DateOnly = string;
/** ISO 8601 UTC */
export type DateTime = string;

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface Audit {
  createdAt: DateTime;
  createdBy: Uuid | null;
  updatedAt: DateTime;
  updatedBy: Uuid | null;
}

// ---------- Autenticación ----------
export interface TokenResponse {
  tokenType: 'Bearer';
  accessToken: string;
  expiresIn: number; // segundos
  refreshToken: string;
  refreshTokenExpiresAt: DateTime;
}

export interface LoginResponse extends TokenResponse {
  mustChangePassword: boolean;
  user: UserSummary & { permissions: string[] };
}

export type LoginFailureReason = 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED' | 'USER_INACTIVE';

export interface LoginAttempt {
  id: Uuid;
  userId: Uuid | null; // null si el usuario escrito no existe
  username: string;
  success: boolean;
  failureReason: LoginFailureReason | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: DateTime;
}

// ---------- Usuarios ----------
export type UserStatus = 'ACTIVE' | 'INACTIVE';
export type InactiveReason = 'RESIGNATION' | 'DISMISSAL' | 'MEDICAL_LEAVE' | 'SUSPENSION' | 'OTHER';

export interface Ref {
  id: Uuid;
  name: string;
}

export interface RoleRef {
  id: Uuid;
  name: string;
  isActive: boolean;
  isSystem: boolean;
}

export interface UserSummary {
  id: Uuid;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  fullName: string;
  username: string;
  email: string | null;
  ciNumber: string | null;
  position: string | null;
  area: Ref | null;
  status: UserStatus;
  inactiveReason: InactiveReason | null;
  lastLoginAt: DateTime | null;
  roles: RoleRef[];
}

export interface PermissionItem {
  id: Uuid;
  code: string;
  module: string;
  description: string;
}

export interface UserDetail extends UserSummary, Audit {
  birthDate: DateOnly | null;
  phone: string | null;
  inactiveDate: DateOnly | null;
  inactiveNotes: string | null;
  mustChangePassword: boolean;
  passwordChangedAt: DateTime | null;
  lockedUntil: DateTime | null;
  permissionOverrides: { effect: 'GRANT' | 'DENY'; permission: PermissionItem }[];
  effectivePermissions: string[];
}

// ---------- Roles y áreas ----------
export interface Role extends Audit {
  id: Uuid;
  name: string;
  description: string | null;
  area: Ref | null;
  isActive: boolean;
  isSystem: boolean; // true = Administrador, no editable
  permissions: PermissionItem[];
}

export interface Area extends Audit {
  id: Uuid;
  name: string;
  description: string | null;
  isActive: boolean;
}

// ---------- Animales ----------
export type Species = 'SHEEP' | 'GOAT';
export type Sex = 'MALE' | 'FEMALE';
export type AnimalStatus = 'ALIVE' | 'DEAD' | 'SOLD' | 'SLAUGHTERED' | 'GIFTED' | 'EXCHANGED' | 'LOST';
export type EntryOrigin = 'BORN_ON_FARM' | 'PURCHASE' | 'DONATION' | 'GIFT' | 'INITIAL_STOCK';
export type DeathCause =
  | 'DISEASE' | 'PARASITISM' | 'BIRTH_COMPLICATION' | 'NEONATAL_WEAKNESS' | 'PREDATOR'
  | 'ACCIDENT' | 'POISONING' | 'OLD_AGE' | 'UNKNOWN' | 'OTHER';
export type AgeStage =
  | 'NEWBORN' | 'SUCKLING' | 'WEANED' | 'REARING' | 'YOUNG_ADULT' | 'EARLY_ADULT' | 'ADULT' | 'SENIOR';
export type ShowCategory =
  | 'PRE_SHOW' | 'FUTURE_JUNIOR' | 'FUTURE_SENIOR' | 'JUNIOR' | 'YOUNG' | 'ADULT' | 'SENIOR';
export type ExpectedDentition =
  | 'ERUPTING' | 'MILK_TEETH' | 'TWO_TEETH' | 'FOUR_TEETH' | 'SIX_TO_FULL_MOUTH' | 'FULL_MOUTH_WORN';
export type AdjustmentMethod = 'EXACT' | 'INTERPOLATED' | 'PROJECTED';

/** Edad del animal (hoy, o a la fecha de salida). */
export interface AgeClassification {
  at: DateOnly;
  ageDays: number;
  /** Meses calendario cumplidos. */
  ageMonths: number;
  stage: AgeStage;
  /** null antes del destete. */
  showCategory: ShowCategory | null;
  /** toMonths null: sin límite (sénior). */
  showSubcategory: { fromMonths: number; toMonths: number | null } | null;
  expectedDentition: ExpectedDentition;
}

export interface AdjustedWeight {
  ageDays: number; // 90, 180 o 365
  weightKg: number;
  method: AdjustmentMethod;
}

/** Tramo entre pesajes con la mayor ganancia diaria. */
export interface GrowthPeak {
  dailyGainG: number;
  fromAgeDays: number;
  toAgeDays: number;
  ageDays: number;           // edad del pico: mitad del tramo
  ageMonths: number | null;
  stage: AgeStage | null;
}

export interface GrowthProfile {
  birthWeightKg: number | null;
  weaning: AdjustedWeight | null;   // 90 días
  sixMonths: AdjustedWeight | null; // 180 días
  yearling: AdjustedWeight | null;  // 365 días
  preWeaningDailyGainG: number | null;
  postWeaningDailyGainG: number | null;
  peak: GrowthPeak | null;          // null: menos de dos pesajes o sin ganancia
}
export type GeneticCategory = 'COMMERCIAL' | 'BASE' | 'G1' | 'G2' | 'G3' | 'G4' | 'PO';

export interface Breed extends Audit {
  id: Uuid;
  species: Species;
  name: string;
  isActive: boolean;
}

export interface AnimalColor extends Audit {
  id: Uuid;
  name: string;
  isActive: boolean;
}

export interface ParentRef {
  id: Uuid;
  earTag: string | null;
  name: string | null;
  isExternal: boolean;
}

export interface PrimaryPhoto {
  id: Uuid;
  thumbnailUrl: string;
  urlsExpireAt: DateTime;
}

export interface AnimalSummary {
  id: Uuid;
  isExternal: boolean;
  earTag: string | null;
  name: string | null;
  species: Species;
  breed: Ref;
  sex: Sex;
  color: Ref | null;
  geneticCategory: GeneticCategory | null;
  /** false: categoría esperada (calculada al nacer), falta que ABSID la confirme. */
  geneticCategoryConfirmed: boolean;
  absidRegistry: string | null;
  identifierException: boolean;
  birthDate: DateOnly | null;
  status: AnimalStatus;
  dam: ParentRef | null;
  sire: ParentRef | null;
  primaryPhoto: PrimaryPhoto | null;
  /** Los 4 campos de precio solo vienen con animals:read-price o animals:set-price. */
  price?: number | null; // en priceCurrency; null = sin precio
  priceCurrency?: Currency;
  /** Equivalente en Bs (en USD, al último tipo de cambio); null si falta el tipo de cambio. */
  priceBs?: number | null;
  /** Tipo de cambio usado para priceBs; null si el precio está en Bs. */
  priceRate?: { date: DateOnly; rate: number } | null;
  /** Ubicación y lote actuales. Viene en GET /animals y en la ficha; null = sin ubicar. */
  placement?: CurrentPlacement | null;
}

export interface CurrentPlacement {
  location: Ref | null;
  group: Ref | null;
  /** Desde cuándo está así. */
  since: DateOnly;
}

export interface AnimalDetail extends AnimalSummary, Audit {
  absidCertificateCode: string | null;
  certificateFile: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: DateTime;
  } | null;
  externalRegistry: string | null;
  identifierExceptionReason: string | null;
  /** Aviso: otros animales de la especie con el mismo nombre ([] si no hay). */
  nameDuplicates: { id: Uuid; earTag: string | null; name: string; isExternal: boolean; status: AnimalStatus }[];
  /** Tomados del historial de pesajes (solo lectura). */
  birthWeightKg: number | null;
  weaningDate: DateOnly | null;
  weaningWeightKg: number | null;
  lastWeighing: { weighedAt: DateOnly; weightKg: number } | null;
  /** Período de retiro vigente hoy; null si no hay. */
  withdrawal: { meat: Withdrawal | null; milk: Withdrawal | null } | null;
  entryOrigin: EntryOrigin | null;
  entryDate: DateOnly | null;
  sourceFarm: string | null;
  statusDate: DateOnly | null;
  statusReason: string | null;
  /** Solo en DEAD; null en los muertos registrados antes de existir el campo. */
  deathCause: DeathCause | null;
  notes: string | null;
  /** null sin fecha de nacimiento (o salida sin fecha). */
  age: AgeClassification | null;
  /** null sin fecha de nacimiento. */
  growth: GrowthProfile | null;
}

/** Cuerpo de POST /animals. En PATCH, todos opcionales y varios anulables. */
export interface AnimalInput {
  isExternal?: boolean; // solo en el alta
  earTag?: string | null;
  name?: string | null;
  species: Species;
  breedId: Uuid;
  sex: Sex;
  colorId?: Uuid | null;
  geneticCategory?: GeneticCategory | null;
  absidRegistry?: string | null;
  absidCertificateCode?: string | null;
  externalRegistry?: string | null;
  identifierException?: boolean;
  identifierExceptionReason?: string | null;
  damId?: Uuid | null;
  sireId?: Uuid | null;
  birthDate?: DateOnly | null;
  entryOrigin?: EntryOrigin;
  entryDate?: DateOnly | null;
  sourceFarm?: string | null;
  notes?: string | null;
}

export interface DuplicateIdentifierError {
  statusCode: 409;
  code: 'DUPLICATE_IDENTIFIER' | 'DUPLICATE_EAR_TAG_AND_ABSID';
  message: string;
  fields: ('earTag' | 'absidRegistry')[];
  conflicts: {
    id: Uuid;
    earTag: string | null;
    name: string | null;
    absidRegistry: string | null;
    isExternal: boolean;
  }[];
}

// ---------- Fotos ----------
export interface AnimalPhoto {
  id: Uuid;
  animalId: Uuid;
  isPrimary: boolean;
  description: string | null;
  takenAt: DateOnly | null;
  takenAtSource: 'USER' | 'EXIF' | null;
  uploadedAt: DateTime;
  uploadedBy: { id: Uuid; username: string; fullName: string };
  file: {
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    sizeBytes: number;
    width: number;
    height: number;
    checksumSha256: string;
  };
  url: string;
  downloadUrl: string;
  thumbnailUrl: string;
  urlsExpireAt: DateTime;
  updatedAt: DateTime;
  updatedBy: Uuid | null;
}

export interface Withdrawal {
  /** Desde esta fecha ya se puede faenar (o usar la leche). */
  endsOn: DateOnly;
  productName: string;
  appliedAt: DateOnly;
}

// ---------- Control de peso ----------
export type WeighingType = 'BIRTH' | 'WEANING' | 'ROUTINE' | 'SELECTION' | 'ENTRY' | 'SALE' | 'OTHER';

export interface Weighing extends Audit {
  id: Uuid;
  animalId: Uuid;
  weighedAt: DateOnly;
  weightKg: number;
  type: WeighingType;
  bodyConditionScore: number | null; // 1 a 5, pasos de 0,5
  isEstimated: boolean;
  nextWeighingAt: DateOnly | null;
  notes: string | null;
  /** Solo al crear o editar. */
  warnings?: string[];
  /** Solo en el historial. */
  ageDays?: number | null;
  changeKg?: number | null;
  dailyGainG?: number | null;
}

// ---------- Sanidad ----------
export type HealthCategory = 'SANITARY' | 'MANAGEMENT' | 'FACILITY';
export type HealthEventType =
  | 'VACCINATION' | 'INTERNAL_DEWORMING' | 'EXTERNAL_DEWORMING' | 'VITAMINS' | 'MINERALS'
  | 'VITAMINS_MINERALS' // solo registros antiguos: no ofrecer en los formularios
  | 'TREATMENT' | 'DIAGNOSIS' | 'SHEARING' | 'HOOF_TRIMMING' | 'OTHER_PROCEDURE'
  | 'CORRAL_CLEANING';
export type DoseUnit = 'ML' | 'G' | 'MG' | 'TABLET' | 'DOSE';
export type AdministrationRoute =
  | 'ORAL' | 'SUBCUTANEOUS' | 'INTRAMUSCULAR' | 'INTRAVENOUS' | 'TOPICAL' | 'INTRANASAL' | 'POUR_ON' | 'IMMERSION';
export type ProductCategory =
  | 'VACCINE' | 'INTERNAL_ANTIPARASITIC' | 'EXTERNAL_ANTIPARASITIC' | 'ANTIBIOTIC'
  | 'ANTI_INFLAMMATORY' | 'VITAMIN_MINERAL' | 'DISINFECTANT' | 'OTHER';

export interface VeterinaryProduct extends Audit {
  id: Uuid;
  name: string;
  category: ProductCategory;
  activeIngredient: string | null;
  concentration: string | null;
  manufacturer: string | null;
  presentation: string | null;
  doseUnit: DoseUnit | null;
  defaultRoute: AdministrationRoute | null;
  dosageInstructions: string | null;
  forSheep: boolean;
  forGoats: boolean;
  meatWithdrawalDays: number;
  milkWithdrawalDays: number | null;
  requiresPrescription: boolean;
  requiresRefrigeration: boolean;
  notes: string | null;
  isActive: boolean;
}

export interface HealthRecord extends Audit {
  id: Uuid;
  animalId: Uuid | null; // null en eventos generales
  eventId: Uuid | null;  // aplicaciones registradas juntas (POST /health-records/events)
  category: HealthCategory;
  type: HealthEventType;
  appliedAt: DateOnly;
  isDateEstimated: boolean;
  product: Ref | null;
  productBatch: string | null;
  doseQuantity: number | null;
  doseUnit: DoseUnit | null;
  route: AdministrationRoute | null;
  targetCondition: string | null;
  appliedBy: string | null;
  location: string | null;
  meatWithdrawalDays: number;
  meatWithdrawalEndsOn: DateOnly | null;
  milkWithdrawalEndsOn: DateOnly | null;
  nextDoseAt: DateOnly | null;
  cost: number | null;
  notes: string | null;
}

export interface Reminders {
  weighings: {
    animalId: Uuid; earTag: string | null; name: string | null; nextWeighingAt: DateOnly;
    lastWeighedAt: DateOnly; lastWeightKg: number; overdue: boolean;
  }[];
  healthDoses: {
    recordId: Uuid; animalId: Uuid | null; earTag: string | null; name: string | null;
    type: HealthEventType; productName: string | null; targetCondition: string | null;
    location: string | null; lastAppliedAt: DateOnly; nextDoseAt: DateOnly; overdue: boolean;
  }[];
  /** Vacíos si el usuario no tiene reproduction:read. */
  pregnancyChecks: PendingPregnancyCheck[];
  upcomingBirths: UpcomingBirth[];
}

// ---------- Reproducción ----------
export type ServiceType = 'DIRECTED' | 'ARTIFICIAL_INSEMINATION';
export type ServiceStatus = 'PENDING' | 'PREGNANT' | 'EMPTY' | 'BIRTHED' | 'ABORTED' | 'DAM_DIED';
export type PregnancyCheckMethod = 'ULTRASOUND' | 'OBSERVATION';
export type PregnancyCheckResult = 'PREGNANT' | 'EMPTY';
export type BirthAssistance = 'NORMAL' | 'ASSISTED' | 'CESAREAN';
export type LitterType = 'SINGLE' | 'TWINS' | 'TRIPLETS' | 'QUADRUPLETS';
export type GeneticCategoryChangeKind = 'EXPECTED_AT_BIRTH' | 'CONFIRMED' | 'MANUAL';
export type BreedingBlockCode = 'INVALID_PAIR' | 'OPEN_SERVICE' | 'KINSHIP_CONFLICT';

export interface BreedingAnimalRef {
  id: Uuid; earTag: string | null; name: string | null;
  isExternal: boolean; geneticCategory: GeneticCategory | null;
}

export interface CommonAncestor {
  id: Uuid; earTag: string | null; name: string | null;
  /** 0: es la propia hembra (o el propio macho). */
  damGeneration: number; sireGeneration: number;
  description: string;
}

export interface BreedingEvaluation {
  allowed: boolean;
  blocks: { code: BreedingBlockCode; message: string; overridable: boolean; serviceId?: Uuid }[];
  warnings: string[];
  dam: BreedingAnimalRef;
  sire: BreedingAnimalRef;
  type: ServiceType;
  serviceDate: DateOnly;
  expectedBirthDate: DateOnly;
  expectedOffspringCategory: GeneticCategory | null;
  categoryUpgrade: boolean;
  kinship: {
    related: boolean;
    relationship: string | null;
    inbreedingCoefficient: number; // 0 a 1
    commonAncestors: CommonAncestor[];
    knownAncestors: { dam: number; sire: number; possible: number };
  };
}

export interface PregnancyCheck {
  id: Uuid; checkedAt: DateOnly; method: PregnancyCheckMethod; result: PregnancyCheckResult;
  fetusCount: number | null; notes: string | null; createdAt: DateTime; createdBy: Uuid | null;
}

export interface BreedingService extends Audit {
  id: Uuid;
  dam: BreedingAnimalRef;
  sire: BreedingAnimalRef;
  species: Species;
  type: ServiceType;
  serviceDate: DateOnly;      // fecha de ingreso
  exitDate: DateOnly | null;  // fecha de salida
  strawCode: string | null;
  /** Quién registró la monta (automático, sale de createdBy). */
  registeredBy: { id: Uuid; username: string; fullName: string } | null;
  expectedBirthDate: DateOnly;
  status: ServiceStatus;
  expectedOffspringCategory: GeneticCategory | null;
  expectedFetusCount: number | null;
  inbreedingCoefficient: number;
  kinshipOverride: { reason: string; authorizedBy: Uuid; authorizedAt: DateTime } | null;
  abortion: { date: DateOnly; cause: string | null } | null;
  /** La madre murió durante la gestación (status DAM_DIED). */
  damDeath: {
    date: DateOnly;
    cause: string | null;
    /** El último diagnóstico era "preñada". */
    confirmedPregnancy: boolean;
    /** Fetos de esa ecografía; null si no se contaron. */
    lostFetuses: number | null;
  } | null;
  checks: PregnancyCheck[];
  notes: string | null;
  /** Solo al crear. */
  warnings?: string[];
}

export interface Birth extends Audit {
  id: Uuid;
  serviceId: Uuid | null;
  dam: BreedingAnimalRef;
  sire: BreedingAnimalRef | null;
  species: Species;
  birthDate: DateOnly;
  assistance: BirthAssistance | null;
  litterSize: number;
  litterType: LitterType;
  bornAlive: number;
  bornDead: number;
  isHistorical: boolean;
  offspring: {
    position: number; sex: Sex | null; bornAlive: boolean; birthWeightKg: number | null;
    animal: {
      id: Uuid; earTag: string | null; name: string | null;
      /** Solo en la respuesta del registro. */
      geneticCategory?: GeneticCategory | null; geneticCategoryConfirmed?: boolean;
    } | null;
  }[];
  notes: string | null;
  /** Solo al registrar. */
  warnings?: string[];
}

export interface BirthOffspringInput {
  bornAlive: boolean;
  sex?: Sex;               // obligatorio si bornAlive
  earTag?: string;         // obligatorio si bornAlive
  birthWeightKg?: number;
  name?: string;
  breedId?: Uuid;          // por defecto, la raza de la madre
  colorId?: Uuid;
  notes?: string;
}

export interface GeneticCategoryChange {
  id: Uuid; fromCategory: GeneticCategory | null; toCategory: GeneticCategory | null;
  kind: GeneticCategoryChangeKind; changedOn: DateOnly; absidCertificateCode: string | null;
  notes: string | null; createdAt: DateTime; createdBy: Uuid | null;
}

export interface AnimalReproduction {
  summary: {
    births: number; offspring: number; bornAlive: number; multipleBirths: number;
    averageLitterSize: number | null; lastBirthDate: DateOnly | null;
    openService: {
      id: Uuid; status: ServiceStatus; serviceDate: DateOnly; expectedBirthDate: DateOnly;
      sire: BreedingAnimalRef;
    } | null;
  };
  services: BreedingService[];
  births: Birth[];
}

export interface PendingPregnancyCheck {
  serviceId: Uuid; dam: { id: Uuid; earTag: string | null; name: string | null };
  sire: { id: Uuid; earTag: string | null; name: string | null };
  serviceDate: DateOnly; checkFrom: DateOnly; overdue: boolean;
}

export interface UpcomingBirth {
  serviceId: Uuid; dam: { id: Uuid; earTag: string | null; name: string | null };
  sire: { id: Uuid; earTag: string | null; name: string | null };
  serviceDate: DateOnly; status: ServiceStatus; expectedBirthDate: DateOnly;
  expectedFetusCount: number | null; overdue: boolean;
}
```

---

## 5. Etiquetas de los valores fijos

La API devuelve códigos en inglés; muestre siempre la etiqueta en español.

```ts
// api/labels.ts
export const SPECIES_LABEL: Record<Species, string> = { SHEEP: 'Ovino', GOAT: 'Caprino' };

export const SEX_LABEL: Record<Sex, string> = { MALE: 'Macho', FEMALE: 'Hembra' };

export const ANIMAL_STATUS_LABEL: Record<AnimalStatus, string> = {
  ALIVE: 'Vivo',
  DEAD: 'Muerto',
  SOLD: 'Vendido',
  SLAUGHTERED: 'Faenado',
  GIFTED: 'Regalado',
  EXCHANGED: 'Intercambiado',
  LOST: 'Perdido',
};

export const ENTRY_ORIGIN_LABEL: Record<EntryOrigin, string> = {
  BORN_ON_FARM: 'Nacido en la cabaña',
  PURCHASE: 'Compra',
  DONATION: 'Donación',
  GIFT: 'Regalo',
  INITIAL_STOCK: 'Inventario inicial',
};

export const DEATH_CAUSE_LABEL: Record<DeathCause, string> = {
  DISEASE: 'Enfermedad',
  PARASITISM: 'Parasitosis',
  BIRTH_COMPLICATION: 'Complicación del parto',
  NEONATAL_WEAKNESS: 'Debilidad del recién nacido',
  PREDATOR: 'Predador',
  ACCIDENT: 'Accidente',
  POISONING: 'Intoxicación',
  OLD_AGE: 'Vejez',
  UNKNOWN: 'Desconocida',
  OTHER: 'Otra',
};

export const AGE_STAGE_LABEL: Record<AgeStage, string> = {
  NEWBORN: 'Recién nacido',
  SUCKLING: 'Lactante',
  WEANED: 'Destetado',
  REARING: 'Recría',
  YOUNG_ADULT: 'Joven adulto',
  EARLY_ADULT: 'Adulto joven',
  ADULT: 'Adulto pleno',
  SENIOR: 'Adulto sénior',
};

/** Nombre común según la especie (para el encabezado de la ficha). */
export const AGE_STAGE_COMMON_NAME: Record<AgeStage, Record<Species, string>> = {
  NEWBORN: { SHEEP: 'Cordero neonato', GOAT: 'Cabrito neonato' },
  SUCKLING: { SHEEP: 'Cordero', GOAT: 'Cabrito' },
  WEANED: { SHEEP: 'Cordero destetado', GOAT: 'Cabrito destetado' },
  REARING: { SHEEP: 'Borrego', GOAT: 'Chivato' },
  YOUNG_ADULT: { SHEEP: 'Borregón', GOAT: 'Chivo joven' },
  EARLY_ADULT: { SHEEP: 'Oveja / Carnero', GOAT: 'Cabra / Chivo' },
  ADULT: { SHEEP: 'Oveja / Carnero', GOAT: 'Cabra / Chivo' },
  SENIOR: { SHEEP: 'Oveja / Carnero', GOAT: 'Cabra / Chivo' },
};

export const SHOW_CATEGORY_LABEL: Record<ShowCategory, string> = {
  PRE_SHOW: 'Pre-pista',
  FUTURE_JUNIOR: 'Futuro menor',
  FUTURE_SENIOR: 'Futuro mayor',
  JUNIOR: 'Borrego (joven menor)',
  YOUNG: 'Joven',
  ADULT: 'Adulto',
  SENIOR: 'Adulto mayor',
};

export const DENTITION_LABEL: Record<ExpectedDentition, string> = {
  ERUPTING: 'Sin dientes o brotando',
  MILK_TEETH: 'Dientes de leche',
  TWO_TEETH: '2 dientes',
  FOUR_TEETH: '4 dientes',
  SIX_TO_FULL_MOUTH: '6 dientes a boca llena',
  FULL_MOUTH_WORN: 'Boca llena o rasamiento',
};

export const ADJUSTMENT_METHOD_LABEL: Record<AdjustmentMethod, string> = {
  EXACT: 'Pesado a esa edad',
  INTERPOLATED: 'Interpolado entre dos pesajes',
  PROJECTED: 'Proyectado desde el peso al nacer',
};

export const BIRTH_TYPE_LABEL: Record<'SINGLE' | 'TWIN' | 'TRIPLE_OR_MORE' | 'UNKNOWN', string> = {
  SINGLE: 'Simple',
  TWIN: 'Mellizos',
  TRIPLE_OR_MORE: 'Trillizos o más',
  UNKNOWN: 'Sin parto registrado',
};

export const LOCATION_TYPE_LABEL: Record<LocationType, string> = {
  CORRAL: 'Corral',
  PADDOCK: 'Potrero',
  SHED: 'Galpón',
  OTHER: 'Otro',
};

export const HERD_PURPOSE_LABEL: Record<HerdPurpose, string> = {
  GENERAL: 'General',
  BREEDING: 'Servicio (monta)',
  MATERNITY: 'Parición',
  REARING: 'Recría',
  FATTENING: 'Engorde',
  SALE: 'Venta',
  QUARANTINE: 'Cuarentena',
  INFIRMARY: 'Enfermería',
};

export const GROUP_STATUS_LABEL: Record<GroupStatus, string> = {
  OPEN: 'Abierto',
  CLOSED: 'Cerrado',
};

export const WEIGHING_TYPE_LABEL: Record<WeighingType, string> = {
  BIRTH: 'Nacimiento',
  WEANING: 'Destete',
  ROUTINE: 'Control periódico',
  SELECTION: 'Selección',
  ENTRY: 'Ingreso (compra)',
  SALE: 'Venta',
  OTHER: 'Otro',
};

export const HEALTH_CATEGORY_LABEL: Record<HealthCategory, string> = {
  SANITARY: 'Sanitario',
  MANAGEMENT: 'Manejo',
  FACILITY: 'Instalaciones',
};

export const HEALTH_TYPE_LABEL: Record<HealthEventType, string> = {
  VACCINATION: 'Vacunación',
  INTERNAL_DEWORMING: 'Desparasitación interna',
  EXTERNAL_DEWORMING: 'Baño / desparasitación externa',
  VITAMINS: 'Vitaminas',
  MINERALS: 'Minerales',
  VITAMINS_MINERALS: 'Vitaminas y minerales', // registros antiguos
  TREATMENT: 'Tratamiento',
  DIAGNOSIS: 'Diagnóstico / examen',
  SHEARING: 'Esquila',
  HOOF_TRIMMING: 'Recorte de pezuñas',
  OTHER_PROCEDURE: 'Otro procedimiento',
  CORRAL_CLEANING: 'Limpieza de corral',
};

export const DOSE_UNIT_LABEL: Record<DoseUnit, string> = {
  ML: 'ml', G: 'g', MG: 'mg', TABLET: 'comprimido', DOSE: 'dosis',
};

export const ROUTE_LABEL: Record<AdministrationRoute, string> = {
  ORAL: 'Oral', SUBCUTANEOUS: 'Subcutánea', INTRAMUSCULAR: 'Intramuscular', INTRAVENOUS: 'Intravenosa',
  TOPICAL: 'Tópica', INTRANASAL: 'Intranasal', POUR_ON: 'Pour-on', IMMERSION: 'Baño / aspersión',
};

export const PRODUCT_CATEGORY_LABEL: Record<ProductCategory, string> = {
  VACCINE: 'Vacuna', INTERNAL_ANTIPARASITIC: 'Antiparasitario interno',
  EXTERNAL_ANTIPARASITIC: 'Antiparasitario externo', ANTIBIOTIC: 'Antibiótico',
  ANTI_INFLAMMATORY: 'Antiinflamatorio', VITAMIN_MINERAL: 'Vitaminas y minerales',
  DISINFECTANT: 'Desinfectante', OTHER: 'Otro',
};

export const GENETIC_CATEGORY_LABEL: Record<GeneticCategory, string> = {
  COMMERCIAL: 'Comercial / General',
  BASE: 'Base',
  G1: 'Grado 1 (G1)',
  G2: 'Grado 2 (G2)',
  G3: 'Grado 3 (G3)',
  G4: 'Grado 4 (G4)',
  PO: 'Puro de origen (PO)',
};

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
  DIRECTED: 'Monta dirigida',
  ARTIFICIAL_INSEMINATION: 'Inseminación artificial',
};

export const SERVICE_STATUS_LABEL: Record<ServiceStatus, string> = {
  PENDING: 'Sin diagnóstico',
  PREGNANT: 'Preñada',
  EMPTY: 'Vacía',
  BIRTHED: 'Parió',
  ABORTED: 'Abortó',
  DAM_DIED: 'Madre muerta',
};

export const PREGNANCY_CHECK_METHOD_LABEL: Record<PregnancyCheckMethod, string> = {
  ULTRASOUND: 'Ecografía',
  OBSERVATION: 'Observación',
};

export const BIRTH_ASSISTANCE_LABEL: Record<BirthAssistance, string> = {
  NORMAL: 'Normal',
  ASSISTED: 'Asistido',
  CESAREAN: 'Cesárea',
};

export const LITTER_TYPE_LABEL: Record<LitterType, string> = {
  SINGLE: 'Simple',
  TWINS: 'Gemelos',
  TRIPLETS: 'Trillizos',
  QUADRUPLETS: 'Cuatrillizos',
};

export const GENETIC_CATEGORY_CHANGE_LABEL: Record<GeneticCategoryChangeKind, string> = {
  EXPECTED_AT_BIRTH: 'Esperada al nacer',
  CONFIRMED: 'Confirmada por ABSID',
  MANUAL: 'Editada a mano',
};

export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = { PERSON: 'Persona', FARM: 'Cabaña o empresa' };

export const DOCUMENT_TYPE_LABEL: Record<CustomerDocumentType, string> = { CI: 'CI', NIT: 'NIT', OTHER: 'Otro' };

export const COMMISSION_TYPE_LABEL: Record<CommissionType, string> = {
  PERCENT: 'Porcentaje de la venta',
  FIXED: 'Monto fijo por venta',
};

export const SALE_CHANNEL_LABEL: Record<SaleChannel, string> = {
  DIRECT: 'Venta directa',
  FAIR: 'Feria',
  AUCTION: 'Remate',
};

export const SALE_STATUS_LABEL: Record<SaleStatus, string> = { CONFIRMED: 'Vigente', CANCELLED: 'Anulada' };

export const COLLECTION_STATUS_LABEL: Record<CollectionStatus, string> = {
  PENDING: 'Por cobrar',
  PARTIAL: 'Pago parcial',
  PAID: 'Pagada',
};

export const CURRENCY_LABEL: Record<Currency, string> = { BOB: 'Bolivianos (Bs)', USD: 'Dólares (USD)' };
export const CURRENCY_SYMBOL: Record<Currency, string> = { BOB: 'Bs', USD: 'USD' };

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = { PAYMENT: 'Pago', REFUND: 'Devolución de dinero' };

export const INSTALLMENT_FREQUENCY_LABEL: Record<InstallmentFrequency, string> = {
  WEEKLY: 'Semanal',
  BIWEEKLY: 'Quincenal',
  MONTHLY: 'Mensual',
  QUARTERLY: 'Trimestral',
  SEMIANNUAL: 'Semestral',
};

export const INSTALLMENT_STATUS_LABEL: Record<InstallmentStatus, string> = {
  PENDING: 'Pendiente',
  PARTIAL: 'Pago parcial',
  PAID: 'Pagada',
  OVERDUE: 'Vencida',
  CANCELLED: 'Anulada por devolución',
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Efectivo',
  TRANSFER: 'Transferencia bancaria',
  QR: 'Pago por QR',
  CHECK: 'Cheque',
  OTHER: 'Otro',
};

export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  ACTIVE: 'Activa',
  FULFILLED: 'Vendido',
  CANCELLED: 'Cancelada',
  EXPIRED: 'Vencida',
};

export const OFFER_CLOSE_REASON_LABEL: Record<OfferCloseReason, string> = {
  WITHDRAWN: 'Retirado de la oferta',
  SOLD: 'Vendido',
  EXITED: 'Salió de la cabaña',
};

export const USER_STATUS_LABEL: Record<UserStatus, string> = { ACTIVE: 'Activo', INACTIVE: 'De baja' };

export const INACTIVE_REASON_LABEL: Record<InactiveReason, string> = {
  RESIGNATION: 'Renuncia',
  DISMISSAL: 'Despido',
  MEDICAL_LEAVE: 'Baja médica',
  SUSPENSION: 'Suspensión',
  OTHER: 'Otro',
};

export const LOGIN_FAILURE_LABEL: Record<LoginFailureReason, string> = {
  INVALID_CREDENTIALS: 'Usuario o contraseña incorrectos',
  ACCOUNT_LOCKED: 'Cuenta bloqueada',
  USER_INACTIVE: 'Usuario dado de baja',
};
```

---

## 6. Módulo: Autenticación y perfil

### 6.1 Login

Pantalla con usuario y contraseña → `POST /auth/login`.

```ts
const res = await api<LoginResponse>('/auth/login', {
  method: 'POST',
  json: { username, password },
});
setTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
// guarde res.user y res.user.permissions en el estado global
if (res.mustChangePassword) navigate('/cambiar-contrasena');
else navigate('/');
```

- El usuario no distingue mayúsculas ni espacios alrededor.
- Un `401` puede ser credenciales incorrectas, **cuenta bloqueada** (5 intentos fallidos → 15 minutos; el mensaje dice cuánto falta) o usuario dado de baja. Muestre el `message` tal cual.

### 6.2 Cambio de contraseña obligatorio

Si `mustChangePassword` es `true`, el resto de la API responde `403` hasta que la cambie. Solo funcionan `GET /auth/me`, `PUT /auth/me/password` y los logout.

- Lleve al usuario a una pantalla de cambio de contraseña **sin menú**.
- Si en cualquier momento recibe un `403` y `GET /auth/me` devuelve `mustChangePassword: true`, redirija a esa pantalla. Pasa cuando un administrador le restablece la contraseña mientras está conectado.

```ts
const res = await api<TokenResponse>('/auth/me/password', {
  method: 'PUT',
  json: { currentPassword, newPassword },
});
setTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken }); // ¡tokens nuevos!
```

Cambiar la contraseña **cierra todas las sesiones** (también en otros dispositivos) y devuelve tokens nuevos: reemplácelos o el usuario quedará deslogueado.

**Política de contraseñas** (valídela también en el formulario):

```ts
export const isValidPassword = (p: string) =>
  p.length >= 8 &&
  new TextEncoder().encode(p).length <= 72 &&
  /[A-Z]/.test(p) &&
  /[a-z]/.test(p) &&
  /[0-9]/.test(p);
// Mensaje: "Entre 8 y 72 caracteres, con al menos una mayúscula, una minúscula y un número"
```

La nueva tampoco puede ser igual a la actual (`400`).

### 6.3 Sesión al recargar

Si hay tokens guardados, llame a `GET /auth/me` al arrancar para obtener el usuario y sus `effectivePermissions`. Si responde `401` (y el refresh también falla), vaya al login.

### 6.4 Cerrar sesión

- **Cerrar sesión:** `POST /auth/logout` (204) y luego borre los tokens locales. Bórrelos aunque la petición falle.
- **Cerrar sesión en todos los dispositivos:** `POST /auth/logout-all` (204). Útil en "Mi perfil".

### 6.5 Mi perfil

`GET /auth/me` devuelve un `UserDetail`: muestre los datos, roles, último ingreso y el botón de cambiar contraseña. El usuario no edita sus propios datos personales desde aquí: eso lo hace un administrador con `users:update`.

---

## 7. Módulo: Usuarios

### 7.1 Listado

`GET /users?search=&status=&areaId=&page=&limit=` → `Paginated<UserSummary>`

- **Búsqueda** en nombre, apellidos, usuario, CI y correo. Use *debounce* de unos 300 ms.
- **Filtros:** estado (Activo / De baja) y área (opciones de `GET /areas`).
- **Columnas sugeridas:** nombre completo, usuario, CI, área, roles, estado, último ingreso.

### 7.2 Crear usuario

`POST /users` (`users:create`) → `UserDetail`

| Campo | Obligatorio | Validación en el formulario |
| --- | --- | --- |
| `firstName`, `paternalLastName` | Sí | Máx. 100 |
| `maternalLastName` | No | Máx. 100 |
| `ciNumber` | Sí | `/^\d{4,12}(-[0-9A-Za-z]{1,3})?$/` (ej. `1234567` o `1234567-1B`) |
| `username` | Sí | `/^[a-zA-Z0-9._-]{3,30}$/` (se guarda en minúsculas) |
| `email` | Sí | Correo válido, máx. 150 |
| `password` | Sí | Política de contraseñas. Es **temporal**: el usuario la cambia al entrar. |
| `birthDate` | Sí | `YYYY-MM-DD`, no futura |
| `phone` | No | `/^\+?[0-9\s-]{6,20}$/` |
| `position` | No | Cargo, máx. 100 |
| `areaId` | No | Select con áreas **activas** |
| `roleIds` | No | Multiselect con roles **activos** |

`409` = usuario, correo o CI ya registrados: muestre el mensaje.

### 7.3 Ficha y edición

- **Ver:** `GET /users/:id` → `UserDetail`.
- **Editar:** `PATCH /users/:id` (`users:update`). Envíe solo lo que cambió. Para vaciar `maternalLastName`, `phone`, `position` o `areaId`, envíe `null`.
- La contraseña, el estado, los roles y los permisos tienen acciones propias (siguientes apartados). Organícelas como pestañas o botones de la ficha.

### 7.4 Dar de baja / reactivar

`PATCH /users/:id/status` (`users:change-status`)

```json
{ "status": "INACTIVE", "reason": "RESIGNATION", "date": "2026-10-07", "notes": "Renuncia presentada el 30/09" }
```

- Al dar de baja: `reason` es obligatorio (select con `INACTIVE_REASON_LABEL`); `date` es opcional (por defecto hoy); `notes` hasta 500 caracteres.
- Para reactivar: `{ "status": "ACTIVE" }`. Se borran el motivo, la fecha y las notas.
- Un usuario no puede darse de baja a sí mismo (`400`): oculte el botón en su propia ficha.
- El usuario pierde el acceso al instante.

### 7.5 Roles del usuario

`PUT /users/:id/roles` (`users:assign-roles`) con `{ "roleIds": [...] }`. **Reemplaza la lista completa**: envíe siempre todos los roles que debe tener.

- Opciones: `GET /roles?isActive=true`. Para mostrar primero los del área del usuario: `GET /roles?areaId=<area>&isActive=true`.
- Un usuario no puede quitarse a sí mismo el rol Administrador (`400`).

### 7.6 Permisos individuales

`PUT /users/:id/permissions` (`users:assign-permissions`)

```json
{ "grantedPermissionIds": ["..."], "deniedPermissionIds": ["..."] }
```

UI sugerida: el catálogo (`GET /roles/permissions`) agrupado por `module`, y por cada permiso un selector de tres estados:

| Estado | Significado | Se envía en |
| --- | --- | --- |
| **Heredado** (por defecto) | Lo que digan sus roles | (ninguna lista) |
| **Otorgar** | Lo tiene aunque sus roles no lo den | `grantedPermissionIds` |
| **Denegar** | No lo tiene aunque sus roles lo den (la denegación gana) | `deniedPermissionIds` |

Estado inicial: `permissionOverrides` del `UserDetail`. Muestre al lado si el permiso le llega por algún rol (`roles[].permissions`, consultando `GET /roles`) y el resultado final (`effectivePermissions`). Un mismo permiso no puede estar en ambas listas (`400`). Para quitar todos los ajustes, envíe ambas listas vacías.

### 7.7 Restablecer contraseña

`POST /users/:id/reset-password` (`users:reset-password`) con `{ "newPassword": "Temporal123" }` → `204`.

Asigna una contraseña temporal, **desbloquea** la cuenta, cierra todas sus sesiones y obliga a cambiarla en el próximo ingreso. Es la forma de desbloquear una cuenta bloqueada por intentos fallidos: si `lockedUntil` no es `null`, muestre la cuenta como bloqueada y ofrezca este botón.

### 7.8 Eliminar

`DELETE /users/:id` (`users:delete`) → `204`. Es un borrado lógico y libera su usuario, correo y CI. Pida confirmación y sugiera "Dar de baja" para retiros de personal, porque conserva el motivo. No se puede eliminar a sí mismo.

---

## 8. Módulo: Roles y permisos

- **Listado:** `GET /roles?isActive=&areaId=` → `Role[]` (sin paginación).
- **Crear:** `POST /roles` (`roles:create`) con `name` (3–100, único), `description` (máx. 255), `areaId` y `permissionIds`.
- **Editar:** `PATCH /roles/:id` (`roles:update`). `permissionIds` **reemplaza la lista completa**. `areaId: null` lo desliga del área. `isActive: false` lo desactiva: deja de dar permisos, pero sigue asignado.
- **Eliminar:** `DELETE /roles/:id` (`roles:delete`). `409` si está asignado a usuarios: sugiera desactivarlo.

**Pantalla de permisos del rol:** checkboxes agrupados por `module` con el catálogo de `GET /roles/permissions`; use `description` como etiqueta.

**Rol Administrador** (`isSystem: true`): tiene todos los permisos y **no se puede editar, desactivar ni eliminar** (`400`). Muéstrelo en solo lectura, con una insignia "Sistema".

Los cambios en un rol rigen de inmediato para todos los usuarios que lo tienen.

---

## 9. Módulo: Áreas

CRUD simple, sin paginación.

| Acción | Endpoint | Permiso |
| --- | --- | --- |
| Listar | `GET /areas?isActive=` | `areas:read` |
| Crear | `POST /areas` con `{ name, description }` | `areas:create` |
| Ver | `GET /areas/:id` | `areas:read` |
| Editar | `PATCH /areas/:id` con `name`, `description`, `isActive` | `areas:update` |
| Eliminar | `DELETE /areas/:id` | `areas:delete` |

- `name`: 2–100 caracteres, único (`409`).
- Un área inactiva no se puede asignar a usuarios ni roles nuevos. En los selects de asignación muestre solo `?isActive=true`.
- Eliminar responde `409` si tiene usuarios o roles; el mensaje dice cuántos. Sugiera desactivarla.

---

## 10. Módulo: Auditoría de accesos y actividad

Pantalla **Auditoría** (`audit:read`) con dos pestañas: **Accesos** y **Actividad**.

### 10.1 Accesos

`GET /auth/login-history?userId=&success=&page=&limit=` (`audit:read`) → `Paginated<LoginAttempt>`, del más reciente al más antiguo.

- **Filtros:** usuario (select de `GET /users`), resultado (exitoso / fallido).
- **Columnas:** fecha y hora, usuario escrito, resultado, motivo de fallo (`LOGIN_FAILURE_LABEL`), IP, navegador (`userAgent`).
- `userId` es `null` cuando alguien escribió un usuario que no existe.
- También sirve en la ficha del usuario, como pestaña "Accesos" con `?userId=<id>`.

### 10.2 Actividad

`GET /audit/activity` (`audit:read`) → `AuditPage`: quién ingresó, modificó o borró qué dato, y cuándo. Contrato completo en [API.md](API.md#registro-de-actividad).

```ts
type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE' | 'EVENT';
type AuditEventType = 'CERTIFICATE_ISSUED' | 'BACKUP_DOWNLOADED' | 'BACKUP_RESTORED' | 'ANIMALS_IMPORTED' | 'DATA_EXPORTED';

interface AuditEntry {
  id: string;
  occurredAt: string;
  actorId: string | null;
  actorUsername: string | null;
  actorFullName: string | null;
  requestId: string | null;
  ip: string | null;
  source: 'API' | 'SYSTEM';
  action: AuditAction;
  entity: string;
  entityLabel: string;
  recordId: string | null;
  animalIds: string[];
  /** CREATE/DELETE: { campo: valor } · UPDATE: { campo: [anterior, nuevo] } · EVENT: detalles */
  changes: Record<string, unknown> | null;
  event: AuditEventType | null;
  eventLabel: string | null;
  summary: string | null;
}

interface AuditRef {
  type: 'animal' | 'breed' | 'color' | 'area' | 'product' | 'role' | 'permission' | 'user' | 'customer' | 'seller' | 'sale';
  label: string;
}

interface AuditPage extends Paginated<AuditEntry> {
  /** Nombre de cada id que aparece en la página. */
  refs: Record<string, AuditRef>;
}

const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  CREATE: 'Creó',
  UPDATE: 'Modificó',
  DELETE: 'Eliminó',
  RESTORE: 'Recuperó',
  EVENT: 'Acción',
};
```

- **Filtros:** usuario (select de `GET /users`), tabla (select de `GET /audit/entities`), acción, rango de fechas (`from`/`to` en `YYYY-MM-DD`, ambas incluidas). Por defecto, los últimos 7 días.
- **Filas:** fecha y hora · usuario (`actorFullName`, o "Sistema" si `source` es `SYSTEM`) · acción · `entityLabel` · registro (el nombre de `refs[recordId]` si existe) · resumen. En los eventos, `eventLabel` y `summary`.
- **Detalle** al expandir la fila:
  - `UPDATE`: tabla de tres columnas, **Campo · Antes · Después**, una fila por cada campo de `changes`.
  - `CREATE`: los datos ingresados, **Campo · Valor**.
  - `DELETE`: los datos del registro borrado. En un borrado lógico `changes` es `{}`: muestre solo "Eliminó".
  - `EVENT`: `summary` y, si interesa, los detalles.
  - Botón **"Ver la operación completa"** con `?requestId=<requestId>`: todo lo que se guardó en la misma petición (por ejemplo, un parto, sus crías y el cambio de estado de la monta).
- **Valores:**
  - Si el valor es un id que está en `refs`, muestre `refs[id].label` ("Dorper", "148 COQUETA").
  - `null` → "—"; `true`/`false` → "Sí"/"No"; fechas `YYYY-MM-DD` como fecha local; los valores de enums con las etiquetas de la [sección 5](#5-etiquetas-de-los-valores-fijos).
  - `"[oculto]"` se muestra tal cual: es la contraseña, o el precio del animal para quien no tiene permiso de verlo. Solo se sabe que cambió.
- **Nombres de campo:** vienen como en la base (`snake_case`: `weight_kg`, `breed_id`). Arme un mapa de etiquetas con los campos de los formularios y, para los que falten, muestre el nombre con `_` reemplazado por espacios.
- También sirve en la ficha del usuario, como pestaña "Actividad" con `?userId=<id>`.

### 10.3 Historial de cambios del animal

Pestaña de la ficha (solo con `audit:read`): `GET /animals/:id/activity?page=&limit=&action=&from=&to=` → `AuditPage`. Trae los cambios de la ficha, fotos, pesajes, sanidad, categoría genética, controles, montas, diagnósticos, partos y crías relacionados con el animal, y los certificados emitidos.

Muéstrela como línea de tiempo, con el mismo detalle de [10.2](#102-actividad). Agrupe por `requestId` para que, por ejemplo, el registro de un parto se vea como un solo evento.

---

## 11. Módulo: Catálogos de razas y colores

Pantalla de administración (`animal-catalogs:manage`), por ejemplo con dos pestañas: **Razas** y **Colores**. Sin paginación.

### Razas

| Acción | Endpoint |
| --- | --- |
| Listar | `GET /breeds?species=SHEEP\|GOAT&isActive=true\|false` |
| Crear | `POST /breeds` con `{ "species": "SHEEP", "name": "Merino" }` |
| Editar | `PATCH /breeds/:id` con `species`, `name`, `isActive` |
| Eliminar | `DELETE /breeds/:id` |

Cada raza es de **una especie**: agrupe o filtre la lista por Ovino / Caprino. El mismo nombre puede existir en las dos especies.

### Colores

| Acción | Endpoint |
| --- | --- |
| Listar | `GET /animal-colors?isActive=` |
| Crear | `POST /animal-colors` con `{ "name": "Blanco" }` (máx. 50) |
| Editar | `PATCH /animal-colors/:id` con `name`, `isActive` |
| Eliminar | `DELETE /animal-colors/:id` |

### Reglas comunes

- Los nombres se comparan **sin distinguir mayúsculas** y sin espacios sobrantes: "MERINO" choca con "Merino" (`409`).
- Solo se puede **eliminar** si ningún animal lo usa (`409`); si no, ofrezca **desactivar**.
- Una raza en uso no puede cambiar de especie (`409`).

### En el formulario de animales

- **Raza:** `GET /breeds?species=<especie elegida>&isActive=true`. Recargue la lista al cambiar la especie y limpie la raza elegida.
- **Color:** `GET /animal-colors?isActive=true`.
- **Al editar** un animal cuya raza o color hoy está inactivo, el valor actual no aparece en la lista de activos: agréguelo como opción (viene en `animal.breed` / `animal.color`) para no perder el dato. El backend acepta conservarlo; solo exige que esté activo al **cambiarlo** por otro.
- Si el usuario tiene `animal-catalogs:manage`, un botón "+ Nuevo color" junto al select ahorra salir del formulario.

---

## 12. Módulo: Animales

### 12.1 Conceptos

| Tipo | `isExternal` | Qué es | Dónde aparece |
| --- | --- | --- | --- |
| **De la cabaña** | `false` | Animales del inventario. | `GET /animals` (por defecto) |
| **Externo** | `true` | Reproductores ajenos (donante de semen, carnero de otra cabaña). Solo existen para la genealogía. | `GET /animals?isExternal=true` |

- **Inventario actual** = `GET /animals?status=ALIVE`.
- `isExternal` **no se puede cambiar** después del alta: pregúntelo al inicio del formulario, por ejemplo con dos botones "Registrar animal" y "Registrar reproductor externo".
- Las salidas del inventario (muerte, venta, faena, regalo) **no son borrados**: son cambios de estado ([12.5](#125-registrar-salida-cambio-de-estado)).

### 12.2 Listado

`GET /animals` → `Paginated<AnimalSummary>`, ordenado por arete.

| Filtro (query) | Control sugerido |
| --- | --- |
| `search` | Buscador: arete, nombre, ABSID o registro externo (con *debounce*) |
| `status` | Estado; por defecto `ALIVE` ("Inventario actual") con opción "Todos" |
| `species` | Ovino / Caprino |
| `sex` | Macho / Hembra |
| `breedId` | Raza (dependiente de la especie elegida) |
| `colorId`, `geneticCategory` | Selects |
| `isExternal` | Pestaña aparte "Reproductores externos" |
| `identifierException=true` | Filtro "Casos especiales" (arete o ABSID repetido) |
| `ageStage` | Select "Etapa" con `AGE_STAGE_LABEL`, en orden de edad |
| `minAgeMonths`, `maxAgeMonths` | "Edad (meses) desde / hasta", números enteros; ambos incluidos. Valide que desde ≤ hasta (la API responde `400`) |
| `parentId` | No es un filtro visible: se usa para la pestaña "Crías" ([12.7](#127-ficha-genealogía-y-crías)) |

**Columnas sugeridas:** foto (`primaryPhoto?.thumbnailUrl` o un avatar genérico), arete, nombre, especie, raza, sexo, edad (calculada con `birthDate`), categoría, estado. Muestre una insignia si `identifierException` es `true`.

La edad **no viene en el listado**: calcúlela desde `birthDate`, en meses para animales jóvenes y en años y meses para los adultos. Los filtros de edad sí los resuelve la API, con la edad a hoy (o a la fecha de salida si el animal salió): no filtre en el navegador, porque el listado es paginado.

### 12.3 Formulario de alta y edición

`POST /animals` (`animals:create`) · `PATCH /animals/:id` (`animals:update`) → `AnimalDetail`

Agrupe el formulario en secciones y muestre u oculte campos según el tipo y el origen:

#### Identificación

| Campo | De la cabaña | Externo |
| --- | --- | --- |
| `earTag` (arete, máx. 30) | **Obligatorio** (salvo caso especial "sin arete", ver [12.4](#124-caso-especial-arete-o-absid-repetido)) | Opcional |
| `name` (máx. 100) | Opcional | Opcional |
| `species` | **Obligatorio** | **Obligatorio** |
| `breedId` | **Obligatorio**, de la especie elegida | **Obligatorio** |
| `sex` | **Obligatorio** | **Obligatorio** |
| `colorId` | Opcional | Opcional |
| `geneticCategory` | Opcional (se completa después) | Opcional |

Un externo necesita **al menos uno** de: arete, nombre, registro ABSID o registro externo.

**Nombre repetido (aviso, no bloquea):** mientras se escribe el nombre (con *debounce*), llame a `GET /animals/name-check?name=...&species=...` (al editar, con `excludeId`). Si `duplicated` es `true`, muestre el campo **en rojo** con `message` y la lista de `animals` ("161 — SOL"), pero deje guardar. Después de guardar, y al abrir la ficha, `nameDuplicates` trae lo mismo: muestre una etiqueta roja "Nombre repetido" junto al nombre.

#### Registros

| Campo | Notas |
| --- | --- |
| `absidRegistry` (máx. 50) | Registro ABSID. |
| `absidCertificateCode` (máx. 50) | Código del certificado. El archivo escaneado se sube aparte ([12.6](#126-certificado-absid)). |
| `externalRegistry` (máx. 100) | Registro en otra entidad o código del reproductor en el centro de semen. Sobre todo para externos. |

El arete y los registros se guardan en mayúsculas y sin espacios alrededor; puede convertirlos ya al escribir.

#### Genealogía

| Campo | Opciones del selector |
| --- | --- |
| `damId` (madre) | `GET /animals?species=<especie>&sex=FEMALE&search=...` — hembras de la misma especie |
| `sireId` (padre) | `GET /animals?species=<especie>&sex=MALE&search=...` **y** `GET /animals?isExternal=true&species=<especie>&sex=MALE&search=...` — incluye los reproductores externos |

Use un autocompletado con búsqueda, porque pueden ser cientos de animales. Muestre "arete — nombre" y una etiqueta "Externo". Junto al selector del padre, un botón "+ Registrar reproductor externo" evita salir del formulario. Al editar, excluya al propio animal de las opciones.

Reglas que valida el backend: madre hembra, padre macho, misma especie, padres nacidos antes que la cría y sin ciclos (una cría no puede ser madre o padre de su ancestro).

#### Nacimiento

| Campo | Regla |
| --- | --- |
| `birthDate` | No futura. **Obligatoria si nació en la cabaña.** |

**Los pesos ya no van en el formulario del animal.** El peso al nacer y al destete se registran como pesajes de tipo `BIRTH` y `WEANING` ([sección 14](#14-módulo-control-de-peso)). En el alta de un nacimiento, el frontend puede pedir "Peso al nacer" en el mismo formulario y, después de crear el animal, llamar a `POST /animals/:id/weighings` con `type: 'BIRTH'`. La ficha muestra `birthWeightKg`, `weaningWeightKg` y `lastWeighing` tomados del historial.

#### Ingreso a la cabaña

Solo para animales de la cabaña. En los externos no se envía nada de esta sección salvo `sourceFarm`.

| `entryOrigin` | `entryDate` | `sourceFarm` | `birthDate` |
| --- | --- | --- | --- |
| `BORN_ON_FARM` (por defecto) | **No enviar** | **No enviar** | Obligatoria |
| `PURCHASE` / `DONATION` / `GIFT` | Opcional, si se conoce (no anterior al nacimiento) | Opcional (cabaña de procedencia, máx. 150) | Opcional |
| `INITIAL_STOCK` (inventario inicial: estaba antes del sistema) | Opcional | Opcional | Opcional |

En externos, `sourceFarm` sirve para la cabaña o el centro de semen de origen.

**Otros:** `notes` (observaciones, máx. 1000).

#### Precio (dato reservado)

| Campo | Regla |
| --- | --- |
| `price` | `>= 0`, hasta 2 decimales, en la moneda de `priceCurrency`. `null` lo quita. Solo animales de la cabaña (no externos). |
| `priceCurrency` | `BOB` (por defecto) \| `USD`. |

- **Muestre los campos solo si el usuario tiene `animals:set-price`.** Si no lo tiene, **no envíe `price` ni `priceCurrency`** (ni siquiera `null`): la API responde `403` y no guarda el resto del cambio.
- **Moneda:** selector `Bs | USD` junto al precio. Al cambiar la moneda de un precio ya cargado, envíe siempre `price` y `priceCurrency` juntos: el monto no se convierte solo y la API responde `400` si llega solo la moneda. En USD muestre mientras se escribe "≈ Bs …" con el último tipo de cambio (`GET /exchange-rates/current`, ver [23.7](#237-dólares-y-tipo-de-cambio)).
- En la ficha y el listado, muestre el precio solo si `'price' in animal` (la API lo omite a quien no tiene permiso). Formato según `priceCurrency`: `Bs 2.500,00` o `USD 800,00`. En USD agregue debajo `priceBs` como referencia: "≈ Bs 7.976,00 (TC 9,97 del 22/12/2026)", con `priceRate`; si `priceBs` es `null`, "Sin tipo de cambio registrado". `null` → "Sin precio".
- Columna "Precio" opcional en el listado, visible solo con `animals:read-price` o `animals:set-price`.

#### Edición (PATCH)

- Envíe solo los campos modificados. Para vaciar un campo opcional, envíe `null`.
- Si cambia la especie, envíe también un `breedId` de la nueva especie.
- `409` si cambia la especie o el sexo de un animal **con crías** registradas: avise que no se puede.
- `400` si la nueva fecha de nacimiento no es anterior a la de su cría más antigua.
- Al corregir la madre, el padre o la fecha de nacimiento de una cría nacida en la cabaña, la API reubica la cría en el parto histórico que corresponde. No hay que hacer nada más.
- `409` si la cría nació en un parto registrado con su formulario: su madre, padre y fecha son los del parto. Muestre el mensaje.
- El estado, el certificado y las fotos tienen acciones propias.

### 12.4 Caso especial: arete o ABSID repetido

Por defecto el arete y el registro ABSID son **únicos dentro de cada especie** (un ovino y un caprino pueden compartirlos). Algunos animales de la cabaña tienen uno repetido, o no tienen arete registrado, y por política no se corrigen: se registran como **caso especial**. Para un animal sin arete, ofrezca la casilla "No tiene arete registrado", que envía `identifierException: true` con el motivo.

**Flujo (botón "Registrar como caso especial"):**

```ts
async function saveAnimal(input: AnimalInput) {
  try {
    return await api<AnimalDetail>('/animals', { method: 'POST', json: input });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'DUPLICATE_IDENTIFIER') {
      const err = e.body as unknown as DuplicateIdentifierError;
      // 1. Mostrar err.message y la lista err.conflicts (con enlace a cada animal)
      // 2. Resaltar los campos err.fields ("earTag" y/o "absidRegistry")
      // 3. Botón "Registrar como caso especial" → pedir el motivo → reintentar:
      const reason = await askReason(); // modal, obligatorio, máx. 500
      if (reason) {
        return api<AnimalDetail>('/animals', {
          method: 'POST',
          json: { ...input, identifierException: true, identifierExceptionReason: reason },
        });
      }
    }
    if (e instanceof ApiError && e.code === 'DUPLICATE_EAR_TAG_AND_ABSID') {
      // Mismo arete Y mismo ABSID que otro animal: es el mismo animal cargado dos veces.
      // Mostrar el error SIN ofrecer el caso especial.
    }
    throw e;
  }
}
```

- En la edición (`PATCH`) el flujo es el mismo. El backend solo revisa duplicados si cambia el arete, el ABSID o `identifierException`.
- En la ficha de un caso especial, muestre una insignia y `identifierExceptionReason`.
- Para quitar la marca: `PATCH` con `identifierException: false`. Si el dato sigue repetido, vuelve a responder `DUPLICATE_IDENTIFIER`.
- Lista de revisión: `GET /animals?identifierException=true`.

### 12.5 Registrar salida (cambio de estado)

`PATCH /animals/:id/status` (`animals:change-status`) → `AnimalDetail`

```json
{ "status": "SOLD", "date": "2026-10-20", "reason": "Vendido a Cabaña El Porvenir" }
```

- Botón "Registrar salida" en la ficha, con un modal: tipo (Muerte / Venta / Faena / Regalo / Intercambio), fecha (obligatoria, no futura ni anterior al nacimiento o al ingreso) y motivo o detalle (máx. 500: causa de muerte, comprador, etc.).
- **Muerte:** muestre un select **"Causa de muerte"** (`deathCause`, con `DEATH_CAUSE_LABEL`) y hágalo **obligatorio en el formulario**: la API lo acepta vacío, pero sin causa la muerte cuenta como "sin causa" en los indicadores de mortalidad. Ofrezca "Desconocida" (`UNKNOWN`) para cuando no se sabe. No envíe `deathCause` con otro estado (`400`). En la ficha de un animal muerto, muestre la causa junto a la fecha.
- Si el animal no está vivo, muestre el estado, la fecha y el motivo de forma destacada, y ofrezca "Corregir: volver a Vivo" (`{ "status": "ALIVE" }`), que borra la fecha y el motivo.
- **Período de retiro:**
  - **Faena** en retiro → `409` con `code: 'WITHDRAWAL_PERIOD'` y `body.withdrawal.endsOn`. Muestre "No se puede faenar hasta el …". Si el usuario tiene `health:override-withdrawal`, ofrezca "Autorizar de todos modos": pida el motivo y reenvíe con `overrideWithdrawal: true` y `overrideReason`.
  - **Venta** en retiro → se guarda; la respuesta trae `warnings`: muéstrelos.
  - Para avisar antes de abrir el modal, use `animal.withdrawal` de la ficha.
- No aplica a animales externos (`400`): oculte el botón.
- **Venta:** se registra en [Comercialización](#23-módulo-comercialización), no aquí. Un animal que está en una venta no se corrige desde la ficha (`409`): hay que anular la venta.
- Los animales **importados de la planilla** pueden tener una salida sin fecha (`statusDate: null`): muestre "Fecha desconocida".

### 12.6 Certificado ABSID

| Acción | Endpoint | Permiso |
| --- | --- | --- |
| Subir o reemplazar | `PUT /animals/:id/certificate-file` (multipart, campo `file`) | `animals:update` |
| Ver | `GET /animals/:id/certificate-file` | `animals:read` |
| Quitar | `DELETE /animals/:id/certificate-file` | `animals:update` |

- Formatos: PDF, JPG, PNG o WEBP. Máx. **10 MB**. Valide antes de subir (`accept="application/pdf,image/jpeg,image/png,image/webp"`).
- Datos del archivo: `animal.certificateFile` (nombre, tipo, tamaño, fecha de subida) o `null`.
- **Para verlo** no sirve un `<a href>`, porque el endpoint exige el token. Descárguelo con `fetch` y ábralo como *blob*:

```ts
async function openCertificate(animalId: string) {
  const res = await fetch(`${API_URL}/animals/${animalId}/certificate-file`, {
    headers: { Authorization: `Bearer ${getAccessToken()}` },
  });
  if (!res.ok) throw new Error('No se pudo abrir el certificado');
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
```

Quitar el archivo no borra el código `absidCertificateCode`.

### 12.6.1 Certificado del animal (PDF generado)

Es distinto del certificado ABSID: no se sube, lo **genera el backend** en el momento con toda la información del animal (identificación, foto principal, origen, estado, genealogía de tres generaciones, pesos y registro sanitario). Referencia completa en [API.md → `GET /animals/:id/certificate`](API.md#get-animalsidcertificate).

- **Dónde:** botón "Emitir certificado" en la ficha del animal, visible solo con el permiso `animals:issue-certificate` y **oculto en los animales externos**, que responden `400`.
- **Ver:** `GET /animals/:id/certificate`. **Descargar:** agregue `?download=true`.
- Igual que el certificado ABSID, exige el token: use `fetch` y un *blob*, no un `<a href>` directo.
- Cada clic emite un certificado nuevo, con número propio (header `X-Certificate-Number`) y los datos del momento. Muestre un indicador de carga, porque con foto puede tardar uno o dos segundos.

```ts
async function issueCertificate(animalId: string, download = false) {
  const res = await fetch(
    `${API_URL}/animals/${animalId}/certificate${download ? '?download=true' : ''}`,
    { headers: { Authorization: `Bearer ${getAccessToken()}` } },
  );
  if (!res.ok) throw new Error('No se pudo emitir el certificado');

  const number = res.headers.get('X-Certificate-Number'); // p. ej. SR-20261104-7F3A9C
  const fileName =
    /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
    'certificado.pdf';
  const url = URL.createObjectURL(await res.blob());

  if (download) {
    const link = Object.assign(document.createElement('a'), { href: url, download: fileName });
    link.click();
  } else {
    window.open(url, '_blank');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return number;
}
```

Si usa el cliente HTTP de la [sección 2](#2-cliente-http-tokens-refresh-y-errores), recuerde que esta respuesta **no es JSON**: lea el cuerpo con `res.blob()`.

### 12.7 Ficha, genealogía y crías

Estructura sugerida de la ficha (`GET /animals/:id`):

- **Encabezado:** foto principal, arete, nombre, especie, raza, sexo, edad, estado e insignias (externo, caso especial).
  - **Edad:** use `age` (no la calcule en el navegador): *"11 meses · Recría (Borrego) · Futuro mayor 11–12 m · Dientes de leche"*, con `AGE_STAGE_LABEL`, `AGE_STAGE_COMMON_NAME[stage][species]`, `SHOW_CATEGORY_LABEL` y `DENTITION_LABEL`. Si el animal salió, `age` es a la fecha de salida: diga "tenía". Con `age: null`, "Edad desconocida".
  - **Crecimiento** (junto a los pesos): peso al nacer, pesos ajustados a 90/180/365 días y ganancias diarias (`growth`). Indique el `method` con un ícono o tooltip (`ADJUSTMENT_METHOD_LABEL`); "—" si es `null`. Muestre también el **pico de crecimiento** (`growth.peak`): "Pico: 245 g/día a los 44 días (1 mes, lactante)", con el tramo `fromAgeDays`–`toAgeDays` en un tooltip. En el gráfico de pesos, resalte ese tramo.
- **Datos:** identificación, registros, nacimiento y destete, ingreso, observaciones.
- **Genealogía:** árbol de `GET /animals/:id/pedigree` ([12.7.1](#1271-árbol-genealógico)). No pida la ficha de cada padre para sacar los abuelos: el endpoint trae todo en una sola consulta.
- **Crías:** `GET /animals?parentId=<id>`. Devuelve las crías de la cabaña donde el animal es madre o padre. Funciona igual para un reproductor externo.
- **Fotos:** galería ([sección 13](#13-módulo-fotos-de-animales)).
- **Certificado ABSID:** código y archivo.
- **Categoría genética:** muestre la insignia "Esperada" si `geneticCategoryConfirmed` es `false`, con el botón "Confirmar categoría ABSID" y el historial ([17.7](#177-categoría-genética-esperada-y-confirmada)).
- **Reproducción:** pestaña con montas, partos y resumen ([17.6](#176-pestaña-reproducción-de-la-ficha)).
- **Datos por revisar:** aviso arriba de la ficha si el animal tiene avisos pendientes ([sección 18](#18-módulo-datos-por-revisar)).
- **Botón "Emitir certificado":** PDF con toda la ficha ([12.6.1](#1261-certificado-del-animal-pdf-generado)).
- **Auditoría:** creado y modificado (fecha y usuario).
- **Historial de cambios** (solo con `audit:read`): pestaña con `GET /animals/:id/activity` ([10.3](#103-historial-de-cambios-del-animal)).

### 12.7.1 Árbol genealógico

`GET /animals/:id/pedigree?generations=4` → `Pedigree` (ver [API.md](API.md#get-animalsanimalidpedigree)). Reemplaza la vista actual de padres y abuelos.

```ts
export interface PedigreeTreeNode {
  id: Uuid;
  earTag: string | null;
  name: string | null;
  sex: Sex;
  birthDate: DateOnly | null;
  isExternal: boolean;
  status: AnimalStatus;
  geneticCategory: GeneticCategory | null;
  absidRegistry: string | null;
  breedName: string | null;
  /** 0 = el animal, 1 = padres, 2 = abuelos... */
  generation: number;
  /** null = desconocido. No vienen en la última generación pedida. */
  dam?: PedigreeTreeNode | null;
  sire?: PedigreeTreeNode | null;
  /** Solo en la última generación: tiene padres registrados (se puede ampliar). */
  hasMoreAncestors?: boolean;
}

export interface Pedigree {
  generations: number;
  tree: PedigreeTreeNode;
  completeness: { generation: number; known: number; possible: number }[];
  repeatedAncestors: { id: Uuid; earTag: string | null; name: string | null; occurrences: number }[];
  inbreeding: {
    coefficient: number;
    relationship: string | null;
    commonAncestors: { id: Uuid; earTag: string | null; name: string | null; description: string }[];
  } | null;
}

export const GENERATION_LABEL = ['Animal', 'Padres', 'Abuelos', 'Bisabuelos', 'Tatarabuelos', '5.ª generación', '6.ª generación'];
```

**Dibujo:**
- **Árbol horizontal clásico:** el animal a la izquierda y cada generación en una columna hacia la derecha, con la madre arriba y el padre abajo, unidos con líneas. Encabece cada columna con `GENERATION_LABEL[generation]`.
- **Tamaño de las casillas:** con 4 generaciones hay 16 en la última columna. Use casillas compactas (arete y nombre) y muestre el resto (raza, categoría, ABSID, fecha de nacimiento) en un tooltip o al pasar el mouse. En pantallas angostas, permita desplazarse en horizontal dentro del árbol o use una lista indentada.
- **Contenido de cada casilla:** arete y nombre, enlazados a la ficha (`/animales/:id`); insignia **Externo** si `isExternal`; y la categoría genética.
- **Casilla vacía y punteada** con "Desconocido" cuando `dam` o `sire` es `null`. Con permiso `animals:update`, se puede ofrecer un enlace "Cargar" a la ficha del hijo, para completar la madre o el padre.
- **Ancestros repetidos** (`repeatedAncestors`): resalte todas sus apariciones con el mismo color o borde, y explique al lado: "Aparece 2 veces".
- **Última columna:** si `hasMoreAncestors`, muestre una flecha "…" que amplía el árbol, pidiendo de nuevo con `generations + 1` (máximo 6).

**Arriba del árbol:**
- **Selector de generaciones:** 2 · 3 · **4** · 5 · 6.
- **Completitud:** una barra por generación con `known / possible` (por ejemplo, "Bisabuelos: 2 de 8"). Sirve para ver qué falta cargar.
- **Consanguinidad**, si `inbreeding` no es `null`:
  - con `coefficient` mayor que 0, una alerta: *"Consanguinidad: 25 % — los padres son padre/madre e hijo/a (ancestro común: SA-611 VESUVIO)"*. En naranja si es menor o igual a 6,25 %, en rojo si es mayor;
  - con `coefficient` igual a 0, "Sin consanguinidad en N generaciones".

  Aclare que el cálculo solo ve los ancestros registrados.
- **Crías:** debajo, la lista de crías como hasta ahora (`GET /animals?parentId=<id>`).

### 12.8 Eliminar

`DELETE /animals/:id` (`animals:delete`) → `204`. **Solo para registros cargados por error**: en el diálogo de confirmación explique que para una muerte o venta se usa "Registrar salida". `409` si tiene crías registradas o figura como madre o padre en montas o partos.

### 12.9 Exportar a Excel

`GET /exports/excel?sections=&species=&from=&to=&status=&includeExternal=` (`exports:download`) → archivo `.xlsx`. Contrato completo en [API.md](API.md#exportación-a-excel).

- Botón **"Exportar a Excel"** en el listado de animales (y, si quiere, en Sanidad y Reproducción), visible solo con `exports:download`.
- Diálogo con casillas por sección: **Animales** (`animals:read`), **Registro sanitario** (`health:read`), **Montas y diagnósticos** y **Partos y crías** (`reproduction:read`). Muestre solo las que el usuario puede ver y márquelas todas por defecto. Envíe las marcadas en `sections` separadas por coma (`animals,health`).
- Filtros opcionales: especie, rango de fechas (sanidad, montas y partos) y, para los animales, estado ("Solo inventario actual" = `status=ALIVE`) e "Incluir reproductores externos".
- La descarga necesita el token, así que no sirve un `<a href>`: pida el archivo con `fetch`, conviértalo en `Blob` y descárguelo con `URL.createObjectURL`. El nombre viene en `Content-Disposition`.
- La columna de precio solo sale si el usuario tiene permiso de verlo: no hace falta hacer nada en el frontend.

---

## 13. Módulo: Fotos de animales

Cada animal tiene un historial de fotos. Los archivos están en Garage (almacenamiento compatible con S3), en un bucket privado.

### 13.1 Conceptos

- **Se muestran con URL firmadas y temporales.** Cada foto trae `thumbnailUrl`, `url` y `downloadUrl`. Se usan directamente en `<img src>` o `<a href>`, **sin** token: la firma ya autoriza. Vencen en `urlsExpireAt` (unos 15 minutos).
- **Miniatura:** `thumbnailUrl` es una imagen WEBP de máx. 480 px, para galerías y listados. Use `url` solo para verla en grande, porque el original puede pesar varios MB.
- **Una foto no se reemplaza nunca:** de una foto existente solo se corrigen la descripción y la fecha.
- **Foto principal:** la primera que se sube pasa a ser la principal; aparece como `primaryPhoto` en el listado y la ficha del animal.
- **Fecha de la foto (`takenAt`):** si el usuario no la indica, el backend la toma del EXIF de la cámara (`takenAtSource: "EXIF"`).

### 13.2 Galería

`GET /animals/:animalId/photos?page=&limit=` → `Paginated<AnimalPhoto>`, de la más reciente a la más antigua.

- **Cuadrícula** de `thumbnailUrl`. Bajo cada foto: fecha (`takenAt`, o `uploadedAt` si no tiene), descripción y una estrella si es la principal.
- **Al abrir una foto (visor):** imagen grande con `url`, más estos datos:
  - Subida por **`uploadedBy.fullName`** el **`uploadedAt`** (hora local).
  - Fecha de la foto, con "según la cámara" si `takenAtSource === 'EXIF'`.
  - Dimensiones (`file.width` × `file.height`) y tamaño (`file.sizeBytes`, mostrado en MB).
  - Botones: Descargar (`downloadUrl`), Editar, Marcar como principal, Eliminar (según permisos).
- Use `file.width` y `file.height` para reservar el espacio de la imagen antes de que cargue (`aspect-ratio`).

**URL vencidas.** Si la galería queda abierta más de 15 minutos, las imágenes dan error de carga. Dos opciones:

```ts
// Opción A: refrescar la página de fotos un poco antes de que venzan
const msLeft = new Date(page.items[0].urlsExpireAt).getTime() - Date.now();
setTimeout(reloadPhotos, Math.max(msLeft - 60_000, 0));

// Opción B: al fallar una imagen, pedir la foto otra vez (trae URL nuevas)
<img src={photo.thumbnailUrl} onError={() => refetchPhoto(photo.id)} />
```

No guarde estas URL en `localStorage` ni en caché persistente: vencen.

### 13.3 Subir fotos

`POST /animals/:animalId/photos` (`animal-photos:upload`), `multipart/form-data`, **una foto por petición**:

| Campo | Obligatorio | Regla |
| --- | --- | --- |
| `file` | Sí | JPG, PNG o WEBP, máx. **15 MB** |
| `description` | No | Máx. 500 |
| `takenAt` | No | `YYYY-MM-DD`, no futura ni anterior al nacimiento. Si se omite, se usa la del EXIF. |

```ts
async function uploadPhoto(animalId: string, file: File, description?: string) {
  const form = new FormData();
  form.append('file', file);
  if (description) form.append('description', description);
  // No fije Content-Type: el navegador agrega el boundary del multipart.
  return api<AnimalPhoto>(`/animals/${animalId}/photos`, { method: 'POST', body: form });
}
```

**Varias fotos a la vez:** permita seleccionar varias (`<input type="file" multiple accept="image/jpeg,image/png,image/webp">`) y súbalas **una tras otra**, con el estado de cada una (pendiente, subiendo, lista o error). Que una falle no debe detener las demás.

**Validación antes de subir:**

- Tamaño ≤ 15 MB y tipo JPG/PNG/WEBP.
- **Fotos de iPhone (HEIC):** el backend las rechaza. Conviértalas a JPG en el navegador antes de subirlas, por ejemplo con la librería [`heic2any`](https://www.npmjs.com/package/heic2any), o pida a los usuarios configurar la cámara en "Más compatible".
- Opcional: reducir las fotos muy grandes en el navegador antes de subirlas, para ahorrar datos en conexiones lentas del campo.

**Barra de progreso:** `fetch` no informa el avance de la subida. Para una barra de progreso use `XMLHttpRequest` (evento `upload.onprogress`) o axios (`onUploadProgress`) solo para este endpoint.

**Errores:**

| Respuesta | Mensaje sugerido |
| --- | --- |
| `400` | El `message` del backend (formato no admitido, fecha inválida). |
| `409` `DUPLICATE_PHOTO` | "Esta foto ya está en el historial", con un enlace a `body.photoId`. |
| `413` | "La foto supera los 15 MB". |

### 13.4 Editar, foto principal y eliminar

| Acción | Endpoint | Permiso |
| --- | --- | --- |
| Corregir descripción o fecha | `PATCH /animals/:animalId/photos/:photoId` con `{ description?, takenAt? }` (`null` vacía) | `animal-photos:upload` |
| Marcar como principal | `PUT /animals/:animalId/photos/:photoId/primary` (sin body) | `animal-photos:upload` |
| Eliminar | `DELETE /animals/:animalId/photos/:photoId` → `204` | `animal-photos:delete` |

- Después de **marcar como principal** o **eliminar**, recargue la galería y la ficha del animal: cambia la principal y, al eliminar la principal, la más reciente pasa a serlo.
- Eliminar quita la foto del historial (el registro se conserva para auditoría). Pida confirmación.

---

## 14. Módulo: Control de peso

Pestaña **"Pesajes"** en la ficha del animal, y pantalla de **jornada de pesaje** para pesar un lote.

### 14.1 Historial y curva

`GET /animals/:animalId/weighings` (`animals:read`) → `Weighing[]`, del más antiguo al más reciente.

- **Tabla:** fecha, motivo (`WEIGHING_TYPE_LABEL`), peso, edad (`ageDays`; en meses si es grande), diferencia (`changeKg`), ganancia diaria (`dailyGainG`, g/día), condición corporal, "estimado" y observaciones.
- **Gráfico:** peso (eje Y) por fecha o por edad (eje X). Es la vista más útil para comparar el crecimiento.
- La ficha del animal ya trae `birthWeightKg`, `weaningWeightKg` y `lastWeighing` para el encabezado.

### 14.2 Registrar y corregir

`POST /animals/:animalId/weighings` · `PATCH /animals/:animalId/weighings/:id` · `DELETE …` (`weighings:write`)

| Campo | Regla en el formulario |
| --- | --- |
| `weighedAt` | Fecha, por defecto hoy. No futura. |
| `weightKg` | Número > 0, hasta 999.99, 2 decimales. |
| `type` | Select con `WEIGHING_TYPE_LABEL`. Oculte "Nacimiento" o "Destete" si el animal ya los tiene (el backend responde `409 DUPLICATE_WEIGHING_TYPE`). |
| `bodyConditionScore` | Opcional: 1, 1.5 … 5. |
| `isEstimated` | Casilla "Peso aproximado (sin balanza)". |
| `nextWeighingAt` | Opcional: "Próximo pesaje". Genera un recordatorio. |
| `notes` | Observaciones. |

**Advertencias:** si la respuesta trae `warnings` (p. ej. "Bajó 23 % desde el pesaje del…"), el pesaje **ya se guardó**. Muéstrelas con dos opciones: "Corregir" (abre la edición) o "Está bien".

### 14.3 Jornada de pesaje (lote)

`POST /weighings/batch` (`weighings:write`): una fecha y un motivo para todos, y una fila por animal (peso, condición corporal, nota). Hasta 500 animales.

- **Pantalla sugerida:** elegir fecha y motivo → buscar o filtrar animales (por ejemplo, los vivos nacidos en un rango, para un destete) → tabla editable con el peso de cada uno → "Guardar jornada".
- **Todo o nada:** si responde `400` con `errors: [{ animalId, message }]`, marque esas filas en rojo con su mensaje. No se guardó ninguna.
- Si responde `201`, muestre los `warnings` de cada fila.

---

## 15. Módulo: Registro sanitario y productos veterinarios

### 15.1 Catálogo de productos

Pantalla de administración (`veterinary-products:manage`). El listado lo ve quien tenga `health:read`.

- `GET /veterinary-products?search=&category=&isActive=true` alimenta los selects del registro sanitario (solo activos).
- **Formulario:** nombre, categoría (`PRODUCT_CATEGORY_LABEL`), principio activo, concentración, laboratorio, presentación, unidad de dosis, vía habitual, indicaciones, especies (ovinos / caprinos), **días de retiro de carne** y de leche, receta, refrigeración y notas.
- Destaque los **días de retiro**: de ellos depende el bloqueo de la faena.
- Eliminar solo funciona si el producto no se usó (`409`); ofrezca "Desactivar".

### 15.2 Historial sanitario del animal

Pestaña **"Sanidad"** en la ficha: `GET /health-records?animalId=<id>&page=&limit=` (`health:read`), del más reciente al más antiguo.

- **Columnas:** fecha (con "≈" si `isDateEstimated`), tipo (`HEALTH_TYPE_LABEL`), producto, dosis (`doseQuantity` + `DOSE_UNIT_LABEL`), vía, enfermedad / objetivo, responsable, retiro hasta (`meatWithdrawalEndsOn`) y próxima dosis.
- **Filtros:** categoría (Sanitario / Manejo), tipo y rango de fechas.
- Si `animal.withdrawal` no es `null`, muestre en el encabezado de la ficha la alerta **"En período de retiro hasta el …"**.

### 15.3 Registrar un evento

Hay tres formas de registrar, todas con `health:write`:

| Endpoint | Animales | Aplicaciones | Úsela para |
| --- | --- | --- | --- |
| `POST /health-records` | 1 | 1 tipo, 1 producto | Un registro suelto (por ejemplo, desde la ficha) |
| `POST /health-records/batch` | Hasta 500 | 1 tipo, 1 producto | Aplicación masiva con **dosis distinta por animal** ([15.4](#154-aplicación-masiva)) |
| `POST /health-records/events` | 1 a 500 | Hasta 10 (varios tipos y productos) | **Formulario principal**: varias cosas a la vez, a uno o varios animales (ver "Evento con varias aplicaciones" más abajo) |

En las tres, los tipos se ofrecen por separado (Vitaminas y Minerales son dos tipos). `VITAMINS_MINERALS` no se ofrece: si se envía, responde `400`.

`POST /health-records` (`health:write`). El formulario cambia según la categoría del tipo elegido:

- **Sanitario:** producto (select de activos; al elegirlo, precargue la unidad y la vía del producto), dosis + unidad, vía, enfermedad / objetivo, responsable, lote y próxima dosis.
- **Manejo** (esquila, pezuñas, procedimiento): sin producto ni dosis, salvo que se use alguno.
- **Limpieza de corral:** **sin animal**. Lugar (corral), producto (desinfectante) y próxima limpieza. Regístrela desde una pantalla de "Eventos generales", no desde la ficha del animal.

Además:

- "La fecha no es exacta" es la casilla `isDateEstimated`.
- Si el producto tiene retiro, avise antes de guardar: "Este animal no podrá faenarse hasta el …" (`appliedAt` + `meatWithdrawalDays`).

#### Evento con varias aplicaciones

Para registrar varias cosas a la vez (por ejemplo, desparasitación + vitaminas + minerales), use `POST /health-records/events`. Recomendado como formulario principal:

1. **Fecha**, responsable, lugar y observación del evento.
2. **Animales:** uno (desde la ficha) o varios (selector con búsqueda, hasta 500).
3. **Tipos:** casillas con los tipos individuales; se pueden marcar varios. Vitaminas y minerales son dos tipos. **No ofrezca `VITAMINS_MINERALS`**: existe solo en los registros antiguos, que se muestran tal cual en el historial. Al editar uno de ellos, muestre su tipo pero no lo ofrezca para otros registros.
4. **Aplicaciones:** por cada tipo marcado, una o más filas con producto, dosis + unidad, vía, lote, enfermedad y próxima dosis. Botón "+ Agregar producto" en cada tipo. No repita el mismo tipo con el mismo producto (`400`).
5. **Guardar:** envíe `applications` con una fila por producto (o una sin producto, si el tipo no lleva). La respuesta trae `eventId` y los registros creados.

- Limpieza de corral: va sola y sin animales.
- Si responde `400` con `errors`, marque los animales que fallaron; no se guardó nada.
- En el historial, agrupe las filas con el mismo `eventId` y muéstrelas como un solo evento ("Desparasitación + Vitaminas + Minerales"). `GET /health-records?eventId=...` trae el evento completo.

### 15.4 Aplicación masiva

`POST /health-records/batch`: el mismo evento (vacuna, desparasitación, baño) para un grupo, con dosis opcional por animal. Hasta 500 animales; todo o nada, igual que la jornada de pesaje (`errors` por animal). Es de **un solo tipo y un solo producto**; para varias aplicaciones a un grupo use `POST /health-records/events` (sin dosis por animal: la dosis es la de cada aplicación).

### 15.5 Eventos generales

`GET /health-records?general=true` lista las limpiezas de corral y los demás eventos de instalaciones que se agreguen.

### 15.6 Protocolo de crías

Manejo sanitario de cada recién nacido según sus días de vida (Selenio a las 24 horas, Complejo B a los 5 días, Porcidin y pasta probiótica a los 15, Porcidin y minerales a los 60, y el destete a los 90). Referencia en [API.md](API.md#protocolo-de-recién-nacidos).

- **Dónde:** menú **Sanidad › Protocolo de crías** (`/sanidad/protocolo-crias`), con `health:read`. Dos pestañas:
  - **Pendientes:** `GET /newborn-protocol/pending`. Totales (atrasados, para hoy, próximos) que filtran al tocarlos; filtros por estado, paso, especie y corral. Cada fila es una cría × paso, con sus productos como chips (pendiente, ✓ aplicado, tachado si se omitió).
  - **Protocolo:** `GET /newborn-protocol`. La fecha "Nacidas desde" (`PUT /newborn-protocol/settings`) y la tabla de pasos con sus productos y dosis. Avise los productos **sin ligar al catálogo** o **que no están en el inventario**: se registran, pero no descuentan stock. Editar, desactivar y borrar (solo si no tiene aplicaciones) piden `health:protocol`.
- **Registrar** (`health:write`): por fila, o eligiendo varias filas **del mismo paso** ("Elegir todas de este paso") y "Registrar para N". El diálogo muestra cada producto del paso con **Aplicar** / **No se aplica**:
  - Aplicar: producto (el del protocolo u otro del catálogo autorizado para la especie) y dosis, precargados.
  - No se aplica: motivo obligatorio.
  - Fecha (no futura), "Aplicado por", observaciones y "Descontar las dosis del inventario" (marcado).
  - Envía `POST /newborn-protocol/apply`. Si el `400` trae `errors`, muestre la cría y el mensaje. Si la respuesta trae `notDeducted` o `alreadyDone`, muestre el resumen antes de cerrar.
  - Lo que la cría ya tiene registrado no se vuelve a ofrecer.
- **Ficha del animal**, pestaña Sanidad: tarjeta **Protocolo de crías** (`GET /newborn-protocol/animals/:id`) con cada paso, su fecha y estado, lo aplicado ("Aplicado el …") y lo omitido con su motivo. "Registrar" en los pasos pendientes y "Deshacer" en lo registrado (`DELETE /newborn-protocol/applications/:id`: si estaba aplicado, borra el registro sanitario y devuelve la dosis al inventario). No se muestra si la cría no sigue el protocolo y no tiene nada registrado.
- Lo aplicado aparece en el historial sanitario como un evento más. Borrar ese registro desde el historial también vuelve el paso a pendiente.

---

## 16. Recordatorios en el inicio

`GET /reminders?until=YYYY-MM-DD` → `Reminders`. Por defecto trae lo de los próximos 7 días, más los atrasados.

- **Tarjeta "Próximos pesajes":** arete, nombre, fecha programada y último peso. En rojo los atrasados (`overdue`). Al tocar uno, abra el formulario de pesaje del animal.
- **Tarjeta "Próximas dosis":** tipo, producto, enfermedad, animal o corral, y fecha. Al tocar uno, abra el formulario del evento con los datos precargados.
- **Tarjeta "Diagnósticos de preñez"** (con `reproduction:read`): hembra, macho, fecha de monta y desde cuándo diagnosticar (`checkFrom`). En rojo si `overdue` (pasaron 45 días). Al tocar uno, abra el diagnóstico de esa monta.
- **Tarjeta "Partos próximos"** (con `reproduction:read`): hembra, fecha probable, estado y fetos esperados. Por defecto, los próximos 15 días. En rojo los atrasados: la hembra pasó la fecha sin parto registrado.
- Un recordatorio desaparece solo cuando se registra lo que corresponde: un pesaje posterior, un evento posterior del mismo tipo, un diagnóstico o el parto. No hay que marcarlo como hecho.
- Muestre un contador en el menú (p. ej. "3 atrasados") consultando este endpoint al cargar la aplicación.

---

## 17. Módulo: Reproducción

Montas, diagnósticos de preñez, abortos y partos. Reglas y respuestas en [API.md](API.md#reproducción).

### 17.1 Conceptos

- **Monta:** una hembra de la cabaña con un macho, propio o externo. Hay dos tipos: **monta dirigida** e **inseminación artificial**. En la inseminación el padre siempre es un reproductor externo, y se anota el código de la pajuela.
- **Estado:** lo calcula la API y el frontend solo lo muestra.
  - **Sin diagnóstico → Preñada o Vacía**, según el último diagnóstico.
  - **Preñada → Parió o Abortó.**
- **Una monta abierta por hembra:** mientras la monta está "Sin diagnóstico" o "Preñada", la hembra no puede tener otra.
- **Parto:** de 1 a 4 crías. Las vivas se crean como animales; las muertas solo cuentan para las estadísticas.
- **Categoría de la cría:** al registrar el parto, la API calcula la categoría **esperada** según los padres (por ejemplo, BASE × PO = G1). Queda pendiente hasta que ABSID la confirme.

### 17.2 Listado de montas

`GET /breeding/services` con pestañas por estado:

| Pestaña | `status` |
| --- | --- |
| Sin diagnóstico | `PENDING` |
| Preñadas | `PREGNANT` |
| Vacías | `EMPTY` |
| Paridas | `BIRTHED` |
| Abortos | `ABORTED` |
| Madre muerta | `DAM_DIED` |

- **Columnas:** ingreso (`serviceDate`), salida (`exitDate`), hembra, macho (con insignia "Externo"), tipo, ecografía, estado, fecha probable de parto y categoría esperada de la cría.
- **Ecografía:** el último elemento de `checks` (vienen del más antiguo al más reciente): "Preñada · 2 fetos" o "Vacía", con su fecha. Si fue por observación, indíquelo. Sin diagnósticos, "—".
- **Insignia "Autorizada con parentesco"** cuando `kinshipOverride` no es `null`. El filtro `kinshipOverride=true` sirve para auditarlas.
- **Filtros:** especie, tipo, rango de fechas y `animalId`. Use un buscador de animales para `animalId`.

### 17.3 Registrar una monta

Formulario: hembra (buscador de hembras vivas de la cabaña), macho (buscador de machos propios y externos), tipo, fecha de ingreso, fecha de salida (opcional; la monta puede durar 2 o 3 días; no aplica a la inseminación), pajuela (solo en inseminación) y observaciones. No se pide quién la hizo: el detalle muestra "Registrada por" con el usuario que la cargó.

**Revisión en vivo:** apenas estén elegidos la hembra, el macho, el tipo y la fecha, llame a `POST /breeding/check` (con un *debounce* de 300 ms al cambiar la fecha) y muestre un panel con:

- **Bloqueos** (`blocks`), en rojo, con su mensaje. Mientras haya uno, el botón "Guardar" queda deshabilitado. La excepción es el parentesco, que se puede autorizar (ver más abajo).
- **Avisos** (`warnings`), en amarillo, como genealogía incompleta o categoría sin confirmar. No impiden guardar.
- **Categoría esperada de la cría**, por ejemplo "La cría será **G1**". Agregue "↑ sube de categoría" si `categoryUpgrade` es verdadero.
- **Fecha probable de parto.**
- **Parentesco:** la relación y la consanguinidad, en %. Si la hay, también la lista de ancestros comunes, cada uno con su `description` y un enlace a su ficha.

**Si hay parentesco** (bloqueo `KINSHIP_CONFLICT`):
- Con el permiso `reproduction:override-kinship`, muestre "Autorizar de todos modos". Debe abrir un diálogo que exija la justificación (de 10 a 500 caracteres) y envíe `overrideKinship: true` y `overrideReason`.
- Sin el permiso, muestre: "Solo un administrador puede autorizar esta monta".

La revisión no reemplaza las validaciones de la API. Al guardar, maneje también estas respuestas, porque los datos pueden cambiar entre la revisión y el guardado:

| Respuesta | Qué hacer |
| --- | --- |
| `409 OPEN_SERVICE` | Mostrar el mensaje con un enlace a la monta abierta (`serviceId`) |
| `409 KINSHIP_CONFLICT` | Mostrar el parentesco (`kinship`) y, si `canOverride`, la opción de autorizar |
| `403` | Falta `reproduction:override-kinship` para autorizar |

Después de guardar, muestre los `warnings` de la respuesta.

### 17.4 Ficha de la monta

`GET /breeding/services/:id`. Muestra los datos de la monta, la línea de tiempo de diagnósticos y las acciones según el estado:

| Estado | Acciones |
| --- | --- |
| Sin diagnóstico o Preñada | Registrar diagnóstico · Registrar aborto · **Registrar muerte de la madre** · Registrar parto · Editar · Eliminar |
| Vacía | Registrar diagnóstico · Registrar parto · Editar · Eliminar |
| Parió | Ver parto · Editar observaciones |
| Abortó | Anular aborto · Editar observaciones |
| Madre muerta | Anular muerte · Editar observaciones |

- **Diagnóstico:** fecha, método (ecografía u observación), resultado y número de fetos. El número de fetos solo aparece si el resultado es "Preñada".
- Cada diagnóstico tiene un botón "Eliminar", para corregir errores.
- **Editar:** solo las fechas de ingreso y salida, la pajuela y las observaciones. Para cambiar la pareja hay que eliminar la monta y registrarla de nuevo; dígalo en la pantalla.
- **Eliminar:** no se ofrece si la monta tiene parto (la API responde `409`).

#### Muerte de la madre durante la gestación

- **Botón "Registrar muerte de la madre"**, solo en Sin diagnóstico o Preñada, y solo si el usuario tiene `reproduction:write` **y** `animals:change-status`.
- **Diálogo:** fecha (obligatoria, no futura), causa en texto (opcional) y "Causa de muerte" (`deathCause`, select con `DEATH_CAUSE_LABEL`; pídala igual que en la salida del inventario). Antes de confirmar, avise: *"La hembra pasará a **Muerto** en el inventario."* Si `expectedFetusCount` tiene valor, agregue: *"Se registrarán N fetos perdidos."*
- **Envío:** `POST /breeding/services/:id/dam-death`. La respuesta es la monta actualizada (`status: 'DAM_DIED'`). Invalide también las consultas del animal (ficha, inventario), porque su estado cambió.
- **En la ficha:** muestre una franja con la fecha, la causa y, si `damDeath.lostFetuses` tiene valor, "N fetos perdidos". Si `confirmedPregnancy` es `false`, aclare "sin preñez confirmada".
- **"Anular muerte":** confirme con *"La hembra volverá a estar Viva en el inventario."* y envíe `DELETE /breeding/services/:id/dam-death`.
- Si la muerte se registra desde el inventario ("Registrar salida → Muerto") y la hembra tiene una monta abierta, la API cierra la monta sola. Si la fecha es anterior a la monta, la API responde `400` con un mensaje que lo explica: muéstrelo en el formulario de salida.

### 17.5 Registrar un parto

Desde la ficha de una monta: `POST /breeding/services/:id/birth`. Desde el menú, para un parto sin monta registrada: `POST /breeding/births`, con hembra y macho opcional.

- **Encabezado:** fecha del parto, tipo de parto (normal, asistido o cesárea) y observaciones.
- **Crías:** una fila por cría, con los botones "Agregar cría" (hasta 4) y "Quitar". Precargue tantas filas como fetos indicó la ecografía (`expectedFetusCount`).

| Campo de la fila | Cría viva | Cría muerta |
| --- | --- | --- |
| ¿Nació viva? | sí | no |
| Sexo | obligatorio | opcional |
| Arete | obligatorio | no se muestra |
| Peso al nacer | opcional (se registra como pesaje de nacimiento) | opcional |
| Nombre, raza, color, observaciones | opcionales (la raza por defecto es la de la madre) | no se muestran |

- Muestre en vivo "Simple", "Gemelos" o "Trillizos" según el número de filas.
- Si la monta tenía categoría esperada, muestre "Las crías vivas se registrarán como **G1 (esperada)**".

Respuestas:

| Respuesta | Qué hacer |
| --- | --- |
| `201` | Resumen del parto con enlaces a las fichas de las crías creadas, más los `warnings` |
| `409 DUPLICATE_IDENTIFIER` | Marcar el arete repetido en la fila de esa cría |
| `409 BIRTH_TOO_CLOSE` | La madre ya tiene un parto cercano: enlace a ese parto (`birthId`) |
| `409 OPEN_SERVICE` (parto sin monta) | Ofrecer "Registrar el parto en la monta abierta" (`serviceId`) |
| `400` | Mostrar el mensaje (por ejemplo, una cría viva sin sexo) |

Listado de partos: `GET /breeding/births`, con filtros por tipo de parto (`litterSize`), fechas e históricos. Marque los históricos con la insignia "Histórico": se reconstruyeron de los datos cargados y no tienen monta.

### 17.6 Pestaña "Reproducción" de la ficha

`GET /animals/:animalId/reproduction` (`reproduction:read`):

- **Resumen:** partos, crías (vivas y totales), partos múltiples, promedio de crías por parto y último parto. En hembras, también la monta abierta: "Preñada de 135 HERCULES, parto probable el 25/09/2026".
- **Montas:** como madre o padre, con su estado y su enlace.
- **Partos:** como madre o padre, con las crías enlazadas. Si el animal nació en un parto registrado, muestre "Nació en un parto doble con…" y los hermanos.
- **Botón "Nueva monta"** en hembras vivas sin monta abierta (`reproduction:write`), con la hembra precargada.

### 17.7 Categoría genética esperada y confirmada

- En listados y fichas, distinga la categoría **esperada** (`geneticCategoryConfirmed: false`) con un estilo diferente, por ejemplo "G1 · esperada" en gris.
- **Confirmar:** botón en la ficha, con el permiso `animals:confirm-genetic-category`. Abre un diálogo con la categoría (precargada con la esperada, editable si ABSID asignó otra), la fecha, el código de certificado y las observaciones. Envía `POST /animals/:id/genetic-category/confirm`.
- **Historial:** `GET /animals/:id/genetic-category/history`, como una lista "de → a", con el origen (`GENETIC_CATEGORY_CHANGE_LABEL`), la fecha y el certificado.
- Editar la categoría en el formulario del animal también la deja confirmada, y queda en el historial como "Editada a mano".

### 17.8 Indicadores

`GET /breeding/stats?species=SHEEP&from=2026-01-01&to=2026-12-31`:

- **Tarjetas:** fertilidad (%), prolificidad (crías por parto), partos múltiples (%), mortalidad al nacer (%) e intervalo entre partos (días).
- **Madres muertas en gestación:** `services.damDeaths.total`, con el detalle de preñez confirmada (`confirmedPregnant`) y fetos perdidos (`lostFetuses`).
- **Gráfico de barras** con los partos por número de crías (`byLitterSize`).
- **Tabla de machos:** montas, concepciones, partos y crías vivas.
- Un indicador `null` (sin datos suficientes) se muestra como "—".

---

## 18. Módulo: Datos por revisar

Avisos sobre datos que el personal tiene que verificar y corregir. Por ejemplo, las madres, padres y fechas que no coinciden entre la planilla de montas y el sistema. Referencia en [API.md](API.md#revisión-de-datos).

- **Aviso en la ficha:** en la ficha del animal, del parto y de la monta, `GET /reviews?entityType=…&entityId=…&status=OPEN`. Si hay avisos, se muestra un recuadro ámbar "Datos por revisar" arriba del contenido. Cada aviso muestra:
  - el tipo (`REVIEW_CATEGORY_LABELS`) y el origen;
  - el texto, que ya dice qué hacer;
  - los demás registros involucrados, con su `role` y un enlace a su ficha;
  - el botón "Marcar como corregido".
- **Marca en los listados:** `GET /reviews/open-targets?entityType=…`, una sola vez por tipo. Las filas cuyo id aparece llevan la marca "Revisar". Esto aplica a animales, partos y montas.
- **Menú "Datos por revisar":** todos los avisos, con filtros por estado (pendientes por defecto), tipo y texto. Los corregidos muestran la resolución y el botón "Reabrir".
- **Marcar como corregido:** abre un diálogo que pide qué se corrigió (de 5 a 1000 caracteres) y envía `POST /reviews/:id/resolve`. Después, invalide las consultas de avisos.
- Corregir el dato **no** cierra el aviso: el personal corrige en la ficha y luego marca el aviso.

```ts
export type ReviewCategory = 'PARENTAGE' | 'MISSING_RECORD' | 'DATES' | 'IDENTIFIER' | 'OTHER';
export type ReviewEntityType = 'ANIMAL' | 'BIRTH' | 'BREEDING_SERVICE';

export interface DataReview {
  id: Uuid; category: ReviewCategory; message: string; source: string | null;
  status: 'OPEN' | 'RESOLVED'; resolution: string | null; resolvedAt: DateTime | null; resolvedBy: Uuid | null;
  targets: { entityType: ReviewEntityType; entityId: Uuid; role: string | null; label: string; exists: boolean }[];
  createdAt: DateTime; createdBy: Uuid | null; updatedAt: DateTime; updatedBy: Uuid | null;
}

export const REVIEW_CATEGORY_LABEL: Record<ReviewCategory, string> = {
  PARENTAGE: 'Madre o padre',
  MISSING_RECORD: 'Falta un registro',
  DATES: 'Fechas',
  IDENTIFIER: 'Identificación',
  OTHER: 'Otro',
};
```

---

## 19. Módulo: Copias de seguridad

`GET /backups/download` (`backups:create`) descarga un `.tar.gz` con **todo el sistema**: la base de datos completa y todas las fotos y certificados. Detalle en [API.md](API.md#get-backupsdownload).

- **Dónde:** una pantalla **Sistema → Copias de seguridad** (o un botón en la configuración), visible solo con `backups:create`.
- **Qué mostrar:** un botón "Descargar copia de seguridad" y un texto que diga que el archivo contiene **datos reales y confidenciales** (usuarios, animales, registro sanitario), y que se debe guardar en un lugar seguro, fuera del servidor.
- **Puede tardar:** la base se vuelca antes de que empiece la descarga. Mientras tanto, deshabilite el botón y muestre "Generando copia de seguridad...". Con muchas fotos, el archivo puede pesar cientos de MB.
- **`409`:** ya hay otra copia en curso. Muestre "Ya se está generando una copia de seguridad; espere a que termine".

El endpoint exige el token en la cabecera `Authorization`, así que se descarga con `fetch` + `Blob`, igual que el certificado ([12.6.1](#1261-certificado-del-animal-pdf-generado)). Para respaldos de cientos de MB funciona igual; solo ocupa esa memoria mientras dura la descarga.

```ts
async function downloadBackup() {
  const res = await fetch(`${API_URL}/backups/download`, {
    headers: { Authorization: `Bearer ${getAccessToken()}` },
  });
  if (res.status === 409) {
    throw new Error('Ya se está generando una copia de seguridad. Espere a que termine.');
  }
  if (!res.ok) throw new Error('No se pudo generar la copia de seguridad');

  const fileName =
    /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
    'santa-rosa-respaldo.tar.gz';
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement('a'), { href: url, download: fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
```

Si el token vence durante una descarga larga, no pasa nada: el token se valida solo al empezar.

### 19.1 Restaurar

Sección en la misma pantalla, visible solo con `backups:restore`. Detalle en [API.md](API.md#restaurar).

1. **Elegir el respaldo:**
   - **Desde un archivo:** un `<input type="file" accept=".tar.gz">` y el botón "Verificar respaldo", que envía `POST /backups/restore/upload` (FormData, campo `file`). Mientras sube y verifica, muestre "Subiendo y verificando...".
   - **Desde la carpeta del servidor:** tabla de `GET /backups/files`, con el botón "Preparar" (`POST /backups/restore/server-file`). Es la forma de volver atrás con el respaldo `antes-de-restaurar-…`, y la de restaurar archivos demasiado grandes para subirlos.
2. **Revisar y confirmar:** con la vista previa, muestre el archivo, **la fecha del respaldo**, quién lo generó, el tamaño de la base y la cantidad de archivos. Si `pendingMigrations` no está vacío, avise que se aplicarán actualizaciones de la base. Agregue también:
   - una advertencia en rojo: se reemplazan **todos** los datos y se pierde lo cargado después de esa fecha;
   - un campo "Escriba RESTAURAR para confirmar", con el botón "Restaurar" deshabilitado hasta que coincida;
   - el botón "Cancelar" (`DELETE /backups/restore/:restoreId`).
3. **Restaurar:** `POST /backups/restore/:restoreId/confirm`. Puede tardar varios minutos: deshabilite todo y muestre "Restaurando... no cierre esta pestaña".
4. **Al terminar:** muestre el resultado y el nombre del respaldo previo (`safetyCopy.fileName`). Después, un botón "Volver a ingresar" que limpie la caché de consultas y cierre la sesión: los usuarios y sesiones ahora son los del respaldo.

| Respuesta | Qué mostrar |
| --- | --- |
| `400` | El mensaje (archivo dañado, no es un respaldo, palabra incorrecta). |
| `409 BACKUP_FROM_NEWER_VERSION` | El mensaje: hay que actualizar el sistema antes de restaurar ese respaldo. |
| `409` | Hay un respaldo en curso: reintente en unos minutos. |
| `413` | El archivo es demasiado grande para subirlo: cópielo a la carpeta de respaldos del servidor y restáurelo desde allí. |
| `404` al confirmar | La restauración venció (30 minutos) o se descartó: vuelva al paso 1. |

---

## 20. Módulo: Notificaciones y controles

Avisos en una **campana** y como **notificaciones push** del navegador, una pantalla de **Controles** (destete, peso y sanidad) donde se registra o se justifica lo atrasado, y la configuración de los intervalos. Referencia en [API.md](API.md#notificaciones-y-controles).

### 20.1 Tipos

```ts
export type NotificationType = 'BIRTH_UPCOMING' | 'WEANING_DUE' | 'WEIGHING_DUE' | 'HEALTH_DUE' | 'GENERAL_VACCINATION' | 'QUARANTINE_DONE' | 'INSTALLMENT_DUE' | 'NEWBORN_PROTOCOL_DUE';
export type ControlType = 'WEANING' | 'WEIGHING' | 'HEALTH';
export type ControlState = 'OVERDUE' | 'TODAY' | 'UPCOMING' | 'LATER';

export interface NotificationTarget {
  type: 'BREEDING_SERVICE' | 'CONTROLS' | 'LOCATION' | 'ANIMAL_GROUP' | 'SALE' | 'NEWBORN_PROTOCOL';
  /** Id de la monta (BREEDING_SERVICE), de la ubicación (LOCATION), del lote (ANIMAL_GROUP) o de la venta (SALE). */
  id: Uuid | null;
  /** Tipo de control (CONTROLS) o estado de los pendientes del protocolo de crías (NEWBORN_PROTOCOL). */
  filter: ControlType | 'OVERDUE' | 'TODAY' | null;
}

export interface AppNotification {
  id: Uuid;
  type: NotificationType;
  title: string;
  body: string;
  target: NotificationTarget | null;
  createdAt: DateTime;
  readAt: DateTime | null;
}

export interface ControlItem {
  animalId: Uuid;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: Sex;
  birthDate: DateOnly | null;
  /** Último pesaje o registro sanitario (null en el destete). */
  lastDate: DateOnly | null;
  baseDueDate: DateOnly;
  /** Vencimiento vigente (el reprogramado si hay justificación). */
  dueDate: DateOnly;
  state: ControlState;
  daysOverdue: number;
  justification: {
    reason: string;
    nextDueDate: DateOnly | null;
    createdAt: DateTime;
    createdBy: Uuid | null;
  } | null;
}

export interface ControlCounts {
  overdue: number;
  today: number;
  upcoming: number;
  enteringUpcoming: number;
  newlyOverdue: number;
}

export interface ControlJustification {
  id: Uuid;
  animalId: Uuid;
  type: ControlType;
  resolvedDueDate: DateOnly;
  /** null = destete cerrado. */
  nextDueDate: DateOnly | null;
  reason: string;
  createdAt: DateTime;
  createdBy: Uuid | null;
  createdByName: string | null;
}

export interface NotificationSettings {
  weighingIntervalMonths: number;   // 1–24
  healthIntervalMonths: number;     // 1–24
  weaningAgeMonths: number;         // 1–12
  weaningTrackingFrom: DateOnly;
  upcomingDays: number;             // 1–30
  runHour: number;                  // 0–23
  generalVaccinationDate: DateOnly | null;      // vacunación general programada
  generalVaccinationIntervalMonths: number;     // 1–36
  nextGeneralVaccinationDate: DateOnly | null;  // solo lectura: la próxima de la serie
  lastRunOn: DateOnly | null;
  updatedAt: DateTime;
  updatedBy: Uuid | null;
}

export const CONTROL_LABEL: Record<ControlType, string> = {
  WEANING: 'Destete',
  WEIGHING: 'Control de peso',
  HEALTH: 'Control sanitario',
};

export const CONTROL_STATE_LABEL: Record<ControlState, string> = {
  OVERDUE: 'Atrasado',
  TODAY: 'Hoy',
  UPCOMING: 'Próximo',
  LATER: 'Más adelante',
};

/** Permiso para ver y justificar cada control. */
export const CONTROL_PERMISSION: Record<ControlType, Permission> = {
  WEANING: PERMISSIONS.WEIGHINGS_WRITE,
  WEIGHING: PERMISSIONS.WEIGHINGS_WRITE,
  HEALTH: PERMISSIONS.HEALTH_WRITE,
};

/** Pantalla a la que lleva una notificación (también la usa el service worker). */
export function notificationUrl(target: NotificationTarget | null): string {
  if (target?.type === 'BREEDING_SERVICE' && target.id) return REPRODUCTION_ROUTES.serviceDetail(target.id);
  if (target?.type === 'CONTROLS') return `/controles?tipo=${target.filter ?? 'WEANING'}`;
  if (target?.type === 'LOCATION' && target.id) return `/ubicaciones/${target.id}`;
  if (target?.type === 'ANIMAL_GROUP' && target.id) return `/lotes/${target.id}`;
  if (target?.type === 'SALE' && target.id) return SALES_ROUTES.detail(target.id);
  if (target?.type === 'NEWBORN_PROTOCOL') return `/sanidad/protocolo-crias${target.filter ? `?estado=${target.filter}` : ''}`;
  return '/notificaciones';
}
```

### 20.2 Campana

- **Ícono 🔔 en la barra superior,** visible para todos los usuarios, con el número de `GET /notifications/unread-count` (oculto si es 0; "99+" si pasa de 99).
- **Actualización del número:**
  - al cargar la aplicación;
  - **cada 60 segundos** mientras la pestaña está visible (`document.visibilityState === 'visible'`);
  - al volver a la pestaña;
  - cuando llega un push (ver 20.3).
- **Al abrirla:** un panel con las 10 últimas (`GET /notifications?limit=10`). Las no leídas van resaltadas, con título, texto y tiempo relativo ("hace 2 h"). Debajo, los enlaces "Marcar todas como leídas" (`POST /notifications/read-all`) y "Ver todas".
- **Al tocar una:** márquela como leída (`PATCH /notifications/:id/read`) y vaya a `notificationUrl(target)`.
- **Pantalla `/notificaciones`:** la lista completa paginada, con un filtro "Solo no leídas" (`unreadOnly=true`).
- **Ícono por tipo:**
  - parto: corazón o cría;
  - destete: biberón;
  - peso: balanza;
  - sanidad: escudo o jeringa.

### 20.3 Notificaciones push (en el navegador)

Llegan aunque la página esté cerrada. Funcionan en Chrome, Edge y Firefox (Windows, Android). En iPhone y iPad solo funcionan si el usuario agrega la página a la pantalla de inicio (iOS 16.4 o posterior). Requieren HTTPS, que ya hay en producción, o `localhost`.

**1. Service worker: `public/sw.js`.** Se sirve desde la raíz del sitio y sin caché (el `location /` de nginx ya pone `no-cache`).

```js
// public/sw.js — recibe los push y abre la pantalla al tocarlos.
const ROUTES = {
  BREEDING_SERVICE: (t) => `/reproduccion/montas/${t.id}`,
  CONTROLS: (t) => `/controles?tipo=${t.filter ?? 'WEANING'}`,
};
const urlFor = (target) => (target && ROUTES[target.type] ? ROUTES[target.type](target) : '/notificaciones');

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil((async () => {
    await self.registration.showNotification(data.title ?? 'Santa Rosa', {
      body: data.body ?? '',
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      tag: data.id,          // el mismo aviso no se apila dos veces
      data: { url: urlFor(data.target) },
    });
    // Avisa a las pestañas abiertas para que actualicen la campana.
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      client.postMessage({ type: 'notification-received' });
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if ('focus' in client) {
        await client.focus();
        client.postMessage({ type: 'navigate', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
```

**2. En la aplicación:**

- **Registrar el service worker al iniciar:** `navigator.serviceWorker.register('/sw.js')`.
- **Escuchar los mensajes del worker** con `navigator.serviceWorker.addEventListener('message', ...)`:
  - `notification-received`: vuelve a consultar la campana;
  - `navigate`: `navigate(url)` con React Router.

**3. Activar o desactivar** (en el perfil o en Configuración: "Notificaciones en este dispositivo"):

```ts
const urlBase64ToUint8Array = (base64: string) => {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

export async function enablePush(): Promise<'enabled' | 'denied' | 'unsupported'> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await api.get<{ publicKey: string }>('/notifications/push/public-key');
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));
  await api.post('/notifications/push/subscriptions', subscription.toJSON());
  return 'enabled';
}

export async function disablePush(): Promise<void> {
  const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!subscription) return;
  await api.delete('/notifications/push/subscriptions', { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}
```

**Pautas:**
- Pida el permiso **solo al tocar el botón**: los navegadores bloquean los pedidos automáticos.
- **Estado del botón:**
  - Activadas: `Notification.permission === 'granted'` y hay suscripción.
  - Bloqueadas: `'denied'`. Explique cómo habilitarlas en el candado de la barra de direcciones.
  - No disponibles: navegador sin soporte. Muestre un mensaje.
- **Botón "Enviar prueba"** con las notificaciones activadas: `POST /notifications/push/test`.
- **Al iniciar sesión:** si el permiso es `granted` y existe una suscripción, vuelva a enviarla con `POST /notifications/push/subscriptions`. El navegador puede haber cambiado de usuario.
- **Al cerrar sesión:** llame a `DELETE /notifications/push/subscriptions` **antes** de borrar el token, para que el próximo usuario del equipo no reciba los avisos del anterior.
- **Íconos:** agregue `icon-192.png` (192×192) y `badge-72.png` (72×72, monocromo) en `public/`.

### 20.4 Pantalla "Controles"

- **Ruta y menú:** ruta `/controles?tipo=WEANING|WEIGHING|HEALTH`. Entrada en el menú lateral "Controles", visible con `weighings:write` o `health:write`.

**Encabezado:**
- **Pestañas** Destete · Control de peso · Control sanitario, solo las que permite `CONTROL_PERMISSION`. Cada pestaña lleva un contador de atrasados de `GET /controls/summary`.
- **Filtro de estado** (`state`): Pendientes (por defecto) · Atrasados · Hoy · Próximos · Más adelante.
- **Buscador** por arete o nombre (`search`).

**Tabla** (`GET /controls?type=...&state=...`):
- **Animal:** arete y nombre, con enlace a la ficha.
- **Edad**, sobre todo en el destete.
- **Último control** (`lastDate`): pesaje o registro sanitario. "Sin registros" si es `null`.
- **Vence** (`dueDate`), con una etiqueta por `state`. Atrasado va en rojo y dice "hace N días" (`daysOverdue`); Hoy, en naranja; Próximo, en azul.
- **Justificación:** si `justification` no es `null`, un ícono con el motivo y "Reprogramado al dd/mm/aaaa".
- **Acciones:**
  - **Registrar:** abre el formulario que ya existe, con el animal precargado. En el destete es un pesaje de tipo `WEANING`; en el control de peso, un pesaje; en el sanitario, un evento sanitario. Al guardar, el animal sale de la lista (vuelva a consultar).
  - **Justificar:** abre el diálogo de 20.5 para ese animal.

**Selección múltiple:** casillas por fila y "Seleccionar todos (de esta página)". Con selección aparece **"Justificar seleccionados (N)"**, que manda todos en un solo `POST` (hasta 500).

**En el inicio:** muestre tarjetas con `GET /controls/summary` (atrasados y para hoy de cada control), que llevan a esta pantalla. Si viene `generalVaccination`, agregue una tarjeta **"Vacunación general: dd/mm/aaaa (en N días)"**; "hoy" si `daysLeft` es 0. Pueden convivir con las de la [sección 16](#16-recordatorios-en-el-inicio).

### 20.5 Diálogo "Justificar"

`POST /controls/justifications` con `{ type, animalIds, reason, nextDueDate? }`.

- **Motivo** (obligatorio, de 5 a 500 caracteres). Ofrezca sugerencias que el usuario pueda editar:
  - Destete: "Cría débil, se desteta cuando gane peso", "Destetado antes de usar el sistema", "La madre murió: crianza artificial".
  - Peso: "Balanza en reparación", "Animal en otro potrero".
  - Sanidad: "Sin veterinario disponible", "Producto agotado".
- **Nueva fecha del control:**
  - **Peso y sanidad:** obligatoria. Debe ser posterior a hoy y a menos de un año; por defecto, hoy + 15 días.
  - **Destete:** dos opciones:
    - "Reprogramar al…", con fecha;
    - **"Cerrar el destete de este animal"**: se envía sin `nextDueDate`. Advierta que el animal dejará de aparecer en Destete.
- **Errores (`400`):**
  - si responde con `animalIds`, esos animales ya no tienen el control pendiente: quítelos de la selección y avise;
  - si la fecha es anterior al vencimiento original, muestre el mensaje.
- **Al guardar:** cierre el diálogo, avise "N controles justificados" y vuelva a consultar la lista.

**En la ficha del animal:** agregue un bloque "Controles justificados" con `GET /controls/justifications?animalId=...`. Muestre tipo, vencimiento, motivo, nueva fecha ("Cerrado" si es `null`), quién lo hizo (`createdByName`) y cuándo.

### 20.6 Configuración de controles

En `/configuracion`, una sección **"Controles y avisos"**, visible con `notifications:settings` (`GET` y `PATCH /notification-settings`):

| Campo | Control | Ayuda |
| --- | --- | --- |
| Control de peso cada | número (1–24) + "meses" | "Desde el último pesaje del animal" |
| Control sanitario cada | número (1–24) + "meses" | "Desde el último registro sanitario (vacuna, desparasitación, vitaminas, tratamiento o diagnóstico)" |
| Edad de destete | número (1–12) + "meses" | |
| Seguir el destete de los nacidos desde | fecha (no futura) | "Los nacidos antes no aparecen en Destete" |
| Avisar con anticipación | número (1–30) + "días" | "Cuándo un control pasa a Próximo" |
| Hora de la revisión diaria | hora (0–23) | "Hora de Bolivia" |
| Vacunación general | fecha (con opción "Sin programar" = `null`) | "Fecha aproximada para vacunar a todos los animales. Se avisa a 30, 7 y 1 días, y el mismo día" |
| Repetir la vacunación general cada | número (1–36) + "meses" | "12 = una vez al año. Cuando pasa la fecha, la próxima se calcula sola" |

- **Guardar:** envía solo lo modificado y muestra "Guardado".
- **Debajo:** "Última revisión: dd/mm/aaaa" (`lastRunOn`) y el botón **"Revisar ahora"** (`POST /notification-settings/run`). Muestra cuántos avisos se crearon (`created`).
- **Aviso de los avisos de parto:** a 10, 5, 2 y 1 días, y el día del parto probable. Son fijos.
- **Próxima vacunación general:** muestre `nextGeneralVaccinationDate` junto al campo ("Próxima: 15/03/2027"). Si la fecha guardada ya pasó, esa es la siguiente de la serie.

---

## 21. Módulo: Indicadores

Tablero de solo lectura con los datos ya cargados. Detalle de cada respuesta en [API.md](API.md#indicadores).

- **Dónde:** menú **Dashboard › Indicadores**, visible con `indicators:read` + `animals:read`. La pestaña **Costos sanitarios** pide además `health:read`: ocúltela sin ese permiso.
- **Filtro común:** especie (Todas / Ovinos / Caprinos). En **Crecimiento** la especie es obligatoria: preseleccione Ovinos.
- **Pestañas sugeridas:**

| Pestaña | Endpoint | Qué mostrar |
| --- | --- | --- |
| Rebaño | `GET /indicators/herd` | Tarjeta con el total; barras apiladas machos/hembras por **etapa** (`byStage`, en el orden recibido) y por **categoría de pista**; tabla por categoría genética. Una barra "Sin fecha de nacimiento" si aparece `key: null`. |
| Inventario | `GET /indicators/inventory-flow` | Línea de existencias al cierre por mes y barras de entradas (por origen) y salidas (por motivo). Si `excludedWithoutExitDate > 0`: *"N salidas antiguas sin fecha no se cuentan en ningún mes"*. Selector de meses (máx. 60). |
| Crecimiento | `GET /indicators/growth` | Tarjetas con el promedio de peso al nacer, al destete (90 d), a 6 meses y al año, y la ganancia antes del destete; junto a cada promedio, `n` ("sobre 71 animales"). Tarjeta **Pico de crecimiento**: ganancia media en el pico (`summary.peakDailyGainG`) y edad media (`summary.peakAgeDays`, en días y meses), más un gráfico de barras de `peakByStage` (en qué etapa crece más el rebaño). Tablas por sexo, tipo de parto y padre (ranking de padres por peso al destete de sus crías). Tabla de animales ordenable, con enlace a la ficha y columnas de pico (g/día y edad). |
| Mortalidad | `GET /indicators/mortality` | Tarjetas: muertes, tasa (`mortalityRate` %), mortalidad pre-destete (`preWeaning.rate`) y al nacer (`atBirth.rate`). Torta o barras por causa (`cause: null` = "Sin causa registrada") y por etapa; barras por mes. Si `preWeaning.stillSuckling > 0`: *"N crías todavía no llegan al destete"*. |
| Costos sanitarios | `GET /indicators/health-costs` | Total, costo por animal, por tipo, por mes y los 10 productos más costosos. Si `recordsWithoutCost > 0`: *"N registros sin costo cargado: el total puede ser mayor"*. |

- **Períodos:** por defecto la API usa el último año (inventario: 12 meses; crecimiento: nacidos en 2 años). Muestre las fechas que devuelve la respuesta (`from`/`to`, `bornFrom`/`bornTo`), no las del formulario.
- **Nulos:** un indicador `null` (sin datos suficientes) se muestra como "—", nunca como 0.
- **Porcentajes:** vienen ya en % con un decimal (`16.7` = 16,7 %).
- **Montos:** en bolivianos (Bs).

---

## 22. Módulo: Ubicaciones y lotes

Dónde está cada animal (corral) y con qué grupo se trabaja (lote de manejo). Detalle en [API.md](API.md#ubicaciones-y-lotes).

### 22.1 Conceptos

- **Ubicación:** corral, potrero o galpón, con capacidad y uso opcionales.
- **Lote:** grupo con nombre y propósito (servicio, recría, venta...), que se abre y se cierra. Es **independiente** del corral: un lote puede estar en un corral o repartido en varios.
- **Movimiento:** el animal tiene un historial; el movimiento abierto es su situación actual (`placement` en el listado y la ficha). La ubicación **no se edita en el formulario del animal**: siempre se registra un movimiento.
- Lo actualiza la API sola: la salida del animal cierra su movimiento (y lo reabre si se anula), y las crías nacen en el corral de la madre.
- Los animales existentes empiezan **sin ubicación**.

### 22.2 Tipos

```ts
export type LocationType = 'CORRAL' | 'PADDOCK' | 'SHED' | 'OTHER';
export type HerdPurpose =
  | 'GENERAL' | 'BREEDING' | 'MATERNITY' | 'REARING'
  | 'FATTENING' | 'SALE' | 'QUARANTINE' | 'INFIRMARY';
export type GroupStatus = 'OPEN' | 'CLOSED';

export interface Occupancy {
  animals: number;
  males: number;
  females: number;
}

export interface Location extends Audit {
  id: Uuid;
  name: string;
  type: LocationType;
  purpose: HerdPurpose;
  capacity: number | null;
  description: string | null;
  isActive: boolean;
  /** rate: % de la capacidad; null sin capacidad. */
  occupancy: Occupancy & { rate: number | null };
}

export interface AnimalGroup extends Audit {
  id: Uuid;
  name: string;
  purpose: HerdPurpose;
  description: string | null;
  openedOn: DateOnly;
  closedOn: DateOnly | null;
  status: GroupStatus;
  occupancy: Occupancy;
}

/** Animal presente en una ubicación o lote (detalle de cada uno). */
export interface PlacedAnimal {
  id: Uuid;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: Sex;
  birthDate: DateOnly | null;
  location: Ref | null;
  group: Ref | null;
  since: DateOnly;
}

export interface Movement {
  id: Uuid;
  location: Ref | null;
  group: Ref | null;
  enteredOn: DateOnly;
  /** null: es su situación actual. */
  leftOn: DateOnly | null;
  /** true: lo cerró la salida del animal (muerte, venta...). */
  closedByExit: boolean;
  reason: string | null;
  createdAt: DateTime;
  createdBy: Uuid | null;
}

/** POST /movements. En locationId y groupId: id = cambia, null = quita, omitido = no cambia. */
export interface MoveAnimalsRequest {
  animalIds?: Uuid[];
  fromLocationId?: Uuid;
  fromGroupId?: Uuid;
  locationId?: Uuid | null;
  groupId?: Uuid | null;
  date?: DateOnly;
  reason?: string | null;
}

export interface MoveResult {
  moved: number;
  unchanged: number;
  warnings: string[];
}
```

### 22.3 Pantallas

| Pantalla | Endpoint | Qué mostrar |
| --- | --- | --- |
| **Ubicaciones** | `GET /locations` | Tarjetas o tabla: nombre, tipo, uso, ocupación `animals / capacity` con barra (`occupancy.rate`; en rojo si pasa de 100), machos y hembras. Filtros: activas o inactivas, uso. Botón "Nueva" (`locations:manage`). |
| **Detalle de ubicación** | `GET /locations/:id` | Datos, ocupación y la tabla `animals` (arete, nombre, sexo, lote, "desde"), con selección múltiple y "Mover". Botones "Editar", "Desactivar" (`isActive: false`) y "Eliminar". |
| **Lotes** | `GET /animal-groups` | Pestañas Abiertos / Cerrados (`status`). Nombre, propósito, apertura, cantidad de animales. Botón "Nuevo" (`animal-groups:manage`). |
| **Detalle de lote** | `GET /animal-groups/:id` | Igual que la ubicación, con la columna "Corral". Botones "Mover todo el lote" (`fromGroupId`), "Cerrar" (`POST .../close`) y "Reabrir". |
| **Diálogo Mover** | `POST /movements` | Ver 22.4. |
| **Pestaña "Movimientos" de la ficha** | `GET /animals/:id/movements` | Línea de tiempo: corral y lote, de `enteredOn` a `leftOn` ("actual" si es null), motivo. Etiqueta "Salida" si `closedByExit`. Botón "Deshacer" solo en el movimiento actual (`DELETE /animals/:id/movements/current`, con confirmación). |

### 22.4 Diálogo "Mover"

- Se abre desde la selección del listado de animales, desde el detalle de una ubicación o un lote, o desde la ficha.
- **Campos:**
  - **Ubicación de destino:** select de ubicaciones activas, más "No cambiar" (omitir el campo) y "Sacar del corral" (`null`);
  - **Lote:** select de lotes abiertos, con las mismas dos opciones (sacar del lote = `null`);
  - **Fecha:** por defecto hoy;
  - **Motivo:** opcional.
- **Envío:**
  - con una selección: `animalIds`;
  - con "Mover todo el lote" o "Mover todo el corral": `fromGroupId` o `fromLocationId`.
- **Respuesta:** muestre "Se movieron N animales" (y "M ya estaban ahí" si `unchanged > 0`). Muestre los `warnings` (capacidad superada) como aviso amarillo: el movimiento **ya se guardó**.
- **Error `400`:** el mensaje lista los animales con problema (por ejemplo, uno que ya salió de la cabaña). No se movió ninguno.

### 22.5 Cambios en pantallas existentes

- **Listado de animales:**
  - columnas "Corral" y "Lote" (`placement`, "—" si es null);
  - filtros por ubicación (`locationId`), lote (`groupId`) y "Sin ubicar" (`unplaced=true`);
  - acción masiva **Mover**.
- **Ficha del animal:** el corral y el lote en la cabecera, con "desde" (`placement.since`), y la pestaña **Movimientos**.
- **Jornada de pesaje y aplicación sanitaria masiva:** botón **"Cargar corral" o "Cargar lote"**, que trae los animales de `GET /locations/:id` o `GET /animal-groups/:id` (campo `animals`) a la lista.
- **Primera carga:** un acceso "Ubicar animales" que lista `GET /animals?status=ALIVE&unplaced=true` para ubicarlos por grupos.
- **Notificaciones:** el tipo `QUARANTINE_DONE` lleva a la ubicación o al lote (ver `notificationUrl`).
- **Formulario de animales:** no lleva ubicación (se mueve después de crearlo).

---

## 23. Módulo: Comercialización

Clientes, animales en oferta, reservas, ventas, pagos y comisiones. Detalle en [API.md](API.md#comercialización).

### 23.1 Conceptos

- **Vender se hace desde la venta**, no desde "Registrar salida". Al guardarla, la API pasa los animales a "Vendido".
- **Oferta:** animal publicado con un precio de lista. **Reserva:** animal apartado para un cliente hasta una fecha. Son independientes: se puede reservar o vender un animal que no está en oferta.
- **Venta:** número correlativo, cliente, canal (directa, feria, remate), animales con su precio y descuento. No se edita (salvo plazo y notas) ni se borra: se **anula** con motivo.
- **Cobro:** la venta recibe uno o varios pagos, cada uno con su recibo. El estado de cobro lo calcula la API.
- **Comisión:** se fija en la oferta (por animal o por lote) o al vender; si no hay, 10 %. Queda fija en la venta. Siempre en Bs.
- **Moneda:** una oferta, una venta y un pago pueden estar en Bs (`BOB`) o en dólares (`USD`). Nunca escriba "Bs" fijo delante de un monto: use `currency` (ver [23.7](#237-dólares-y-tipo-de-cambio)).
- **Montos opcionales:** sin `animals:read-price` la API **no envía** `amounts`, `price`, `listPrice` ni `amount`. Trátelos como opcionales y oculte la columna, no muestre 0.

### 23.2 Tipos

```ts
export type CustomerType = 'PERSON' | 'FARM';
export type CustomerDocumentType = 'CI' | 'NIT' | 'OTHER';
export type CommissionType = 'PERCENT' | 'FIXED';
export type SaleChannel = 'DIRECT' | 'FAIR' | 'AUCTION';
export type PaymentMethod = 'CASH' | 'TRANSFER' | 'QR' | 'CHECK' | 'OTHER';
export type CollectionStatus = 'PENDING' | 'PARTIAL' | 'PAID';
export type SaleStatus = 'CONFIRMED' | 'CANCELLED';
export type ReservationStatus = 'ACTIVE' | 'FULFILLED' | 'CANCELLED' | 'EXPIRED';
export type OfferCloseReason = 'WITHDRAWN' | 'SOLD' | 'EXITED';
export type Currency = 'BOB' | 'USD';
export type PaymentKind = 'PAYMENT' | 'REFUND';
export type InstallmentFrequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'SEMIANNUAL';
export type InstallmentStatus = 'PENDING' | 'PARTIAL' | 'PAID' | 'OVERDUE' | 'CANCELLED';
export interface Commission { type: CommissionType; value: number }

export interface ExchangeRate {
  date: DateOnly;
  rate: number; // Bs por 1 dólar, hasta 4 decimales
  source: 'MANUAL' | 'BCB'; // BCB: oficial, traído solo
  updatedAt: string;
  updatedBy: { id: Uuid; name: string } | null;
}
export interface CurrentExchangeRate {
  date: DateOnly; // hoy, según la API
  today: ExchangeRate | null; // null: falta registrar el de hoy
  latest: ExchangeRate | null;
}

export interface NamedRef { id: Uuid; name: string }
export interface SaleAnimalRef {
  id: Uuid;
  earTag: string | null;
  name: string | null;
  species: Species;
  sex: Sex;
}

export interface Customer {
  id: Uuid;
  type: CustomerType;
  name: string;
  documentType: CustomerDocumentType | null;
  documentNumber: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  locality: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
export type CustomerListItem = Customer & { sales: number };
export interface CustomerDetail extends Customer {
  /** total y balance en Bs; balances: lo que debe en cada moneda. */
  summary: {
    sales: number;
    animals: number;
    total?: number;
    balance?: number;
    balances?: Record<Currency, number>;
  };
  purchases: Sale[];
}

export interface Seller {
  id: Uuid;
  name: string; // el del usuario
  phone: string | null; // el del usuario
  isActive: boolean;
  user: { id: Uuid; username: string; name: string } | null; // null solo en vendedores antiguos
}

export interface SaleOffer {
  id: Uuid;
  currency: Currency;
  listPrice?: number; // en `currency`; solo con animals:read-price
  listPriceBs?: number | null; // referencia con el último tipo de cambio; null: no hay ninguno
  commission?: Commission | null; // con sales:commissions + animals:read-price; null: la del vendedor
  notes: string | null;
  offeredOn: DateOnly;
  closedOn: DateOnly | null;
  closeReason: OfferCloseReason | null;
  animal: SaleAnimalRef & {
    birthDate: DateOnly | null;
    breed: string;
    geneticCategory: GeneticCategory | null;
    geneticCategoryConfirmed: boolean;
    absidRegistry: string | null;
  };
  dam: Pick<SaleAnimalRef, 'id' | 'earTag' | 'name'> | null;
  sire: Pick<SaleAnimalRef, 'id' | 'earTag' | 'name'> | null;
  reservation: { id: Uuid; customer: NamedRef; expiresOn: DateOnly } | null;
  age: AgeClassification | null;
  lastWeight: { weighedAt: DateOnly; weightKg: number; isEstimated: boolean } | null;
  adjustedWeights: Pick<GrowthProfile, 'weaning' | 'sixMonths' | 'yearling'>;
  photo: { id: Uuid; thumbnailUrl: string; urlsExpireAt: string } | null;
}

export interface Reservation {
  id: Uuid;
  animal: SaleAnimalRef;
  customer: NamedRef;
  reservedOn: DateOnly;
  expiresOn: DateOnly;
  status: ReservationStatus;
  saleId: Uuid | null;
  notes: string | null;
  cancelReason: string | null;
}

export interface Sale {
  id: Uuid;
  number: number;
  status: SaleStatus;
  channel: SaleChannel;
  eventName: string | null;
  customer: NamedRef;
  seller: NamedRef | null;
  soldOn: DateOnly;
  dueOn: DateOnly | null; // crédito: vencimiento de la última cuota
  notes: string | null;
  animals: number; // sin los devueltos
  collectionStatus: CollectionStatus | null; // null: anulada
  overdue: boolean; // cuotas vencidas sin pagar
  currency: Currency;
  exchangeRate: number | null; // Bs por dólar en la fecha de la venta (crédito: el del contrato)
  credit: { interestPercent: number | null; lateFeePercent: number | null } | null; // null: al contado
  returnTerms: { days: number; penaltyPercent: number; deadline: DateOnly; open: boolean } | null;
  /** En `currency`, salvo totalBs. */
  amounts?: {
    subtotal: number;
    discount: number;
    returned: number; // animales devueltos
    charges: number; // multas y daños de las devoluciones
    interest: number;
    lateFees: number;
    total: number;
    paid: number; // pagos − devoluciones de dinero
    discounts: number; // descuentos hechos en los pagos
    balance: number; // negativo: a favor del cliente
    totalBs: number;
  };
  /** Ausente: sin permiso. null: venta sin vendedor. `amount` en Bs. */
  commission?: { type: CommissionType | null; value: number | null; amount: number; paidOn: DateOnly | null } | null;
  canModify: boolean; // editar o anular (20 minutos o sales:override)
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  createdBy: Uuid | null;
}

export interface SalePayment {
  id: Uuid;
  receiptNumber: number;
  kind: PaymentKind;
  paidOn: DateOnly;
  currency: Currency; // la del pago: puede no ser la de la venta
  amount?: number;
  exchangeRate: number | null; // null: se pagó en la moneda de la venta
  appliedAmount?: number; // lo descontado del saldo, en la moneda de la venta
  discount?: number; // descuento hecho en este pago, en la moneda de la venta
  method: PaymentMethod; // ... | 'IN_KIND' (en especie)
  reference: string | null;
  notes: string | null;
  goods: PaymentGood[] | null; // pago en especie: lo entregado (se conserva aunque se anule)
  proof: { fileName: string; mimeType: string; sizeBytes: number } | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
  canVoid: boolean;
}

export interface SaleInstallment {
  id: Uuid;
  number: number; // 0: pago inicial
  dueOn: DateOnly;
  status: InstallmentStatus;
  amount?: number;
  lateFee?: number;
  covered?: number;
  pending?: number;
}

export interface SaleReturn {
  id: Uuid;
  returnedOn: DateOnly;
  reason: string;
  penaltyPercent: number;
  creditAmount?: number;
  penaltyAmount?: number;
  damagesAmount?: number;
  damagesDetail: string | null;
  animals: SaleAnimalRef[];
  createdAt: string;
  createdBy: Uuid | null;
}

export interface SaleDetail extends Sale {
  lines: {
    id: Uuid;
    animal: SaleAnimalRef;
    price?: number;
    isActive: boolean; // false: devuelto
    returnId: Uuid | null;
    commission?: (Commission & { amount: number }) | null;
  }[];
  payments: SalePayment[];
  installments: SaleInstallment[]; // [] al contado
  returns: SaleReturn[];
}

export interface PaymentProof { id: Uuid; fileName: string; mimeType: string; sizeBytes: number }

export interface RefundInput {
  amount: number;
  currency?: Currency; // por defecto, la de la venta
  method: PaymentMethod;
  paidOn?: DateOnly;
  reference?: string | null;
  notes?: string | null;
  proofId?: Uuid; // obligatorio en QR y TRANSFER
}
export interface PaymentInput extends RefundInput {
  discount?: number;
}

export interface PaymentPlanInput {
  /** Cuotas escritas a mano, o count + frequency (+ firstDueOn). */
  installments?: { dueOn: DateOnly; amount: number }[];
  count?: number;
  frequency?: InstallmentFrequency;
  firstDueOn?: DateOnly;
  interestPercent?: number;
  lateFeePercent?: number;
}

export interface ReturnInput {
  lineIds: Uuid[];
  reason: string;
  damages?: number;
  damagesDetail?: string | null;
  returnedOn?: DateOnly;
}

export interface CreateSaleInput {
  channel?: SaleChannel;
  eventName?: string | null; // obligatorio en FAIR y AUCTION
  customerId: Uuid;
  sellerId?: Uuid | null; // un vendedor puede omitirlo: va a su nombre
  soldOn?: DateOnly;
  currency?: Currency; // por defecto BOB
  lines: { animalId: Uuid; price?: number; commission?: Commission }[];
  discount?: number;
  notes?: string | null;
  payment?: PaymentInput; // obligatorio con paymentPlan (pago inicial)
  dueOn?: DateOnly | null; // fecha prevista de pago (opcional): sin plan de pagos y si no queda pagada
  commission?: Commission; // sales:commissions
  paymentPlan?: PaymentPlanInput;
  returnTerms?: { days: number; penaltyPercent: number };
}
export interface CreateSaleResult { sale: SaleDetail; warnings: string[] }

export interface SalesGroup { sales: number; animals: number; amount: number; averagePrice: number }
export interface SalesReport {
  totals: SalesGroup & { collected: number; outstanding: number };
  byMonth: (SalesGroup & { month: string })[]; // "2026-12"
  byChannel: (SalesGroup & { channel: SaleChannel })[];
  byEvent: (SalesGroup & { channel: SaleChannel; eventName: string })[];
  byCustomer: (SalesGroup & { customer: NamedRef })[];
  bySpecies: (SalesGroup & { species: Species })[];
  byGeneticCategory: (SalesGroup & { geneticCategory: GeneticCategory | null })[];
}

export interface CommissionsReport {
  totals: { pending: number; paid: number };
  sellers: { seller: NamedRef; sales: number; pending: number; paid: number }[];
  sales: Sale[];
}

export interface AnimalCommercial {
  offer: {
    id: Uuid;
    offeredOn: DateOnly;
    notes: string | null;
    currency: Currency;
    listPrice?: number;
    listPriceBs?: number | null;
  } | null;
  reservation: Reservation | null;
  sale: Sale | null;
}
```

Las etiquetas están en la [sección 5](#5-etiquetas-de-los-valores-fijos).

### 23.3 Pantallas

| Pantalla | Endpoint | Qué mostrar |
| --- | --- | --- |
| **Ventas** | `GET /sales` | Número, fecha, cliente, canal y evento, animales, total, saldo y estado de cobro (en rojo "Vencida" si `overdue`). Filtros: texto, período, canal, estado de cobro, vendedor, "Vencidas", anuladas. Botón "Nueva venta". |
| **Nueva venta** | `POST /sales` | Ver 23.4. |
| **Ficha de la venta** | `GET /sales/:id` | Cabecera, animales con su precio, subtotal, descuento, total, pagado y saldo; pagos con su recibo; comisión. Botones según 23.5. |
| **Oferta** | `GET /sale-offers` | Tarjetas con foto, arete, nombre, edad, categoría de pista (`age.showCategory`), categoría genética, último peso, padres y precio. Etiqueta "Reservado para … hasta …". Acciones: editar precio, retirar, reservar, vender (selección múltiple → Nueva venta). |
| **Poner en oferta** | `POST /sale-offers` | Selección de animales vivos con su precio (por defecto, el del animal). También como acción masiva en el listado de animales. |
| **Catálogo PDF** | `GET /sale-offers/catalog.pdf` | Diálogo: título, especie, sexo, "Incluir precios", "Incluir reservados". |
| **Reservas** | `GET /reservations` | Animal, cliente, vence, estado. Acciones en las activas: prorrogar, cancelar (con motivo), vender. |
| **Clientes** | `GET /customers` | Lista con búsqueda; formulario; ficha con `summary` (compras, total, saldo) y sus ventas. Botón **"Estado de cuenta"** (con `animals:read-price`): `GET /customers/:id/statement.pdf`. Permita crear un cliente sin salir de Nueva venta o Reservar. |
| **Vendedores y comisiones** | `GET /sellers`, `GET /sales/commissions` | Totales por pagar y pagadas, por vendedor, y el detalle de ventas con "Marcar como pagada" y "Quitar pago". Alta y edición de vendedores. |
| **Tipo de cambio** | `GET /exchange-rates/current`, `GET /exchange-rates` | El de hoy, el historial con quién lo cargó y el formulario. Ver [23.7](#237-dólares-y-tipo-de-cambio). |
| **Reporte de ventas** | `GET /sales/report` | Todo en Bs. Totales, evolución mensual y desglose por canal, evento, cliente, especie y categoría genética. |

### 23.4 Nueva venta

1. **Datos:** cliente, canal, nombre del evento (solo en feria o remate), vendedor (activos), fecha.
2. **Animales:** buscador de animales vivos (primero los que están en oferta). Precio por defecto: el de la oferta, luego el del animal; si no hay, es obligatorio escribirlo. Marque los reservados para otro cliente y no permita elegirlos.
3. **Totales:** subtotal, descuento y total en vivo, en la moneda de la venta.
4. **Pago:** "Paga todo", "Paga una parte", "Paga después" o "A crédito" (plan de pagos, ver [23.8](#238-vendedores-con-usuario-crédito-comprobantes-y-devoluciones)). Envíe `payment` en todos salvo "Paga después" (exige `sales:collect`; sin ese permiso, ofrezca solo "Paga después"). En QR o transferencia, el comprobante es obligatorio. `dueOn` ya no se envía.
5. **Plazo de devolución** (opcional): días y multa %.
6. **Comisión** (con `sales:commissions`): la de la venta o la de cada animal.
7. **Al guardar:** muestre los `warnings` (p. ej. período de retiro) como aviso amarillo: la venta ya está guardada. Vaya a la ficha y ofrezca el recibo y el certificado de cada animal.

`409`: un animal ya no está disponible o está reservado; muestre el mensaje y conserve el formulario. No se guardó nada. Deshabilite el botón mientras se envía, para no registrar la venta dos veces.

### 23.5 Ficha de la venta

- **Registrar pago** (`sales:collect` + `animals:read-price`): si hay saldo. Monto por defecto: el saldo. Después, abra el recibo.
- **Recibo PDF:** por cada pago. Ábralo con `fetch` + blob, como el certificado (necesita el token).
- **Estado de cuenta** (`animals:read-price`, venta no anulada): `GET /sales/:id/statement.pdf`, abierto igual que el recibo. Movimientos con saldo y plan de cuotas.
- **Anular pago** (si `canVoid`): pide el motivo. El pago sigue en la lista, tachado, con su motivo.
- **Anular venta** (`sales:cancel`, si `canModify`): pide el motivo y confirma "Los animales vuelven al inventario". Si tiene pagos vigentes o la comisión pagada, la API responde `409`: explique qué anular primero.
- **Editar:** notas y plazo de devolución, si `canModify`.
- **Fecha prevista de pago** (venta sin plan de pagos, con saldo): en «Condición», "Fecha prevista de pago: 19 ene de 2027" o "Sin fecha prevista de pago", con "Indicar fecha" / "Cambiar" (`sales:collect`). `PATCH /sales/:id` con solo `{ dueOn }` (`null` la quita): no rige la regla de los 20 minutos. Vencida y con saldo, la venta sale como vencida.
- **Cuotas, devoluciones y devolución de dinero:** ver [23.8](#238-vendedores-con-usuario-crédito-comprobantes-y-devoluciones).
- Una venta anulada muestra "Anulada" con su motivo, sin botones.

### 23.6 Cambios en pantallas existentes

- **Ficha del animal:** pida `GET /animals/:id/commercial` si el usuario tiene `sales:read`. Muestre "En oferta (Bs … o USD …)", "Reservado para …" o "Vendido: venta N.º …", con enlace. Acciones: Poner en oferta, Reservar, Vender.
- **Registrar salida (12.5):** quite "Venta" de las opciones para quien tiene `sales:create` y envíelo a Nueva venta.
- **"Corregir: volver a Vivo":** ocúltelo si el animal tiene `sale`; la API responde `409`. Ofrezca "Ver la venta".
- **Actividad:** los `refs` agregan los tipos `customer`, `seller` y `sale`.

### 23.7 Dólares y tipo de cambio

La API compara, convierte y guarda; el frontend solo muestra el equivalente mientras se escribe. Reglas completas en [API.md › Monedas](API.md#monedas).

**Aviso del día.** Al entrar a Comercialización, pida `GET /exchange-rates/current`:

- con `today`: muestre "Dólar hoy: Bs 9,97";
- sin `today`: aviso amarillo "Falta el tipo de cambio de hoy (último: Bs 9,50 del 20/12/2026)". Con `exchange-rates:manage`, agregue el botón "Registrar"; sin él, "Pida a un encargado que lo registre".

**Oficial del BCB.** La API trae sola el tipo de cambio oficial cada día; lo registrado a mano no se pisa. En el historial marque los `source: "BCB"` con la etiqueta "Oficial BCB" (`updatedBy` es `null` si se trajo solo). Con `exchange-rates:manage`, el botón "Traer el oficial (BCB)" llama a `POST /exchange-rates/sync` y muestra el resultado: registrado, ya estaba, o días cargados a mano que se dejaron (`keptManual`). `503`: la API externa no responde; registre a mano.

**Registrar.** Diálogo con fecha (hoy por defecto, no futura) y valor (hasta 4 decimales). Envía `PUT /exchange-rates/:date`; sirve igual para corregir. Si el valor difiere más de un 10 % del último, pida confirmación: un error de tipeo queda guardado en las ventas del día.

**Moneda en los formularios.** Selector `Bs | USD` junto al precio:

| Dónde | Qué hacer |
| --- | --- |
| Poner en oferta, editar oferta | Selector por animal; por defecto, la moneda del precio del animal (`priceCurrency`). Proponga el precio del animal, convertido con el último tipo de cambio si se elige la otra moneda (la API hace lo mismo si no se envía `listPrice`). Al cambiar la moneda de una oferta, envíe también `listPrice`. |
| Nueva venta | Un selector para toda la venta. Al cambiarlo, vuelva a calcular los precios propuestos (los de la oferta y los del animal). En USD muestre debajo del total "≈ Bs …" con el tipo de cambio de la fecha de la venta. |
| Registrar pago | Selector; por defecto, la moneda de la venta. Si es la otra, muestre el tipo de cambio de la fecha del pago y cuánto descuenta. El botón "Pagar todo" envía el saldo convertido y redondeado a 2 decimales. |

El tipo de cambio de una fecha que no es hoy: `GET /exchange-rates?from=FECHA&to=FECHA`. Si no hay, la API responde `400`; muestre el mensaje con el acceso para registrarlo y conserve el formulario.

```ts
export function convert(amount: number, from: Currency, to: Currency, rate: number): number {
  if (from === to) return amount;
  const cents = Math.round(amount * 100);
  const units = Math.round(rate * 10_000);
  return Math.round(from === 'USD' ? (cents * units) / 10_000 : (cents * 10_000) / units) / 100;
}
```

**Mostrar montos:** `Bs 1.234,50` o `USD 1.234,50`, según `currency`.

**Venta a crédito:** el tipo de cambio de la venta es el del contrato; los pagos en la otra moneda usan el menor entre ese y el del día (ver [23.8](#238-vendedores-con-usuario-crédito-comprobantes-y-devoluciones)).

- **Listado y ficha de ventas:** los montos van en la moneda de la venta. En USD, agregue `totalBs` como dato secundario.
- **Pagos en otra moneda:** "Bs 5.250,00 (USD 500,00 a 10,50)", con `amount`, `appliedAmount` y `exchangeRate`.
- **Cliente:** muestre la deuda por moneda con `balances`.
- No sume montos de ventas en monedas distintas: use `totalBs`, `summary` o el reporte.

### 23.8 Vendedores con usuario, crédito, comprobantes y devoluciones

Reglas completas en [API.md › Comercialización](API.md#comercialización).

**Vendedores = usuarios.** "Agregar vendedor" solo pide elegir un usuario del sistema (`POST /sellers` con `userId`; los datos personales están en el usuario). La API le da el rol **Vendedor**: ve sus ventas, cobra y registra devoluciones, pero no ve las de los demás ni el reporte. Desactivar o eliminar el vendedor le quita el rol. Exige `sales:commissions` + `users:assign-roles`. El vendedor no tiene comisión: no la pida en este formulario. En la lista, muestre nombre, teléfono y `user.username`.

- Si el usuario logueado es un vendedor, en Nueva venta muestre su nombre fijo en lugar del selector (la API lo pone sola). Detéctelo con `GET /sellers`: el vendedor cuyo `user.id` es el del usuario.
- Sin `sales:read-all` la API filtra sola: no hace falta filtrar en el frontend. Oculte el menú **Reporte de ventas**.

**20 minutos.** Muestre "Editar" y "Anular venta" solo si `canModify`, y "Anular pago" solo si `canVoid`. Pasado el tiempo, la API responde `403` con el motivo: muéstrelo. No cuente el tiempo en el frontend.

**Comprobante de pago.** En "Registrar pago" y en el pago de Nueva venta:

1. Con `QR` o `TRANSFER`, el comprobante es **obligatorio**: un campo de archivo (PDF, JPG, PNG o WEBP; hasta 10 MB).
2. Súbalo al elegirlo: `POST /sales/payment-proofs` (`multipart/form-data`, campo `file`). Guarde el `id` y envíelo como `proofId`. Muestre el nombre del archivo y "Cambiar" (sube otro).
3. En la ficha, cada pago con comprobante tiene "Ver comprobante": `GET /sales/:id/payments/:paymentId/proof` con `fetch` + blob (necesita el token).
4. Un comprobante no se reemplaza: para corregirlo, anule el pago (en los 20 minutos) y regístrelo otra vez.

**Descuento en el pago.** Campo opcional "Descuento" en Registrar pago. Muestre "Saldo después del pago = saldo − monto − descuento". Sale en el recibo.

**Pago en especie** (`method: 'IN_KIND'`, ver [API.md › Pago en especie](API.md#pago-en-especie)). En Registrar pago y en el pago de Nueva venta (no en "Devolver dinero"):

1. "Lo que entrega el cliente": una fila por bien. Buscar el artículo en el inventario (`GET /inventory/items?search=&status=ACTIVE`) o "Crear «nombre» como artículo nuevo" (rubro, unidad, tipo de insumo o categoría del medicamento, según el rubro). Terrenos y vehículos van en **Otros bienes** (`OTHER`; terrenos en hectáreas, `HA`).
2. Por bien: cantidad y medida (en alimentos, quintal, tonelada, bolsa… con "Entran N kg al inventario"), **valor acordado**, vencimiento (en lo que se consume; obligatorio en medicamentos), estado (en durables) y detalle.
3. **El monto no se escribe:** es la suma de los valores ("Valor del pago: Bs 34.000,00"). No lleva referencia ni comprobante. No puede pasar del saldo.
4. En la ficha, el pago dice "En especie" con la lista de lo entregado ("2 t de Sorgo · Bs 4.000,00"). En el inventario, el ingreso dice "Pago de la venta N.º X" (enlace a la venta) y no se corrige ni elimina: se anula el pago (`400` si de ese ingreso ya hay consumos o ajustes).

**Paga después o una parte.** En Nueva venta, con «Paga después» o «Paga una parte» (sin plan de pagos), campo opcional **"Fecha prevista de pago"** (no antes de la venta). Con «Paga una parte» en especie, el monto sale de los bienes y se muestra "Saldo después de los bienes".

**Venta a crédito (plan de pagos).** En Nueva venta, la opción de pago "A crédito":

| Campo | Notas |
| --- | --- |
| Pago inicial | Obligatorio (`payment`). |
| Cuotas | Dos modos: **"Cuotas iguales"** (`count` + `frequency` + `firstDueOn` opcional) o **"Escribir cuotas"** (fecha y monto de cada una). |
| Interés % | Opcional. Se suma una vez a lo financiado. |
| Recargo por mora % | Opcional. Se suma una vez a cada cuota vencida sin pagar. |

- Muestre en vivo: financiado = total − pago inicial − descuento del pago; interés; total a pagar en cuotas; y la tabla de cuotas. En "Cuotas iguales", la tabla es solo de referencia: la arma la API. En "Escribir cuotas", muestre cuánto falta asignar (la API exige que sumen lo financiado más el interés).
- Hace falta el tipo de cambio de la fecha de la venta (también en Bs): queda como **tipo de cambio del contrato**.
- Al cobrar en la otra moneda una venta a crédito, el tipo de cambio es el **menor** entre el del contrato y el del día. Muestre "Tipo de cambio del contrato: 9,97 (hoy 10,20)".
- En la ficha: tabla de cuotas con N.º (0 = "Pago inicial"), vencimiento, monto, recargo, pagado, pendiente y estado (`INSTALLMENT_STATUS_LABEL`, "Vencida" en rojo). Arriba: "3 de 6 cuotas pagadas · próxima 21/01/2027 por USD 550,00".
- Los totales de la ficha suman `interest`, `lateFees` y `charges`, y restan `returned` y `discounts`: muestre cada línea solo si no es 0.

**Plazo de devolución.** En Nueva venta, opcional: días (1 a 365) y multa %. En la ficha: "Se puede devolver hasta el 28/12/2026 (multa 10 %)" mientras `returnTerms.open`. Editable con `PATCH` (`returnTerms`, o `null` para quitarlo).

**Devolver animales** (`sales:return` + `animals:read-price`, mientras `returnTerms.open`):

1. Diálogo: animales de la venta todavía vendidos (casillas), justificación **obligatoria**, daños (monto y detalle) y fecha.
2. Muestre en vivo: precio devuelto, multa (`penaltyPercent` de ese precio), daños y cómo queda el saldo.
3. `POST /sales/:id/returns`. Los animales vuelven al inventario; en la ficha, tachados con "Devuelto el …". La comisión de esos animales pasa a 0.
4. Si el saldo queda **negativo** ("Saldo a favor del cliente: Bs 900,00"), ofrezca **"Devolver dinero"**: `POST /sales/:id/refunds`, con monto por defecto el saldo a favor. El pago aparece como "Devolución de dinero" y su recibo sale como DEVOLUCIÓN.
5. Una venta con devoluciones no se puede anular (`409`).

**Comisión por animal.** Se fija en la oferta; por defecto, 10 %. Con `sales:commissions`:

- **Poner en oferta:** comisión del lote (para todos) y, por animal, una propia. Al editar la oferta, cambiarla o quitarla.
- **Nueva venta:** comisión para toda la venta o por animal. Muestre la que va a usar cada animal (la de la venta, la de su oferta o el 10 %) y el total en Bs.
- **Ficha de la venta:** columna "Comisión" por animal.
- `FIXED` es un monto en Bs **por animal**, no por venta.

**Notificaciones.** El aviso `INSTALLMENT_DUE` lleva a la venta (`target.type: 'SALE'`).

---

## 24. Módulo: Inventario

Existencias y costo de alimentos, medicamentos veterinarios, insumos veterinarios, herramientas, equipos y otros bienes. Detalle en [API.md](API.md#inventario).

### 24.1 Conceptos

- **Artículo** (qué se guarda) → **compras** (lotes con su costo y vencimiento) → **movimientos** (consumos, ajustes, bajas).
- **El stock nunca se edita:** no hay campo "stock" en el formulario del artículo. Se cambia con una compra, un consumo, un ajuste o una baja.
- **Sanidad = dos rubros:** **Medicamentos veterinarios** (`MEDICINE`) e **Insumos veterinarios** (`VET_SUPPLY`: equipos, instrumental, accesorios y consumibles como bisturí, jeringas, guantes). Son distintos de alimentos, herramientas y equipos.
- **Lo que se consume:** alimentos, medicamentos y los insumos veterinarios **consumibles** (`supplyType: CONSUMABLE`). Herramientas, equipos y los insumos veterinarios que no son consumibles no se consumen ni vencen: no muestre "Registrar consumo" ni "Vencido", ni el campo de vencimiento en sus compras.
- **Consumo por corral:** varios productos dados a un corral en una fecha; cada uno es un consumo normal. Su costo **se reparte entre los animales** que estuvieron en el corral en el período, según los días y su **consumo por edad** (adulto = 1; una cría de 6 semanas, 0,163). Al registrar, los animales del corral tienen que coincidir con los que comieron: si no, se eligen los que faltan (entran al corral) o se marcan los que ya no están (salen).
- **Costo por animal:** compra + sanidad + alimento, en la pestaña **Costos** de la ficha.
- **Otros bienes** (`OTHER`, página `/inventario/otros-bienes`): terrenos (unidad `HA`, hectáreas), vehículos y demás bienes, p. ej. recibidos como pago en especie. Se tratan como herramientas y equipos, sin revisión por defecto. Los ingresos con `salePayment` vienen de un pago: muestre "Pago de la venta N.º X" y oculte corregir y eliminar; en el historial, "Pago en especie de {cliente}: venta N.º X, recibo N.º Y".
- **Herramientas y equipos** (también los insumos veterinarios no consumibles): el artículo lleva **uso** (`purpose`, para qué se utiliza) y marca y modelo (`description`); cada **ingreso** (compra) lleva fecha de ingreso, costo, n.º de serie, cantidad, **estado** (`condition`, obligatorio) y **responsable** (`responsible`). El estado y el responsable se cambian sin tocar la compra con `PATCH /inventory/batches/:id/custody` (`inventory:adjust`).
- **Fotos:** todo artículo puede tener hasta 10, una principal. En herramientas, equipos e insumos veterinarios no consumibles son **obligatorias antes del primer ingreso**: deshabilite "Registrar ingreso" y muestre "Falta la foto" mientras `photos === 0`. Subir, cambiar y borrar: `inventory:manage` o `inventory:adjust`.
- **Revisión periódica** (los mismos durables): cada `reviewIntervalMonths` meses (por defecto 6; vacío = sin revisión) se revisa cada ingreso con saldo. La revisión registra fecha, estado encontrado, responsable, observaciones y una foto opcional, y **actualiza el estado** del ingreso. Avise las vencidas y las próximas (15 días).
- **Medicamentos:** el vencimiento de la compra es obligatorio. Sus datos (tipo, categoría, principio activo, concentración, laboratorio, presentación, vía, dosis, retiro, especies, receta y frío) están en `veterinaryProduct` y se cargan en el mismo formulario del artículo (`medicine`).
- **Alimentos siempre en kg.** Se compran en kg, quintales (46 kg), arrobas (11,5 kg), libras (0,46 kg), toneladas, gramos, o por bolsa o fardo indicando cuántos kg trae cada uno; la API lo convierte a kg.
- **Compra por monto total:** se escribe lo que se pagó en total; la API calcula el costo por unidad. Comprobante o recibo opcional.
- **Costos opcionales:** sin `inventory:read-costs` la API no envía `stockValue`, `averageCost`, `unitCost`, `unitPrice`, `totalPrice`, `currency`, `exchangeRate`, `value`, `totalCost`, `proof` ni `hasProof`. Oculte esas columnas y el comprobante; no muestre 0.
- **Moneda:** el costo siempre se muestra en Bs. Una compra puede cargarse en USD (necesita el tipo de cambio de su fecha, como en [23.7](#237-dólares-y-tipo-de-cambio)); muestre también "USD x a y".

### 24.2 Tipos

```ts
export type InventoryCategory = 'FEED' | 'MEDICINE' | 'VET_SUPPLY' | 'TOOL' | 'EQUIPMENT';
export type VetSupplyType = 'EQUIPMENT' | 'INSTRUMENT' | 'ACCESSORY' | 'CONSUMABLE';
/** Tipo de medicamento (forma). En el catálogo veterinario. */
export type DosageForm =
  | 'INJECTABLE' | 'ORAL_LIQUID' | 'TABLET' | 'POWDER' | 'POUR_ON' | 'SPRAY'
  | 'OINTMENT' | 'BATH' | 'INTRAMAMMARY' | 'DEVICE' | 'OTHER';
/** Categoría del producto veterinario (se suman HORMONAL y WOUND_CARE). */
export type ProductCategory =
  | 'VACCINE' | 'INTERNAL_ANTIPARASITIC' | 'EXTERNAL_ANTIPARASITIC' | 'ANTIBIOTIC'
  | 'ANTI_INFLAMMATORY' | 'VITAMIN_MINERAL' | 'DISINFECTANT' | 'HORMONAL' | 'WOUND_CARE' | 'OTHER';
export type InventoryUnit = 'KG' | 'G' | 'L' | 'ML' | 'M' | 'UNIT' | 'DOSE' | 'TABLET' | 'BAG' | 'BALE';
/** Medida en que se compró: la del artículo o, en artículos en kg, otra que se convierte a kg. */
export type PurchaseUnit = InventoryUnit | 'QUINTAL' | 'ARROBA' | 'POUND' | 'TON';
export type InventoryMovementType = 'CONSUMPTION' | 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT' | 'LOSS' | 'EXPIRED';
export type InventoryBatchStatus = 'OK' | 'EXPIRING' | 'EXPIRED' | 'EMPTY';
/** Estado de una herramienta o equipo (de cada ingreso). */
export type AssetCondition = 'NEW' | 'GOOD' | 'FAIR' | 'NEEDS_REPAIR' | 'IN_REPAIR' | 'OUT_OF_SERVICE';

export interface InventoryItem {
  id: string;
  category: InventoryCategory;
  supplyType: VetSupplyType | null;  // solo VET_SUPPLY
  name: string;
  unit: InventoryUnit;
  description: string | null;      // en herramientas y equipos: marca y modelo
  purpose: string | null;          // herramientas y equipos: para qué se utiliza
  /** Solo medicamentos: su producto del catálogo veterinario (o null en los anteriores al cambio). */
  veterinaryProduct: {
    id: string; name: string; category: ProductCategory; dosageForm: DosageForm | null;
    activeIngredient: string | null; concentration: string | null; manufacturer: string | null;
    presentation: string | null; doseUnit: 'ML' | 'G' | 'MG' | 'TABLET' | 'DOSE' | null;
    defaultRoute: string | null; dosageInstructions: string | null;
    forSheep: boolean; forGoats: boolean;
    meatWithdrawalDays: number; milkWithdrawalDays: number | null;
    requiresPrescription: boolean; requiresRefrigeration: boolean; isActive: boolean;
  } | null;
  minStock: number | null;
  isActive: boolean;
  stock: number;
  stockValue?: number;          // inventory:read-costs
  averageCost?: number | null;  // inventory:read-costs
  nextExpiry: string | null;
  expiringBatches: number;
  expiredBatches: number;
  expiredQuantity: number;
  lastPurchase: string | null;
  batches: number;
  lowStock: boolean;
  /** Herramientas y equipos: unidades con saldo en cada estado ({ GOOD: 3, NEEDS_REPAIR: 1 }). */
  conditions: Partial<Record<AssetCondition, number>> | null;
  responsibles: string[];          // de las unidades con saldo
  reviewIntervalMonths: number | null;  // herramientas y equipos: revisar cada N meses
  nextReview: string | null;       // próxima revisión de sus ingresos con saldo
  overdueReviews: number;          // ingresos con la revisión vencida
  primaryPhoto: { id: string; thumbnailUrl: string } | null;
  photos: number;
}

export interface InventoryBatch {
  id: string;
  receivedOn: string;
  batchNumber: string | null;
  expiresOn: string | null;
  quantity: number;          // lo que entró al stock, en la unidad del artículo
  remaining: number;
  purchaseQuantity: number;  // lo que se escribió al comprar
  purchaseUnit: PurchaseUnit;
  kgPerUnit: number | null;  // kg por bolsa o fardo
  currency?: 'BOB' | 'USD';
  exchangeRate?: number | null;
  totalPrice?: number;       // total pagado, en la moneda de la compra
  totalCost?: number;        // total en Bs
  unitPrice?: number;
  unitCost?: number;
  value?: number;
  proof?: { fileName: string; mimeType: string; sizeBytes: number } | null;
  supplier: string | null;
  documentNumber: string | null;
  notes: string | null;
  condition: AssetCondition | null;  // herramientas y equipos
  responsible: string | null;        // herramientas y equipos
  lastReviewOn: string | null;       // herramientas y equipos
  nextReviewOn?: string | null;      // solo en la ficha
  reviewStatus?: 'OK' | 'DUE_SOON' | 'OVERDUE' | null;
  movements: number;
  status: InventoryBatchStatus;
  createdBy: { id: string; name: string } | null;
}
```

**Etiquetas**

| Valor | Etiqueta |
| --- | --- |
| `FEED` / `MEDICINE` / `VET_SUPPLY` / `TOOL` / `EQUIPMENT` | Alimentos / Medicamentos veterinarios / Insumos veterinarios / Herramientas / Equipos |
| `supplyType`: `EQUIPMENT` / `INSTRUMENT` / `ACCESSORY` / `CONSUMABLE` | Equipo veterinario / Instrumental / Accesorio / Consumible |
| `dosageForm`: `INJECTABLE` `ORAL_LIQUID` `TABLET` `POWDER` `POUR_ON` `SPRAY` `OINTMENT` `BATH` `INTRAMAMMARY` `DEVICE` `OTHER` | Inyectable, Oral líquido, Comprimido o bolo, Polvo o premezcla, Pour-on, Spray o aerosol, Pomada o crema, Baño o aspersión, Intramamario, Implante o dispositivo, Otro |
| `category` del producto: `HORMONAL` / `WOUND_CARE` (nuevas) | Hormonal / reproductivo, Cicatrizante / curabichera |
| `condition`: `NEW` `GOOD` `FAIR` `NEEDS_REPAIR` `IN_REPAIR` `OUT_OF_SERVICE` | Nuevo, Bueno, Regular, Necesita reparación, En reparación, Fuera de servicio |
| `KG` `G` `L` `ML` `M` | kg, g, L, ml, m |
| `UNIT` `DOSE` `TABLET` `BAG` `BALE` | unidades, dosis, comprimidos, bolsas, fardos |
| `QUINTAL` `ARROBA` `POUND` `TON` (medida de compra) | Quintales (46 kg), Arrobas (11,5 kg), Libras (0,46 kg), Toneladas (1000 kg) |
| `PURCHASE` | Compra |
| `CONSUMPTION` | Consumo |
| `ADJUSTMENT_IN` / `ADJUSTMENT_OUT` | Ajuste a favor / Ajuste en contra |
| `LOSS` | Baja |
| `EXPIRED` | Vencido |
| `EXPIRING` / `EXPIRED` / `EMPTY` (lote) | Por vencer / Vencido / Agotado |

### 24.3 Pantallas

| Pantalla | Endpoint | Qué mostrar |
| --- | --- | --- |
| **Inventario** | `GET /inventory/summary`, `GET /inventory/items` | Tarjetas por rubro (artículos, valor del stock, avisos). Avisos: bajo el mínimo, por vencer, vencidos con saldo. Tabla: nombre, rubro, stock con su unidad, mínimo, valor, próximo vencimiento, etiquetas "Bajo mínimo", "Por vencer", "Vencido". Cada rubro es un inventario aparte, con su ítem en el grupo **Inventario** del menú lateral: "Todo el inventario" (`/inventario`, con las tarjetas y los avisos), "Alimentos" (`/inventario/alimentos`), "Medicamentos veterinarios" (`/inventario/medicamentos`), "Insumos veterinarios" (`/inventario/insumos-veterinarios`), "Herramientas" (`/inventario/herramientas`) y "Equipos" (`/inventario/equipos`). La página de un rubro lleva su nombre como título, envía `category` fijo y no muestra las tarjetas ni los avisos; la ficha de un artículo vuelve a la página de su rubro. Filtros: texto (también busca el principio activo), estado, aviso; en medicamentos, la categoría (`productCategory`); en insumos veterinarios, el tipo (`supplyType`); en herramientas, equipos e insumos veterinarios, el estado de las unidades (`condition`). En medicamentos muestre categoría, tipo y principio activo bajo el nombre; en herramientas y equipos, el uso, las unidades por estado y los responsables. Botón "Nuevo artículo". |
| **Ficha del artículo** | `GET /inventory/items/:id` | Datos, stock, valor y costo promedio; en medicamentos, la ficha del medicamento (tipo, categoría, principio activo y concentración, laboratorio, presentación, vía y dosis, retiro de carne y leche, especies, receta, refrigeración); en insumos veterinarios, su tipo; en herramientas y equipos, marca y modelo, uso, unidades por estado y responsables, y la tabla se llama **Ingresos** (fecha de ingreso, n.º de serie, saldo, costo, estado con su responsable y el botón "Estado y responsable"); tabla de compras con saldo, vencimiento y estado; historial (`GET /inventory/movements?itemId=`). Botones: Registrar compra, Registrar consumo, Ajuste o baja, Editar, Desactivar. |
| **Movimientos** | `GET /inventory/movements` | Historial general con filtros de rubro, tipo y período. Anular (con confirmación: si se repartió entre lotes se anula todo). Los consumos con `penConsumptionId` dicen "Consumo por corral: …" y no se anulan sueltos. Lo mismo las filas con `productionId`: "Salida a elaboración" (`PRODUCTION`) y "Elaboración" (`PRODUCED`, con el detalle "Elaboración propia"). Los consumos con `healthRecordId` son dosis del protocolo de crías: dicen "Aplicación sanitaria" y no tienen "Anular" (se anulan borrando el registro sanitario). |
| **Por corral** | `GET /inventory/pen-consumptions` | Pestaña del inventario. Filtros: corral y período. Tarjetas con `totals` (registros, costo total y, con un corral elegido, el promedio acumulado por animal). Tabla: fecha y corral, animales ("contados N" si se cuadró), productos (con la etiqueta "Sin repartir" si `allocatedShare` es 0), costo y promedio por animal. Al hacer clic, el detalle. Botones "Consumo por edad" (la tabla de factores; editable con `inventory:manage`) y "Registrar consumo por corral" (`inventory:move`). |
| **Elaboración** | `GET /inventory/recipes`, `GET /inventory/productions` | Pestaña del inventario, en dos tarjetas. **Fórmulas**, con filtro Activas, Desactivadas o Todas. Cada fila muestra nombre y producto, lo que rinde, los insumos con su cantidad (avisa si falta stock para una tanda), la última vez y cuántas elaboraciones, el costo estimado total y por unidad, y estas acciones: Elaborar (`inventory:produce`); Editar, Desactivar o Activar, y Borrar solo si nunca se usó (`inventory:manage`). **Elaboraciones**, con filtros de producto y período. Muestra tarjetas con `totals` (elaboraciones, costo de insumos y, con un producto elegido, lo obtenido y el costo promedio por unidad) y una tabla con fecha, producto y fórmula, lo obtenido ("de N" si difiere de lo planeado), los insumos, el costo y el costo por unidad. Al hacer clic se abre el detalle. Botones "Nueva fórmula" (`inventory:manage`) y "Elaborar" (`inventory:produce`). |
| **Costos** | `GET /inventory/costs` | Solo con `inventory:read-costs`. Período, rubro; totales, por rubro, por mes, por artículo y por ubicación o lote de manejo. Si hubo elaboraciones, la tarjeta "Elaborado" (`produced`, con los insumos usados `usedInProduction`, que no suman al consumo) y, por artículo, "Elaborado: N" y "A elaboración: N". |

### 24.4 Formularios

- **Artículo:** rubro, nombre, unidad, descripción, stock mínimo. Con compras, rubro y unidad quedan bloqueados. En alimentos la unidad queda fija en kg.
  - **Insumo veterinario:** tipo de insumo obligatorio (equipo veterinario, instrumental, accesorio, consumible).
  - **Herramienta, equipo o insumo veterinario no consumible:** "Marca y modelo" (`description`) y "Uso / para qué se utiliza" (`purpose`).
  - **Medicamento veterinario:** "Producto del catálogo" (Nuevo, o uno existente sin artículo: al elegirlo, se llenan sus datos y el nombre) y los datos en `medicine`: **categoría** (obligatoria) y **tipo de medicamento**; principio activo y concentración; laboratorio y presentación; vía, unidad de dosis e indicación de dosis; retiro de carne y de leche (días); especies (ovinos, caprinos, al menos una); requiere receta; requiere refrigeración. Envíe `medicine` completo al guardar; el nombre del artículo es el del producto.
- **Compra:** fecha, cantidad y **medida de compra** (solo en artículos en kg: kg, quintales, arrobas, libras, toneladas, bolsas o sacos, fardos, gramos), **kg por bolsa o fardo** (si se eligió envase), **monto total pagado** y moneda, **comprobante o recibo** (opcional), n.º de lote o de serie, vencimiento (según rubro), proveedor, factura, notas. Muestre en vivo cuánto entra al stock ("Entran 92 kg al stock"), el costo por unidad que resulta y, en USD, el equivalente en Bs.
- **Ingreso de herramientas y equipos:** el mismo formulario de compra con "Fecha de ingreso", "Costo total" (si no se compró, su valor estimado o 0), **estado** (obligatorio, por defecto Nuevo), **responsable** (sugiera los de `GET /inventory/responsibles`) y n.º de serie (si cada unidad tiene el suyo, un ingreso por unidad).
- **Estado y responsable:** diálogo aparte (`PATCH /inventory/batches/:id/custody`, `inventory:adjust`), solo en ingresos con saldo.
- **Formulario del artículo (durables):** "Revisar el estado cada (meses)", por defecto 6; vacío envía `reviewIntervalMonths: null`.
- **Fotos (ficha):** galería con la principal marcada, botón "Subir fotos" (varias a la vez, máximo 10; `POST /inventory/items/:id/photos`), visor con "Descargar original", "Marcar como principal", descripción y "Eliminar foto" (deshabilitado si es la única de un durable con ingresos). Si una miniatura falla y `urlsExpireAt` ya pasó, pida la ficha de nuevo. En la lista, la miniatura de `primaryPhoto` junto al nombre.
- **Revisión:** en la tabla de ingresos, debajo del estado, "Revisar el dd/mm" (en rojo si `reviewStatus === 'OVERDUE'`, en naranja si `DUE_SOON`) y el botón "Revisar" (`inventory:adjust`). El diálogo pide fecha (hoy por defecto, no futura ni anterior al ingreso), estado encontrado (el actual por defecto), responsable (el actual, con sugerencias), observaciones y "Adjuntar foto" (súbala al artículo y envíe su `id` como `photoId`). Tarjeta **Revisiones** con fecha, n.º de serie, estado, responsable, observaciones, miniatura y "Anular" (`DELETE /inventory/reviews/:id`, avisando que el estado no se revierte).
- **Avisos:** etiquetas "Revisión vencida" (`overdueReviews > 0`), "Revisión próxima" y "Falta la foto"; filtro "Revisión pendiente" (`alert=REVIEW_DUE`) y aviso en el resumen con `reviewDue` y botón "Ver".
- **Comprobante:** al elegir el archivo, súbalo (`POST /inventory/purchase-proofs`) y envíe su `id` como `proofId`. Al corregir: `proofId: null` para quitarlo; sin el campo se conserva. En la tabla de compras, botón "Comprobante" que abre `GET /inventory/batches/:id/proof` (con el token: descárguelo y ábralo como blob).
- **Tabla de compras:** saldo, lo que entró ("de 500 kg") y lo que se compró si fue en otra medida ("20 fardos de 25 kg", "2 quintales"); costo: total pagado y costo por unidad.
- **Consumo:** cantidad (con el stock disponible al lado), fecha, lote (opcional: "Automático: primero el que vence antes"; no liste lotes vencidos ni agotados), ubicación y lote de manejo opcionales.
- **Ajuste o baja:** tipo (los que admite el rubro), cantidad, fecha, lote (obligatorio en ajuste a favor y vencido), motivo obligatorio.
- **Consumo por corral:** corral (activos, con los animales de hoy), fecha (hoy por defecto), "Animales que comieron" (vacío = los que cuenta `GET /inventory/pen-consumptions/headcount`; muestre "El sistema cuenta N animales…" y "Ver los N animales" con su factor, p. ej. "0,163 de adulto"), líneas de productos (alimentos, medicamentos e insumos consumibles con stock, agrupados por rubro; un producto no se repite) con su cantidad, el promedio por animal y, con costos, el estimado al costo promedio; observaciones. "Agregar producto" hasta 30.
  - **Cuadre:** si escriben **más** animales de los que cuenta el sistema, un recuadro pide elegir los que faltan con el buscador de animales (muestra dónde estaba cada uno; `addAnimalIds`). Si escriben **menos**, pide marcar los que ya no están y "Pasan a" (otro corral o sin corral; `removeAnimalIds`, `removedToLocationId`). No se registra hasta que cuadre. Sin `animals:move` se avisa que no se puede cambiar la cantidad. Tras guardar, invalide también ubicaciones, movimientos y animales.
- **Detalle del consumo por corral:** datos (con "Cubre: del … al …"), tabla de productos (cantidad, promedio por animal, costo, costo promedio, total), **Reparto por animal** (animal con enlace a su ficha, días, "come" = puntos ÷ días, parte % y costo; si `allocatedShare` es 0, un aviso de que no se repartió) y botones "Repetir" (abre el formulario con el mismo corral y productos), "Observaciones" (`PATCH`) y "Anular" (`DELETE`, el stock vuelve). Si un producto está mal: anular y registrar de nuevo; si los animales no eran esos, corregir sus movimientos (el reparto se rehace solo).
- **Consumo por edad:** diálogo con la tabla (`GET`/`PUT /inventory/pen-consumptions/age-factors`): desde el día de vida (con "Semana N", "N meses", "1 año"), factor y nota. Editable con `inventory:manage`; al guardar avise cuántos consumos se rehicieron.
- **Pestaña Costos de la ficha** (`GET /animals/:id/costs`, con `inventory:read-costs`; no en externos): tarjetas de costo total (y días en la cabaña), compra, sanidad, alimento (con costo por día en corral) y costo por día; si se vendió, la ganancia o pérdida sobre lo gastado. Botón "Cargar/Corregir costo de compra" (`PUT /animals/:id/purchase-cost`, con `animals:set-price`, solo si `purchase.applies`). Alimento por mes con total, y el detalle por consumo (fecha, corral, período, días, come, parte, costo). Sanidad: registros con costo y cuántos no tienen. Invalide estos datos al mover animales o registrar consumos.
- **Fórmula:**
  - Producto que se elabora: un artículo consumible ya creado, p. ej. «Balanceado engorde», en kg.
  - Nombre y cantidad base, en la unidad del producto (por defecto 100).
  - Líneas de insumos: consumibles agrupados por rubro, sin el producto mismo; un insumo no se repite. "Agregar insumo" hasta 30.
  - Con costos: el estimado total y por unidad, al costo promedio.
  - Si los insumos van en la misma unidad y no suman la base, avíselo como ayuda, no como error.
  - Al editar, envíe `lines` completas: la API las reemplaza.
- **Elaborar:**
  - "Fórmula" (activas, o "Sin fórmula"). Con fórmula: "Cantidad a elaborar", por defecto su base. Al cambiarla, escale los insumos (`cantidad × objetivo / base`, 3 decimales); después se pueden ajustar. Sin fórmula: elija el producto.
  - Insumos con su stock: sin stock no se eligen, y avise si se pide más de lo que hay.
  - "Cantidad obtenida" (lo que se pesó). Si se deja vacía, la suma de los insumos (misma unidad) o lo planeado. Muestre la merma ("Merma: 1 kg (2,0 %) de 50 kg de insumos").
  - Fecha (no futura), vencimiento (obligatorio en medicamentos), n.º de lote y observaciones.
  - Con costos: costo de insumos y costo por unidad estimados, aclarando "No incluye mano de obra".
  - Envíe `recipeId` y `plannedQuantity` solo con fórmula.
- **Detalle de la elaboración:**
  - Datos: producto (enlace a la ficha), fórmula, lo planeado, lo obtenido, la merma (`shrinkage`), el costo de insumos, el costo por unidad, el lote elaborado con su saldo y quién la registró.
  - Tabla de insumos con cantidad, costo y parte del costo (%).
  - Botones "Repetir" (mismo formulario y cantidades), "Observaciones" (`PATCH`) y "Anular" (`DELETE`: los insumos vuelven y se borra el lote).
  - Si `batch.movements > 0`, avise que primero hay que anular los movimientos de lo elaborado.
- **Ficha del artículo elaborado:** el lote con `productionId` dice "Elaboración propia" (enlace a Elaboración) y no tiene "Corregir" ni "Eliminar".
- Valide en el formulario lo mismo que la API: cantidades enteras en unidades por pieza, sin fechas futuras, no más que el saldo. Muestre el `message` del `400` igual.

### 24.5 Permisos

| Permiso | Habilita |
| --- | --- |
| `inventory:read` | Ver el módulo (menú "Inventario") |
| `inventory:read-costs` | Montos, columna de valor y pantalla Costos |
| `inventory:manage` | Crear, editar, desactivar y eliminar artículos |
| `inventory:purchase` (+ `read-costs`) | Registrar, corregir y eliminar compras |
| `inventory:move` | Registrar y anular consumos, también los consumos por corral (agregar o sacar animales del corral al registrar pide además `animals:move`) |
| `inventory:adjust` | Registrar y anular ajustes y bajas; cambiar el estado y el responsable de herramientas y equipos |
| `inventory:produce` | Elaborar (balanceado y otras mezclas), corregir sus observaciones y anular. Las fórmulas se crean y editan con `inventory:manage` |

## 25. Orden sugerido de implementación

1. **Base:** cliente HTTP con refresh ([sección 2](#2-cliente-http-tokens-refresh-y-errores)), tipos y etiquetas.
2. **Autenticación:** login, cambio de contraseña obligatorio, sesión al recargar, logout, guard de rutas.
3. **Permisos:** helper `can()`, menú y rutas condicionados.
4. **Áreas** (CRUD simple: sirve para fijar los patrones de listado, formulario y confirmación).
5. **Roles** con la pantalla de permisos agrupados.
6. **Usuarios:** listado, alta, edición, baja, roles, permisos individuales, restablecer contraseña.
7. **Auditoría:** accesos y registro de actividad (la pestaña del animal, cuando exista la ficha).
8. **Catálogos** de razas y colores.
9. **Animales:** listado, formulario con secciones condicionales, caso especial, ficha, salida, crías.
10. **Certificado ABSID.**
11. **Fotos:** galería, visor, subida múltiple, foto principal y avatar en los listados.
12. **Control de peso:** pestaña de pesajes con gráfico, registro con advertencias, jornada de pesaje.
13. **Productos veterinarios** (catálogo).
14. **Registro sanitario:** pestaña de sanidad, alta por categoría, aplicación masiva, eventos generales, alerta de retiro.
15. **Recordatorios** en el inicio.
16. **Reproducción:** formulario de monta con revisión en vivo, listado por estado, diagnóstico, parto con una fila por cría, pestaña en la ficha, indicadores, confirmación de categoría.
17. **Notificaciones y controles:** campana con consulta cada 60 s, pantalla de controles con justificación (individual y múltiple), configuración, y por último el service worker con las notificaciones push.
18. **Indicadores:** edad y crecimiento en la ficha del animal, causa de muerte en la salida, y el tablero ([sección 21](#21-módulo-indicadores)).
19. **Ubicaciones y lotes:** catálogos, diálogo Mover, columnas y filtros en el listado, pestaña Movimientos y "Cargar corral o lote" en las operaciones masivas ([sección 22](#22-módulo-ubicaciones-y-lotes)).
20. **Comercialización:** clientes, oferta y catálogo PDF, reservas, nueva venta, pagos con recibo, comisiones y reporte ([sección 23](#23-módulo-comercialización)).
21. **Inventario:** artículos, compras con costo, consumos, ajustes y bajas, avisos de mínimo y vencimiento, y reporte de costos ([sección 24](#24-módulo-inventario)).

### Checklist rápido

- [ ] Las peticiones con `401` hacen **un solo** refresh compartido y reemplazan ambos tokens.
- [ ] Un `403` con `mustChangePassword` lleva a la pantalla de cambio de contraseña.
- [ ] Los formularios envían solo los campos documentados (sin `id`, `createdAt`, etc.).
- [ ] Los `PATCH` envían solo lo modificado y usan `null` para vaciar.
- [ ] Las fechas `YYYY-MM-DD` se manejan como texto, sin conversión de zona horaria.
- [ ] Los selects de asignación muestran solo elementos activos, sin perder el valor actual inactivo al editar.
- [ ] El alta y la edición de animales manejan `DUPLICATE_IDENTIFIER` con el botón "Caso especial".
- [ ] Las fotos se muestran con `thumbnailUrl` y se refrescan cuando vencen las URL.
- [ ] El certificado ABSID se abre con `fetch` + blob, no con un enlace directo.
- [ ] Los pesos al nacer y al destete se registran como pesajes, no en el formulario del animal.
- [ ] Las advertencias de pesaje (`warnings`) se muestran; el pesaje ya está guardado.
- [ ] La faena maneja `WITHDRAWAL_PERIOD` (y la autorización con permiso); la venta muestra `warnings`.
- [ ] La salida por muerte (y la muerte de la madre en una monta) pide la causa de muerte (`deathCause`).
- [ ] La edad del animal se muestra con `age` de la API, no calculada en el navegador.
- [ ] Los lotes (pesaje y aplicación masiva) marcan las filas de `errors` cuando responden `400`.
- [ ] El formulario de monta llama a `POST /breeding/check` y muestra bloqueos, avisos y la categoría esperada antes de guardar.
- [ ] `KINSHIP_CONFLICT` muestra el parentesco y, solo con `canOverride`, la opción de autorizar con justificación.
- [ ] El parto exige arete y sexo en las crías vivas, y muestra los `warnings` después de guardar.
- [ ] La categoría esperada se ve distinta de la confirmada en listados y fichas.
- [ ] La campana se actualiza cada 60 s (solo con la pestaña visible) y al llegar un push.
- [ ] El permiso de notificaciones se pide solo al tocar el botón, y al cerrar sesión se borra la suscripción **antes** del token.
- [ ] `sw.js` se sirve desde la raíz y sin caché.
- [ ] Justificar peso o sanidad exige nueva fecha; en el destete se puede cerrar sin fecha.
- [ ] La ubicación de un animal se cambia con `POST /movements`, nunca desde el formulario del animal.
- [ ] El diálogo Mover distingue "No cambiar" (omitir el campo) de "Sacar" (`null`).
- [ ] Vender se hace con `POST /sales`; "Registrar salida" ya no ofrece Venta a quien puede vender.
- [ ] Los montos de ventas y ofertas son opcionales: sin permiso se oculta la columna, no se muestra 0.
- [ ] Los `warnings` de la venta se muestran como aviso; un `409` conserva el formulario.
- [ ] El recibo y el catálogo se abren con `fetch` + blob.
- [ ] El registro de actividad muestra los ids con `refs` y los valores `"[oculto]"` tal cual, sin intentar mostrar la contraseña.
