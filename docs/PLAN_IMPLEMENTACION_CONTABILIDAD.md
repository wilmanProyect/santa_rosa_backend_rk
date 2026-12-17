# Plan de implementación del módulo de contabilidad

## 1. Propósito y alcance

Este documento propone cómo incorporar contabilidad a Santa Rosa cuando se decida iniciar ese trabajo. **No implica que se vaya a implementar ahora.**

El objetivo es registrar y consultar la situación financiera de la empresa sin volver a capturar en contabilidad la información que ya pertenece a ventas, compras, inventario, nómina u otros procesos operativos.

## 2. Estado actual y decisión sobre ventas

En el backend actual no existe un módulo de ventas, facturación ni contabilidad. El inventario permite registrar la salida de un animal con motivo de venta, pero eso **no equivale a una venta comercial**: no contiene el documento de venta, sus líneas, cliente, cobro ni saldo.

Para evitar dos módulos que registren la misma venta:

- Habrá **un único módulo comercial: Ventas**. “Comercialización” no será otro módulo transaccional; sus funciones de clientes, precios, pedidos y cotizaciones vivirán en Ventas.
- Una venta se captura una vez. Cuentas por cobrar y contabilidad la consultan o reciben referencias a ella; no vuelven a crearla.
- La salida por venta del animal conservará su función de inventario. Se vinculará al detalle de la venta para evitar que la salida del animal y la venta comercial se confundan o se ingresen dos veces.
- Facturación será una función/documento de Ventas, no un registro paralelo de ingresos.
- Si existen ventas históricas cargadas solo como salidas de animales, no se convertirán automáticamente en facturas ni asientos: primero se deberán conciliar y migrar con reglas aprobadas por la empresa.

## 3. Principios para no duplicar datos

1. **Un dueño por dato:** cada entidad tiene un módulo responsable de crearla y mantenerla.
2. **Referencias, no copias:** otros módulos guardan el ID de origen y consultan los datos necesarios. Evitar duplicar clientes, proveedores, artículos, animales o documentos.
3. **Una transacción de origen, un efecto contable:** una factura de venta, compra, pago o movimiento de inventario puede generar como máximo el asiento definido para ese evento.
4. **Trazabilidad:** cada asiento automático conserva el tipo e ID del documento que lo originó. El usuario puede navegar desde el asiento al documento y viceversa.
5. **Idempotencia:** cada evento contable tendrá una clave única basada en origen y tipo de evento; reintentar una operación no crea un segundo asiento.
6. **Correcciones con historia:** documentos contabilizados no se borran ni se editan libremente. Se corrigen mediante reversión, nota o asiento de ajuste, con motivo y usuario.
7. **Reglas explícitas:** las cuentas, impuestos y centros de costo predeterminados se configuran; no se infieren silenciosamente.
8. **Separar operación y contabilidad:** inventario y ventas registran hechos operativos; el libro diario registra sus efectos financieros, enlazados a esos hechos.

### Responsabilidad por entidad

| Información | Módulo dueño | Uso contable |
| --- | --- | --- |
| Animal, estado y salida por venta | Animales | Referencia para la baja o salida del inventario biológico; no sustituye la venta |
| Cliente, cotización, pedido, venta y líneas | Ventas (por implementar) | Origen de la cuenta por cobrar, ingreso e impuestos |
| Proveedor, orden/compra y factura recibida | Compras (por implementar) | Origen de la cuenta por pagar, gasto o entrada a inventario |
| Catálogo de productos veterinarios | Veterinaria actual | Catálogo operativo; los lotes y existencias requerirán inventario |
| Movimientos y cantidades en existencia | Inventario (por implementar) | Base para valoración y costo de venta/consumo |
| Empleados y novedades de pago | Nómina (por implementar) | Origen del gasto y obligaciones laborales, si se incorpora nómina |
| Cuentas contables, periodos y reglas de contabilización | Contabilidad | Configuración y registro financiero |
| Cobros, pagos, transferencias y conciliaciones | Caja y bancos (por implementar) | Origen de movimientos de tesorería y aplicación a saldos |

## 4. Submódulos propuestos

### A. Base contable

- **Plan de cuentas:** códigos, niveles, naturaleza, moneda y estado.
- **Centros de costo:** áreas y actividades de la empresa, vinculables a áreas ya existentes cuando corresponda.
- **Periodos contables:** apertura, cierre y bloqueo de periodos.
- **Reglas de contabilización:** mapeo de eventos operativos a cuentas, impuestos y centros de costo.

### B. Registro contable

- **Comprobantes y libro diario:** asientos manuales y automáticos, débitos/créditos balanceados y referencias al origen.
- **Libro mayor:** consulta de movimientos y saldos por cuenta, periodo y centro de costo.
- **Ajustes y reversos:** correcciones auditables sin borrar el asiento original.

### C. Integración con operaciones

- **Cuentas por cobrar:** saldos derivados de ventas, vencimientos, anticipos, cobros y notas de crédito.
- **Cuentas por pagar:** saldos derivados de compras, vencimientos, anticipos, pagos y notas de débito/crédito.
- **Caja y bancos:** cajas, cuentas bancarias, ingresos, egresos, transferencias y conciliación bancaria.
- **Inventario valorizado:** valoración de existencias a partir de movimientos del módulo de inventario; no mantener una segunda cantidad contable editable.
- **Activos fijos:** altas, bajas, ubicación y depreciación de maquinaria, equipos y otros activos. Los animales productivos se tratarán según una política contable aprobada, no como activos fijos automáticamente.
- **Costos de producción:** asignación de costos a actividad, lote o animal mediante referencias a consumos y procesos de origen; evitar volver a capturar cantidades.
- **Facturación e impuestos:** documentos tributarios y cálculos según los requisitos legales aplicables. La factura debe pertenecer al flujo de Ventas y producir el efecto contable correspondiente.

### D. Consultas y control

- **Estados financieros:** balance general, estado de resultados y flujo de efectivo.
- **Reportes contables:** libro diario, mayor, balance de comprobación, antigüedad de saldos y resultados por centro de costo.
- **Auditoría contable:** historial de creación, aprobación, contabilización, modificación, reversión y cierre.

## 5. Orden sugerido de implementación

Las etapas siguientes son una propuesta de dependencias, no un compromiso de ejecución.

| Etapa | Alcance | Requisito para avanzar |
| --- | --- | --- |
| 0. Definición y conciliación | Acordar moneda, ejercicio fiscal, políticas, documentos válidos, usuarios responsables e integración con el sistema tributario aplicable. Inventariar fuentes y duplicados actuales. | Aprobación de administración/contabilidad |
| 1. Datos maestros contables | Plan de cuentas, centros de costo, periodos, permisos y reglas de contabilización. | Etapa 0 |
| 2. Libro diario y mayor | Comprobantes, asientos balanceados, referencias de origen, reversos, auditoría y consultas básicas. | Etapa 1 |
| 3. Ventas y cuentas por cobrar | Implementar un solo flujo de clientes, cotizaciones/pedidos, ventas, facturas, notas de crédito, cobros y saldos; enlazar cada venta con la salida del animal cuando aplique. | Ventas definido; etapas 1 y 2 |
| 4. Compras y cuentas por pagar | Proveedores, compras/facturas recibidas, gastos, pagos y saldos; enlazar con recepción de inventario cuando aplique. | Compras definido; etapas 1 y 2 |
| 5. Caja y bancos | Movimientos, transferencias, aplicación de cobros/pagos y conciliación. | Etapas 3 y 4 |
| 6. Inventario valorizado y costos | Movimientos de existencias, método de valoración acordado y asignación de costos a operaciones productivas. | Módulo de inventario y etapas 1–5 |
| 7. Activos fijos y depreciación | Registro, vida útil, depreciación y bajas con su historial. | Política contable aprobada y etapas 1–2 |
| 8. Impuestos y documentos fiscales | Reglas, documentos, reportes y validaciones exigidos por la jurisdicción de la empresa. | Asesoría contable/legal y Ventas/Compras definidos |
| 9. Cierre y reportes completos | Cierre mensual/anual, estados financieros, balances y controles de cierre. | Integraciones anteriores conciliadas y probadas |

## 6. Acceso por tipo de usuario

Los nombres siguientes son **perfiles sugeridos**, no roles que deban codificarse de forma fija. El sistema ya permite asignar permisos por rol y permisos individuales; por tanto, se deben crear roles configurables y aplicar mínimo privilegio. El rol Administrador conserva el control técnico del sistema, pero no debería realizar operaciones contables cotidianas por defecto.

| Perfil sugerido | Lectura (`read`) | Crear/modificar | Aprobación o acciones sensibles |
| --- | --- | --- | --- |
| **Administrador del sistema** | Configuración y estado técnico según necesidad | Usuarios, roles y permisos; soporte técnico | No aprobar asientos ni pagos por el solo hecho de ser administrador |
| **Gerencia / propietario** | Reportes financieros, saldos, ventas, compras, caja y costos | Solo datos de negocio que se le asignen | Aprobar pagos, ajustes, cierres y reaperturas según política interna |
| **Contador** | Plan de cuentas, comprobantes, diarios, mayores, saldos y documentos fuente | Configurar cuentas/reglas si está autorizado; crear asientos y ajustes | Contabilizar, reversar o cerrar periodos según separación de funciones |
| **Auxiliar contable** | Documentos y saldos necesarios para su trabajo | Preparar comprobantes, conciliaciones y borradores | Sin permiso de aprobar, cerrar periodos o cambiar reglas críticas |
| **Ventas / comercial** | Clientes, cotizaciones, pedidos, ventas y estado de cobro propio | Crear y editar documentos comerciales no contabilizados | No editar asientos ni confirmar cobros sin permiso de caja |
| **Caja / cobranzas** | Saldos por cobrar y movimientos de caja/banco necesarios | Registrar cobros, recibos y depósitos | No editar la venta/factura original ni alterar asientos contabilizados |
| **Compras** | Proveedores, órdenes y documentos de compra asignados | Crear compras y registrar recepción/documentos no contabilizados | No aprobar ni pagar sus propias compras, salvo política explícita |
| **Tesorería / pagos** | Cuentas por pagar, caja, bancos y vencimientos | Preparar pagos y transferencias | Aprobación de pago independiente del registro, según límites definidos |
| **Almacén** | Existencias, movimientos y productos | Registrar recepción, consumo, transferencia y ajuste de inventario | Ajustes de inventario con aprobación si superan umbrales |
| **Auditor** | Lectura de documentos, asientos y bitácora | Ninguna modificación operativa | Sin aprobación; acceso de solo lectura |

### Permisos conceptuales

Al implementarse, dividir permisos por recurso y acción, por ejemplo:

- `accounting:read`, `accounting:configure`
- `journals:read`, `journals:create`, `journals:post`, `journals:reverse`
- `periods:read`, `periods:close`, `periods:reopen`
- `receivables:read`, `receivables:manage`, `receivables:collect`
- `payables:read`, `payables:manage`, `payables:pay`, `payments:approve`
- `cash:read`, `cash:manage`, `bank-reconciliation:manage`
- `inventory:read`, `inventory:move`, `inventory:adjust`, `inventory:adjust-approve`
- `reports:financial`, `accounting-audit:read`

Estos códigos son una propuesta; no existen todavía en el catálogo actual. El backend debe validar permisos en cada endpoint. Ocultar botones en el frontend no sustituye la autorización del servidor.

### Separación de funciones

- Quien registra una factura o pago no debería ser la única persona que lo aprueba.
- Los asientos contabilizados y los periodos cerrados no se editan directamente.
- Reversos, reaperturas, ajustes materiales y ajustes de inventario requieren motivo y permiso explícito.
- La lectura de datos financieros sensibles debe ser independiente del permiso para modificarlos.

## 7. Reglas técnicas y de integridad recomendadas

- Cada asiento automático debe guardar `sourceModule`, `sourceType`, `sourceId`, `eventType` y clave idempotente única.
- Aplicar restricciones únicas en base de datos para impedir más de un asiento activo del mismo evento de origen.
- Guardar documento de origen y asiento en una transacción de base de datos cuando residan en el mismo servicio/base; para integración asíncrona, usar una bandeja de salida transaccional y reintentos idempotentes.
- Exigir que la suma de débitos sea igual a la suma de créditos antes de contabilizar.
- No permitir contabilizar en periodos cerrados; reabrir requiere permiso y motivo.
- Al anular una operación de origen, generar el flujo de reversión correspondiente en lugar de borrar el historial.
- Registrar actor, fecha, cambios, motivo y estado de aprobación en la auditoría.
- No almacenar totales derivados como una segunda fuente de verdad: calcularlos o mantenerlos como saldos reconstruibles desde movimientos.

## 8. Decisiones pendientes antes de iniciar

1. País y régimen tributario aplicable, y si la facturación electrónica se integra con un proveedor o autoridad fiscal.
2. Moneda funcional y tratamiento de moneda extranjera.
3. Método de valoración de inventario y tratamiento contable del ganado.
4. Estructura de centros de costo y nivel de asignación (área, actividad, lote o animal).
5. Quién prepara, aprueba y ejecuta cobros, pagos, ajustes y cierres; límites monetarios de aprobación.
6. Qué documentos actuales e históricos deben migrarse y cómo conciliar las ventas registradas únicamente como salida de animales.
7. Política de numeración, anulaciones, notas de crédito/débito y retención documental.

## 9. Criterios de aceptación para el futuro proyecto

- Una operación comercial se captura una sola vez y puede rastrearse desde la venta hasta su cobro y asiento.
- Repetir una solicitud o reintentar una integración no duplica documentos, cobros ni asientos.
- No se puede contabilizar un asiento descuadrado ni modificar silenciosamente uno contabilizado.
- Los permisos de lectura, creación, modificación, aprobación y cierre se pueden asignar de forma independiente.
- Los reportes financieros se reconcilian con el libro mayor y permiten rastrear cada saldo hasta sus movimientos de origen.
- La importación histórica identifica duplicados y conflictos antes de guardar datos.
