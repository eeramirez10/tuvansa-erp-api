# Comportamientos

**Datos generales → Comportamientos → Todos** abre la consulta de México. El
menú también ofrece Clientes, Inventarios, Pedidos, Facturacion, POS, Proveedores,
O.C., Recepciones, Produccion, Contabilidad y Generales.

| Control | Permisos | Consulta | Origen |
| --- | --- | --- | --- |
| Todos | `INICIO13` y `MCIA5` | `GET /api/general-data/behaviors` | Lectura derivada de `FCIA.CIACOMPORTA` |
| Filtro por módulo | Los mismos | `GET /api/general-data/behaviors?module=FACT` | Opciones seleccionadas por su categoría acreditada en `ECIA#5B` |
| Guardar | Administrador con los mismos permisos | `PATCH /api/general-data/behaviors/:position` | Escritura derivada en PostgreSQL para la web de México |

La sesión devuelve `capabilities.behaviors`. La ruta comprueba el permiso
efectivo del grupo, incluidos sus permisos heredados, excepciones y requisitos
de supervisor según las reglas de acceso web. La lectura selecciona
`CIASEQ=1` y `CIAALIAS='TUVANSA'` con parámetros.

`data.items` ordena las opciones por posición y devuelve `position`, `label`,
`modules` y `enabled`. La posición inicia en 1. Los caracteres `1` y `0`
se muestran como **Activo** e **Inactivo**. La posición ausente o un valor
distinto se devuelve como `null` y se muestra como **Sin dato**.
Las opciones sin categoría acreditada tienen `modules: []` y aparecen en
**Todos**. `data.pendingModules` indica qué filtros todavía tienen opciones
etiquetadas en OMNIS que la consulta web no incorpora. La respuesta actual
devuelve `[]`.

## Edición del catálogo web

La [matriz por posición](behavior-parity.md) registra la evidencia nativa, los casos de comparación y el estado de paridad de las 121 opciones.

Las 121 posiciones se pueden guardar con `revision` y `override`.
**Activar en la web** envía `true`, **Desactivar en la web** envía `false`
y **Usar valor de OMNIS** envía `null`. Cada fila devuelve `setting`
con su revisión, el valor nativo y el permiso efectivo de edición. PostgreSQL
audita los cambios en `tuvansa.behavior_catalog_audit`. El PATCH acepta
`requestKey` UUID. Repetir la misma solicitud con el mismo actor y posición
devuelve la revisión original. Reusar la clave con otro contenido devuelve
`409 BEHAVIOR_REQUEST_REUSED`. Las posiciones
5, 68 y 109 conservan su auditoría y consumidores anteriores.

En PostgreSQL aislado se verificó el reintento en 5, 68, 71 y 109. En
Chrome se perdió la primera respuesta de guardado de 71 y **Reintentar**
recuperó el recibo sin crear otra revisión.

La consulta efectiva de Empresa entrega los valores de la web a los flujos
migrados que leen esas posiciones, como el comportamiento 71 al consultar
las reglas de edición de una orden de compra. La columna **Estado** muestra
**Aplicación en la web pendiente** cuando aún falta conectar su operación.
La lectura y las operaciones nativas conservan el valor de `FCIA.CIACOMPORTA`.

En Chrome se activó el comportamiento 71 con una sesión de administrador,
se verificó su estado al volver a cargar el filtro **O.C.** y se restableció
el valor heredado. La consulta de reglas de edición de Órdenes de compra
devolvió `priceLocked: true` con el ajuste activo y partió de
`priceLocked: false` en esa copia.

## Configuración web del comportamiento 5

Un administrador con `INICIO13` y `MCIA5` puede activar, desactivar o elegir **Usar valor de OMNIS** para **No aceptar descuento por línea en facturas ni pedidos**. El control está disponible en **Todos**, **Pedidos** y **Facturacion**. La respuesta de consulta incluye `pilot` cuando se muestra la posición 5, con `revision`, `override`, `nativeEnabled` y `canEdit`. `override: null` vuelve a leer la posición 5 de `FCIA.CIACOMPORTA`.

| Vista | Control | Endpoint | Procedencia y tablas |
| --- | --- | --- | --- |
| Comportamientos | Guardar | `PATCH /api/general-data/behaviors/5` | Derivada. Nueva revisión en `tuvansa.sales_discount_behavior_audit`, con valor, actor y fecha |

Envía `revision` y `override`. Una revisión desactualizada devuelve `409 BEHAVIOR_REVISION_CONFLICT`. Los usuarios con permiso de consulta pueden ver el estado web y el valor de OMNIS. La configuración se aplica a cotizaciones y pedidos de México en el piloto web. Los descuentos registrados se conservan en las partidas que permanecen iguales. Las nuevas partidas y las modificadas admiten descuento cero mientras la regla está activa.

## Configuración web del comportamiento 109

En **Comportamientos → Recepciones** o **O.C.**, un administrador con `INICIO13` y `MCIA5` puede configurar **No dar de baja órdenes de compra después de recibir** para la web de México. Está disponible también en **Todos**. La consulta devuelve `purchaseOrderRetention` al mostrar la posición 109, con `revision`, `override`, `nativeEnabled` y `canEdit`.

| Vista | Control | Endpoint | Procedencia y tablas |
| --- | --- | --- | --- |
| Comportamientos | Guardar | `PATCH /api/general-data/behaviors/109` | Derivada. Nueva revisión en `tuvansa.purchase_order_retention_behavior_audit`, con valor, actor y fecha |

**Guardar** envía `revision` y `override`. El valor `null` hereda `FCIA.CIACOMPORTA[109]`. Una revisión desactualizada devuelve `409 BEHAVIOR_REVISION_CONFLICT`.

La rutina `MRECEP/35` consulta primero el comportamiento 69. Recepciones conserva la orden si el 69 está activo o el 109 efectivo está activo. Solo ofrece la baja al completar el surtido con ambas reglas inactivas y solicita confirmación. Si falta un valor necesario para decidir, conserva la orden.

## Comportamiento 68 en Recepciones web

| Vista | Etiqueta visible | Marcador | Procedencia | Endpoint | Tablas | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| Comportamientos → O.C. y Todos | Recibir ordenes de compra solo confirmadas | `MCOMPORTA/21`, opción 68 | Derivada | `GET /api/general-data/behaviors`, `PATCH /api/general-data/behaviors/68` | `FCIA.CIACOMPORTA`, `tuvansa.receive_confirmed_purchase_order_behavior_audit` | Ajuste web de México |

La consulta devuelve `receiveConfirmedPurchaseOrder` en **O.C.** y **Todos**. El valor inicial tiene revisión 0 y hereda la posición 68 de OMNIS. Un administrador con acceso a Comportamientos puede activar, desactivar o restablecer la herencia. El PATCH recibe `revision` y `override` (verdadero, falso o nulo). Cada cambio registra la revisión, el valor, el usuario y la fecha en PostgreSQL.

## Evidencia de OMNIS

El export de `MCOMPORTA/21` confirma el acceso `MCIA5`, los filtros y la
llamada a `ECIA#5B/100`. En la copia de German - pruebas con SHA-256
`390cec2c524214c134a2d3472b004a50ad900d07d794f47099b19784adb10279`, los
operandos literales de las llamadas a `ECIA#5B/104` permitieron cotejar las
69 opciones iniciales. Entre ellas están Facturar pedidos
sólo con inventarios (posición 2, offset decimal 3964586), Facturar pedidos
únicamente asignados (10, 3964235) y Sugerencia de productos en POS (121,
3965296). El procedimiento de entrada y los consumidores de MySQL corroboran
la lectura posicional de `CIACOMPORTA`.

### Opciones incorporadas

Los offsets decimales indican el inicio del operando `104` en German - pruebas.
Para los registros repartidos entre fragmentos de la biblioteca se cotejaron
juntos el texto, la categoría cuando existe y la posición. Los procesos de la
última columna se identificaron en los exports de procedimientos de OMNIS
conservados en `captures/ui/omnis7-developer-check/`.

| Posición | Etiqueta | Filtro web | Offset | Procesos que leen la posición |
| --- | --- | --- | --- | --- |
| 12 | Bloquear facturación si excede límite de crédito. | Facturacion (`FACT`) | 3964387 | `MFACT/90` llama a `MFACT/137` para verificar crédito al facturar directamente o desde pedido. |
| 24 | Preguntar número pedimento en recepción de mercancía (capas de pedimentos). | Recepciones (`REC`) | 4298673 | `MRECEP/31, /38, /65, /104` consulta o captura pedimentos y lotes de importación. `MCPAR03/21` actualiza capas. `MFACT/121` selecciona lotes al facturar. |
| 30 | Ventas anuales del archivo mensual. | Todos | 2301038 | `EINV2#2/121` y `EINV2#20/121` obtienen las ventas anuales del producto de `FAXINV` en lugar de `FVANU2` cuando la opción está activa. |
| 37 | Multialmacenes. | Generales (`CIA`) | 3989484 | `MINV/2`, `MCPAR03/21` y `EINVFINDEDWC/240` usan almacenes en movimientos y consultas de existencias. `EOC#1` los usa en captura de O.C. `MFACT/62, /87, /176, /272`, `MRECEP/26` y `ERECEPC#13/197` los usan en facturación, recepciones y cancelaciones. |
| 45 | Costos promedio. | Inventarios y Contabilidad (`INV-CONT`) | 3328172 | `MCPAR03/21, /33` y `EINV#17/411` intervienen en el cálculo o la valuación de inventarios. `MFACT/30, /37, /40` usa el costo en facturación, incluida la comprobación del precio mínimo. |
| 50 | Sumar advalorem al costo de ventas (POR VOLUMEN). | Todos | 3328461 | `MRECEP/32` y `ERECEPC#13/33, /103` usan el prorrateo por volumen en pedimentos y gastos de importación. `MBASE/41` lo usa al consultar esa información. |
| 71 | No preguntar precios ni descuentos en ordenes de compra. | O.C. (`OCOM`) | 880096 | `EOC#1/0` y `EOC#3/0` desactivan precio y descuento de partida en el alta y el cambio de la O.C. |
| 74 | Etiquetas de producto en impresora de etiquetas | Inventarios (`INV`) | 2604763 | `EOC#2/12` y `ERECEPC#13/26` llaman al procedimiento de impresión `ECPAETIEAN/151`. |
| 75 | Costo estándar | Generales y Contabilidad (`CIA-CONT`) | 2368115 | `MCPAR03/21, /33`, `EINV#17/411`, `MFACT/30`, `MRECEP/127, /138` y `MPASIVOS/211` usan el costo estándar `ILISTA7` en capas, traspasos, facturación, contabilización de recepciones y pasivos. |
| 76 | Restringir los tipos de movimiento por módulo | Generales (`CIA`) | 5072330 | `EOC#1/412`, `MFACT/96`, `MRECEP/200, /201`, `EINV#17/417`, `EINV#3/411` y `MPASIVOS/36` comprueban `TIMODULO` al seleccionar el tipo de movimiento. |
| 78 | Una poliza por cada recepción | Contabilidad y Recepciones (`CONT-REC`) | 3489948 | `MRECEP/126, /129, /136` condicionan la generación de pólizas de recepción, nota de crédito y cancelación. |
| 79 | Generar familia automatica al clasificar el producto | Inventarios (`INV`) | 8193079 | `EINV#25C/17` reconstruye `IFAM` a partir de `IFAM1` a `IFAM9` al clasificar un producto. |
| 84 | No validar cuentas de contabilidad en cxc, cxp e inventarios | Contabilidad (`CONT`) | 10413042 | `MCLI/27`, `MPRV/27` y `MINV/104` comprueban si la cuenta contable es obligatoria para clientes, proveedores y productos. |

El procedimiento `104 (Add Line)` recibe el texto y un grupo opcional.
`106 (FILTRA)` usa ese grupo para la búsqueda de la lista. La posición 30
contiene `'CIA'` dentro del mismo operando que el texto. La posición 50
también carece de un operando de categoría. Para la posición 45,
German - pruebas contiene el texto y la categoría en el mismo operando.
`PROSCAI - 21.LBR`, SHA-256
`9f04acb78abe1cb9288d6343471c4cf99cb4c1910044d60cf8d7a466df0363b0`,
corrobora `INV-CONT` como categoría literal separada en el offset decimal
10587880.

### Facturación, Pedidos y Recepciones

Las diez correspondencias se cotejaron en la misma copia de German - pruebas.
Los procedimientos se identificaron en los exports de `MFACT`, `MRECEP` y
`MPASIVOS` del 23 de noviembre de 2026 y en las referencias compiladas de la
biblioteca.

| Posición | Etiqueta | Filtro web | Offset decimal | Procesos que leen la posición |
| --- | --- | --- | --- | --- |
| 19 | Multidescuentos (descuentos diferentes por grupo de clientes). | Facturacion (`FACT`) | 4299249 | `MFACT/46` toma el descuento de `CLIGRUPO` e `IDESCGRUPO` al calcular el precio de una partida cuyo descuento es cero. |
| 27 | Facturar una unidad de cada renglón de pedidos. | Pedidos (`PED`) | 2892161 | `MFACT/64`, `MFACT/202` y `MFACT/269` fijan la cantidad en una unidad al preparar partidas de pedido o remisión para facturar. |
| 29 | Imrimir facturas sin preguntar. | Facturacion (`FACT`) | 3888234 | `MFACT/22` activa la impresión sin mostrar la pregunta de confirmación. |
| 52 | Aumentar número de factura cuando varias páginas | Facturacion (`FACT`) | 4692789 | `MFACT/21`, `MFACT/109`, `MFACT/140`, `MFACT/210` y `MFACT/211` gestionan la impresión, numeración, orden y cancelación de documentos de varias páginas. La rama de ordenación de `MFACT/210` exige un documento sin CFD. |
| 53 | Número de series en facturas | Facturacion (`FACT`) | 4968954 | `MFACT/32`, `MFACT/44` y `MFACT/45` consultan o actualizan `FCAJAS` por número de serie al facturar o devolver. `MRECEP/32` tiene una rama para ADVANCE y `MRECEP/42` usa la serie en una nota de crédito. |
| 59 | Preguntar tipos de cambio en pasivos | Recepciones (`REC`) | 5484499 | `MPASIVOS/2` abre la ventana de tipo de cambio `ECIA#23A` antes de dar de alta el pasivo. |
| 61 | Escala de precios por volumen | Facturacion (`FACT`) | 3611385 | `MFACT/101` selecciona la lista de precios de la partida según los umbrales de cantidad `IVARIOS*`. |
| 62 | No aceptar pedidos de clientes dados de baja | Pedidos (`PED`) | 6437414 | La rutina `IVA clibaja y fotorama` avisa que el cliente está dado de baja y comprueba la opción para mantener el foco en el campo actual. Referencia compilada `0x436eb8`. |
| 65 | No permitir cambio de precios en recepciones | Recepciones (`REC`) | 6785956 | `ERECEPC#1/0` y `ERECEPC#2/0` desactivan los controles de precio y descuento de partida. `EINVCYTINV` aplica el bloqueo con `ERECEPC#1` abierta. Referencias compiladas `0x14a0f9`, `0x14bc90` y `0x5ddc46`. |
| 72 | Autorizar pedidos en automatico. | Pedidos (`PED`) | 5444389 | La rutina `autoriza 1 pedido` comprueba la opción antes de la autorización automática. Una rama registra `O.K.` en `FPENC`. Referencia compilada `0x6d04e5`. |

La etiqueta de la posición 29 conserva la grafía literal de OMNIS.

### POS, Producción y Generales

Las trece correspondencias se cotejaron en la misma copia de German - pruebas.
Los offsets decimales identifican las llamadas a `ECIA#5B/104`. Las referencias
hexadecimales identifican usos en el código compilado de esa biblioteca. Los
exports de `EMAIL#1`, `MINV` y `MFACT` corroboran los procesos indicados.

| Posición | Etiqueta | Filtro web | Offset decimal | Procesos que leen la posición |
| --- | --- | --- | --- | --- |
| 40 | Rebajar materias primas de producción manualmente. | Produccion (`PDC`) | 3875267 | La referencia `0x2deb3d` termina la rama de rebaja automática cuando la opción está activa. Otras ramas ajustan la cantidad a cero bajo condiciones adicionales. |
| 44 | No fabricar si falta algún componente. | Produccion (`PDC`) | 3871702 | La referencia `0x268b6b` comprueba la disponibilidad para fabricar. En `0x4e805a` se llama al procedimiento local 415 y se avisa si falta materia prima para la orden. |
| 60 | Rebaja m.p. al final de la o.p. | Produccion (`PDC`) | 1648162 | `SALIDA PROD PART 2` llama al procedimiento local 460 con la opción activa. Referencia `0x825570`. |
| 64 | Permitir que los usuarios cambien sus claves de acceso (sólo aplica con el comportamiento 39) | Generales (`CIA`) | 6540645 | `EMAIL#3N` usa la opción para mostrar el control de cambio de clave (`0x5d153f`). `EMAIL#1/42` la consulta cuando el reinicio de clave guarda y muestra su vigencia. |
| 70 | Impresión de POS a portapapeles (Terminal Server) | POS (`POS`) | 880006 | `Set Diario Destination` y `MFACT/311` preparan la salida al portapapeles o a la impresora. Queda pendiente acreditar que consulten la posición 70. |
| 77 | Diario de ventas en tiket | POS (`POS`) | 5736534 | `IMPRIME DIARIO` usa el formato `RPOSCORTETKT` y llama a `MSQLREP/100`. Referencia `0x1aad248`. |
| 80 | Aceptar puntos de cliente como forma de pago 7 | POS (`POS`) | 8337674 | La captura del pago en POS valida el saldo de puntos del cliente antes de aplicarlo. Referencias `0x166b310` y `0x1694aca`, esta última en la validación de `EPOS#15`. |
| 85 | Usar componentes del padre sin duplicar (PRODRAM) | Produccion (`PDC`) | 10889214 | `Salida MP de OP` deriva al procedimiento local 444 (`0x4e6141`). `MINV/70` omite insertar un duplicado del componente en `FENS` con la opción activa. |
| 88 | Cajero no puede aceptar devoluciones sin autorizacion | POS (`POS`) | 10588053 | `DO WINDOW` consulta el procedimiento de autorización antes de continuar con la devolución. Referencia `0x1643f45`. |
| 89 | Factura del dia folio por tienda | POS (`POS`) | 2544819 | `MFACT/324`, `MFACT/325` y `MFACT/361` usan la tienda para determinar la serie y el folio del CFD de POS en `FNUMEROS`. |
| 90 | Etiquetas de tikets en impresora de etiquetas | Produccion (`PDC`) | 10734146 | `&Tikets imprimir` llama al procedimiento local 28 para la impresión con esta opción. Referencia `0x95d8c`. |
| 104 | Vendedor obligatorio | POS (`POS`) | 12101591 | `OK TIKET` pide un agente y devuelve el foco a su campo al validar el ticket. Referencia `0x17aa886`. |
| 112 | Corte de caja por tda y no por cajero | POS (`POS`) | 12102122 | El corte de caja filtra `FAX` por fecha (`AFECHA`) y por tienda (`ATDA`) con la opción activa o por cajero (`AUSEQ`) con la opción inactiva. Referencias `0x613b99` y `0x548083`. |

### Opciones de Todos

`ECIA#5B/104` omite el grupo de estas opciones o lo pasa como cadena vacía,
como en las posiciones 116 y 117. Las 16 aparecen en **Todos**. La columna de
procesos se apoya en los exports y en el código compilado de German - pruebas.
La revisión de referencias indirectas se detalla después de la tabla.

| Posición | Etiqueta | Offset decimal | Procesos que leen la posición |
| --- | --- | --- | --- |
| 7 | Auxiliares de clientes y documentos. Usar una hoja por cliente. (no se usa) | 3963989 | `MRCLI/7` y `MRCLI/17` cambian los parámetros de orden o agrupación de los reportes auxiliares al llamar a `MSQLREP/91`. Referencias compiladas `0x7d720` y `0x562cdb`. |
| 13 | Inventario con descripción extendida.  (no se usa) | 4298830 | `EINV#1/54` abre la descripción extendida. Queda pendiente acreditar una lectura de la posición 13. |
| 14 | Imprimir líneas de pedidos sólo con backorder (reservado). | 4298905 | Se localizó la rutina `backorder pedidos`. Queda pendiente acreditar una lectura de la posición 14. |
| 15 | Preguntar si se multiplican listas por dólares al facturar.(no se usa) | 4298988 | Sin lectura acreditada en el material revisado. |
| 16 | Factura color y talla. | 4299083 | `MFACT` consulta la posición al aplicar el límite de renglones `TILARGO` en facturas y remisiones. Ver el export de `MFACT` del 23 de noviembre de 2026, línea 1579 y ramas equivalentes. |
| 17 | Más de tres precios de venta (10). | 4299130 | Sin lectura acreditada en el material revisado. |
| 23 | Facturar en puerto AppleTalk. (NO SE USA) | 4298607 | Sin lectura acreditada en el material revisado. |
| 25 | Calcular un IVA por producto.(NO SE USA) | 2892016 | `INICIO/4` muestra el aviso de Polyline y sale antes de abrir el menú de Facturación cuando la posición está activa. Export del 27 de noviembre de 2026, línea 143. |
| 26 | Rellenar número de documentos con ceros (P24 -> P00024) | 2892081 | `MRECEP/43` rellena `DNUM` a seis caracteres al preparar una nota de crédito de proveedor. |
| 66 | Deshabilitar interrupciones a procesos (Control-Pausa) - NO SE USA | 7032568 | Referencia histórica en `STARTUP/0`. El bloque revisado obtiene `LIB_CANCEL_LOOPS` mediante `MCPAV01/61`. |
| 81 | Etiquetas de piezas en impresora de etiquetas | 9026306 | El botón **Imprimir** de `EOC#18` llama a `ECPAETIPZA/100` para imprimir etiquetas de piezas. |
| 82 | Talones en impresora de etiquetas | 9564270 | El menú **Talones** usa la posición para llamar a `ECPAETITAL/100`. Referencia compilada `0x37d8ad`. |
| 116 | WMS=Onest | 12102596 | `INICIO/19` muestra el nombre **WMS** según la posición. El procedimiento de esa entrada instala `MWMS`. |
| 117 | Pinturas | 12102635 | `EOC#1/422` usa la regla de promoción ligada a `ICOMPOS` e `ILISTA12`. `MRECEP/11` abre `WXML2` al importar recepciones de tienda. |
| 119 | Lotes en piezas | 7584021 | `EINV#1/69` abre `EINV#28L` para consultar lotes en piezas. `MFACT/44` consulta `FCAJAS` y llama a `MBASE/171` para generar piezas en devoluciones. |
| 120 | Multi CFD | 3965261 | `INICIO` instala `MMULTICIAS` en varios módulos y `MCATALOGOS/13` habilita la entrada **Cias.**. `MFACT/96` compara `TIMULTICIA` con `LVMULTICFD` al validar el tipo de movimiento. |

### Referencias indirectas

El 30 de noviembre de 2026 se cotejaron 133 exports de procedimientos en
`captures/ui/omnis7-developer-check/` del repositorio principal, 36 con
menciones a `CIACOMPORTA`, y diez
bibliotecas de `C:/PROSCAI`. La búsqueda cubrió German - pruebas, German,
PROSCAI - 21, PROSCAI, PROSCAI - copia-ACTUAL, PROSCAI-21072022,
PROSCAI-220622, PROSCAI_CAMBIO_01062022, PROSCAI_CAMBIO_28082022 y PROSCAI_IGUAL.
La biblioteca activa German - pruebas estaba bloqueada y se usó la copia
identificada por el SHA-256 indicado arriba. REA registró la identidad de los
artefactos opacos de German - pruebas
y PROSCAI - 21 bajo
`ev_3a56cb5503600105ebd0ace22675bdb816459badc0fb3089a785ffc0c4a563b3` y
`ev_cc0c462fa9fc82b071a6159b80c7ad34c19fb6d0ee17782ffab1e7a6ad4f5e94`,
respectivamente.

- **13.** `EINV#1/54` abre `EINV2#3` tras comprobar el clic y el alias
  (`20261120-EINV1-CLASIFICAR-ORIGEN.txt`, líneas 328–341). En PROSCAI - 21,
  el comentario de `0x1e52817` menciona el comportamiento 13. La condición
  compilada en `0x1e5279b` lee la posición 153.
- **14.** La rutina `backorder pedidos` (`0x1e5cac8` en German - pruebas)
  consulta `MSQL/281` con `PLCANT>PLSURT` y `PESPEDIDO=1`. El vínculo
  entre la rutina y la posición 14 queda pendiente.
- **15, 17 y 23.** La búsqueda de consumidores quedó sin coincidencias
  acreditadas. Dos operandos fragmentados que empezaban con `15` en las copias
  PROSCAI_CAMBIO se cotejaron con su continuación y corresponden a `159`.
- **66.** En German - pruebas, `STARTUP/0` llama a `MCPAV01/61` con
  `LIB_CANCEL_LOOPS` en `0x9e4c0`. El comentario en `0x9e4f4` registra
  «Antes se usaba CIACOMPORTA:66.» y aparece en las diez bibliotecas legibles.
- **70.** `Set Diario Destination` (`0x1a45230` en German - pruebas)
  consulta `POS_IMP_DIA_SIP` en `MCPAV01/61` (`0x1a45303`).
  `MFACT/311` usa `TIPRINTERNAME` para elegir `SENDCLIP`, `SCREEN` o
  `SIP_` (`20261123-MFACT-SALES-PROCEDURES.txt`, líneas 10285–10325).
  El vínculo con la posición 70 queda pendiente.

Se buscaron expresiones de subcadena, operandos compilados con posición y
longitud literales, continuaciones entre páginas, alias, copias del campo
completo y términos de las opciones. `INICIO/67` copia el campo completo a
`BITDATA` para auditoría (`20261127-INICIO-PROCEDURES.txt`, líneas 2076–2104).
La revisión estática dejó pendientes los accesos mediante índices dinámicos
y extensiones cargadas en ejecución. Las etiquetas y los filtros siguen el
catálogo de `ECIA#5B/104`.

### Cobertura de los filtros

Los filtros muestran las categorías de la ficha. Una opción puede intervenir
en procesos de otros módulos. El identificador contable `CONT` se presenta con
el filtro `CON` del menú. **Todos** muestra las 121 posiciones del catálogo
cotejado en la biblioteca. La cobertura de los once filtros se refiere a las
opciones con categoría acreditada. El SQL de la API es derivado de la lectura de
`FCIA.CIACOMPORTA`. Los consumidores descritos proceden de evidencia estática
de OMNIS.

### Validación local

El 30 de noviembre de 2026, la API completa escuchó en `127.0.0.1:3317`,
Vite en `127.0.0.1:5187` y PostgreSQL 17.12 temporal en
`127.0.0.1:55437`. Chrome 157 inició sesión con una cuenta web de QA,
seleccionó **MEXICO** y verificó las etiquetas, categorías y estados de las
filas de **Todos** y de los once filtros. Se abrieron desde el menú y por
URL directa. En **Todos** se cotejaron las posiciones 1 a 121 en orden y se
desplazó la tabla hasta **Sugerencia de productos en POS**. MySQL de México
reportó 34 posiciones activas y 87 inactivas. La prueba HTTP con datos
controlados cubre también **Sin dato**.

| Vista | Todos | CLI | INV | PED | FACT | POS | PRV | OCOM | REC | PDC | CON | CIA |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Filas | 121 | 1 | 12 | 14 | 22 | 22 | 2 | 6 | 12 | 10 | 8 | 11 |

| Caso | Resultado |
| --- | --- |
| Consulta sin sesión | HTTP 401, `WEB_SESSION_REQUIRED` |
| Filtro inválido con sesión | HTTP 400, `VALIDATION_ERROR`. La ruta web muestra el aviso de filtro inválido. |
| `POST`, `PUT`, `PATCH` y `DELETE` en la consulta | HTTP 503, `MODULE_WRITES_NOT_MIGRATED` |
| Misma sesión tras retirar `MCIA5` | Se conservó `INICIO13`. La API devolvió HTTP 403, `GENERAL_DATA_FORBIDDEN`. Al reabrir desde el menú, la ventana mostró la denegación y ocultó las filas de la consulta anterior. El acceso directo mostró la denegación y el menú dejó deshabilitada la opción. |

El backend pasó `pnpm lint`, `pnpm build` y `pnpm test --maxWorkers=4`
con 465 pruebas en 74 archivos. El frontend pasó `pnpm lint`,
`pnpm typecheck` y `pnpm build`. Al terminar se eliminaron la cuenta y
las sesiones de QA, se cerraron los tres puertos locales y se retiró el
clúster temporal.

#### Repetición

1. Inicializa un clúster de PostgreSQL 17 en un directorio temporal con
   `initdb` y autenticación `scram-sha-256`. Arráncalo con `pg_ctl` en
   `127.0.0.1:55437`. Configura `NEON_DATABASE_URL` con la conexión a ese
   clúster. Usa las variables `LEGACY_DB_*` de consulta de México.
2. Compila el backend con `pnpm build`. En la base temporal aplica
   `migratePostgres(client, webAccessMigrations)` de
   `dist/shared/infrastructure/datasources/postgres-schema.js`. Inserta una
   cuenta activa en `tuvansa.web_users` con `id`, `identification`, `name`,
   `group_id=41` y el `password_hash` generado mediante `hashPassword` de
   `dist/modules/general-data/users/infrastructure/web-credentials.js`.
   Crea el grupo 41 en `tuvansa.web_permission_groups` y registra dos
   excepciones con `allowed=true` para `INICIO13` y `MCIA5` en
   `tuvansa.web_permission_overrides`.
3. Ejecuta `pnpm start` con `NODE_ENV=development`, `HOST=127.0.0.1`,
   `PORT=3317` y `WEB_SESSION_ORIGIN=http://127.0.0.1:5187`. En el
   frontend configura `ERP_API_PROXY_TARGET=http://127.0.0.1:3317`, deja
   `VITE_API_BASE_URL` vacío y ejecuta
   `pnpm dev --host 127.0.0.1 --port 5187 --strictPort`.
4. Abre `http://127.0.0.1:5187/ingresar` en Chrome, inicia sesión con la
   cuenta de QA y elige **MEXICO**. Entra por **Proscai → Datos Generales**
   y abre **Datos generales → Comportamientos**. Repite por
   `/datos-generales/comportamientos` y con `?modulo=<código>` para cada
   filtro. Coteja las filas con la API y los estados con el campo
   `FCIA.CIACOMPORTA` de la empresa `CIASEQ=1`, `CIAALIAS='TUVANSA'`.
5. Comprueba los códigos HTTP de la tabla. Para revocar el permiso ejecuta
   `UPDATE tuvansa.web_permission_overrides SET allowed=false WHERE group_id=41 AND permission_key='MCIA5'`
   en PostgreSQL temporal. Reabre la ventana en la misma pestaña y repite por
   URL directa con la misma sesión. Al terminar, cierra Chrome, detén ambos
   servidores y el clúster temporal, y elimina su directorio de datos
   junto con las credenciales locales de QA.

[Matriz de Datos Generales](rea-datos-generales.md) · [Ejemplos HTTP](../../../http/general-data/behaviors.http)
