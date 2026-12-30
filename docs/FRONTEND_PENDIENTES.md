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
| 3 | Comercialización de reproductores | Hecho | Hecho; **3.2** (vendedores con usuario, crédito, comprobantes y devoluciones) implementada, falta probarla en el navegador; **3.3** (pago en especie y fecha prevista de pago) hecha |
| 4 | Inventario (alimentos, medicamentos veterinarios, insumos veterinarios, herramientas y equipos) con costo | Hecho (núcleo); compras por monto total, en quintales/toneladas/bolsas/fardos (alimentos en kg) y con comprobante; sanidad separada en medicamentos (con tipo, categoría y datos del catálogo) e insumos veterinarios (con tipo); herramientas y equipos con uso, estado, responsable y n.º de serie por ingreso; fotos (obligatorias en herramientas y equipos) y revisión periódica del estado con aviso; consumo de varios productos por corral con costo por animal; elaboración de balanceado y otras mezclas con fórmulas, merma y costo por unidad | Hecho, incluido lo de compras, sanidad y herramientas y equipos; el protocolo de crías ya descuenta del inventario; falta el descuento en el registro sanitario manual |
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

## Fase 3: Comercialización de reproductores — Listo para hacer

Ventas por **venta directa, feria o remate**, con **comisión del vendedor** y **recibo de pago en PDF**, que reemplaza el recibo en papel. La guía completa (tipos, pantallas, formulario de venta) está en [FRONTEND.md › sección 23](FRONTEND.md#23-módulo-comercialización); los endpoints, en [API.md › Comercialización](API.md#comercialización).

**Tareas**

1. **Tipos y etiquetas:** los de la sección 23.2 y las etiquetas nuevas de la sección 5.
2. **Permisos** (`src/shared/config/permissions.ts`): `CUSTOMERS_MANAGE`, `SALES_READ`, `SALES_CREATE`, `SALES_CANCEL`, `SALES_COLLECT`, `SALES_COMMISSIONS`. Menú **Comercialización** con `sales:read`.
3. **Clientes:** lista, formulario y ficha con sus compras y su saldo.
4. **Oferta:** catálogo con tarjetas, "Poner en oferta" (también desde el listado de animales) y **Catálogo PDF**.
5. **Reservas:** lista, reservar, prorrogar y cancelar.
6. **Nueva venta** (23.4) y **ficha de la venta** (23.5): pagos, recibo PDF, anular.
7. **Vendedores y comisiones.**
8. **Reporte de ventas.**
9. **Ficha del animal:** situación comercial con `GET /animals/:id/commercial`, y quitar "Venta" de "Registrar salida" (23.6).

**Criterios de aceptación**

- Sin `animals:read-price` no aparece ningún monto, ni en 0: la API no los envía.
- Un doble clic en "Guardar venta" no registra dos ventas.
- Los `warnings` de la venta se muestran como aviso: la venta ya se guardó.
- Un `409` (animal reservado o ya vendido) conserva lo cargado en el formulario.
- Anular una venta con pagos explica que primero hay que anular los pagos.
- El rol Administrador recibe los permisos nuevos solo; a los demás roles hay que asignárselos.

### 3.1 Precios en dólares y tipo de cambio — Listo para hacer

Las ofertas, ventas y pagos pueden estar en Bs o en dólares, con el tipo de cambio que el personal autorizado registra cada día. Guía en [FRONTEND.md › 23.7](FRONTEND.md#237-dólares-y-tipo-de-cambio).

La API es compatible con las pantallas actuales: sin `currency`, todo sigue en Bs. Pero **los montos ya no son siempre en Bs**: hasta terminar la tarea 2, una oferta o venta en dólares cargada por otro medio se vería como si fuera en bolivianos.

1. **Tipos y permiso:** `Currency`, `ExchangeRate`, `CurrentExchangeRate`, los campos nuevos de la sección 23.2 y `EXCHANGE_RATES_MANAGE`.
2. **Formato:** un solo `formatMoney(amount, currency)` en lugar del "Bs" fijo de las pantallas de comercialización.
3. **Tipo de cambio:** aviso del día, pantalla con historial y diálogo para registrar o corregir.
4. **Selector de moneda** en poner en oferta, editar oferta, nueva venta y registrar pago, con el equivalente en vivo.
5. **Precio del animal en dólares:** selector `Bs | USD` en el formulario del animal y, en la ficha y el listado, el precio en su moneda con su equivalente en Bs (`priceBs`). Ver [FRONTEND.md › Precio](FRONTEND.md#precio-dato-reservado).

**Criterios de aceptación**

- Sin el tipo de cambio del día no se puede vender en dólares, y el mensaje dice cómo resolverlo.
- Una venta de USD 1.000 pagada en Bs con "Pagar todo" queda con saldo 0.
- Corregir el tipo de cambio no cambia las ventas anteriores.
- Un usuario sin `exchange-rates:manage` ve el tipo de cambio, pero no puede editarlo.
- Un animal con precio de USD 800 y tipo de cambio 9,97 muestra "≈ Bs 7.976,00"; al ponerlo en oferta sin escribir precio, la oferta queda en USD 800.

**Confirmado con la cabaña:**

- **Deuda en dólares:** sigue en dólares y cada pago se convierte con el tipo de cambio del día en que se paga.
- **Precio del animal:** en Bs o en dólares, con su equivalente en Bs al tipo de cambio registrado.

**Esperando a la cabaña** (no bloquea):

- **Requisitos de pista** de cada feria, para validarlos en el catálogo.

### 3.2 Vendedores con usuario, crédito, comprobantes y devoluciones — Implementada (falta probarla en el navegador)

Cada vendedor vende con su usuario; los pagos por QR o transferencia llevan comprobante; las ventas a crédito tienen plan de cuotas; y se pueden devolver animales dentro de un plazo, con multa. Guía en [FRONTEND.md › 23.8](FRONTEND.md#238-vendedores-con-usuario-crédito-comprobantes-y-devoluciones).

**Cambios que rompen lo actual** (hacer primero):

- `dueOn` ya **no se envía** al crear ni al editar una venta (`400`). Quite el campo "Fecha límite" de Nueva venta y de Editar.
- Un pago por **QR o transferencia sin comprobante** responde `400`.
- El **Reporte de ventas** exige `sales:read-all`.

**Tareas**

1. **Tipos, etiquetas y permisos:** los nuevos de la sección 23.2 y 5; `SALES_READ_ALL`, `SALES_OVERRIDE`, `SALES_RETURN`.
2. **Vendedor con usuario:** selector de usuario en el vendedor; en Nueva venta, el vendedor fijo si el usuario lo es.
3. **20 minutos:** botones según `canModify` y `canVoid`.
4. **Comprobante:** subida en el pago (obligatoria en QR y transferencia) y "Ver comprobante" en la ficha.
5. **Descuento en el pago.**
6. **Venta a crédito:** plan de pagos en Nueva venta y tabla de cuotas en la ficha.
7. **Plazo de devolución, devoluciones y devolución de dinero.**
8. **Comisión por animal y por lote** en la oferta y en la venta.
9. **Aviso `INSTALLMENT_DUE`** que lleva a la venta.

**Criterios de aceptación**

- Un vendedor solo ve sus ventas y no ve el menú Reporte de ventas.
- Pasados 20 minutos, un vendedor no ve "Anular pago" en su pago; un administrador sí.
- Un pago por QR sin comprobante no se puede guardar, y el mensaje lo explica.
- Venta de USD 2.000 con pago inicial de USD 500, 3 cuotas mensuales e interés del 10 %: muestra 3 cuotas de USD 550 y total USD 2.150.
- Con el contrato a 9,97 y el dólar del día a 10,20, un pago en Bs se convierte a 9,97; con el dólar a 9,50, a 9,50.
- Al devolver un animal de Bs 1.000 con multa del 10 % en una venta pagada, el saldo queda en −Bs 900 y se ofrece "Devolver dinero".
- Sin `animals:read-price` no aparece ningún monto de cuotas ni de devoluciones.

**Confirmado con la cabaña:**

- **Vendedores:** descuento sin límite; anulan ventas y pagos solo en los 20 minutos siguientes; ven todos los clientes.
- **Comisión:** 10 % por defecto, modificable por animal o por lote en oferta; `FIXED` es por animal.
- **Comprobante:** obligatorio en QR y transferencia; no se reemplaza (se anula el pago).
- **Crédito:** pago inicial obligatorio; cuotas iguales o a mano; interés y recargo por mora opcionales según el contrato; sin saldo a favor por pagar de más (se usa el descuento).
- **Tipo de cambio en crédito:** el del contrato, salvo que el del día sea menor.
- **Devolución:** parcial, con multa sobre el precio del animal devuelto; se anula su comisión; el vendedor también puede, con justificación.

### 3.3 Estado de cuenta en PDF — Implementada (falta probarla en el navegador)

Botón **"Estado de cuenta"** en la ficha de la venta (`GET /sales/:id/statement.pdf`, no en las anuladas) y en la ficha del cliente (`GET /customers/:id/statement.pdf`). Los dos con `animals:read-price`, abiertos con `fetch` + blob como el recibo. Detalle en [API.md › Estado de cuenta](API.md#estado-de-cuenta).

**Criterios de aceptación**

- El saldo final del estado de cuenta de una venta es el mismo que muestra la ficha.
- Un pago anulado no aparece en los movimientos.
- En el del cliente, los saldos en Bs y en dólares salen por separado.

### 3.4 Vendedores = usuarios y plazos trimestral y semestral — Implementada (falta probarla en el navegador)

- "Asignar vendedor" solo pide el usuario del sistema; la API le da el rol Vendedor (y se lo quita al desactivarlo o eliminarlo). Exige `sales:commissions` + `users:assign-roles`. El vendedor ya no tiene comisión: se fija en la oferta o al vender, y si no hay, 10 %.
- En "A crédito", las frecuencias **Trimestral** (`QUARTERLY`) y **Semestral** (`SEMIANNUAL`).

---

### 3.3 Pago en especie y fecha prevista de pago — Hecho

- **Pago en especie** (`IN_KIND`): el cliente paga con productos o bienes (soya, sorgo, silo, balanceado, terrenos…). Cada uno entra al inventario al valor acordado; si el artículo no existe, se crea al registrar el pago. Anular el pago los quita del stock. Ver [FRONTEND.md › 23.8](FRONTEND.md#238-vendedores-con-usuario-crédito-comprobantes-y-devoluciones) y [API.md › Pago en especie](API.md#pago-en-especie).
- **Rubro nuevo «Otros bienes»** (`OTHER`) y unidad hectáreas (`HA`), en el menú Inventario.
- **Fecha prevista de pago** (`dueOn`), opcional, en las ventas sin plan de pagos que se pagan después o en parte. Vuelve a enviarse `dueOn` al crear (solo en ese caso) y con `PATCH` (quien cobra, sin el plazo de 20 minutos). Si pasa sin pagar, la venta sale vencida.
- **Pendiente, si la cabaña lo pide:** foto obligatoria de los bienes durables recibidos como pago (hoy no se pide) y aviso cuando vence la fecha prevista.

## Fase 4: Inventario — Núcleo hecho

El inventario se amplió a **alimentos, medicamentos, herramientas y equipos**, con su costo. Ya están la API ([API.md › Inventario](API.md#inventario)) y las pantallas ([FRONTEND.md › 24](FRONTEND.md#24-módulo-inventario)): artículos, compras por lote con costo (también en USD), consumos FEFO, ajustes y bajas con motivo, avisos de mínimo y vencimiento, y reporte de costos. Los permisos definitivos son `inventory:read`, `inventory:read-costs`, `inventory:manage`, `inventory:purchase`, `inventory:move`, `inventory:adjust` e `inventory:produce`.

**Fotos y revisiones (hecho):** hasta 10 fotos por artículo con una principal, obligatorias en herramientas, equipos e insumos veterinarios no consumibles antes del primer ingreso; revisión periódica de esos durables (cada N meses, por defecto 6) que registra estado, responsable, observaciones y foto, y avisa las vencidas y próximas. Ver [API.md › Fotos del artículo](API.md#fotos-del-artículo) y [Revisión periódica](API.md#revisión-periódica).

**Consumo por corral (hecho):** un registro con corral, fecha y varios productos consumibles; cada producto sale del stock por FEFO. El costo **se reparte entre los animales** que estuvieron en el corral en el período, según los días y su consumo por edad (tabla editable "Consumo por edad", adulto = 1). Al registrar, los animales del corral tienen que coincidir: se eligen los que faltan o se marcan los que salieron, y se mueven. Pestaña **Por corral** del inventario. Ver [API.md › Consumo por corral](API.md#consumo-por-corral).

**Costo por animal (hecho):** compra (costo cargado a mano) + sanidad (costo de sus registros sanitarios) + alimento (su parte de cada consumo por corral), en la pestaña **Costos** de la ficha, con margen si se vendió. Ver [API.md › Costo por animal](API.md#costo-por-animal). **Siguiente:** mostrarlo en el tablero (costo por animal por corral, categoría y período) y en el listado de animales.

**Elaboración (hecho):** fórmulas guardadas (p. ej. balanceado: cuánto de cada insumo para 100 kg) y elaboraciones. Al elaborar, los insumos salen del stock por FEFO (`PRODUCTION`) y lo obtenido (pesado, con su merma) entra como un lote nuevo del producto (`PRODUCED`), al costo de sus insumos, sin mano de obra. Sirve para cualquier mezcla. Lo elaborado se consume, también por corral, a ese costo. Pestaña **Elaboración** del inventario, permiso nuevo `inventory:produce`. Ver [API.md › Elaboración](API.md#elaboración-balanceado). **Pendiente, si la cabaña lo pide:** sumar mano de obra u otros gastos al costo de lo elaborado.

**Protocolo de crías (hecho):** pasos por edad del recién nacido (24 horas, 5, 15, 60 días y destete a los 90) con sus productos y dosis, editables. Lista de pendientes (atrasados, de hoy y próximos) con registro en grupo; cada producto se aplica (también con otro producto u otra dosis) o se omite con motivo. Lo aplicado es un registro sanitario de la cría y, si el producto es un medicamento del inventario, la dosis sale del stock por FEFO y el registro toma su costo. Menú **Sanidad › Protocolo de crías**, tarjeta en la ficha, aviso diario y permiso nuevo `health:protocol`. Ver [API.md › Protocolo de recién nacidos](API.md#protocolo-de-recién-nacidos).

**Pendiente** (lo que sigue de la propuesta original):

- Descontar el stock al registrar un evento sanitario **a mano** (Registrar evento y Aplicación masiva) y tomar el costo del lote, como ya hace el protocolo de crías (hoy esos registros siguen con lote y costo a mano).
- Notificaciones de stock bajo, vencimiento y stock insuficiente para la próxima vacunación general.

La propuesta original de esta fase, como referencia:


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
