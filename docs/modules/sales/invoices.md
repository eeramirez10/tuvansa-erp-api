# Ventas - Facturación

## Origen y alcance

- Acceso OMNIS: botón superior **FACTURA**.
- Documento contrastado: `0007069` (`FDOC.DSEQ=244045`), relacionado con el pedido `P015471`.
- Encabezado: `FDOC`; partidas: `FAXINV`; cliente: `FCLI`; producto: `FINV`.
- Movimientos del auxiliar: `FAX`; comentarios: `FCOMENT`; piezas/cajas: `FCAJAS`.
- Prefijo API: `/api/sales/invoices`.
- La API consulta el historial de Facturación y permite registrar una remisión FA desde un pedido web.

El módulo aplica la misma Clean Architecture del resto del backend. Los contratos
están en `domain/datasources` y `domain/repositories`; todo el SQL legacy está en
`infrastructure/datasources`; los repositories de infraestructura sólo delegan.

## Pantalla y barra compartida

| Control OMNIS / vista | Endpoint | Uso en frontend |
| --- | --- | --- |
| Apertura vacía + primer avance | `GET /api/sales/invoices/first` | Primer documento elegible sin ejecutar búsqueda paginada |
| Ficha Facturación | `GET /api/sales/invoices/:invoiceId` | Encabezado, cliente, partidas y Totales |
| Carga directa | `GET /api/sales/invoices/by-number/:invoiceNumber` | Abre un documento conocido |
| Flecha izquierda | `GET /api/sales/invoices/:invoiceId/previous` | Documento anterior por `DNUM` |
| Buscar | `GET /api/sales/invoices?...` | Ventana Búsqueda de Facturación |
| Flecha derecha | `GET /api/sales/invoices/:invoiceId/next` | Documento siguiente por `DNUM` |

El buscador reproduce los campos visibles de OMNIS: `issuedAt` (Fecha),
`invoiceNumber` (Documento), `orderNumber` (Pedido), `customerOrderNumber`
(Ped. Cliente), `deliveryNote` (Talón), `folio`, `customerCode`,
`warehouseSeal` (Sello Alm.) y `amount` (Importe). `q` busca conjuntamente por
documento, pedido, pedido del cliente, código y nombre del cliente.

Las remisiones web con folio `FAW` se consultan en detalle, por folio, mediante flechas y en el buscador. La fuente derivada es `tuvansa.sales_remissions` en PostgreSQL. **Auxiliar** muestra el cargo FA y la referencia al pedido según `MFACT/33`. **CT** muestra las partidas registradas. **Sellar** muestra el estado y permite una simulación en el entorno de desarrollo o pruebas.

## Remisión México desde pedido

**Facturar** abre la captura de un pedido autorizado y asignado. Omnis sigue
`MFACT/2 → /39 → /38` y toma `CIATMFACT=FA` de México. El tipo FA reduce
Inventarios y genera el cargo en Cuentas por cobrar. El tipo fiscal FE se
emite en un paso independiente que requiere la integración de timbrado.

| Operación | Endpoint | Efecto |
| --- | --- | --- |
| Preparar | `GET /api/sales/invoices/from-order?orderNumber=:number` | Revisión, máximo por partida y ejercicio fiscal (`fiscalStart`, `fiscalEnd`) de `FCIA.CIAFI/CIAFF`, mediante la consulta derivada de referencias |
| Registrar | `POST /api/sales/invoices/from-order` | Guarda el folio, la salida y el cargo. Aumenta lo surtido y libera la asignación aplicada |
| Cancelar | Cierre de la captura | Descarta la fecha y las cantidades ingresadas |

La captura web cubre pedidos locales de México en pesos, dentro del periodo
fiscal, con IVA del 16 % y productos en su unidad base. Admite productos
ordinarios y productos con PEPS global bajo la configuración de TUVANSA.
La preparación propone la fecha de México en `defaults.issuedAt` únicamente
si cae dentro del ejercicio, incluidos ambos extremos. Fuera del ejercicio
devuelve `null`. Al confirmar se vuelve a leer el periodo y el POST rechaza
una fecha fuera del rango con `422 SALES_REMISSION_INVALID`.
PostgreSQL verifica la revisión del pedido, las existencias y el crédito al
confirmar. Una clave de solicitud repetida devuelve el folio original si todos
los datos coinciden. Los requests están en `http/sales/invoices.http`.

Chromium y PostgreSQL 17.12 local verificaron el ejercicio de México del
`2025-01-01` al `2025-12-31`. La ventana arrancó con **Fecha** vacía, bloqueó
**OK** fuera del intervalo y aceptó la fecha de cierre. Un pedido de tres
unidades quedó con dos surtidas y una pendiente. Inventarios registró dos
unidades de salida. **Tiket > Factura** dejó el folio FEW pendiente de timbrar
y mantuvo un solo cargo de 464 MXN. La prueba confirmó el `422` para una
fecha fuera de ejercicio, el `409` para revisión vencida, el mismo folio al
reintentar y la reversión completa tras un fallo inyectado en el registro
de inventario. Una carrera separada de dos POST para la unidad restante
produjo un `201` y un `409` con los dos procesos observados en espera.
Evidencia local en `captures/approved-plan-browser-result.txt`.

### Series de Remisiones y Facturas

Con `MEXICO_WEB_BILLING_CATALOG_SERIES=true`, **Datos de la empresa → Factura** selecciona el tipo de la remisión de México mediante `FCIA.CIATMFACT`. **Tiket → Factura** lee **Convertir a** (`FTIPMV.TICONVERTIR`) del tipo guardado en la remisión y comprueba los efectos, IVA e indicador fiscal del tipo destino. La vista previa identifica ese destino. Los folios de ambos flujos usan la clave, el consecutivo y el ancho total de Tipos de movimiento.

Para un pedido de prueba con `MEXICO_WEB_SALES_TEST_FLOW=true`, la remisión se elige por **Convertir a** del tipo de pedido. La conversión elige la factura por **Convertir a** del tipo registrado en la remisión. Ambos destinos deben ser tipos web de Facturación y sus series deben estar libres en OMNIS. El ajuste **Datos de la empresa → Factura** sigue aplicando al circuito habitual de pedidos.

La reserva derivada en PostgreSQL usa el mayor entre **Número** del catálogo, los folios de esa serie emitidos en la web y el último consecutivo verificado en OMNIS para una serie nativa. Al guardar, ambas operaciones serializan la reserva por clave. El reintento recupera el mismo folio aunque cambie la configuración.

Si una serie nativa tiene **Ceros a la izquierda** en cero, la API toma el ancho del mayor folio nativo comprobado. En el histórico de la copia, FE tiene ancho cero y su mayor folio es `FE0086197`, con nueve caracteres. Una clave exclusiva de pruebas requiere un ancho explícito.

Para el ensayo aislado, duplica FA y FE a claves de una o dos letras libres en el histórico, enlaza ambas en **Convertir a** y selecciona la de remisión en **Datos de la empresa**. Para continuar series nativas, confirma su cierre de emisión en OMNIS y configura los pares `MEXICO_WEB_SALES_REMISSION_OMNIS_SERIES` / `MEXICO_WEB_SALES_REMISSION_OMNIS_LAST_NUMBER` y `MEXICO_WEB_SALES_INVOICE_OMNIS_SERIES` / `MEXICO_WEB_SALES_INVOICE_OMNIS_LAST_NUMBER`. La referencia compara contra `FTIPMV.TINUM` y los folios `FDOC.DNUM` vigentes e históricos.

Con el modo apagado, las nuevas altas conservan la numeración del piloto `FAW` y `FEW`. Los documentos emitidos en cualquiera de los modos conservan su identificador, folio y vínculos. El CFDI de prueba usa la serie y parte numérica del folio que recibió la factura.

El ensayo en PostgreSQL aislado registró en paralelo `RQ00051` y `RQ00052` con el número base 50 y ancho 7. Las convirtió a `FQ001201` y `FQ001202` con el número base 1200 y ancho 8. Se comprobaron los reintentos, la consulta de `FAW00000006` y `FEW00000006`, y un abono de $40 sobre `FQ001201` que dejó saldo de $540 con póliza balanceada.

La regresión con los permisos web agrega tres sesiones independientes.
Ventas captura el pedido y recibe `403` al intentar autorizarlo. El grupo
Autorizador recibe `MPED5` desde Usuarios y puede autorizar y asignar.
Facturación remite dos de tres unidades dentro del ejercicio y convierte
el folio a FEW pendiente de timbrar. La automatización de Chromium usa la
interfaz para **Ctrl+A**, **Facturar de pedido** y **Tiket > Factura** contra
la API real con PostgreSQL aislado y referencias de catálogo de prueba.
Queda una unidad pendiente, un movimiento de dos unidades de salida y
un cargo de 116 MXN en Auxiliar. Repetir la remisión o la conversión con
la misma solicitud devuelve el folio guardado. [Prueba HTTP](../../../tests/sales-ticket-conversion.test.ts)

Los depósitos de [Cobranza](../accounts-receivable/clients.md#cobrar-una-remisión-web) actualizan **Pagado** y **Saldo**. **Auxiliar** conserva el cargo FA, muestra los abonos PA por fecha y enlaza cada póliza. Al liquidar, Facturación muestra la fecha del último cobro aplicado.

### Remisión con PEPS global

`MFACT/38` genera el auxiliar de inventario a través de `MBASE/41`.
`MCPAR03/21, /33, /37` toma las capas más antiguas del producto en orden
de `LOKEY`. La partida se divide por `LOSEQ` cuando consume varias capas.
Con [45] activo, el costo de la partida es el promedio más ad valorem.
La salida de existencias se registra en el almacén del pedido. Con [94]
inactivo, la capa puede pertenecer a otro almacén.

| Vista / acción | Endpoint | Origen y efecto |
| --- | --- | --- |
| Pedidos / Facturar | `POST /api/sales/invoices/from-order` | Derivado de `MFACT/38` y `MCPAR03/33, /37`. Registra el FAW, las salidas por capa, el surtido y el cargo en una transacción |
| Facturación / Lotes | `GET /api/sales/invoices/:id/actions/lots` | Proyecta las capas, cantidades, almacenes y pedimentos registrados en el FAW |
| Facturación / Cancelar remisión | `POST /api/sales/invoices/:id/actions/cancel-remission` | Derivado de `MFACT/29, /112, /113` y `MCPAR03/35`. Repone las cantidades en los mismos `LOSEQ` y conserva el cargo FA y su contrapartida K en el auxiliar |

Las capas se leen de `FLOTES` y `tuvansa.inventory_adjustment_layers`.
Las salidas y reposiciones comparten el diario PostgreSQL
`tuvansa.inventory_adjustment_layer_stock` con Inventarios y Recepciones.
Al reponer una capa agotada, la misma capa se reactiva al final de la cola
con su cantidad inicial y sus costos originales. **Regenerar pedido**
suma las partidas de las capas de cada renglón y devuelve la cantidad al
pendiente. El documento K conserva las ligas a las capas para el Auxiliar
de Inventarios y el saldo del cliente se reduce por el importe de la remisión.

En German, la remisión histórica cancelada `FA25142` conserva las partidas
`K` en `FAXINV` vinculadas a las capas `14388` y `15034` de `FLOTES`.
`FAX` contiene tanto el cargo FA como la contrapartida K por el mismo importe.
La validación nativa se apoyó en esos registros y en los procedimientos
exportados. La sesión de pruebas llegó a **Pedidos** pero el alta quedó
bloqueada en esta biblioteca.

En PostgreSQL de pruebas, el pedido temporal `NP5000000034` asignó tres
unidades del producto `01511263`. `FAW00000025` remitió dos y registró
una salida en cada capa `18118` y `17836` por un cargo de 464 MXN.
**Lotes** mostró ambas capas en Chrome. La cancelación regeneró los
tres pendientes, revirtió el cargo y repuso las cantidades en las dos
capas. `18118` volvió al final de la cola PEPS. Se comprobaron los
reintentos de alta y cancelación y se retiraron los folios temporales.

La prueba integrada con Chromium y Neon asignó tres unidades, remitió dos
con PEPS y cobró 40 MXN del cargo de 464 MXN desde **Clientes → Saldo →
Cobrar**. El pendiente de la remisión quedó en 424 MXN. La cuenta web
apareció al habilitar depósitos. Al deshabilitarlos después de abrir la
captura, el POST devolvió conflicto y el saldo de la cuenta quedó en cero.

Se concilió el depósito y luego se revirtió el PA. La reversión reabrió el
pendiente por 40 MXN y se concilió en su propio corte. El saldo bancario
pasó de 0 a 40 y regresó a 0 MXN. Ambas pólizas reflejaron el corte
correspondiente en la partida bancaria. Con el PA vigente, la cancelación
FAW fue rechazada y conservó las existencias. Tras la reversión, la
cancelación con regeneración devolvió los tres pendientes, conservó la
unidad asignada sin remitir y restauró la existencia, el crédito y ambas
capas. **Lotes** mostró sus dos identificadores en Chromium. Se verificaron
los reintentos y se retiraron las filas de prueba.

## Simulación de timbrado

En Omnis, `MFACT/86` lee `FTIPMV.TICONVERTIR` para convertir una remisión.
En México el movimiento destino de FA es FE. El botón web **Sellar** abre
una prueba de esa etapa para una remisión web FA activa con importe positivo.
La ventana muestra el origen, el IVA, el total y el tipo previsto FE de ingreso.

| Vista y botón | Endpoint | Procedencia y efecto |
| --- | --- | --- |
| Facturación / Sellar | `GET /api/sales/invoices/:invoiceId/actions/seal` | Estado de la ficha. El contexto de simulación lee `tuvansa.sales_remissions` y `tuvansa.sales_stamping_simulations` mediante SQL derivado |
| Sellar / Simular timbrado | `POST /api/sales/invoices/:invoiceId/actions/seal/simulation` | SQL derivado. Registra una referencia `SIM-FE-…` en `tuvansa.sales_stamping_simulations`. Un reintento devuelve la misma referencia y fecha |
| Sellar / Cancelar | Cerrar la ventana | Conserva el estado anterior |

La referencia se muestra como **Sin validez fiscal**. El resultado consiste
en la referencia interna y su fecha. La simulación queda fuera de los
acumulados de Inventarios y Cuentas por cobrar. La captura fiscal, la
validación de CFDI 4.0, el sellado con CSD y la certificación con un PAC
corresponden a la integración posterior.

## Cancelar una remisión

`GET /api/sales/invoices/:invoiceId/actions/cancel-remission` prepara la
cancelación de una remisión web FAW o una histórica FA de TUVANSA. El POST
registra el motivo, la fecha, la confirmación y la elección de regenerar el
pedido. El servidor aplica las reglas de `MFACT/28,29,112,113,232` para el
flujo ordinario de TUVANSA.

El folio original conserva su historial. El documento K repone las unidades
en el mismo almacén y se revierte el cargo de cartera. Al elegir regenerar,
las unidades vuelven al pendiente del pedido y se conserva la asignación
vigente. Si hay cobros web activos, se deben revertir primero. La API
requiere un periodo abierto y comprueba el estado fiscal.

### Remisiones históricas de Omnis

| Vista / acción | Origen de la comprobación | Efecto web |
| --- | --- | --- |
| Facturación / Cancelar remisión | MySQL adaptado. `FDOC` y `FTIPMV` de TUVANSA. Comprueba estado fiscal, UUID, folio, PAC y tipo de movimiento | La ficha histórica abre la consulta con `cancellationAvailable`. Al confirmar, conserva el documento original y muestra la cancelación |
| Inventarios / Documentos | MySQL adaptado de `MFACT/112` y `MCPAR03/21, /35`. Cantidad, costo, almacén y `LOSEQ` de `FAXINV`, con la capa correspondiente en `FLOTES` | Registra un K con cantidades positivas al costo original y abona cada capa por separado en `inventory_adjustment_layer_stock` |
| Clientes / Auxiliar, Saldos y Movimientos | MySQL adaptado de `MFACT/232`. Un único cargo FA en pesos por `FAX.DSEQ`, sin cobros ni movimientos vinculados | Agrega el abono K, retira la remisión del saldo abierto y refleja el crédito liberado |
| Pedidos / Regenerar pedido | MySQL adaptado de `MFACT/29,113`. `FAXINV.AIPED` apunta a `FPLIN.PLSEQ`. Verifica pedido, cliente, almacén, moneda, tipo de cambio y cantidad surtida | Suma `AICANTF` por renglón de pedido cuando se surtió desde varias capas. Devuelve el total al pendiente y reduce el importe surtido por `AIPRECIO × AICANTF` con piso de cero |

**PEPS histórico.** La acción **Cancelar remisión** acepta FA ordinarias de
México en pesos, dentro del periodo abierto, con el cargo íntegro y sin
timbrado ni cobros. Comprueba que cada capa pertenezca al producto y conserva
el almacén de cada capa aunque difiera del almacén de la remisión. La salida
original ya está reflejada en la apertura de MySQL. PostgreSQL registra la
reposición con la cancelación, la devolución de existencias, el abono y la
regeneración elegida en una sola transacción. Al reactivar una capa agotada,
conserva el mismo `LOSEQ` y lo devuelve al final de la cola.

`FA24192` de German documenta el surtido parcial. Los dos renglones de
`FAXINV`, con 1 y 18 piezas, comparten la partida `FPLIN.PLSEQ=595115`
y conservan las capas `14484` y `14556`. El folio corresponde a 2024.
La copia de pruebas contiene dos FA activas con capas en el periodo 2025,
ambas en dólares. El caso de dos capas en pesos se reproduce con datos
sintéticos de prueba.

En PostgreSQL de pruebas, la cancelación del caso sintético repuso dos
unidades, cambió los saldos de las capas de 0 y 4 a 1 y 5, devolvió los
tres pendientes del pedido y abonó 116 MXN. Dos solicitudes simultáneas
con la misma clave registraron una sola reversión. Se retiraron los
datos temporales. La consulta de `FA25374` verificó el bloqueo por
periodo contable y la de `FA25587`, el bloqueo por moneda.

Los cobros PA históricos, el timbrado, RECADV, los kits y las partidas
con manejo especial muestran el motivo de bloqueo. La regeneración tiene
su propia validación. Por ejemplo, la FA25675 en pesos admite cancelación
y devuelve 12 unidades al almacén 01. Su pedido P019208 se emitió en dólares
y queda fuera de la regeneración automática.

## Mapeo de la ficha

| Zona OMNIS | Etiqueta | Campo API | Columna legacy |
| --- | --- | --- | --- |
| Factura | Docto | `number` | `FDOC.DNUM` |
| Factura | Pedido | `orderNumber` | `FDOC.DREFER` |
| Factura | Pedido cliente | `customerOrderNumber` | `FDOC.DREFERELLOS` |
| Factura | Cliente / Nombre | `customer` | `FDOC.CLISEQ`, `FCLI.CLICOD`, `FCLI.CLINOM` |
| Factura | Fecha / Vence / Retraso | `dates.issuedAt`, `dates.dueAt`, `delayDays` | `DFECHA`, `DVENCE`, `DATEDIFF` |
| Factura | Agt | `attention`, `attentionCode` | `DPAR1`, `FAG.AGDESCR` |
| Factura | Sucursal / Depto. / Ruta | `branch`, `department`, `route` | `DSUCURSAL`, `DDEPTO`, `DRUTA` |
| Factura | Pzs / Alm / Inicial | `pieces`, `warehouse`, `initial` | `DPZAS`, `DALMACEN`, `DINICIAL` |
| Factura | CFD / Fecha de pago | `cfdStatus`, `dates.paidAt` | `DSTATUSCFD`, `DFECHAPAGO` |
| Factura | Moneda / tipo de cambio | `currency` | `DMONEDA`, `DTIPOC` |
| Partidas | Producto / Descripción | `lines[].productCode`, `description` | `FINV.ICOD`, `FINV.IDESCR` |
| Partidas | Cantidad / U.M. / Precio | `quantity`, `unit`, `price` | `AICANT`, `AIUNIDAD`, `AIPRECIO` |
| Partidas | Dto / Importe / Suc / Agt / Pzas / Pag. | campos de `lines[]` | `AIDESCTO`, cálculo, `AISUCURSAL`, `AIAGENTE`, `AIPZAS`, `AIPAGINA` |
| Totales | Subtotal a Saldo | `totals.*` | `DBRUTO`, `DDESC`, `DFLETE`, `DSEGURO`, `DOTROS`, `DIEPES`, `DIVA`, `DCANT`, `DPAGO1..11` |

## Acciones y Sumarios

| Sección | Botón visible | Endpoint GET | Contenido devuelto |
| --- | --- | --- | --- |
| Acciones | Auxiliar | `/:invoiceId/actions/auxiliary` | Fecha, T.M., referencia, cargos, abonos y totales de `FAX` |
| Acciones | Cajas | `/:invoiceId/actions/boxes` | Cajas/empaques asociados por `FCAJAS.CAJFACTURA` |
| Acciones | Clasifica | `/:invoiceId/actions/classifications` | `DPAR0..DPAR9` y opciones `FAG` |
| Acciones | Comentarios | `/:invoiceId/actions/comments` | `FCOMENT` y contexto de pago, ruta, talón, folio y cliente |
| Acciones | CT | `/:invoiceId/actions/ct` | Partidas con pedido/surtido y totales |
| Acciones | Imprimir | `/:invoiceId/actions/print` | Opciones del diálogo; no envía impresión |
| Acciones | Lotes | `/:invoiceId/actions/lots` | Producto, lote, fecha, cantidad, aduana y pedimento |
| Acciones | Piezas | `/:invoiceId/actions/pieces` | Código, número, piezas, cantidad, almacén, pedido, referencia, alta y recepción |
| Acciones | Sellar | `/:invoiceId/actions/seal` | Estado CFD/folio y simulación disponible para remisiones web en pruebas |
| Sumarios | Tiket > Factura | `GET` y `POST /:invoiceId/summaries/ticket-to-invoice` | Vista previa y conversión de remisión web `FAW` a factura web `FEW` pendiente de timbrar |
| Sumarios | Traspaso | `GET /:invoiceId/summaries/transfer/preview`, `POST /:invoiceId/summaries/transfer` | Entrada TA al almacén físico y abono en CxC para una FA histórica elegible |
| Sumarios | Edita pzas | `GET /:invoiceId/summaries/edit-pieces`, `PATCH /:invoiceId/summaries/edit-pieces/:lineId` | Valor de piezas de la partida seleccionada (`FAXINV.AIPZAS`), con cambios web en PostgreSQL |
| Sumarios | Liquidación camión | `/:invoiceId/summaries/truck-settlement` | Encabezado, partidas, sucursales de entrega y estado de la liquidación |
| Sumarios | Liquidación camión → Lee archivo | `POST /:invoiceId/summaries/truck-settlement/returns/preview` | Previsualiza el archivo de devoluciones de una factura histórica de México |
| Sumarios | Liquidación camión → Calcula | `POST /:invoiceId/summaries/truck-settlement/calculate` | Calcula entregas, devoluciones A/B/C y bono para el folio histórico vigente de México |
| Sumarios | Liquidación camión → Revisar liquidación | `POST /:invoiceId/summaries/truck-settlement/posting/preview` | Folios derivados, almacenes, partidas, tipos de movimiento, proveedores y revisión de los datos antes de confirmar |
| Sumarios | Liquidación camión → Genera liquidación | `POST /:invoiceId/summaries/truck-settlement/posting` | Guarda la liquidación y devuelve el mismo recibo en un reintento del envío |

### Edita pzas y sumarios en German de pruebas

El 25 de noviembre de 2026, TUVANSA México abrió **Cambio pzas** sobre la
primera partida de `FA25675` (`DSEQ=346421`, `AISEQ=617810`, almacén `01`). La
ventana mostró **Valor** vacío. Se pulsó **Cancelar**. El registro de origen
contiene `FDOC.DPZAS=12` y `FAXINV.AIPZAS=''` en las tres partidas. Los
artefactos locales son `captures/ui/closure-20261125-sales-invoices-edit-pieces.png`
y `captures/ui/omnis7-developer-check/20261125-EFACT13-PROCEDURES.txt`.

`EFACT#13/74` llama a `INICIO/30` con el acceso `EFACT#13/74` y requiere una
partida seleccionada. Lee `FAXINV` por `AISEQ` con `MSQL/251`, presenta
`ECIA#11JC///600` y, al confirmar, llama a `MBASE/74` para guardar el valor en
`FAXINV.AIPZAS`. Reemplaza la partida en la lista y redibuja. El procedimiento
no tiene filtros adicionales por estado de timbrado ni llamadas de actualización
de totales, almacén, existencias, capas PEPS o saldo. El tipo histórico de
`AIPZAS` es `varchar(24000)`.

La consulta web devuelve el valor textual y una `version` por partida. El
PATCH recibe `{expectedVersion, requestKey, value}`. El identificador de partida
corresponde a `AISEQ` para documentos históricos o al identificador persistido para
remisiones web. La consulta histórica restringe la escritura al catálogo de
Facturación de México, con `DEST=0`, `DMULTICIA=1` y `DESFACT=1` o `DESCXC=1`.
Cada revisión conserva los identificadores de documento y partida en
`tuvansa.sales_invoice_line_pieces`. El mismo UUID y contenido recuperan la
revisión confirmada. Una versión vencida recibe `409`. La ficha y **CT** muestran
el valor guardado, con los totales, almacén e inventario originales.

La verificación web recorrió la selección de la segunda partida, Cancelar, OK,
la ficha y CT en Chrome con un folio sintético y PGlite. La prueba HTTP cubre
reintento, UUID reutilizado con otro valor, dos solicitudes superpuestas y
rollback tras un fallo inyectado entre INSERT y COMMIT. Las bases temporales
se cerraron al terminar.

En la prueba integrada de Chromium se abrió `FA25675` y se enfocó
`AISEQ 617811`. **Edita pzas** guardó ` 7 x 2 ` en PostgreSQL temporal.
La ficha y CT devolvieron el mismo texto, incluidos los espacios. Se
compararon los totales y todas las partidas. La cantidad de la partida
siguió en −6 y la lectura de MySQL conservó `AIPZAS` vacío.

El 25 de noviembre también se confirmó el despacho de las acciones siguientes.

- **Tiket > Factura** llama a `MFACT/86`. En México `FTIPMV` contiene la
  conversión `FA → FE`. El procedimiento valida las partidas fiscales en
  `/322`, conserva `DSEQ` y copia el folio y la fecha originales a
  `DTALON` y `DFECHATALON`. `/362` asigna el folio y deja `DSTATUSCFD=1`.
  `/139` actualiza la fecha y el importe de la primera partida existente
  en `FAX`. Para TUVANSA el factor de cambio es 1. La rama que modifica
  precios de `FAXINV` se ejecuta con un factor distinto de 1.
- **Traspaso** valida el permiso de `EFACT#13/34` y llama a `/197` o a `/198`
  con Shift. Los respaldos revisados tenían `TITRASPASOS=0` para `FA`.
  La prueba del 26 de noviembre confirmó que la rama normal de TUVANSA
  elige `TA` en `pick(CIAALIAS='JOYXB','TA','TZ')`. El tipo de destino
  requiere `TIAFCXC=-1`. El selector muestra almacenes físicos.
- **Liquidación camión** requiere `EFACT#13/76` y abre `EFACT#23`, el formato de
  liquidación de camionetas Unifoods. `/28` pide el folio de la factura por
  separado. La importación de `/405` lee campos delimitados por tabuladores.
  `/407–408` interpretan un campo de un carácter como tipo de devolución,
  aceptan código o identificador de producto con cantidad opcional separada
  por coma y agrupan por tipo y producto. `/102` usa los grupos `A`, `B` y
  `C`. La confirmación marca `FDOC.DINICIAL=1` y crea folios con esos
  sufijos mediante `/109–112`.
  La lectura derivada de `FTIPMV` encontró `CA` con `TIAFCXC=-1` en México
  y `CB` con el mismo efecto en Monterrey. El respaldo `tuvansa` no devolvió
  facturas vigentes con `DINICIAL=1` y folios derivados `A/B/C` vigentes del
  mismo cliente y compañía.

El 26 de noviembre, **Liquidación camión** abrió **Liquidación de camiones**
en la sesión de México. **Carga factura** leyó `FA25675` y sus tres partidas
con ruta y sucursal cero. **Lee archivo** aceptó un archivo ASCII con un campo
por renglón y terminadores CRLF. El archivo usado fue
`captures/mexico-truck-returns-lines.txt`. Contiene, en este orden, las líneas
`A`, `01102768,1`, `B`, `01102530,1`, `C`, `01102924,1`.
German mostró una unidad en cada renglón A, B y C. El mismo contenido en
un renglón separado por tabuladores dejó vacía la lista de devoluciones.

**Calcula** agregó las devoluciones con sucursal 999999. En el folio sin
ruta, las tres filas mostraron precio cero y repitieron el importe de la
última partida facturada. El total de la lista cambió de 17,727 a 55,311
y el porcentaje de pedidos mostró `?`. Se cerró la ventana sin pulsar
**Genera liquidación**. La lectura de control confirmó `DINICIAL=0`,
el saldo original y la ausencia de folios A/B/C. Evidencia en
`captures/ui/closure-mexico-truck-file-lines-result.png` y
`captures/ui/closure-mexico-truck-calculated-result.png`.

Una lectura derivada encontró 5,811 facturas vigentes de México con
`DRUTA<>0`, entre 25,751 facturas vigentes. Ninguna de esas 5,811 tenía
`DINICIAL=1`. El acceso al formato, la importación y las listas quedaron
comprobados. Falta una ruta mexicana que utilice este proceso y cuadre
factura, devoluciones y comisión. La confirmación web queda pendiente
de esa evidencia.

La prueba siguiente usó `FE0060009`, con ruta `3118.001` y sucursal `0`.
**Carga factura** mostró una pieza a 3,087.52 MXN antes de IVA.
**Lee archivo** aceptó una devolución A de una pieza del mismo código.
**Calcula** agregó la devolución a la sucursal `999999`, mostró precio cero
en esa fila y repitió el importe de la partida original. El total mostrado
subió de 3,088 a 6,176 y el porcentaje de pedidos quedó en `?`.
Se cerró el panel antes de **Genera liquidación**. La lectura posterior
confirmó la partida original, el total de 3,581.52 MXN, `DINICIAL=0` y
ningún folio derivado. En la copia local había 5,866 facturas vigentes de
México con ruta asignada, todas con sucursal cero en el encabezado.
Tampoco se encontró una sucursal de entrega distinta de cero y de
`999999` en sus partidas.

El 1 de diciembre se creó en German de pruebas la remisión `FA25677` en
México, con ruta `3118.001` y dos piezas de `01202300` en la sucursal
`10001`. La remisión quedó fechada el 31 de diciembre de 2025, dentro del
ejercicio abierto. El cotejo derivado de `FDOC`, `FAXINV` y `FAX` confirmó
583.87 MXN de subtotal, 93.42 MXN de IVA y un cargo de 677.29 MXN.

| Prueba en Liquidación de camiones | Importe en la lista | Pedidos | % tabla | Comisión |
| --- | ---: | ---: | ---: | ---: |
| **Calcula** sin devolución | 584 MXN | 100% | 100% | 0.00 MXN |
| **Lee archivo** con una pieza A y **Calcula** | 1,168 MXN | 100% | 100% | 50.00 MXN |

La fila A quedó en la sucursal `999999` y mostró un precio de 14.26 MXN
con un importe de 584 MXN. El procedimiento `EFACT#23/102` asigna el
precio de lista y agrega la fila sin recalcular `ZGE04`. Las dos pruebas
usaron un tramo de volumen temporal de 900 MXN con un bono de 50 MXN.
El subtotal y la comisión se actualizaron en momentos distintos. Tras
esperar a que termine el cálculo, se comprobó que el subtotal con el
importe duplicado sí alcanza el tramo y genera el bono de 50 MXN.
Evidencia en `captures/ui/closure-native-settlement-baseline-calc-stable.png`
y `captures/ui/closure-native-settlement-return-calc-stable.png`.

Con la sucursal `10001` marcada como no entregada y el mismo archivo, el
cálculo agregó dos piezas A a la partida original y registró dos en
`de devs`. La fila derivada quedó con A de −1. El subtotal mostrado siguió
en 1,168 MXN y la entrega, el porcentaje de tabla y el bono quedaron en
cero. Evidencia en `captures/ui/closure-native-settlement-undelivered-calc-stable.png`.

La prueba terminó en **Calcula**. Esta remisión no tenía chofer ni
ayudante y la configuración de México no incluía los tipos `CB` y `CC`.
`EFACT#23/109` marca el folio como liquidado antes de generar los
documentos de devolución y comisión. El cotejo final confirmó
`DINICIAL=0`, el cargo original y cero folios A/B/C o movimientos
adicionales de la liquidación. La remisión de prueba y su salida de dos
piezas quedaron en la copia local. Se restituyó el crédito original del
cliente y se dieron de baja el agente y el tramo de volumen de la prueba.

En el ERP web, **Lee archivo** carga la tabla Devolución para una factura
histórica de México. El grupo requiere `EFACT#13/76`. La vista previa
lee un campo por renglón, conserva el tipo activo y agrupa cantidad por tipo
y código de producto. Como en `EFACT#23/407–408`, la cantidad indicada se
mantiene para los renglones siguientes que sólo contienen un código; una
cantidad cero cuenta como una unidad. Se consulta el catálogo por código,
EAN y SKU, en ese orden. El SKU se consulta con el prefijo `=` que guarda
`FSKUS.SKUSKU`. Si el catálogo carece de coincidencia, la lista
conserva el identificador del archivo. Una cantidad inválida identifica
el renglón que requiere corrección.

| Vista | Acción | Evidencia REA | Tablas | Procedencia |
| --- | --- | --- | --- | --- |
| Liquidación camión | Lee archivo | `EFACT#23/405, /407, /408`, prueba A/B/C del 26 de noviembre | `FINV`, `FSKUS` | SELECT derivado |
| Liquidación camión | Calcula | `EFACT#23/28, /100–104`, comparación estable de `FA25677` con y sin devolución | `FDOC`, `FAXINV`, `FINV`, `FDESCTOS` | Observación de pantalla y SELECT derivado |

**Calcula** recibe el archivo y las posiciones de las sucursales marcadas
como no entregadas. La API relee las partidas, el precio de lista y
los tramos del agente 00 antes de calcular. Las cantidades no entregadas
se registran en `de devs` y se restan del total importado A para las filas
de la sucursal `999999`. La eficiencia usa la lista de entregas del folio.
El cálculo conserva el importe que OMNIS arrastra a la fila de devolución
y el bono que produce ese importe. El permiso sigue siendo `EFACT#13/76`.
La validación HTTP con la copia local devolvió 584 y 1,168 MXN, 100% de
entregas, precio de devolución 14.26 y comisión de 50 MXN con el tramo
temporal. Las dos acciones web son de lectura.

### Confirmación de Liquidación camión

**Genera liquidación** llama a `EFACT#23/109–112` y `/115`. El código marca
el folio de origen como liquidado, crea A, B y C con el tipo del primer
carácter del folio y aplica al original los movimientos `CA`, `CB` y
`CC` con importe distinto de cero. La devolución B usa `DALMACEN + A`.
En `MBASE/30`, la llamada a `MSQL/261` busca la clave en el catálogo
global. Por eso la titularidad de `CB` y `CC` en las compañías 2 y 3
no impide su lectura al confirmar. `MBASE/52` puede crear la existencia
por producto y almacén, incluso cuando `01A` no figura en el catálogo.

Para la comisión, `EFACT#23/115` usa el bono del chofer y el 40% para cada
ayudante. El segundo ayudante es opcional. `MBASE/34` usa el tipo
vigente al terminar la devolución C. En el catálogo local `CC` tiene
efecto −1, por lo que los importes firmados son negativos en el ensayo
de PostgreSQL. El importe nominal de la revisión muestra el bono antes
de aplicar dicho efecto. La API requiere códigos distintos para el chofer
y sus ayudantes. Reutiliza el proveedor con el código del folio, incluido
el registro efectivo en PostgreSQL. Para un código válido sin proveedor en
el catálogo, la revisión avisa del alta y la confirmación crea el proveedor en
pesos con el nombre `ALTA EN CALCULO`. El alta replica los campos
observados de `MBASE/26`: lista y plazo cero, tipo 0 y datos fiscales vacíos.
La revisión permanece bloqueada si falta el código de un puesto obligatorio,
si su registro fue dado de baja o si su proveedor local está inactivo.

La confirmación web relee los datos de origen y la revisión antes de guardar.
Registra los folios y las existencias y conserva los importes de ambos
auxiliares en una transacción PostgreSQL junto con las altas de proveedor.
Las consultas de inventario, la factura original y los auxiliares muestran
los resultados registrados.
La clave de envío conserva el recibo en los reintentos. Las partidas
con capas requieren un tratamiento de inventario adicional.

| Vista | Acción | Evidencia REA | Tablas | Procedencia |
| --- | --- | --- | --- | --- |
| Liquidación camión | Revisar liquidación | `EFACT#23/110–115`, `MBASE/26, /30, /52`, `MSQL/261` | `FDOC`, `FPRV`, `FTIPMV`, `FALMCAT` | Lectura derivada |
| Liquidación camión | Genera liquidación | `EFACT#23/109–112, /115`, `MBASE/26, /33–35, /41, /83`, `INICIO/51` | `tuvansa.truck_settlements`, `tuvansa.inventory_adjustments`, `tuvansa.inventory_adjustment_stock`, `tuvansa.supplier_catalog` | Escritura PostgreSQL derivada del código nativo |

En HTTP se revisó el folio real `FA25677` con A de una pieza y B de dos.
La revisión muestra `01A`, las tres claves de movimiento y los códigos
vacíos del chofer y el ayudante. La prueba con PostgreSQL aislado cubrió
la confirmación con beneficiarios de prueba, los signos de ambos
auxiliares, la reversión ante un fallo y el reintento.

El 1 de diciembre se ejecutó **Genera liquidación** en German de pruebas
con dos piezas B de `01202300` a 14.26 MXN, la sucursal `10001`
entregada y un bono nominal de 50 MXN. Se asignaron los códigos de prueba
`Q1` y `Q2` en **Clasificar**. El procedimiento nativo creó ambos
proveedores durante la confirmación. El cotejo derivado de MySQL
confirmó estos resultados.

| Registro | Resultado observado |
| --- | --- |
| `FA25677` | `DINICIAL=1`. El cargo original fue 677.29 MXN y el saldo final quedó en 643.73 MXN |
| `FA25677A` y `FA25677C` | Tipo `F`, almacén `01`, sin partidas y con total cero |
| `FA25677B` | Tipo `F`, almacén `01A`, cantidad facturada −2 y entrada física de 2. El subtotal de −28.52 MXN se redondeó a −29 MXN, el IVA fue −4.56 MXN y el total −33.56 MXN |
| Auxiliar de CxC | `CB` con referencia `B` por −33.56 MXN |
| Auxiliar de CxP | `CC` por −50 MXN para `Q1` y −20 MXN para `Q2`, en dos documentos con el folio `FA25677` |
| Existencias de `01202300` | El almacén `01` siguió en 18, `01A` quedó en 2 y el total cambió de 18 a 20 |

Evidencia de pantalla en `captures/ui/closure-truck-reconcile-b2-calc-stable.png`
y `captures/ui/closure-truck-reconcile-posting-finish.png`. Al cargar de
nuevo `FA25677`, OMNIS mostró **El documento ya ha sido liquidado**.
El cotejo conservó seis registros en `FDOC` y cuatro en `FAX`.
Se retiraron el agente 00 y el tramo temporal. El folio, los proveedores
y las partidas de prueba quedaron disponibles para el cotejo.
Auditoría en `captures/truck-qa-FA25677-native-post-audit.txt`. Los PDF de
`MBASE26-41`, `MBASE83`, `MSQL261`, `INICIO51` y `MBASE52` están
bajo `captures/ui/omnis7-developer-check/` con fecha 20261201.
La regresión en PostgreSQL aislado usa la misma devolución B, registra
los tres folios y verifica los importes, la entrada de inventario y el
recibo del reintento. También hay una prueba de reversión que provoca un
fallo después de insertar un proveedor automático y constata que se
revierte junto con las existencias, los folios y los auxiliares.

#### Devoluciones A y C en FA25678

En una segunda prueba nativa se remisionaron cuatro piezas de `01202300`
a la sucursal `10001` de México. El folio `FA25678` (`DSEQ=346538`)
tenía un cargo inicial de 1,354.57 MXN. El archivo incluyó una pieza A
y tres C con precio de lista 14.26 MXN. **Calcula** mostró 1,168 MXN en
cada uno de los tres renglones, un total de 3,504 MXN y un bono de 50 MXN
con el tramo temporal de 2,000 MXN. El cálculo web redondea la extensión
de cada partida a pesos enteros antes de sumar los importes de la lista.
Evidencia en `captures/ui/closure-truck-ac-calc-final.png` y
`captures/ui/closure-truck-ac-genera-complete.png`.

| Registro | Resultado en German de pruebas |
| --- | --- |
| `FA25678A` | Entrada de una pieza a `01`. Subtotal −14.00 MXN, IVA −2.28 MXN y abono `CA:A` de −16.28 MXN |
| `FA25678B` | Folio sin partidas y con total cero |
| `FA25678C` | Entrada de tres piezas a `01`. Subtotal −43.00 MXN, IVA −6.84 MXN y abono `CC:C` de −49.84 MXN |
| `FA25678` | `DINICIAL=1` y saldo final de 1,288.45 MXN |
| Existencias | `01` pasó de 14 a 18 piezas y `01A` conservó sus dos piezas |
| Comisión | Movimientos `CC` por −50 y −20 MXN a los proveedores de prueba existentes |

Se restauró el crédito original del cliente y se retiraron el agente 00
y el tramo temporal. El cotejo queda en
`captures/truck-qa-FA25678-native-before-audit.txt` y
`captures/truck-qa-FA25678-native-post-audit.txt`.

La prueba HTTP usó la remisión y el catálogo de la copia local para
preparar la devolución, y PostgreSQL aislado para registrar los folios y
la comisión. Con dos códigos de proveedor sin registro, verificó ambas
altas automáticas y un reintento del mismo recibo. La regresión reproduce
el subtotal de 3,504 MXN, los abonos y la entrada de cuatro piezas.

### Traspaso de remisión en México

El 26 de noviembre, **Traspaso** movió `FA25676` de 01 a 11 después
de habilitar temporalmente `FA` en `TITRASPASOS` y configurar `TA`.
El folio de origen conservó fecha de emisión, partidas y total de
1,624.00 MXN. `FDOC.DALMACEN` quedó vacío, `DCANT=0` y la fecha
de pago tomó la fecha del día. `FAX` conservó el cargo FA y añadió
un abono TA de 1,624.00 MXN al mismo documento.

El folio `TA25676` quedó en el almacén 11, con subtotal 1,400.00,
IVA 224.00 y saldo cero. `FAXINV` conservó el precio 1,400.00 y el
costo 1,387.1776, con `AICANT=1` y `AICANTF=-1`. El almacén 11
pasó de cero a una unidad y la salida de 01 permaneció en seis
unidades de existencia después de la venta. La entrada TA no
generó otro movimiento de CxC. Evidencia derivada de lecturas de
`FDOC`, `FAX`, `FAXINV` y `FALM` antes y después de la acción,
y de la interfaz. `general_log` permaneció apagado.

Shift + Traspaso generó `UA25676` y dejó de nuevo en cero el almacén
11. La Baja del folio de origen devolvió la séptima unidad a 01
y aplicó un abono K adicional. El ajuste AJ asociado al folio
compensó ese abono y dejó en cero el efecto de la prueba en CxC.
Se restauraron las opciones y permisos temporales. El consecutivo
asignado permanece en la secuencia del ERP. La evidencia privada
está en `captures/mexico-transfer-before.txt`,
`captures/mexico-transfer-after.txt` y
`captures/mexico-invoice-transfer-final.txt`.

La web ofrece el selector y la vista previa en **Sumarios → Traspaso**
para remisiones FA históricas de México en pesos con un cargo original
íntegro, partidas sin piezas ni capas y almacén físico. Requiere
`EFACT#13/34` para el grupo web y los tipos FA y TA compatibles en
`FTIPMV`. La base de pruebas restaurada vuelve a exigir esa
configuración. Se probaron la negativa con la configuración restaurada
y el flujo permitido con la configuración de referencia inyectada
en el servidor aislado. Las remisiones FAW, las piezas, las capas y
la reversión Shift permanecen fuera de este recorrido.

Las lecturas MySQL son adaptadas a partir de los catálogos y consultas
de remisiones existentes. PostgreSQL registra en la misma transacción
las partidas, la existencia de destino y el abono asociado a la FA.
El folio web `TAW` se puede consultar en Inventarios. Facturación
presenta el almacén vacío y el saldo liquidado. Auxiliar y Movimientos
incluyen el abono TA y Saldo excluye la remisión liquidada. La Baja
individual de la entrada TA y la cancelación ordinaria de la FA
traspasada quedan bloqueadas para preservar ambos efectos.

La confirmación comprueba de nuevo el folio, la configuración, el
almacén y la revisión. Un reintento con el mismo UUID devuelve el
recibo original. Una revisión vencida devuelve 409. En PostgreSQL
17 aislado se observaron dos sesiones en espera por el mismo cliente,
con una confirmación y un 409, y se verificó rollback tras un fallo
entre la entrada y el abono. Chromium abrió el botón de Facturación,
canceló una primera vista previa, confirmó, reabrió el recibo y
cotejó Facturación, Auxiliar, Inventarios y CxC con la remisión
`FA25675`. Las escrituras de la prueba web quedaron en PostgreSQL aislado.

### Tiket > Factura en la web

La vista previa devuelve `ticketConversion` junto con `readOnly` y
`reason`. La confirmación recibe `expectedVersion` y `requestKey`.
Se admite la remisión web de México en pesos, con partidas positivas,
un cargo original sin movimientos PA y tipos `FA` y `FE` compatibles
en `FTIPMV`. La vista previa muestra en `issuedAt` la fecha actual
de `America/Mexico_City`. Se puede confirmar dentro del ejercicio abierto,
incluidos sus límites. El POST vuelve a consultar el ejercicio antes de
asignar folio y devuelve `422 SALES_TICKET_CONVERSION_DATE_INVALID`
si falta el periodo o la fecha queda fuera de él. El mismo envío recupera
el resultado al reintentar, incluso tras un cambio de ejercicio. Una revisión
vencida devuelve `409`.

En la regresión del 27/11/2026, Chrome mostró la fecha propuesta y
deshabilitó **Confirmar** con el ejercicio 2025 abierto. Con el ejercicio
vigente en la misma base desechable PGlite, se surtieron dos de tres unidades
y se registró `FEW00000001` pendiente de timbrar. Se verificaron un solo
cargo de $116.00 y una sola salida de dos unidades. El cobro de $40.00 dejó
un saldo de $76.00 y la reversión lo devolvió a $116.00. Ambas pólizas
quedaron aplicadas y cuadradas por $40.00. El escenario de tres sesiones en
`tests/sales-ticket-conversion.test.ts` reproduce el flujo por HTTP.

La numeración `FEW` y el vínculo con `FAW` quedan en
`tuvansa.sales_ticket_conversions`. Facturación resuelve ambos folios
al mismo ID y conserva el vencimiento, las partidas, el total y el saldo.
Se conserva el código de movimiento `FA` y el estado queda pendiente
de timbrar. Saldo, Movimientos y Auxiliar muestran el cargo único con
la nueva fecha. El pedido y los auxiliares de inventario muestran el
nuevo folio sobre el mismo surtido y la salida original, cuya fecha,
cantidades y capas siguen siendo las del movimiento de remisión.
Los cambios de piezas conservan el vínculo por ID, folio de origen
e ID de partida.

La evidencia histórica incluye `FE0061935`, antes `FA25659`, con el
mismo `DSEQ` y un cargo `FA` fechado el día de la conversión. El
controlador mexicano de German llama a `MFACT/86` directamente. Ese
procedimiento puede escribir al cerrar el diálogo de tipo de cambio.
La verificación nativa se hizo con lectura del historial y los
procedimientos exportados.

Chromium recorrió vista previa, Cancelar, Confirmar y reapertura
de la factura `FEW` con el mismo ID. Evidencia
`ev_233c15177c4f0abd155aa9543f27a670ea1fe4ab81d3bf51c23a7cd81a08d243`.
En la misma instancia de PGlite se cotejaron Facturación, Pedido,
Inventarios y Saldo. Con PostgreSQL 17 local se comprobaron carreras
en la misma remisión contra otra conversión, una captura PA y una
cancelación. También se verificaron el conflicto `409`, el reintento
y el rollback tras un fallo entre `INSERT` y `COMMIT`
(`captures/postgres-ticket-conversion/verified-run.txt`).

### Contrato de los paneles

Cada panel regresa `button`, `section`, `source`, `available`, `readOnly`,
`items` y, cuando corresponde, `summary` y `reason`. Esto permite reutilizar el
diálogo ERP compartido del frontend y distinguir claramente las operaciones que
permanecen deshabilitadas durante la migración de lectura.

Los requests reproducibles están en `http/sales/invoices.http`. La evidencia de
captura se documenta en `invoices-capture.md`; el registro crudo y las capturas de
pantalla permanecen en `captures/`, excluido de Git.

### Evidencia histórica de Cajas y Empaque

Cajas y empaque quedan fuera del alcance vigente de TUVANSA México.
En German, **Cajas** abrió Empaque en `FA25675` con el resumen, la lista
y el detalle vacíos. `EFACT#13/23` llama a `EFACTEMP/100(kTrue,DNUM)`.
Las lecturas `/121`, `/190` y `/191` consultan `FYG` con
`EMP_LTD_F_<DNUM>` y resuelven los detalles `EMP_EMP_<ID>.<n>`.
**Generar** requiere `EFACTEMP/131`, pide la distribución en
`EFACTEMPGENM/100` y toma partidas positivas. La copia histórica carece de
registros `EMP_LTD_`. El panel web consulta `FCAJAS` como contexto.

### Timbrado con Factura Digital Sandbox

Usa **Facturación → Sellar → Timbrar en sandbox** para las facturas web de
prueba a crédito en MXN con IVA de 16%. El modal muestra el proveedor y el
receptor, las claves SAT de las partidas y los usos compatibles. Al pulsar
**Timbrar en sandbox**, el ERP archiva el intento en PostgreSQL y envía los
datos del comprobante al proveedor.

En desarrollo, copia `.env.example` a `.env`. En el servidor del ERP, usa
`.env.production.example` como referencia para el archivo privado
`.env.production`.

| Variable | Valor de prueba |
|---|---|
| `FACTURA_DIGITAL_ENVIRONMENT` | `sandbox` para usar la cuenta de pruebas. `production` selecciona el validador de producción. |
| `FACTURA_DIGITAL_SANDBOX_API_KEY` | Llave vigente de la cuenta en `sandbox-app.facturadigital.com.mx`. |
| `FACTURA_DIGITAL_PRODUCTION_API_KEY` | Llave de la cuenta de producción para el validador cuando se elija ese ambiente. |
| `FACTURA_DIGITAL_SANDBOX_INVOICES` | `true` después de configurar el emisor y el CSD activo en la cuenta de pruebas. |
| `FACTURA_DIGITAL_SANDBOX_ISSUER_RFC` | RFC del CSD de la cuenta de pruebas. |
| `FACTURA_DIGITAL_SANDBOX_ISSUER_REGIME` | Clave de tres dígitos del régimen del emisor. |
| `FACTURA_DIGITAL_SANDBOX_EXPEDITION_POSTAL_CODE` | Código postal de expedición de cinco dígitos. |
| `FACTURA_DIGITAL_SANDBOX_PILOT_FOLIO` | Folio FQ de prueba autorizado cuando el ERP está en producción. |

La emisión del ERP está disponible en sandbox. Antes de timbrar comprueba el
CSD y el saldo de folios con `GET /api/v5/account/balance`. Los créditos del
Validador fiscal corresponden a una consulta independiente.

| Vista / botón | Endpoint implementado | Evidencia / tablas |
|---|---|---|
| Facturación / Sellar | `GET /:invoiceId/actions/seal` | Lectura derivada de la factura web, su receptor efectivo, claves SAT y archivo de sello. |
| Sellar / Timbrar en sandbox | `POST /:invoiceId/actions/seal/sandbox` | La solicitud queda en `tuvansa.sales_facturama_sandbox_stamps`, asociada a `tuvansa.sales_ticket_conversions`. |
| Sellar / Consultar y reintentar | `POST /:invoiceId/actions/seal/sandbox` | Consulta por fecha, serie y folio. Recupera el XML o vuelve a usar los datos, la fecha y el folio del intento original. |
| Sellar / Descargar XML | `GET /:invoiceId/actions/seal/sandbox/xml` | Lee el XML de prueba archivado, con UUID, emisor, receptor y conceptos cotejados con la solicitud. |

La ruta anterior `/actions/seal/facturama` conserva compatibilidad. El
adaptador de Factura Digital usa `X-Api-Key` y manda el JSON como campo de
formulario a `POST /api/v5/invoice/create`. La cabecera, los impuestos y los
importes del CFDI corresponden a la factura revisada.

[Crear un CFDI](https://www.facturadigital.com.mx/docs/crear-cfdi) ·
[Consultar CFDI](https://www.facturadigital.com.mx/docs/consultar) ·
[Llave y ambientes](https://www.facturadigital.com.mx/docs/autenticacion)

### Prueba de Facturama Multiemisor v4

El adaptador de ensayo está en `facturama-sandbox.ts` y apunta a
`https://apisandbox.facturama.mx`. Usa autenticación HTTP Basic desde el
backend. Multiemisor permite configurar el RFC de demostración
`EKU9003173C9` por API. Los documentos de esta modalidad se consultan por
API. [Autenticación](https://facturama.mx/docs/es/guias/autenticacion) ·
[CSD de demostración](https://facturama.mx/docs/es/catalogos/csds-pruebas)

En el `.env` local del backend, configura estas variables con las credenciales
del sandbox y la contraseña pública del CSD de prueba indicada en la guía.

```dotenv
FACTURAMA_SANDBOX_USER=
FACTURAMA_SANDBOX_PASSWORD=
FACTURAMA_SANDBOX_CSD_PASSWORD=
```

Ejecuta el recorrido con los archivos `.cer` y `.key` de prueba de
`EKU9003173C9` y usa el mismo nombre de prueba en cada comando.

```powershell
pnpm facturama:sandbox check
pnpm facturama:sandbox csd captures/facturama-sandbox/EKU9003173C9.cer captures/facturama-sandbox/EKU9003173C9.key
pnpm facturama:sandbox prepare primera-factura
pnpm facturama:sandbox issue primera-factura
pnpm facturama:sandbox issue primera-factura
pnpm facturama:sandbox status primera-factura
pnpm facturama:sandbox cancel primera-factura
pnpm facturama:sandbox status primera-factura
```

| Operación | Contrato externo | Comprobación |
| --- | --- | --- |
| `prepare` | Local | Persiste el JSON de un ingreso de demostración por $116 MXN con fecha y folio fijos. |
| `issue` | `GET /cfdi?type=issuedLite&folio=…` y `POST /api-lite/4/cfdis` | Consulta el folio antes de emitir. Si se pierde la respuesta, consulta otra vez y recupera el XML disponible. Otro intento conserva la solicitud original. |
| `status` | `GET /cfdi?type=issuedLite&folio=…`, `GET /api-lite/4/cfdis/xml/{id}` | Verifica el UUID y la identidad del CFDI con el XML. La descarga acepta el JSON con Base64 observado en sandbox y la respuesta binaria de la referencia. |
| `cancel` | `DELETE /api-lite/cfdis/{id}?motive=02` | Distingue vigente, pendiente y cancelado. Guarda el acuse XML e indica si incluye el UUID solicitado. Para una baja concluida puede descargar el PDF del acuse. |

El JSON, el XML y el acuse se guardan en `captures/facturama-sandbox/`.
Cada intento informa el ID de Facturama y el UUID cuando el comprobante está
disponible. La emisión también informa el RFC del certificador leído del
timbre de prueba. Ante un resultado incierto, consulta `status` con el mismo
nombre de prueba. [Reintentos](https://facturama.mx/docs/es/cfdi40/idempotencia)
· [Emisión Multiemisor](https://facturama.mx/docs/es/api-lite/crear-cfdi) ·
[Cancelación Multiemisor](https://facturama.mx/docs/es/api-lite/cancelar-cfdi)

En el ensayo autenticado del 2 de diciembre de 2026, Facturama aceptó el CSD
de demostración y emitió un CFDI de ingreso por $116 MXN. La búsqueda por folio
devolvió un solo resultado y recuperó el XML byte por byte con el UUID
`52698d9e-9d80-4b85-8bde-c097befae8b2`. La cancelación con motivo `02` y la
consulta posterior confirmaron el estado `canceled` para ese UUID. El XML del
acuse que devolvió el sandbox contenía un UUID de ejemplo de 2021.
El conector lo identifica como discrepante. Para la aceptación fiscal en
producción se requiere un acuse correspondiente al UUID solicitado.

### Sellar una factura web en Facturama Sandbox

En QA, activa `FACTURAMA_SANDBOX_INVOICES=true` con
`ERP_HISTORY_SOURCE=postgres` y las credenciales de Facturama Sandbox.
En el ERP de producción, activa el circuito PQ → RQ → FQ y configura
`FACTURAMA_SANDBOX_PRODUCTION_FOLIO` con un único folio FQ. La vista previa,
el envío y la descarga de prueba en producción requieren una sesión de
administrador. Para cerrar el piloto, deshabilita el envío y vacía el folio
designado. Los XML archivados siguen disponibles en el circuito de ensayo.

**Sellar** valida un ingreso a crédito en pesos con IVA del 16 %. El emisor
usa el certificado de demostración EKU9003173C9 y el código postal 42501.
La vista previa usa los datos fiscales actuales del cliente vinculado y
la descripción, el código interno y los importes guardados en la factura.
El operador elige el **Uso de CFDI** de la factura. Los campos del receptor
y las claves SAT se comprueban con los catálogos del Anexo 20.
El resultado se muestra como **Validación del ERP** y el comprobante como
**Sin validez fiscal**. El RFC, el nombre y el domicilio se pueden cotejar
en el portal del SAT. [Validador del SAT](https://wwwmat.sat.gob.mx/aplicacion/79615/valida-en-linea-rfc%C2%B4s-uno-a-uno-o-de-manera-masiva-hasta-5-mil-registros)

El catálogo incluido se extrae de `catCFDI_V_4_20261120.xls` y conserva
las vigencias de `c_CodigoPostal` (ambas hojas), `c_ClaveProdServ`,
`c_ClaveUnidad`, `c_UsoCFDI` y `c_RegimenFiscal`. El JSON registra la URL
y el SHA-256 del libro. Los códigos postales y de producto consecutivos con
la misma vigencia se guardan como rangos inclusivos. Al actualizar el
catálogo, vuelve a extraer las mismas hojas de la revisión oficial vigente.

| Control | Endpoint relativo a `/api/sales/invoices` | Datos |
| --- | --- | --- |
| Sellar | `GET /:invoiceId/actions/seal` | Lectura derivada. Incluye revisión, cliente, usos compatibles y partidas. Lee RFC, nombre, CP y régimen de `FCLI`, correcciones de `tuvansa.client_catalog` y claves de `FINV.ICODSAT` y `FUNIDAD.UCODSAT`. |
| Timbrar en sandbox o Consultar y reintentar | `POST /:invoiceId/actions/seal/sandbox` | El primer envío requiere `expectedVersion` y `cfdiUse`. La consulta de un envío incierto acepta `{}` y reutiliza la solicitud persistida. El API valida el XML devuelto contra el receptor, las partidas y los importes antes de archivarlo. |
| Descargar XML | `GET /:invoiceId/actions/seal/sandbox/xml` | Entrega los bytes guardados en `tuvansa.sales_facturama_sandbox_stamps`. |
| Facturación / Imprimir | `GET /:invoiceId/actions/print` | La FEW timbrada en sandbox devuelve el estado, el importe con letra y `printCompany` con nombre y dirección de los datos efectivos de México (`FCIA` y `tuvansa.company_settings`). La web compone el PDF con el XML guardado y el formato `QCFDG88_33`. |

La tabla relaciona cada solicitud con `sales_ticket_conversions` mediante el
ID de la FEW. Un envío en curso reserva temporalmente la fila. Una respuesta
incierta conserva el folio, la fecha y las partidas y permite consultar y
reintentar. Un rechazo de Facturama queda visible con ese estado. El timbre
de prueba tiene su propio registro y el estado fiscal del ERP sigue pendiente.
La cancelación fiscal y el complemento de pagos 2.0 son operaciones separadas.
[Complemento de pago](https://facturama.mx/docs/es/complementos/complemento-pago)

El procedimiento `MFACT/21` selecciona `TIREPNAME`. Los PDF de Omnis
`FE0051471` y `FE0053541` muestran logotipo, metadatos y QR en la cabecera,
seguidos de Emisor, Receptor, Concepto, Totales y Sellos. La impresión de
prueba usa los datos fiscales, el QR y los sellos del CFDI archivado e
identifica el sandbox en cada página. El pie bancario y las condiciones
comerciales requieren configuración vigente.

El 2 de diciembre de 2026 se probó **Sellar** desde Chromium con una copia
aislada de PostgreSQL y el cliente de demostración. Para `FEW00000004`
por $1,160 MXN se interrumpió la respuesta después de que Facturama registró
el timbre. **Consultar y reintentar** recuperó el UUID
`279d27a6-f94e-4834-bf9f-0056ee61073e`. La consulta del folio en Facturama
devolvió un solo resultado. El XML descargado coincide por SHA-256 con el de
PostgreSQL. Al reabrir la FEW se mostró el mismo timbre. Para
`FEW00000005` se preparó una clave de producto de prueba inválida y Facturama
devolvió un rechazo. La ficha registró el rechazo y dejó el UUID vacío.
El XML requiere una sesión web.
