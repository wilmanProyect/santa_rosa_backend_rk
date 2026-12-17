# Frontend: pendientes por fase

Qué le falta al frontend (`santa_rosa_front_rk`) en cada fase de la [propuesta de módulos](PROPUESTA_MODULOS_PRIORITARIOS.md). Revisado contra el código del frontend el 17/12/2026.

Cómo leer el estado de cada tarea:

| Estado | Significa |
| --- | --- |
| **Listo para hacer** | La API ya existe y está documentada en [API.md](API.md). |
| **Esperando backend** | La API todavía no existe. Se puede diseñar la pantalla (maquetas, navegación), pero no integrar. Los endpoints, campos y permisos de esta guía son **provisionales**. |
| **Esperando a la cabaña** | Falta una decisión del cliente que cambia la pantalla. |

Las reglas generales (cliente HTTP, permisos, etiquetas, formato de nulos, montos y porcentajes) siguen siendo las de [FRONTEND.md](FRONTEND.md).

---

## Resumen

| Fase | Módulo | Backend | Frontend |
| --- | --- | --- | --- |
| 1 | Indicadores, edad, crecimiento y causa de muerte | Hecho | Casi completo: falta el **pico de crecimiento** |
| 2 | Lotes y ubicaciones (corrales) | Hecho | **Listo para hacer** |
| 3 | Comercialización de reproductores | Pendiente | Esperando backend |
| 4 | Inventario de insumos veterinarios | Pendiente | Esperando backend |
| 5 | Mejora genética y plan sanitario | Pendiente | Esperando backend |

---

## Fase 1: Indicadores

### Ya implementado en el frontend (no rehacer)

- Causa de muerte:
  - en el diálogo de salida (`ChangeAnimalStatusDialog`);
  - en la muerte de la madre durante la gestación (`ServiceDialogs`);
  - en la ficha del animal.
- Edad clasificada (etapa, categoría de pista y dentición) y la tarjeta de crecimiento en la ficha (`AnimalDetailPage`).
- Página **Indicadores** con las pestañas Rebaño, Inventario, Crecimiento, Mortalidad y Costos sanitarios, incluidos los avisos y los permisos de la sección 21 de FRONTEND.md.

Estos cambios todavía no tienen commit en el repositorio del frontend.

### 1.1 Pico de crecimiento — Listo para hacer

La API agregó el **pico de crecimiento**: el tramo entre dos pesajes con la mayor ganancia diaria, la edad a la que ocurre y la etapa. Detalle en [API.md › Pico de crecimiento](API.md#pico-de-crecimiento).

**a) Tipos**

En `src/features/animals/types/animal.types.ts`:

```ts
/** Tramo entre pesajes con la mayor ganancia diaria. */
export interface GrowthPeak {
  dailyGainG: number;        // g/día en el tramo
  fromAgeDays: number;       // edad (días) del pesaje al inicio del tramo
  toAgeDays: number;         // edad (días) del pesaje al final del tramo
  ageDays: number;           // edad del pico: mitad del tramo
  ageMonths: number | null;
  stage: AgeStage | null;
}

export interface GrowthProfile {
  // ...campos actuales
  peak: GrowthPeak | null;   // null: menos de dos pesajes o el animal no ganó peso
}
```

En `src/features/indicators/types/indicators.types.ts`:

```ts
export interface GrowthStats {
  // ...campos actuales
  peakDailyGainG: NumberStats;  // g/día en el pico de cada animal
  peakAgeDays: NumberStats;     // edad (días) en que cada animal tuvo su pico
}

// En cada fila de `animals` (GrowthAnimal):
peak: GrowthPeak | null;

// En GrowthIndicators (respuesta de GET /indicators/growth):
peakByStage: {
  stage: AgeStage;
  animals: number;
  share: number | null;         // % sobre los animales con pico (ya viene en %, 1 decimal)
  meanDailyGainG: number | null;
}[];                            // en orden de edad; solo etapas con animales
```

**b) Ficha del animal: tarjeta Crecimiento** (`GrowthCard` en `AnimalDetailPage.tsx`)

- Agregar la fila **"Pico de crecimiento"**, por ejemplo: `245 g/día a los 44 días (1 mes, lactante)`.
  - El nombre de la etapa sale de `AGE_STAGE_LABELS[peak.stage]`, que ya existe. `formatAgeStage` no sirve aquí porque recibe una `AgeClassification` completa.
  - Si `ageMonths` o `stage` son `null`, mostrar solo los días.
- Tooltip con el tramo: `Entre los 28 y los 59 días de edad`.
- Si `growth.peak` es `null`, mostrar "—", con el tooltip "Hacen falta al menos dos pesajes".

**c) Gráfico de pesos** (`GrowthChart.tsx`)

- Resaltar el segmento entre los pesajes de `fromAgeDays` y `toAgeDays` (otro color o una banda de fondo), con la etiqueta "Pico: 245 g/día".
- El gráfico usa fechas. Para pasar edad a fecha: `fecha = birthDate + ageDays`.
- Si el animal no tiene fecha de nacimiento, `growth` es `null` y no se resalta nada.

**d) Indicadores: pestaña Crecimiento** (`GrowthTab.tsx`)

- Tarjeta **"Pico de crecimiento"**:
  - ganancia media `summary.peakDailyGainG.mean` g/día, con su `n` ("sobre 80 animales");
  - edad media `summary.peakAgeDays.mean` en días y en meses aproximados (días / 30,4), por ejemplo: "a los 52 días (~1,7 meses)".
- Gráfico de barras de `peakByStage`:
  - eje X: etapa, en el orden recibido;
  - barra: `share` %;
  - tooltip: número de animales y `meanDailyGainG`.
  - Responde a "¿a qué edad crece más el rebaño?".
- En las tablas por sexo, tipo de parto y padre: columna "Pico (g/día)" con `peakDailyGainG.mean`.
- En la tabla de animales:
  - columnas "Pico (g/día)" y "Edad del pico" (`peak.ageDays` en días, o meses y etapa), ordenables;
  - `null`: "—".

**Criterios de aceptación**

- Un animal con un solo pesaje muestra "—" en el pico, nunca 0.
- La pestaña Crecimiento sin animales con pico no muestra el gráfico `peakByStage`, sino un mensaje vacío.
- Los textos usan coma decimal y "g/día".

### 1.2 Exportar indicadores a Excel — Esperando backend

El backend todavía no tiene el endpoint. Cuando exista, será un botón **Exportar** en la página Indicadores. Se avisará al actualizar API.md.

---

## Fase 2: Lotes y ubicaciones — Listo para hacer

La cabaña separa los animales en **corrales**. El backend ya registra dónde está cada animal (ubicación), con qué grupo se trabaja (lote de manejo) y el historial de movimientos. La guía completa (tipos, etiquetas, pantallas y el diálogo Mover) está en [FRONTEND.md › sección 22](FRONTEND.md#22-módulo-ubicaciones-y-lotes); los endpoints, en [API.md › Ubicaciones y lotes](API.md#ubicaciones-y-lotes).

**Tareas**

1. **Tipos y etiquetas:** los de la sección 22.2 y `LOCATION_TYPE_LABEL`, `HERD_PURPOSE_LABEL`, `GROUP_STATUS_LABEL` (sección 5). Agregar `placement` a `AnimalSummary`, `QUARANTINE_DONE` a `NotificationType` y `LOCATION` y `ANIMAL_GROUP` al destino de las notificaciones.
2. **Permisos** (`src/shared/config/permissions.ts`): `LOCATIONS_MANAGE`, `ANIMAL_GROUPS_MANAGE`, `ANIMALS_MOVE`. Menú **Ubicaciones y lotes** con `animals:read`.
3. **Pantallas nuevas:**
   - Ubicaciones: lista con ocupación y detalle con sus animales;
   - Lotes: lista abiertos/cerrados y detalle, con cerrar y reabrir;
   - el **diálogo Mover** (22.4).
4. **Listado de animales:**
   - columnas Corral y Lote;
   - filtros `locationId`, `groupId`, "Sin ubicar" (`unplaced=true`);
   - acción masiva Mover.
5. **Ficha del animal:** corral y lote en la cabecera, y la pestaña **Movimientos** con "Deshacer".
6. **Jornada de pesaje y aplicación sanitaria masiva:** "Cargar corral" y "Cargar lote", con el campo `animals` del detalle de la ubicación o del lote.
7. **Notificaciones:** `notificationUrl` para `LOCATION` (`/ubicaciones/:id`) y `ANIMAL_GROUP` (`/lotes/:id`).
8. **Primera carga:** acceso "Ubicar animales", que lista los animales vivos sin ubicar para moverlos por grupos.

**Criterios de aceptación**

- La ubicación nunca se edita desde el formulario del animal: siempre con `POST /movements`.
- En el diálogo Mover, "No cambiar" omite el campo y "Sacar" envía `null`.
- Los `warnings` del movimiento (capacidad superada) se muestran como aviso: el movimiento ya se guardó.
- Un `400` del movimiento muestra el mensaje con los animales que fallaron; no se movió ninguno.
- Cerrar un lote o desactivar una ubicación con animales muestra el `409` y ofrece "Mover todos".
- El rol Administrador recibe los permisos nuevos solo; a los demás roles hay que asignárselos en Roles y permisos.

**Esperando a la cabaña:** la lista real de corrales y su uso. No bloquea: la cabaña los carga desde la pantalla Ubicaciones.

---

## Fase 3: Comercialización de reproductores — Esperando backend

Ventas por **venta directa, feria o remate**, con **comisión del vendedor** y **recibo de pago en PDF**, que reemplaza el recibo en papel.

**Pantallas nuevas**

| Pantalla | Contenido |
| --- | --- |
| **Clientes** | Lista y formulario: persona o cabaña, CI o NIT, contacto, localidad. Ficha con el historial de compras y el saldo pendiente. |
| **Oferta / catálogo** | Marcar animales en venta con precio de lista. Catálogo con foto principal, peso actual, peso ajustado, categoría genética, categoría de pista y genealogía resumida. Botón **"Catálogo PDF"** para ferias y remates. |
| **Reservas** | Reservar un animal para un cliente hasta una fecha. Un animal reservado no se puede reservar ni vender a otro. |
| **Nueva venta** | Canal (directa, feria o remate, con el nombre del evento), cliente, vendedor, fecha, líneas (animal y precio), descuento, forma de pago. Al confirmar, los animales pasan a "Vendido". |
| **Ficha de la venta** | Número correlativo, líneas, pagos registrados, estado de cobro (pendiente, parcial, pagado). Botones: **Registrar pago**, **Recibo PDF**, **Anular** (con motivo, sin borrar). |
| **Comisiones** | Comisiones por vendedor: por pagar y pagadas, con filtro por periodo. |
| **Reportes de ventas** | Ventas por periodo, cliente, especie y categoría genética; precio promedio; saldos por cobrar. |

**Cambios en pantallas existentes**

- Ficha del animal: indicador "En oferta", "Reservado" o "Vendido", con enlace a la venta.
- Salida por venta: una vez exista el módulo, **vender se hace desde la venta**, no desde el cambio de estado manual.

**Permisos provisionales:** `customers:manage`, `sales:read`, `sales:create`, `sales:cancel`, `sales:collect`. Los precios exigen además `animals:read-price`, que ya existe.

**Esperando a la cabaña:**

- si aceptan **pago en cuotas o a crédito**;
- cómo se calcula la **comisión** (porcentaje o monto fijo, igual para todos los vendedores o no);
- los requisitos de **pista** de sus ferias, para validarlos en el catálogo.

---

## Fase 4: Inventario de insumos veterinarios — Esperando backend

Existencias de vacunas y medicamentos, con vencimientos y costo automático en el registro sanitario.

**Pantallas nuevas**

| Pantalla | Contenido |
| --- | --- |
| **Existencias** | Por producto: stock actual (calculado por la API, nunca editable), mínimo, lotes con su vencimiento. Resaltar lo que está bajo el mínimo y lo que vence pronto. |
| **Registrar compra** | Entrada de stock: producto, número de lote, vencimiento, cantidad, costo unitario, proveedor. |
| **Ajuste / baja** | Ajuste o baja por vencimiento o pérdida, con motivo obligatorio. |
| **Movimientos** | Historial por producto: compras, consumos por evento sanitario, ajustes. |

**Cambios en pantallas existentes**

- Registrar evento sanitario y aplicación masiva:
  - elegir el **lote del producto** de una lista, que reemplaza el texto libre; la API sugiere el que vence primero;
  - mostrar el stock disponible y avisar si no alcanza (dosis × animales);
  - el **costo** se completa solo con el costo unitario del lote.
- Registros sanitarios antiguos: siguen mostrando el lote como texto.
- Notificaciones (nuevos tipos): stock bajo el mínimo, producto por vencer y stock insuficiente para la próxima vacunación general.

**Permisos provisionales:** `veterinary-stock:read`, `veterinary-stock:move`, `veterinary-stock:adjust`.

---

## Fase 5: Mejora genética y plan sanitario — Esperando backend

### 5.1 Mejora genética y selección

Ayuda a decidir apareamientos, **reposición** (qué animales jóvenes se quedan como reproductores) y **descarte** (qué reproductores salen del plantel).

| Pantalla | Contenido |
| --- | --- |
| **Simulador de apareamiento** | Elegir una hembra y ver **todos los machos disponibles** con la consanguinidad (F) esperada de la cría, de menor a mayor. Desde ahí, registrar la monta. |
| **Consanguinidad del plantel** | F de cada animal en el listado; promedio del rebaño por año de nacimiento; % de pedigrí conocido. |
| **Desempeño de padres** | Por macho: crías, peso al destete promedio de sus crías, mortalidad de la progenie. |
| **Desempeño de madres** | Por hembra: prolificidad, intervalo entre partos, peso al destete de sus crías. |
| **Candidatos a reposición** | Ranking por sexo y año según un índice de selección configurable. |
| **Candidatos a descarte** | Hembras con fallas reproductivas repetidas, intervalos largos o crías livianas. |

**Permiso provisional:** `genetics:read`.

**Esperando a la cabaña:** no tienen criterios de reposición ni de descarte. La primera versión mostrará los datos y propondrá criterios, que la cabaña podrá ajustar en la configuración del índice.

### 5.2 Plan sanitario por protocolos

| Pantalla | Contenido |
| --- | --- |
| **Protocolos** | Reglas como "a los 30 días de nacer, vacuna X; refuerzo a los 21 días" o "30 días antes del parto, producto Y", filtradas por especie, sexo, categoría o lote. |
| **Tareas** | Tareas por animal con fecha objetivo. Se integran en la pantalla **Controles** y en las notificaciones existentes. Se cierran solas al registrar el evento sanitario; si no se hacen, se justifican como los controles actuales. |
| **Cumplimiento** | % del plan cumplido por periodo. Se agrega al tablero de Indicadores. |

**Esperando a la cabaña:** **no hay protocolos sanitarios.** El veterinario tiene que definir un calendario básico (vacunas de crías, desparasitaciones, preparto) antes de construir este módulo.

---

## Cómo se avisa cada fase

Al terminar cada fase del backend se actualizan [API.md](API.md) (endpoints y ejemplos) y [FRONTEND.md](FRONTEND.md) (tipos, etiquetas, pantallas y permisos), y en esta guía la fase pasa a **Listo para hacer**.
