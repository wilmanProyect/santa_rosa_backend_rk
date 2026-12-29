/**
 * Catálogo de permisos del sistema.
 *
 * Los permisos los define el código (cada uno corresponde a una verificación real
 * en un endpoint) y se sincronizan con la base de datos al arrancar. El administrador
 * no crea permisos: decide qué permisos tiene cada rol y, opcionalmente, cada usuario.
 *
 * Para agregar un permiso nuevo: añadirlo aquí y usarlo con @RequirePermissions().
 */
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

  LOCATIONS_MANAGE: 'locations:manage',
  ANIMAL_GROUPS_MANAGE: 'animal-groups:manage',
  ANIMALS_MOVE: 'animals:move',

  HEALTH_READ: 'health:read',
  HEALTH_WRITE: 'health:write',
  HEALTH_OVERRIDE_WITHDRAWAL: 'health:override-withdrawal',
  HEALTH_PROTOCOL: 'health:protocol',
  VETERINARY_PRODUCTS_MANAGE: 'veterinary-products:manage',

  REPRODUCTION_READ: 'reproduction:read',
  REPRODUCTION_WRITE: 'reproduction:write',
  REPRODUCTION_OVERRIDE_KINSHIP: 'reproduction:override-kinship',

  REVIEWS_READ: 'reviews:read',
  REVIEWS_CREATE: 'reviews:create',
  REVIEWS_RESOLVE: 'reviews:resolve',

  AUDIT_READ: 'audit:read',

  EXPORTS_DOWNLOAD: 'exports:download',

  INDICATORS_READ: 'indicators:read',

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

  INVENTORY_READ: 'inventory:read',
  INVENTORY_READ_COSTS: 'inventory:read-costs',
  INVENTORY_MANAGE: 'inventory:manage',
  INVENTORY_PURCHASE: 'inventory:purchase',
  INVENTORY_MOVE: 'inventory:move',
  INVENTORY_ADJUST: 'inventory:adjust',
  INVENTORY_PRODUCE: 'inventory:produce',

  BACKUPS_CREATE: 'backups:create',
  BACKUPS_RESTORE: 'backups:restore',

  NOTIFICATIONS_SETTINGS: 'notifications:settings',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export interface PermissionDefinition {
  code: PermissionCode;
  module: string;
  description: string;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  {
    code: PERMISSIONS.USERS_READ,
    module: 'Usuarios',
    description: 'Ver usuarios y sus detalles',
  },
  {
    code: PERMISSIONS.USERS_CREATE,
    module: 'Usuarios',
    description: 'Crear usuarios',
  },
  {
    code: PERMISSIONS.USERS_UPDATE,
    module: 'Usuarios',
    description: 'Editar los datos de los usuarios',
  },
  {
    code: PERMISSIONS.USERS_CHANGE_STATUS,
    module: 'Usuarios',
    description: 'Activar o dar de baja usuarios',
  },
  {
    code: PERMISSIONS.USERS_ASSIGN_ROLES,
    module: 'Usuarios',
    description: 'Asignar roles a usuarios',
  },
  {
    code: PERMISSIONS.USERS_ASSIGN_PERMISSIONS,
    module: 'Usuarios',
    description: 'Otorgar o quitar permisos individuales a usuarios',
  },
  {
    code: PERMISSIONS.USERS_RESET_PASSWORD,
    module: 'Usuarios',
    description: 'Restablecer la contraseña de otros usuarios',
  },
  {
    code: PERMISSIONS.USERS_DELETE,
    module: 'Usuarios',
    description: 'Eliminar usuarios',
  },

  {
    code: PERMISSIONS.ROLES_READ,
    module: 'Roles y permisos',
    description: 'Ver roles y el catálogo de permisos',
  },
  {
    code: PERMISSIONS.ROLES_CREATE,
    module: 'Roles y permisos',
    description: 'Crear roles',
  },
  {
    code: PERMISSIONS.ROLES_UPDATE,
    module: 'Roles y permisos',
    description: 'Editar roles y sus permisos',
  },
  {
    code: PERMISSIONS.ROLES_DELETE,
    module: 'Roles y permisos',
    description: 'Eliminar roles',
  },

  { code: PERMISSIONS.AREAS_READ, module: 'Áreas', description: 'Ver áreas' },
  {
    code: PERMISSIONS.AREAS_CREATE,
    module: 'Áreas',
    description: 'Crear áreas',
  },
  {
    code: PERMISSIONS.AREAS_UPDATE,
    module: 'Áreas',
    description: 'Editar áreas',
  },
  {
    code: PERMISSIONS.AREAS_DELETE,
    module: 'Áreas',
    description: 'Eliminar áreas',
  },

  {
    code: PERMISSIONS.ANIMALS_READ,
    module: 'Animales',
    description:
      'Ver animales, su genealogía y los catálogos de razas y colores',
  },
  {
    code: PERMISSIONS.ANIMALS_CREATE,
    module: 'Animales',
    description: 'Registrar animales',
  },
  {
    code: PERMISSIONS.ANIMALS_UPDATE,
    module: 'Animales',
    description: 'Editar los datos de los animales y su certificado ABSID',
  },
  {
    code: PERMISSIONS.ANIMALS_CHANGE_STATUS,
    module: 'Animales',
    description:
      'Registrar la salida de animales (muerte, venta, faena, regalo)',
  },
  {
    code: PERMISSIONS.ANIMALS_DELETE,
    module: 'Animales',
    description: 'Eliminar animales registrados por error',
  },
  {
    code: PERMISSIONS.ANIMAL_CATALOGS_MANAGE,
    module: 'Animales',
    description: 'Administrar los catálogos de razas y colores',
  },
  {
    code: PERMISSIONS.ANIMAL_PHOTOS_UPLOAD,
    module: 'Animales',
    description:
      'Subir fotos de animales, corregir su descripción y fecha, y elegir la foto principal',
  },
  {
    code: PERMISSIONS.ANIMAL_PHOTOS_DELETE,
    module: 'Animales',
    description: 'Eliminar fotos del historial de los animales',
  },
  {
    code: PERMISSIONS.ANIMALS_ISSUE_CERTIFICATE,
    module: 'Animales',
    description:
      'Emitir el certificado (PDF) con toda la información del animal',
  },

  {
    code: PERMISSIONS.ANIMALS_CONFIRM_GENETIC_CATEGORY,
    module: 'Animales',
    description:
      'Confirmar la categoría genética de un animal según ABSID (la esperada al nacer u otra)',
  },
  {
    code: PERMISSIONS.ANIMALS_READ_PRICE,
    module: 'Animales',
    description:
      'Ver el precio (valorización) de los animales, también en el historial de actividad',
  },
  {
    code: PERMISSIONS.ANIMALS_SET_PRICE,
    module: 'Animales',
    description:
      'Asignar, corregir o quitar el precio de los animales (requiere también animals:create o animals:update)',
  },

  {
    code: PERMISSIONS.WEIGHINGS_WRITE,
    module: 'Control de peso',
    description:
      'Registrar, corregir y eliminar pesajes (verlos solo requiere animals:read)',
  },

  {
    code: PERMISSIONS.HEALTH_READ,
    module: 'Sanidad',
    description:
      'Ver el registro sanitario, los eventos generales y el catálogo de productos veterinarios',
  },
  {
    code: PERMISSIONS.HEALTH_WRITE,
    module: 'Sanidad',
    description:
      'Registrar, corregir y eliminar eventos sanitarios y de manejo',
  },
  {
    code: PERMISSIONS.HEALTH_OVERRIDE_WITHDRAWAL,
    module: 'Sanidad',
    description:
      'Autorizar la faena de un animal en período de retiro (indicando el motivo)',
  },
  {
    code: PERMISSIONS.HEALTH_PROTOCOL,
    module: 'Sanidad',
    description:
      'Configurar el protocolo de recién nacidos (pasos, productos, dosis y desde qué nacimiento se sigue)',
  },
  {
    code: PERMISSIONS.VETERINARY_PRODUCTS_MANAGE,
    module: 'Sanidad',
    description: 'Administrar el catálogo de productos veterinarios',
  },

  {
    code: PERMISSIONS.REPRODUCTION_READ,
    module: 'Reproducción',
    description:
      'Ver montas, diagnósticos de preñez, partos, indicadores reproductivos y sus recordatorios',
  },
  {
    code: PERMISSIONS.REPRODUCTION_WRITE,
    module: 'Reproducción',
    description:
      'Registrar y corregir montas, diagnósticos, abortos y partos (el parto crea las crías)',
  },
  {
    code: PERMISSIONS.REPRODUCTION_OVERRIDE_KINSHIP,
    module: 'Reproducción',
    description:
      'Autorizar una monta entre animales emparentados (indicando la justificación)',
  },

  {
    code: PERMISSIONS.REVIEWS_READ,
    module: 'Revisión de datos',
    description:
      'Ver los avisos de datos por revisar en animales, montas y partos',
  },
  {
    code: PERMISSIONS.REVIEWS_CREATE,
    module: 'Revisión de datos',
    description: 'Crear avisos de revisión sobre animales, montas y partos',
  },
  {
    code: PERMISSIONS.REVIEWS_RESOLVE,
    module: 'Revisión de datos',
    description:
      'Marcar un aviso de revisión como corregido (o reabrirlo), indicando qué se hizo',
  },

  {
    code: PERMISSIONS.AUDIT_READ,
    module: 'Auditoría',
    description:
      'Ver el historial de inicios de sesión y de actividad (datos ingresados, modificados y borrados)',
  },

  {
    code: PERMISSIONS.EXPORTS_DOWNLOAD,
    module: 'Exportación',
    description:
      'Exportar a Excel los animales, el registro sanitario, las montas y los partos (cada sección exige además su permiso de lectura)',
  },

  {
    code: PERMISSIONS.LOCATIONS_MANAGE,
    module: 'Ubicaciones y lotes',
    description:
      'Crear, editar, desactivar y eliminar ubicaciones (corrales, potreros)',
  },
  {
    code: PERMISSIONS.ANIMAL_GROUPS_MANAGE,
    module: 'Ubicaciones y lotes',
    description: 'Crear, editar, cerrar y eliminar lotes de manejo',
  },
  {
    code: PERMISSIONS.ANIMALS_MOVE,
    module: 'Ubicaciones y lotes',
    description:
      'Mover animales entre ubicaciones y lotes, y deshacer un movimiento',
  },

  {
    code: PERMISSIONS.INDICATORS_READ,
    module: 'Indicadores',
    description:
      'Ver el tablero de indicadores: rebaño, evolución del inventario, crecimiento y mortalidad (los costos sanitarios exigen además health:read)',
  },

  {
    code: PERMISSIONS.SALES_READ,
    module: 'Comercialización',
    description:
      'Ver clientes, animales en oferta, reservas y ventas (los montos, el catálogo con precios, los recibos y los reportes exigen además animals:read-price)',
  },
  {
    code: PERMISSIONS.CUSTOMERS_MANAGE,
    module: 'Comercialización',
    description: 'Crear, editar y eliminar clientes',
  },
  {
    code: PERMISSIONS.SALES_CREATE,
    module: 'Comercialización',
    description:
      'Poner animales en oferta, reservarlos y registrar ventas (la oferta y la venta exigen además animals:read-price)',
  },
  {
    code: PERMISSIONS.SALES_CANCEL,
    module: 'Comercialización',
    description:
      'Anular una venta con motivo: sus animales vuelven al inventario',
  },
  {
    code: PERMISSIONS.SALES_COLLECT,
    module: 'Comercialización',
    description:
      'Registrar y anular pagos de una venta (exige además animals:read-price)',
  },
  {
    code: PERMISSIONS.SALES_COMMISSIONS,
    module: 'Comercialización',
    description:
      'Administrar vendedores, ver sus comisiones y marcarlas como pagadas (los montos exigen además animals:read-price)',
  },
  {
    code: PERMISSIONS.SALES_READ_ALL,
    module: 'Comercialización',
    description:
      'Ver las ventas, cobros y reportes de todos los vendedores (sin él, un vendedor ve solo sus ventas)',
  },
  {
    code: PERMISSIONS.SALES_OVERRIDE,
    module: 'Comercialización',
    description:
      'Modificar y anular ventas y pagos ajenos o pasados los 20 minutos de registrados',
  },
  {
    code: PERMISSIONS.SALES_RETURN,
    module: 'Comercialización',
    description:
      'Registrar devoluciones de animales vendidos, con justificación, dentro del plazo de la venta',
  },
  {
    code: PERMISSIONS.EXCHANGE_RATES_MANAGE,
    module: 'Comercialización',
    description:
      'Registrar y corregir el tipo de cambio diario del dólar (consultarlo no pide permiso)',
  },

  {
    code: PERMISSIONS.INVENTORY_READ,
    module: 'Inventario',
    description:
      'Ver el inventario de alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos: stock, compras, movimientos y avisos (los montos exigen además inventory:read-costs)',
  },
  {
    code: PERMISSIONS.INVENTORY_READ_COSTS,
    module: 'Inventario',
    description:
      'Ver los costos del inventario: precio de las compras, valor del stock y reporte de costos',
  },
  {
    code: PERMISSIONS.INVENTORY_MANAGE,
    module: 'Inventario',
    description:
      'Crear, editar, desactivar y eliminar artículos del inventario, y sus fotos',
  },
  {
    code: PERMISSIONS.INVENTORY_PURCHASE,
    module: 'Inventario',
    description:
      'Registrar, corregir y eliminar compras (entradas de stock con su costo; exige además inventory:read-costs)',
  },
  {
    code: PERMISSIONS.INVENTORY_MOVE,
    module: 'Inventario',
    description:
      'Registrar y anular consumos de alimentos, medicamentos e insumos, también por corral',
  },
  {
    code: PERMISSIONS.INVENTORY_ADJUST,
    module: 'Inventario',
    description:
      'Registrar y anular ajustes de conteo y bajas (pérdida, rotura, vencimiento), con motivo; cambiar el estado y el responsable de herramientas y equipos, registrar sus revisiones y subir fotos',
  },
  {
    code: PERMISSIONS.INVENTORY_PRODUCE,
    module: 'Inventario',
    description:
      'Registrar y anular elaboraciones (balanceado y otras mezclas): descuenta los insumos del stock y da de alta lo obtenido',
  },

  {
    code: PERMISSIONS.NOTIFICATIONS_SETTINGS,
    module: 'Sistema',
    description:
      'Configurar los controles (meses entre controles de peso y sanitarios, edad de destete) y la revisión diaria de avisos',
  },
  {
    code: PERMISSIONS.BACKUPS_CREATE,
    module: 'Sistema',
    description:
      'Descargar una copia de seguridad completa (base de datos, fotos y archivos)',
  },
  {
    code: PERMISSIONS.BACKUPS_RESTORE,
    module: 'Sistema',
    description:
      'Restaurar una copia de seguridad: reemplaza TODOS los datos y archivos actuales (antes se guarda un respaldo del estado actual)',
  },
];

/** Rol protegido que siempre tiene todos los permisos. */
export const SYSTEM_ADMIN_ROLE_NAME = 'Administrador';
