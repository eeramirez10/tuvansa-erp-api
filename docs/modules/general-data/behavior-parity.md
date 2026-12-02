# Matriz de paridad de Comportamientos

Las posiciones corresponden a `FCIA.CIACOMPORTA` y a `ECIA#5B/104`. Cada fila conserva la etiqueta para localizar la opción y la evidencia de su aplicación. La mención de un consumidor web acredita que existe una lectura en código. El cierre requiere cotejar el resultado con la opción activa e inactiva o confirmar el retiro de la función o la inactividad de la integración en México.

Las referencias proceden de [Comportamientos](behaviors.md) y de los exports de OMD conservados localmente. Para 2 y 10, usar el mismo pedido y probar existencia y asignación en las cuatro combinaciones. Para 76, comparar un tipo del módulo y uno de módulo 0. Para 39 y 120, registrar los permisos y el contexto fiscal antes de cada cambio.

En el ensayo del 2 de diciembre con PostgreSQL aislado, la remisión del pedido de prueba quedó disponible sólo con 2 y 10 activos. La captura de O.C. admitió un tipo genérico con 76 inactivo y lo retiró con 76 activo. Para la cuenta probada, 39 no cambió los permisos de la sesión y 120 no cambió las multicías habilitadas. Los valores originales se restituyeron al terminar. Falta el cotejo de los casos en OMNIS.

| Posición | Opción | Filtro | Condición o evidencia nativa | Paridad |
| --- | --- | --- | --- | --- |
| 1 | Producto consecutivo (movimientos de inventario, inventario físico, pedido). | INV | Lectura estática en `EINV#17/411`, `EINV#3/411`, `MFACT/30`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 2 | Facturar pedidos sólo con inventarios. | FACT | MCOMPORTA/21 advierte al combinar 2 y 10. Facturar desde pedido con existencia insuficiente y comparar cantidades y aviso en las cuatro combinaciones. | Con consumidor web. Cotejo pendiente. |
| 3 | Actualizar ensamble después de producción relámpago. | PDC | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 4 | No actualizar costo cuando se compra más barato (sólo en recepciones). | REC | Lectura estática en `MRECEP/47`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 5 | No aceptar descuento por línea en facturas ni pedidos. | FACT, PED | Intentar descuento de partida en alta y cambio de pedido y factura. El piloto de Pedidos permite conservar el descuento histórico de una partida sin cambios. | Con consumidor web. Cotejo pendiente. |
| 6 | No acumular ventas anuales. | CIA | Lectura estática en `MCIA/121`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 7 | Auxiliares de clientes y documentos. Usar una hoja por cliente. (no se usa) | Todos | `MRCLI/7` y `MRCLI/17` cambian los parámetros de orden o agrupación de los reportes auxiliares al llamar a `MSQLREP/91`. Referencias compiladas `0x7d720` y `0x562cdb`. | Pendiente. |
| 8 | Recepción de mercancía. Poner costos en ceros. | REC | Lectura estática en `MRECEP/32`, `MRECEP/47`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 9 | Facturar únicamente caja genérica. | FACT, PED | Lectura estática en `MFACT/202`, `MFACT/87`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 10 | Facturar pedidos únicamente asignados. | FACT | MCOMPORTA/21 advierte al combinar 2 y 10. Facturar desde pedido con existencia y asignación parcial o cero. El piloto web exige 2 y 10 activos para habilitar la remisión. | Con consumidor web. Cotejo pendiente. |
| 11 | Permitir facturas en varias páginas. (sí se usa) | FACT | Lectura estática en `MFACT/251`, `MFACT/30`, `MFACT/37`, `MFACT/39`, `MFACT/62`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 12 | Bloquear facturación si excede límite de crédito. | FACT | `MFACT/90` llama a `MFACT/137` para verificar crédito al facturar directamente o desde pedido. | Con consumidor web. Cotejo pendiente. |
| 13 | Inventario con descripción extendida.  (no se usa) | Todos | `EINV#1/54` abre la descripción extendida. Queda pendiente acreditar una lectura de la posición 13. | Pendiente. |
| 14 | Imprimir líneas de pedidos sólo con backorder (reservado). | Todos | Se localizó la rutina `backorder pedidos`. Queda pendiente acreditar una lectura de la posición 14. | Pendiente. |
| 15 | Preguntar si se multiplican listas por dólares al facturar.(no se usa) | Todos | Sin lectura acreditada en el material revisado. | Pendiente. |
| 16 | Factura color y talla. | Todos | `MFACT` consulta la posición al aplicar el límite de renglones `TILARGO` en facturas y remisiones. Ver el export de `MFACT` del 23 de noviembre de 2026, línea 1579 y ramas equivalentes. | Pendiente. |
| 17 | Más de tres precios de venta (10). | Todos | Sin lectura acreditada en el material revisado. | Pendiente. |
| 18 | Avisar en ruptura de stock. | FACT | Lectura estática en `MFACT/87`, `MRECEP/56`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 19 | Multidescuentos (descuentos diferentes por grupo de clientes). | FACT | `MFACT/46` toma el descuento de `CLIGRUPO` e `IDESCGRUPO` al calcular el precio de una partida cuyo descuento es cero. | Pendiente. |
| 20 | No preguntar precios ni descuentos al facturar. | FACT | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 21 | Facturar varios pedidos en una factura (condiciones del primer pedido). | FACT | Lectura estática en `MFACT/110`, `MFACT/35`, `MFACT/59`, `MFACT/64`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 22 | Sumar advalorem al costo de ventas. (POR PRECIO) | INV | Lectura estática en `EINV#17/425`, `EINV#3/402`, `ERECEPC#13/33`, `MCPAR03/21`, `MCPAR03/28`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 23 | Facturar en puerto AppleTalk. (NO SE USA) | Todos | Sin lectura acreditada en el material revisado. | Pendiente. |
| 24 | Preguntar número pedimento en recepción de mercancía (capas de pedimentos). | REC | `MRECEP/31, /38, /65, /104` consulta o captura pedimentos y lotes de importación. `MCPAR03/21` actualiza capas. `MFACT/121` selecciona lotes al facturar. | Con consumidor web. Cotejo pendiente. |
| 25 | Calcular un IVA por producto.(NO SE USA) | Todos | `INICIO/4` muestra el aviso de Polyline y sale antes de abrir el menú de Facturación cuando la posición está activa. Export del 27 de noviembre de 2026, línea 143. | Pendiente. |
| 26 | Rellenar número de documentos con ceros (P24 -> P00024) | Todos | `MRECEP/43` rellena `DNUM` a seis caracteres al preparar una nota de crédito de proveedor. | Pendiente. |
| 27 | Facturar una unidad de cada renglón de pedidos. | PED | `MFACT/64`, `MFACT/202` y `MFACT/269` fijan la cantidad en una unidad al preparar partidas de pedido o remisión para facturar. | Pendiente. |
| 28 | Imprimir dos veces cada factura. | FACT | Lectura estática en `MFACT/22`, `MFACT/6`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 29 | Imrimir facturas sin preguntar. | FACT | `MFACT/22` activa la impresión sin mostrar la pregunta de confirmación. | Pendiente. |
| 30 | Ventas anuales del archivo mensual. | Todos | `EINV2#2/121` y `EINV2#20/121` obtienen las ventas anuales del producto de `FAXINV` en lugar de `FVANU2` cuando la opción está activa. | Con consumidor web. Cotejo pendiente. |
| 31 | Surtir pedidos una sola vez. | FACT, PED | Lectura estática en `MFACT/202`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 32 | No vender abajo del costo. | FACT | Lectura estática en `MFACT/30`, `MFACT/37`, `MFACT/46`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 33 | No imprimir en punto de venta. | POS | Lectura estática en `MFACT/71`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 34 | Bloquear pedido si excede el límite de crédito. | PED | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 35 | Reportes especiales. no se usa | CIA | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 36 | Recibir varias O.C. en una recepción (condiciones de la primera O.C). | REC | Lectura estática en `MRECEP/39`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 37 | Multialmacenes. | CIA | `MINV/2`, `MCPAR03/21` y `EINVFINDEDWC/240` usan almacenes en movimientos y consultas de existencias. `EOC#1` los usa en captura de O.C. `MFACT/62, /87, /176, /272`, `MRECEP/26` y `ERECEPC#13/197` los usan en facturación, recepciones y cancelaciones. | Con consumidor web. Cotejo pendiente. |
| 38 | Agrupar materias primas en producción. | PDC | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 39 | Más de 8 grupos de usuarios. | CIA | INICIO/30 selecciona HUSER por CIAGRUPO cuando está activo y por #UL cuando está inactivo. Comparar acceso con la misma cuenta, grupo, acción y autorización de supervisor. FHELP web consulta el valor heredado. | Pendiente. |
| 40 | Rebajar materias primas de producción manualmente. | PDC | La referencia `0x2deb3d` termina la rama de rebaja automática cuando la opción está activa. Otras ramas ajustan la cantidad a cero bajo condiciones adicionales. | Pendiente. |
| 41 | No poder modificar descuentos generales en pedidos y facturas. | FACT, PED | Lectura estática en `MFACT/103`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 42 | No facturar ni  fabricar(entrega manual) sin inventarios. | PDC | Lectura estática en `EINV#17/411`, `EINV#17/424`, `EINV#3/411`, `EINV#3/422`, `MFACT/87`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 43 | Asignar todo pedido (solo si hay 100%). | PED | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 44 | No fabricar si falta algún componente. | PDC | La referencia `0x268b6b` comprueba la disponibilidad para fabricar. En `0x4e805a` se llama al procedimiento local 415 y se avisa si falta materia prima para la orden. | Pendiente. |
| 45 | Costos promedio. | INV, CON | `MCPAR03/21, /33` y `EINV#17/411` intervienen en el cálculo o la valuación de inventarios. `MFACT/30, /37, /40` usa el costo en facturación, incluida la comprobación del precio mínimo. | Con consumidor web. Cotejo pendiente. |
| 46 | Costos U.E.P.S. | INV, CON | Lectura estática en `EINV#3/411`, `MCPAR03/21`, `MCPAR03/33`, `MCPAR03/35`, `MCPAR03/37`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 47 | Pedidos con color y talla. | PED | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 48 | Tickets en producción | PDC | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 49 | No cambiar precios ni descuentos en pedidos | PED | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 50 | Sumar advalorem al costo de ventas (POR VOLUMEN). | Todos | `MRECEP/32` y `ERECEPC#13/33, /103` usan el prorrateo por volumen en pedimentos y gastos de importación. `MBASE/41` lo usa al consultar esa información. | Con consumidor web. Cotejo pendiente. |
| 51 | Costeo P.E.P.S. | INV, CON | Lectura estática en `EINV#3/411`, `MCPAR03/21`, `MCPAR03/33`, `MCPAR03/35`, `MCPAR03/37`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 52 | Aumentar número de factura cuando varias páginas | FACT | `MFACT/21`, `MFACT/109`, `MFACT/140`, `MFACT/210` y `MFACT/211` gestionan la impresión, numeración, orden y cancelación de documentos de varias páginas. La rama de ordenación de `MFACT/210` exige un documento sin CFD. | Pendiente. |
| 53 | Número de series en facturas | FACT | `MFACT/32`, `MFACT/44` y `MFACT/45` consultan o actualizan `FCAJAS` por número de serie al facturar o devolver. `MRECEP/32` tiene una rama para ADVANCE y `MRECEP/42` usa la serie en una nota de crédito. | Pendiente. |
| 54 | Preguntar tipos de cambio en depositos y pagos | CLI, PRV | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 55 | Preguntar tipos de cambio en recepciones | REC | Lectura estática en `MRECEP/1`, `MRECEP/2`, `MRECEP/3`, `MRECEP/5`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 56 | Compras en la unidad del proveedor | INV | Lectura estática en `MFACT/124`, `MFACT/125`, `MRECEP/70`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 57 | Rebajar manualmente las materias primas del paso 1(Corte) | PDC | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 58 | Preguntar tipos de cambio en facturas | FACT | Lectura estática en `MFACT/91`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 59 | Preguntar tipos de cambio en pasivos | REC | `MPASIVOS/2` abre la ventana de tipo de cambio `ECIA#23A` antes de dar de alta el pasivo. | Pendiente. |
| 60 | Rebaja m.p. al final de la o.p. | PDC | `SALIDA PROD PART 2` llama al procedimiento local 460 con la opción activa. Referencia `0x825570`. | Pendiente. |
| 61 | Escala de precios por volumen | FACT | `MFACT/101` selecciona la lista de precios de la partida según los umbrales de cantidad `IVARIOS*`. | Pendiente. |
| 62 | No aceptar pedidos de clientes dados de baja | PED | La rutina `IVA clibaja y fotorama` avisa que el cliente está dado de baja y comprueba la opción para mantener el foco en el campo actual. Referencia compilada `0x436eb8`. | Pendiente. |
| 63 | Seleccionar productos a facturar (factura de pedido) | FACT | Lectura estática en `MFACT/202`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 64 | Permitir que los usuarios cambien sus claves de acceso (sólo aplica con el comportamiento 39) | CIA | `EMAIL#3N` usa la opción para mostrar el control de cambio de clave (`0x5d153f`). `EMAIL#1/42` la consulta cuando el reinicio de clave guarda y muestra su vigencia. | Pendiente. |
| 65 | No permitir cambio de precios en recepciones | REC | `ERECEPC#1/0` y `ERECEPC#2/0` desactivan los controles de precio y descuento de partida. `EINVCYTINV` aplica el bloqueo con `ERECEPC#1` abierta. Referencias compiladas `0x14a0f9`, `0x14bc90` y `0x5ddc46`. | Pendiente. |
| 66 | Deshabilitar interrupciones a procesos (Control-Pausa) - NO SE USA | Todos | Referencia histórica en `STARTUP/0`. El bloque revisado obtiene `LIB_CANCEL_LOOPS` mediante `MCPAV01/61`. | Pendiente. |
| 67 | No genarar capas de productos de importación | INV | Lectura estática en `MCPAR03/21`, `MFACT/296`, `MRECEP/146`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 68 | Recibir ordenes de compra solo confirmadas | OCOM | Intentar recibir una O.C. confirmada y una O.C. sin confirmar. Con la opción activa sólo se admite la confirmada. | Con consumidor web. Cotejo pendiente. |
| 69 | Rebajar pedido de factura directa | FACT, PED | MRECEP/35 consulta 69 antes de 109. En el caso de una orden totalmente surtida, comprobar si se ofrece la baja y si hace falta confirmación. | Con consumidor web. Cotejo pendiente. |
| 70 | Impresión de POS a portapapeles (Terminal Server) | POS | `Set Diario Destination` y `MFACT/311` preparan la salida al portapapeles o a la impresora. Queda pendiente acreditar que consulten la posición 70. | Pendiente. |
| 71 | No preguntar precios ni descuentos en ordenes de compra. | OCOM | `EOC#1/0` y `EOC#3/0` desactivan precio y descuento de partida en el alta y el cambio de la O.C. | Con consumidor web. Cotejo pendiente. |
| 72 | Autorizar pedidos en automatico. | PED | La rutina `autoriza 1 pedido` comprueba la opción antes de la autorización automática. Una rama registra `O.K.` en `FPENC`. Referencia compilada `0x6d04e5`. | Pendiente. |
| 73 | Sumar lecturas de inventario fisico. | INV | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 74 | Etiquetas de producto en impresora de etiquetas | INV | `EOC#2/12` y `ERECEPC#13/26` llaman al procedimiento de impresión `ECPAETIEAN/151`. | Pendiente. |
| 75 | Costo estándar | CIA, CON | `MCPAR03/21, /33`, `EINV#17/411`, `MFACT/30`, `MRECEP/127, /138` y `MPASIVOS/211` usan el costo estándar `ILISTA7` en capas, traspasos, facturación, contabilización de recepciones y pasivos. | Con consumidor web. Cotejo pendiente. |
| 76 | Restringir los tipos de movimiento por módulo | CIA | `EOC#1/412`, `MFACT/96`, `MRECEP/200, /201`, `EINV#17/417`, `EINV#3/411` y `MPASIVOS/36` comprueban `TIMODULO` al seleccionar el tipo de movimiento. | Con consumidor web. Cotejo pendiente. |
| 77 | Diario de ventas en tiket | POS | `IMPRIME DIARIO` usa el formato `RPOSCORTETKT` y llama a `MSQLREP/100`. Referencia `0x1aad248`. | Pendiente. |
| 78 | Una poliza por cada recepción | CON, REC | `MRECEP/126, /129, /136` condicionan la generación de pólizas de recepción, nota de crédito y cancelación. | Con consumidor web. Cotejo pendiente. |
| 79 | Generar familia automatica al clasificar el producto | INV | `EINV#25C/17` reconstruye `IFAM` a partir de `IFAM1` a `IFAM9` al clasificar un producto. | Con consumidor web. Cotejo pendiente. |
| 80 | Aceptar puntos de cliente como forma de pago 7 | POS | La captura del pago en POS valida el saldo de puntos del cliente antes de aplicarlo. Referencias `0x166b310` y `0x1694aca`, esta última en la validación de `EPOS#15`. | Pendiente. |
| 81 | Etiquetas de piezas en impresora de etiquetas | Todos | El botón **Imprimir** de `EOC#18` llama a `ECPAETIPZA/100` para imprimir etiquetas de piezas. | Pendiente. |
| 82 | Talones en impresora de etiquetas | Todos | El menú **Talones** usa la posición para llamar a `ECPAETITAL/100`. Referencia compilada `0x37d8ad`. | Pendiente. |
| 83 | Usar la segunda forma de pago como dolares | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 84 | No validar cuentas de contabilidad en cxc, cxp e inventarios | CON | `MCLI/27`, `MPRV/27` y `MINV/104` comprueban si la cuenta contable es obligatoria para clientes, proveedores y productos. | Con consumidor web. Cotejo pendiente. |
| 85 | Usar componentes del padre sin duplicar (PRODRAM) | PDC | `Salida MP de OP` deriva al procedimiento local 444 (`0x4e6141`). `MINV/70` omite insertar un duplicado del componente en `FENS` con la opción activa. | Pendiente. |
| 86 | Rebajar Orden de Compra de Recepcion directa | REC, OCOM | Lectura estática en `MRECEP/31`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 87 | Pago a proveedores unicamente programados | PRV | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 88 | Cajero no puede aceptar devoluciones sin autorizacion | POS | `DO WINDOW` consulta el procedimiento de autorización antes de continuar con la devolución. Referencia `0x1643f45`. | Pendiente. |
| 89 | Factura del dia folio por tienda | POS | `MFACT/324`, `MFACT/325` y `MFACT/361` usan la tienda para determinar la serie y el folio del CFD de POS en `FNUMEROS`. | Pendiente. |
| 90 | Etiquetas de tikets en impresora de etiquetas | PDC | `&Tikets imprimir` llama al procedimiento local 28 para la impresión con esta opción. Referencia `0x95d8c`. | Pendiente. |
| 91 | Generar el código EAN automático en color y talla | INV | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 92 | Pregunta de estadistica al final de la venta | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 93 | Poder cambiar comentarios de pedidos autorizados | PED | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 94 | Manejar capas por almacen | INV | Lectura estática en `EINV#17/401`, `EINV#17/402`, `ERECEPC#13/197`, `MCPAR03/33`, `MFACT/62`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 95 | No poder modificar descuentos generales en recepciones y ordenes de compra. | REC, OCOM | Lectura estática en `MRECEP/103`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 96 | Manejo de consigación de telas | CIA | Lectura estática en `EFACT#13/197`, `ERECEPC#13/27`, `MFACT/31`, `MFACT/38`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 97 | Solo comprar productos del proveedor asignado | REC, OCOM | Lectura estática en `MOCOM/43`, `MRECEP/55`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 98 | Alta codigos Zapateria | POS | Lectura estática en `MINV/104`, `MINV/33`, `MINV/40`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 99 | Seguridad extendida | CIA | Lectura estática en `EMAIL#1/0`, `EMAIL#1/39`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 100 | Apartados en POS | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 101 | No vender si no hay corte de caja del dia anterior | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 102 | Tiendas de 3 digitos | POS | Lectura estática en `MFACT/31`, `MFACT/38`, `MFACT/46`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 103 | Fotos Leer fotos JPG del folder de fotos | CIA | Lectura estática en `EINV#36/240`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 104 | Vendedor obligatorio | POS | `OK TIKET` pide un agente y devuelve el foco a su campo al validar el ticket. Referencia `0x17aa886`. | Pendiente. |
| 105 | Multiempresa | CIA, CON | Lectura estática en `EINV#17/417`, `EINV#3/411`, `MFACT/31`, `MFACT/38`, `MRECEP/15`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 106 | Balance en formato vertical | CON | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 107 | P.O.S. 2010 | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 108 | No dar de baja pedidos despues de facturar | FACT, PED | Lectura estática en `MFACT/35`. Cotejar la rama y el resultado en ejecución. | Con consumidor web. Cotejo pendiente. |
| 109 | No dar de baja ordenes de compra despues de recibir | REC, OCOM | MRECEP/35. Comprobar la baja al surtir completamente la orden con 69 y 109 activos e inactivos. Si alguno está activo, la web conserva la orden. | Con consumidor web. Cotejo pendiente. |
| 110 | Codigo postal obligatorio en POS | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 111 | Una lista de precios por tienda | POS | Lectura estática en `MFACT/46`. Cotejar la rama y el resultado en ejecución. | Pendiente. |
| 112 | Corte de caja por tda y no por cajero | POS | El corte de caja filtra `FAX` por fecha (`AFECHA`) y por tienda (`ATDA`) con la opción activa o por cajero (`AUSEQ`) con la opción inactiva. Referencias `0x613b99` y `0x548083`. | Pendiente. |
| 113 | No sumar productos iguales en punto de venta | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 114 | Localizacion de clientes=F para franquicias | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 115 | Lista de precios de la tienda y no del cliente | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 116 | WMS=Onest | Todos | `INICIO/19` muestra el nombre **WMS** según la posición. El procedimiento de esa entrada instala `MWMS`. | Pendiente. |
| 117 | Pinturas | Todos | `EOC#1/422` usa la regla de promoción ligada a `ICOMPOS` e `ILISTA12`. `MRECEP/11` abre `WXML2` al importar recepciones de tienda. | Pendiente. |
| 118 | Seguridad extendida en POS | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
| 119 | Lotes en piezas | Todos | `EINV#1/69` abre `EINV#28L` para consultar lotes en piezas. `MFACT/44` consulta `FCAJAS` y llama a `MBASE/171` para generar piezas en devoluciones. | Pendiente. |
| 120 | Multi CFD | Todos | INICIO instala MMULTICIAS y MCATALOGOS/13 habilita Cías. con permiso MCATALOGOS6. MFACT/96 compara TIMULTICIA con LVMULTICFD. Comparar menú, selección y emisión con una multicía distinta de la inicial. | Pendiente. |
| 121 | Sugerencia de productos en POS | POS | Procedimiento y condiciones pendientes de localizar. | Pendiente. |
