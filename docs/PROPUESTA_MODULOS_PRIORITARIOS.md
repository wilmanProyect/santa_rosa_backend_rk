# Propuesta de módulos prioritarios

Análisis del backend de Santa Rosa (diciembre 2026) para decidir qué construir a continuación. Actualizado el 17/12/2026 con las respuestas de la cabaña (sección 8) y el estado de la fase 1 (sección 9). Este análisis se hizo de forma independiente de los planes anteriores: parte de lo que el sistema ya registra, de lo que le falta a la operación diaria de una cabaña genética de ovinos y caprinos, y del valor que cada módulo aporta frente a su costo.

## 1. Resumen

| Prioridad | Módulo | Valor principal | Esfuerzo | Datos nuevos a capturar |
| --- | --- | --- | --- | --- |
| **1** | Indicadores productivos y tablero | Convertir los datos ya cargados en decisiones: crecimiento, mortalidad, evolución del rebaño | Medio | Ninguno |
| **2** | Lotes y ubicaciones | Saber dónde está cada animal y trabajar por grupos (pesar, vacunar, mover) | Medio | Pocos |
| **3** | Comercialización de reproductores | Vender mejor el producto principal de la cabaña y dejar de registrar ventas como texto libre | Alto | Clientes y ventas |
| **4** | Inventario de insumos veterinarios | Evitar faltantes y vencidos, y conocer el costo sanitario real | Medio-alto | Compras y lotes de producto |
| **5** | Mejora genética y selección | Elegir reposición y apareamientos con datos (consanguinidad, índices) | Medio | Ninguno |
| **6** | Plan sanitario por protocolos | Que el calendario sanitario se genere solo y no dependa de la memoria | Medio | Protocolos |

Además hay tres **mejoras rápidas** sobre módulos existentes (sección 5) que conviene hacer junto con el módulo 1.

## 2. Diagnóstico del sistema actual

### Lo que ya está bien resuelto

- **Inventario de animales** completo: identificación (arete, ABSID), especie, raza, color, categoría genética con confirmación, genealogía, fotos, certificados PDF, precio reservado por permiso y estados de salida.
- **Control de peso** por animal y por jornada (lote), con tipos de pesaje (nacimiento, destete, rutina, selección, ingreso, venta).
- **Sanidad**: eventos individuales y masivos, catálogo de productos, periodo de retiro que bloquea la faena, costo y lote del producto aplicado (como texto).
- **Reproducción**: montas, diagnósticos, partos con creación de crías, abortos, muerte de la madre, control de parentesco e indicadores reproductivos (`GET /breeding/stats`).
- **Plataforma**: roles y permisos finos, auditoría completa por triggers, notificaciones push y avisos diarios, revisión de datos, exportación a Excel y copias de seguridad.

La base técnica está madura: arquitectura por capas (dominio, aplicación, infraestructura), migraciones versionadas, auditoría automática y permisos validados en cada endpoint. Cualquier módulo nuevo puede apoyarse en todo eso.

### Lo que falta (evidencia en el código)

| Hueco | Evidencia | Consecuencia |
| --- | --- | --- |
| No hay indicadores de crecimiento ni del rebaño | Solo existe `breeding/stats`. El historial de pesajes de cada animal ya trae la ganancia diaria entre pesajes y avisa al guardar un peso anómalo, pero no hay peso ajustado a edad estándar ni resúmenes del rebaño | Hay 1.300 pesajes cargados que no se aprovechan para comparar animales ni padres |
| No se sabe dónde está cada animal | `animals` no tiene ubicación ni grupo; `health_records.location` es texto libre | Las jornadas de pesaje y la aplicación masiva obligan a elegir los animales uno por uno |
| La venta es un texto | `PATCH /animals/:id/status` con `SOLD` guarda el comprador en `reason` ("Vendido a Cabaña El Porvenir") | No se puede listar clientes, ventas por periodo ni ingresos |
| La causa de muerte es un texto | El mismo campo `reason` | No se puede analizar la mortalidad por causa |
| No hay stock de productos veterinarios | `VeterinaryModule` lo anuncia: "El inventario (lotes, vencimientos, stock y movimientos) se agregará en este mismo módulo" | Faltantes y vencidos se descubren tarde; el costo sanitario depende de que alguien escriba el monto |
| El calendario sanitario es manual | Solo existen el control periódico por meses y la vacunación general | Vacunas de crías, refuerzos y tratamientos preparto dependen de la memoria del encargado |
| La genética se usa poco | Ya se calcula la consanguinidad (Wright) de la cría en cada monta y en el árbol genealógico, pero no hay comparación de machos candidatos, desempeño de la progenie ni índices de selección | Para una cabaña genética, la selección es el núcleo del negocio |

## 3. Criterios de priorización

1. **Valor inmediato sin carga de datos nueva**: primero lo que aprovecha datos que ya existen.
2. **Base para otros módulos**: lotes y ubicaciones simplifican sanidad, pesajes, reproducción y ventas.
3. **Impacto en el ingreso**: la venta de reproductores es la razón de ser de una cabaña.
4. **Costo de adopción**: un módulo que exige mucha captura nueva solo vale si el personal realmente la hará.
5. **Riesgo**: se dejan para después los módulos que dependen de decisiones externas (fiscales o contables).

## 4. Módulos propuestos

### 4.1 Indicadores productivos y tablero (prioridad 1) — implementado

**Problema.** El sistema guarda nacimientos, pesajes, salidas y eventos sanitarios, pero solo devuelve listas. La gerencia no puede ver rápidamente cómo crecen los corderos y cabritos, cuántos mueren antes del destete ni cómo evoluciona el rebaño.

**Valor.** Usa solo datos existentes: no requiere capturar nada nuevo y da resultados desde el primer día.

**Alcance funcional**

- **Composición del rebaño**: animales vivos por especie, sexo, categoría genética y etapa de edad y categoría de pista, según la tabla de la cabaña (sección 8).
- **Evolución mensual**: existencias al inicio y al cierre, entradas (nacimientos, compras, donaciones) y salidas por motivo.
- **Crecimiento**:
  - ganancia diaria de peso (GDP) entre pesajes;
  - peso ajustado a edad estándar (90 días, que es el destete de la cabaña, 180 y 365 días), interpolando entre los pesajes más cercanos;
  - comparación por especie, sexo, año de nacimiento, padre y tipo de parto (simple o múltiple).
- **Mortalidad**: tasa pre-destete y post-destete por periodo, por edad y por causa (requiere la mejora rápida 5.1).
- **Sanidad**: costo sanitario por periodo y por animal (suma de `health_records.cost`). El cumplimiento de controles ya lo da `GET /controls/summary`.
- **Reproducción**: el tablero del frontend puede mostrar el `breeding/stats` actual junto a los demás indicadores.

**Diseño técnico**

- Módulo `indicators` de solo lectura con consultas SQL agregadas (patrón de `ReproductionQueryTypeormRepository`). Sin tablas nuevas. Las clases de edad y las edades de ajuste son constantes del dominio (`animal-age.ts`, `growth.ts`), tomadas de la tabla de la cabaña.
- Cálculo del peso ajustado en el dominio, como función pura con pruebas unitarias.
- Endpoints `GET /indicators/herd`, `/inventory-flow`, `/growth`, `/mortality` y `/health-costs`.
- Exportación a Excel: pendiente.
- Permiso `indicators:read`, más `animals:read` (o `health:read` para los costos sanitarios).

**Dependencias:** ninguna.

### 4.2 Lotes y ubicaciones (prioridad 2) — implementado

**Problema.** El trabajo diario se organiza por grupos ("los corderos destetados del potrero 3", "las hembras en servicio"), pero el sistema solo conoce animales sueltos.

**Valor.** Agiliza todas las operaciones masivas que ya existen y permite responder "¿dónde está este animal?" y "¿quiénes están en este corral?".

**Alcance funcional**

- **Ubicaciones**: catálogo de corrales (la cabaña separa los animales por corrales), y más adelante potreros o galpones, con tipo, capacidad y estado.
- **Lotes de manejo**: grupos con nombre y propósito (servicio, recría, engorde, venta, cuarentena, enfermería), fecha de apertura y cierre.
- **Movimientos**: historial de cada animal con fecha de entrada y salida de cada ubicación y lote. La ubicación actual se deriva del movimiento abierto; no es un campo editable aparte.
- **Movimiento masivo**: mover un lote completo o una selección en una sola operación.
- **Integraciones**:
  - filtro por lote y ubicación en el listado de animales;
  - "seleccionar lote" en la jornada de pesaje (`POST /weighings/batch`) y en la aplicación sanitaria masiva (`POST /health-records/events`);
  - las crías nacen en la ubicación de la madre;
  - la salida del animal cierra su movimiento abierto;
  - cuarentena sugerida para animales comprados, con aviso al cumplirse.
- **Ocupación**: animales por ubicación frente a su capacidad.

**Diseño técnico**

- Módulo `herd-management` con tablas `locations`, `animal_groups` y `animal_movements` (animal, ubicación, lote, `entered_at`, `left_at`).
- Índice único parcial para que cada animal tenga como máximo un movimiento abierto.
- Las tres tablas se registran en la auditoría (trigger `TRG_audit_*` y etiquetas en `AUDIT_ENTITY_LABELS`).
- Permisos `locations:manage`, `groups:manage`, `animals:move`. La lectura queda con `animals:read`.

**Dependencias:** ninguna. Conviene hacerlo antes de los módulos 3, 4 y 6.

### 4.3 Comercialización de reproductores (prioridad 3)

**Problema.** La cabaña vende reproductores registrados por **venta directa, ferias y remates**, y el vendedor cobra una **comisión por cada venta**. Hoy la venta es un cambio de estado con el comprador escrito a mano y el pago se confirma con un recibo en papel. No hay clientes, ni historial comercial, ni cálculo de comisiones, ni forma de preparar una oferta para una feria.

**Valor.** Ataca directamente el ingreso. Ordena la relación con los compradores y aprovecha lo que el sistema ya tiene: fotos, genealogía, categoría genética, certificados y precio.

**Alcance funcional**

- **Clientes**: personas o cabañas, con documento (CI/NIT), contacto, localidad e historial de compras.
- **Animales en oferta**: marcar animales disponibles con precio de lista. Catálogo con foto principal, peso actual, peso ajustado, categoría genética y genealogía resumida, exportable a PDF para ferias y remates (`pdfkit` ya se usa).
- **Reservas**: un animal reservado para un cliente hasta una fecha. Bloquea que otro lo reserve o lo venda.
- **Venta**:
  - documento con número correlativo, **canal** (directa, feria o remate, con el nombre del evento), cliente, **vendedor**, fecha y líneas (animal y precio);
  - **comisión del vendedor** por venta (porcentaje o monto fijo configurable por vendedor), con reporte de comisiones por pagar y pagadas;
  - precios y pagos en **Bs o en dólares**, con el tipo de cambio diario registrado a mano por el personal autorizado (`exchange-rates:manage`);
  - descuento, forma de pago y estado de cobro (pendiente, parcial, pagado) con registro de pagos;
  - al confirmar, cada animal pasa a `SOLD` **en la misma transacción**, con la venta enlazada. Así deja de existir la venta "solo de texto".
- **Anulación** con motivo: revierte el estado de los animales, sin borrar el documento.
- **Documentos**: **recibo de pago en PDF** (reemplaza el recibo en papel que se usa hoy) y entrega del certificado del animal.
- **Pista**: al armar el catálogo de una feria, la categoría de pista de cada animal ya la da la API (fase 1). Se puede agregar la verificación de requisitos (hembras jóvenes preñadas o paridas, adultas con cría al pie).
- **Reportes**: ventas por periodo, cliente, especie y categoría genética; precio promedio; saldos por cobrar.

**Diseño técnico**

- Módulo `sales` con `customers`, `sale_offers`, `reservations`, `sales`, `sale_lines` y `sale_payments`, todas auditadas.
- `sale_lines.animal_id` con índice único sobre ventas no anuladas, para que un animal no se venda dos veces.
- El cambio de estado reutiliza la lógica de `ChangeAnimalStatusUseCase` (validaciones de retiro, crías, etc.) en lugar de duplicarla.
- Permisos `customers:manage`, `sales:read`, `sales:create`, `sales:cancel`, `sales:collect`. Los precios exigen además `animals:read-price`.

**Fuera de alcance inicial:** facturación fiscal electrónica. Hoy solo se emite un recibo, así que el recibo en PDF cubre la necesidad y la factura puede integrarse después.

**Dependencias:** se beneficia del módulo 1 (peso ajustado en el catálogo) y del 2 (lote "venta").

### 4.4 Inventario de insumos veterinarios (prioridad 4)

**Problema.** El catálogo de productos existe, pero no las existencias. El lote y el costo de cada aplicación se escriben a mano en el registro sanitario.

**Valor.** Evita quedarse sin vacunas en plena campaña, detecta productos por vencer y calcula el costo sanitario real sin depender de que alguien escriba el monto.

**Alcance funcional**

- **Lotes de producto**: número de lote, vencimiento, cantidad, costo unitario y proveedor.
- **Movimientos**:
  - entradas por compra;
  - salidas automáticas al registrar un evento sanitario (dosis × animales);
  - ajustes y bajas por vencimiento o pérdida, con motivo.
- **Existencias**: siempre calculadas como suma de movimientos, nunca un número editable.
- **Consumo FEFO**: al aplicar, se sugiere primero el lote que vence antes.
- **Alertas** (nuevos tipos de notificación): stock bajo el mínimo, vencimiento en N días y stock insuficiente para la próxima vacunación general. El aviso de 30 días ya existe "para conseguir las vacunas"; ahora podrá decir cuántas faltan.
- **Costo**: el registro sanitario toma el lote (referencia, ya no texto) y su costo unitario.

**Diseño técnico**

- Dentro del módulo `veterinary`, como el propio código anticipa: `product_batches` y `stock_movements`.
- Enlace opcional `health_records.product_batch_id`, conservando el texto actual para los datos históricos.
- El consumo se registra en la misma transacción que el evento sanitario. Si el evento se corrige o elimina, se genera el movimiento inverso.
- Permisos `veterinary-stock:read`, `veterinary-stock:move`, `veterinary-stock:adjust`.

**Dependencias:** ninguna técnica. La cabaña confirmó que compra insumos con regularidad, así que el registro de compras es viable.

### 4.5 Mejora genética y selección (prioridad 5)

**Problema.** La consanguinidad ya se calcula (Wright) para la cría de cada monta y en el árbol de cada animal. Pero solo se ve una pareja a la vez, y no hay herramientas para elegir reposición o descarte.

**Reposición y descarte**, para que el término quede claro:
- **Reposición:** elegir qué animales jóvenes nacidos en la cabaña se quedan como futuros reproductores (hembras para el plantel de madres, machos para servicio o venta como reproductores), en reemplazo de los que salen.
- **Descarte:** decidir qué reproductores dejan el plantel (se venden para carne o faena) porque rinden menos: hembras que no se preñan o pierden crías, crías livianas, problemas de dientes, patas o ubres, o edad avanzada.

La cabaña todavía no tiene criterios definidos. Este módulo los propondría con datos y ayudaría a fijarlos.

**Valor.** Es el diferencial de una cabaña genética: decidir apareamientos y reposición con números, y respaldar el precio de los reproductores.

**Alcance funcional**

- **Consanguinidad del plantel**: el F de cada animal (ya calculado) en listados, el promedio del rebaño por año de nacimiento y el porcentaje de pedigrí conocido.
- **Simulador de apareamiento**: F esperado de la cría para **cada macho disponible** con una hembra dada, ordenado de menor a mayor. Hoy `POST /breeding/check` evalúa una pareja a la vez.
- **Desempeño de padres y madres**:
  - por padre: crías, peso ajustado al destete promedio de su progenie y mortalidad;
  - por madre: prolificidad, intervalo entre partos y peso de sus crías al destete (habilidad materna).
- **Índice de selección** configurable que combina pesos ajustados, tipo de parto y desempeño de la madre, con ranking de candidatos a reposición por sexo y año.
- **Candidatos a descarte**: hembras con fallas reproductivas repetidas, intervalos largos o crías livianas.

**Diseño técnico**

- Sin tablas nuevas, salvo la configuración del índice.
- Reutiliza el cálculo de F que ya existe (`pedigree-tree`, `kinship`) y el crecimiento de la fase 1 (pesos ajustados por padre ya disponibles en `GET /indicators/growth`).
- Permiso `genetics:read`.

**Dependencias:** módulo 1, por el peso ajustado.

### 4.6 Plan sanitario por protocolos (prioridad 6)

**Problema.** Hoy solo se avisa "pasaron N meses desde el último control sanitario" y la vacunación general. Las vacunas por edad, los refuerzos o los tratamientos preparto no se programan.

**Valor.** El sistema dice qué toca hacer, a quién y cuándo. Reduce olvidos que cuestan animales.

**Alcance funcional**

- **Protocolos**: reglas como "a los 30 días de nacer, vacuna X; refuerzo a los 21 días", "30 días antes del parto probable, producto Y" o "cada año en marzo, a todos los adultos". Se filtran por especie, sexo, categoría o lote.
- **Tareas generadas** por animal con fecha objetivo. Aparecen en la pantalla de controles y en las notificaciones existentes.
- **Cierre automático**: al registrar el evento sanitario correspondiente, la tarea se marca hecha. Si no se hace, se justifica (como en `control_justifications`).
- **Cumplimiento** del plan por periodo, que se incorpora al tablero del módulo 1.

**Diseño técnico**

- Extensión de `notifications` y `animals/health` con `health_protocols`, `health_protocol_steps` y `health_tasks`.
- Generación en la revisión diaria (`DailyAlertsService`), de forma idempotente: una tarea por animal, paso y ciclo.

**Dependencias:** se beneficia de los módulos 2 (lotes) y 4 (verificar stock para las tareas próximas). **La cabaña no tiene protocolos definidos**: el módulo solo rinde si el veterinario los establece. Conviene pedirle un calendario básico (vacunas de crías, desparasitaciones, preparto) antes de construirlo.

## 5. Mejoras rápidas sobre lo existente

Son cambios pequeños con mucho retorno; conviene hacerlos junto con el módulo 1.

1. **Causa de muerte estructurada.** Catálogo de causas (enfermedad, parasitosis, parto, debilidad del recién nacido, predador, accidente, intoxicación, vejez, desconocida, otra) además del texto libre en `reason`. Sin esto, la mortalidad por causa del tablero no es posible. **Hecho (fase 1).**
2. ~~Alertas de peso en vivo.~~ **Ya existía:** al registrar un pesaje, la API devuelve `warnings` con las mismas reglas del script de importación (bajada de más del 15 %, más de 600 g/día). Queda como opción crear un aviso en "Datos por revisar" automáticamente, pero no aporta mucho más.
3. **Edad y crecimiento en la ficha del animal.** El último peso y la ganancia entre pesajes ya existían. Se agregó la edad con la clasificación de la cabaña (etapa, categoría de pista, dentición esperada) y los pesos ajustados y ganancias. **Hecho (fase 1).**

## 6. Hoja de ruta sugerida

| Fase | Contenido | Resultado visible |
| --- | --- | --- |
| 1 | Mejoras rápidas y **Indicadores** | Tablero de rebaño, crecimiento y mortalidad con los datos actuales |
| 2 | **Lotes y ubicaciones** | Operaciones masivas por lote; ubicación de cada animal |
| 3 | **Comercialización** | Clientes, catálogo de venta, reservas y ventas enlazadas al inventario |
| 4 | **Inventario veterinario** | Existencias, vencimientos y costo sanitario automático |
| 5 | **Selección genética** y **plan sanitario** | Consanguinidad, ranking de reposición y calendario sanitario automático |

Cada fase se entrega completa: migración con auditoría, permisos en el catálogo, pruebas unitarias del dominio y actualización de `docs/API.md` y `docs/FRONTEND.md`.

## 7. Descartado por ahora

- **Alimentación y raciones**: hoy no se registra nada de alimentación y exigiría mucha captura diaria. Se reevaluará cuando existan lotes (módulo 2), porque las raciones se dan por lote.
- **Costos de producción completos y contabilidad**: dependen de ventas, insumos y alimentación ya registrados, y de decisiones contables y fiscales externas.
- **Lectores RFID o balanzas electrónicas**: dependen del hardware que se adopte. Mientras tanto, la importación de un CSV de la balanza en la jornada de pesaje cubre la necesidad.

## 8. Decisiones de la cabaña

| # | Pregunta | Respuesta (17/12/2026) | Efecto |
| --- | --- | --- | --- |
| 1 | Clases de edad y edad de destete | Tabla de etapas de campo, categorías de pista y dentición (de recién nacido a adulto sénior). **Destete a los 3 meses.** | Implementado en la fase 1 (`animal-age.ts`). Peso ajustado al destete a 90 días. |
| 2 | Ubicaciones y lotes | Hay corrales para separar los animales. | El módulo 2 arranca con corrales. Falta el listado real de corrales y para qué se usa cada uno. |
| 3 | Cómo venden | Venta directa, ferias y remates. El vendedor cobra comisión por venta. Solo se emite un recibo para confirmar el pago. | Módulo 3: canal de venta, vendedor con comisión y recibo en PDF; sin factura fiscal por ahora. Falta saber si dan crédito o cobran en cuotas. |
| 4 | Compra de insumos veterinarios | Sí, se compran con regularidad. | Módulo 4 viable. |
| 5 | Protocolos sanitarios | No existen. | El módulo 6 depende de que el veterinario defina un calendario: se mantiene al final. |
| 6 | Reposición y descarte | Sin criterio definido (se explicó el término en la sección 4.5). | El módulo 5 debe proponer criterios con datos, no automatizar unos existentes. |

### Pendiente de confirmar

- Lista de corrales y su uso (cuarentena, servicio, recría, enfermería...).
- Si la venta admite pago en cuotas o a crédito, y cómo se calcula la comisión (porcentaje o monto fijo; igual para todos los vendedores o no).
- Requisitos de pista de las ferias en las que participan, para validarlos en el catálogo de venta.
- Las ferias pueden tener otros cortes de edad; si los usan, confirmar que la tabla aplicada coincide con su reglamento.

## 9. Estado

### Fase 1 — implementada (17/12/2026)

- **Causa de muerte** (`deathCause`) en la salida del animal y en la muerte de la madre durante la gestación. Migración `AnimalDeathCause`, columna en la exportación a Excel.
- **Edad y crecimiento en la ficha** (`GET /animals/:id`): `age` (etapa, categoría y subcategoría de pista, dentición esperada) y `growth` (pesos ajustados a 90/180/365 días, ganancias diarias y pico de crecimiento con la edad y etapa en que ocurre).
- **Módulo `indicators`** con permiso `indicators:read`: `herd`, `inventory-flow`, `growth`, `mortality` y `health-costs`. El reporte de crecimiento incluye el pico promedio y en qué etapa lo tiene el rebaño (`peakByStage`).
- Documentado en `docs/API.md` (sección Indicadores) y `docs/FRONTEND.md` (sección 21).

Pendiente de la fase 1: exportar los indicadores a Excel, y ajustar el peso al destete por tipo de parto y edad de la madre (queda para el módulo 5).

### Fase 2 — implementada (17/12/2026)

- **Módulo `herd-management`:**
  - **Tablas:** `locations` (corrales, potreros, galpones, con capacidad y uso), `animal_groups` (lotes con apertura y cierre) y `animal_movements` (historial; un movimiento abierto por animal). Las tres están auditadas.
  - **Endpoints:** `/locations`, `/animal-groups`, `POST /movements` (masivo, todo o nada), `GET /animals/:id/movements` y `DELETE /animals/:id/movements/current`.
  - **Permisos:** `locations:manage`, `animal-groups:manage`, `animals:move`.
- **Integraciones:**
  - la salida del animal cierra su movimiento (y lo reabre si se anula);
  - las crías nacen en el corral de la madre;
  - el listado de animales filtra por `locationId`, `groupId` y `unplaced`, y trae `placement`;
  - la ficha muestra la ubicación;
  - la exportación a Excel agrega "Ubicación actual" y "Lote actual";
  - aviso `QUARANTINE_DONE` a los 21 días en una ubicación o un lote de cuarentena.
- **Decisiones tomadas:**
  - la cuarentena dura **21 días** (constante `QUARANTINE_DAYS`; confirmar con el veterinario);
  - las crías heredan el corral de la madre, no su lote;
  - la jornada de pesaje y la aplicación masiva no cambian en la API: el frontend carga los animales del corral o del lote.
- Migración `HerdManagement`. Documentado en `docs/API.md` (Ubicaciones y lotes) y `docs/FRONTEND.md` (sección 22).
