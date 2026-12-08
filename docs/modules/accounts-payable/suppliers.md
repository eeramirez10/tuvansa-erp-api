# Cuentas por pagar — Catálogo de proveedores

Catálogo, consultas y mantenimiento de la ficha **Cuentas x Pagar / Catálogo de proveedores** de Omnis 7.

## Pantalla principal y barra

| Elemento OMNIS | Endpoint |
| --- | --- |
| Abrir catálogo / primer registro | `GET /api/accounts-payable/suppliers/first` |
| Flecha izquierda | `GET /api/accounts-payable/suppliers/:supplierId/previous` |
| Buscador | `GET /api/accounts-payable/suppliers?q=...&status=all` |
| Flecha derecha | `GET /api/accounts-payable/suppliers/:supplierId/next` |
| Ficha del proveedor | `GET /api/accounts-payable/suppliers/:supplierId` |

La consulta inicial observada en OMNIS carga los identificadores con `SELECT PRVSEQ FROM FPRV ORDER BY PRVCOD, PRVSEQ` y después lee la ficha completa de `FPRV`. La API conserva ese orden y usa `PRVSEQ` como identificador estable.

## Alta, Cambio y Baja

| Control | Endpoint | Procedencia y tablas |
| --- | --- | --- |
| Alta | `GET /create`, `POST /` | Derivada de `MPRV/21` y `/27`. Defaults de `FCIA`; unicidad en `FPRV` y `supplier_catalog` |
| Cambio | `GET /:id/edit`, `PATCH /:id` | Derivada de `MPRV/23` y `/27`. `FPRV`, `FCIA`, `FBENC`, `supplier_catalog` |
| Baja | `DELETE /:id` | Derivada de `MPRV/22`. Dependencias en `FDOC`, `FAX`, `FAXINV`, `FPENC`, `FPLIN`, `FCANU2` y las tablas web de RW, GA, PP y órdenes |

La ficha se edita en la misma vista. El alta propone moneda y lista 1,
tolerancia de compra 10 y la cuenta `FCIA.CIACTAPRV`. Con Contabilidad activa,
se verifica que la cuenta informada sea una cuenta sin subcuentas. La
configuración de la compañía determina si puede quedar en blanco. El cambio
normaliza una lista fuera de 1–5 a 1 y exige la revisión vigente de la ficha.
Estas reglas provienen de los procedimientos de la biblioteca German pruebas
exportados el 23 de noviembre de 2026.

PostgreSQL guarda las altas, modificaciones y bajas de la web. Se usa un
identificador estable. Los importes de un proveedor heredado conservan su
origen en FPRV y se integran con las recepciones y pagos locales. La baja
requiere confirmación y excluye al proveedor de la ficha, el buscador y las
flechas. Si ya existen documentos o referencias, la API bloquea la baja y el
cambio de código. El código de un proveedor dado de baja queda reservado.

## Acciones

| Botón OMNIS | Endpoint GET | Fuente real |
| --- | --- | --- |
| Bloquear | `/:id/actions/block-status` | `FPRV.PRVBAJA` (estado solamente; no modifica) |
| Clasificar | `/:id/actions/classifications?position=1..9` | `FPRV.PRVPAR1..9`, opciones de `FAG` y selección web |
| % Descuentos | `/:id/actions/discounts` | `FPRV.PRVDESC1`, `FPRV.PRVDESC2` |
| Eventos | `/:id/actions/events` | `FEVENTOS` por `PRVSEQ` |
| Varios | `/:id/actions/various` | campos bancarios, fiscales y varios ya almacenados en `FPRV` |
| Contactos | `/:id/actions/contacts` | `FCONTACTOS` por `CONTKEY = PRVCOD` |

`Foto` se omitió por decisión del proyecto.

| Vista | Botón | Evidencia German | Procedencia | Endpoint | Tablas |
| --- | --- | --- | --- | --- | --- |
| Catálogo de proveedores | Clasificar | `EPRV#1/39`, `EPRV#9C/239–240`, `20261125-suppliers-class` | Lectura MySQL adaptada | `GET /:id/actions/classifications?position=1..9` | `FPRV`, `FAG` |
| Selección de parámetros | Guardar todos | `20261125-EPRV9C-PROCEDURES`, acceso `EPRV#9C/33` y llamada `MBASE/69` | Escritura PostgreSQL derivada | `PATCH /:id/actions/classifications` | `tuvansa.supplier_catalog` |

El doble clic pasa la opción del grupo a **Seleccionados**. Guardar todos envía
los nueve `AGTNUM`, la revisión de la ficha y un UUID. Se valida `AGTIPO IN (0,2)`,
el grupo `AGT` y la longitud del campo para cada código cambiado. Los valores
históricos ausentes del catálogo se conservan cuando siguen seleccionados.
PostgreSQL guarda los nueve valores en la misma transacción del catálogo.
Las órdenes nuevas consultan los clasificadores efectivos al elegir proveedor
y aplican la herencia de `EOC#1`.

Chromium confirmó dos selecciones de grupos distintos en un solo guardado.
La API devolvió las dos asignaciones y la baja del proveedor temporal ocultó
su ficha y sus clasificadores. La prueba HTTP cubrió revisión vencida,
reintento, dos solicitudes simultáneas y fallo antes de confirmar.
Evidencia `ev_fbe6ed97c47764511b9a9fb106ecc193cc99413978c19a6b9b4a400be907a72a`.

### Eventos y contactos

| Vista | Botón | Evidencia German | Endpoint bajo `/:id/actions` | Tablas |
| --- | --- | --- | --- | --- |
| Eventos | Nuevo, Cambiar, Eliminar | `20261125-EPRV20-PROCEDURES`, `EPRV#1/45 → EPRV#20/9–11,240` | `POST /events`, `PATCH /events/:activityId`, `DELETE /events/:activityId` | `FEVENTOS`, `FPRV.PRVEVENTOS`, `tuvansa.supplier_catalog` |
| Contactos | Alta, Baja | `20261125-EPRV44-PROCEDURES`, permisos `PRV#44/11` y `PRV#44/12` | `POST /contacts`, `DELETE /contacts/:activityId` | `FCONTACTOS`, `tuvansa.supplier_catalog` |
| Contactos | Cambio | `EPRV#44/13` abre los campos de edición con el permiso `PRV#44/13` | `PATCH /contacts/:activityId` | `FCONTACTOS` para lectura y `tuvansa.supplier_catalog` para guardado web derivado |

Las lecturas se adaptan a los procedimientos. Eventos usa `PRVSEQ` y el
generador vacío de la sesión sin identificación. Contactos usa el código de
origen del proveedor y `CONTES=1`. Se guardan las ediciones web con una
bitácora derivada en PostgreSQL, manteniendo `EVSEQ` y `CONTSEQ` para las
filas de origen. Las altas reciben UUID. Cada cambio o baja valida revisión
y pertenencia y el reintento con el mismo UUID recupera el resultado.
El último evento retirado quita el asterisco de la ficha en la vista web.

El 25 de noviembre de 2026, **Cambio** en German abrió la captura de
Contactos con **OK** y **Cancelar** (`closure-supplier-contact-change-editor-empty.png`).
La revisión del procedimiento mostró que `EPRV#44/13` forma `SUCKEY` y
envía el guardado a `MBASE/69('FSUCURSALES', …)`. El procedimiento de
selección `EPRV#44/15` carga el contacto por `FCONTACTOS.CONTSEQ`.
La edición web guarda los campos para el contacto seleccionado en
PostgreSQL con su `CONTSEQ` histórico o su UUID web. La captura nativa
se cerró con **Cancelar**.

En Chromium, **Cambio** descartó un borrador al cancelar y guardó el
puesto del segundo contacto histórico al volver a confirmar. La lista
conservó el contacto seleccionado y la lectura MySQL confirmó el valor
de origen. La escritura de esa prueba usó PGlite en memoria. Evidencia
`ev_29c35d950059ccccdd32ba16d567ac6b5b88ebaff3069686571e0eaa79001e79`.
Con PostgreSQL 17 local, dos sesiones compitieron sobre la misma revisión
en un contacto web y en un contacto histórico simulado. En ambos casos
una solicitud guardó y la otra recibió `409`. También se comprobó el
reintento con el mismo UUID y el rollback después de actualizar y antes
de confirmar (`captures/postgres-contact-change/verified-run.txt`).

En Chromium se creó, cambió y eliminó un evento y se dio de alta y baja un
contacto temporal. Evidencia `ev_4c23d33f9ff03e0ef31ae603d3b7c41a6c9a63fb1e4bc104ed83d9f4f2c7d3cb`
y `ev_084fa42d56c028c1c9e95aefac00a72fd6a6df7082d2357e9263ae33e4d13d0f`.
La prueba HTTP forzó un fallo antes de confirmar y verificó el contenido y
el indicador después del rollback. Dos solicitudes sobre la misma revisión
produjeron un guardado y un conflicto.

### Varios

| Vista | Botón | Evidencia German | Procedencia | Endpoint | Tablas |
| --- | --- | --- | --- | --- | --- |
| Enviar a | Varios / Cambio / OK | `20261125-eprv-varios-change-ready`, `EPRV2#1/31`, acceso `EPRV2#1/27` | Lectura adaptada y guardado derivado | `GET` y `PATCH /:id/actions/various` | `FPRV`, `FCIA`, `tuvansa.supplier_catalog` |

German entra en captura y al confirmar actualiza los campos y
`PRVFECHACAMBIO`. El editor web guarda datos bancarios, plazos y tolerancia,
IVA y retenciones, valores diarios, los doce campos varios y los códigos de
Informativa SAT. Proyecta tolerancia, IVA, retenciones e Intercia en los
parámetros efectivos que ya consumen Compras y Pagos. El grupo de radio de
`EPRV2#1` guarda `PRVBMXID` 0 para Cheques, 1 para Plasticos y 2 para
Interbancos. Las etiquetas, el enlace al campo y la descripción de sus
valores están en la biblioteca German de pruebas. Los valores históricos
3 y 4 se conservan al guardar otros campos. Si el operador elige una
opción del grupo, se guarda el nuevo valor de 0 a 2.
En Chromium, la opción Interbancos quedó guardada como 2. La prueba
HTTP de otro proveedor conservó el valor histórico 4 al guardar una
sucursal. Ambos ensayos usaron PostgreSQL temporal.

El PATCH valida revisión y UUID en la transacción del proveedor. La prueba
HTTP cubre reintento, revisión vencida, dos solicitudes y rollback, además de
un cambio posterior en la ficha. En Chromium se guardaron siete días de
entrega en un proveedor temporal y la ficha volvió a consulta.
Evidencia `ev_2ec5e78cb47890169581647b9120242185ac3ffd32710869d82410d901074581`.

## Consultas

| Botón OMNIS | Endpoint GET | Tablas principales / filtros capturados |
| --- | --- | --- |
| Saldo | `/:id/balance` | `FDOC`, `DEST=0`, `DMULTICIA=1`, `DESCXC=2` |
| Movimientos | `/:id/movements` | `FAX + FDOC`, `AMES=1`, `DEST=0`, `DMULTICIA=1` |
| Facturas | `/:id/invoices` | `FDOC + FPRV`, `DESFACT IN (2,3)`, `DEST=0`, `DMULTICIA=1` |
| Productos ordenados CT | `/:id/products/ordered` | `FPLIN + FINV + FPENC`, `PESPEDIDO<>5` |
| Fill · Rate | `/:id/fill-rate` | `FPENC` por proveedor |
| Productos cotizados | `/:id/products/quoted` | `FPLIN + FINV + FPENC`, `PESPEDIDO=5` |
| Productos comprados CT | `/:id/products/purchased` | `FAXINV + FINV + FDOC`, agrupado por producto |
| Productos comprados desg. | `/:id/products/purchased-detail` | `FAXINV + FINV + FDOC` |
| Historial de precios | `/:id/products/price-history`, `?view=grouped` para la ventana web | `FAXINV + FINV + FDOC`, cantidad facturada efectiva mayor que 1 |
| Gastos comprados | `/:id/expenses/purchased` | `FBANMOV + FPRV + FBENC + FDOC + FCIA` |
| Compras anuales | `/:id/purchases/annual` | `FAXINV + FDOC + FINV`, agrupado por producto/año/mes |
| Compras anuales resumen | `/:id/purchases/annual-summary` | `FDOC`, compras netas agrupadas por año/mes |
| W.I.P. CT | `/:id/work-in-progress` | OMNIS abrió la tabla sin emitir SQL para el caso capturado; la API lo documenta y devuelve lista vacía |

Todas las rutas anteriores se montan bajo `/api/accounts-payable/suppliers`.

### Productos ordenados, Productos cotizados y Fill · Rate

| Vista y botón | Endpoint GET | Evidencia | Lectura adaptada |
| --- | --- | --- | --- |
| Catálogo de proveedores / Productos ordenados | `/:id/products/ordered` | `closure-supplier-consultations-ordered-back.png`, Chrome `ev_2f352e94acb0d401cd209b7de582f7bc8cfca881a4caa8bbe98d44db08f11ce5` | `FPLIN + FPRV + FINV + FPENC`, `PESPEDIDO <> 5` |
| Catálogo de proveedores / Productos cotizados | `/:id/products/quoted` | `closure-supplier-consultations-20261208-quoted-products.png`, Chrome `ev_336a03e0c9d56cc86a40418ee0ecd4268d33380dac0d25aceac461919b622cf2` | Mismas partidas, `PESPEDIDO = 5` |
| Catálogo de proveedores / Fill · Rate | `/:id/fill-rate` | `closure-supplier-consultations-fill.png`, Chrome `ev_47575ff6e1516588ea57462c3bd290726c89c676963304e518c798f54fab1ceb` | `FPENC + FPRV`, en orden de `PESEQ` |

Las tres rutas consultan la compañía 1 desde `ERP_HISTORY_SOURCE`. En
PostgreSQL aislado con MySQL deshabilitado, `35341` devolvió 599 partidas
ordenadas y 45 cabeceras de Fill · Rate. German pruebas mostró
`OA01681` en las dos consultas. Para ese folio, German mostró $565,340.68
en **Importe** y **Surtido** con 100 en **% Surt**. La ruta web conserva
`PECANT` ($655,795.19), `PESURT` ($565,340.68) y `PEBRUTO`
($565,340.68) según su contrato anterior. La ventana nativa mostró cuatro
cabeceras para el proveedor durante el cotejo. En Chrome se comprobaron
las dos partidas de `OA03660` para `30014A` y las tres rutas devolvieron
listas vacías para `30001`.

Una consulta de sólo lectura en MySQL de German confirmó las 599 partidas,
las 45 cabeceras del contrato web y ambas partidas de `OA03660`.
La pantalla de German mostró los productos `01300187` y `01300236`
con 192 unidades pedidas cada uno. German mostró primero `01300187`.
La API conserva el orden por `PLSEQ` y la precisión original de los precios.

### Gastos comprados

| Vista y botón | Endpoint GET | Evidencia | Lectura web |
| --- | --- | --- | --- |
| Catálogo de proveedores / Gastos comprados | `/:id/expenses/purchased` | German pruebas, `EPRV#15/240` | `FBANMOV + FPRV + FBENC + FDOC + FCIA`, una fila por `BCOD` |

La ruta aplica el filtro del procedimiento nativo al histórico de México.
El documento se enlaza por `FBANMOV.DSEQ = FDOC.DSEQ` y debe cumplir
`FDOC.DMULTICIA = FCIA.CIASEQ` y `FDOC.DEST = FCIA.CIAKYT` para
`CIASEQ = 1`. Se usa el proveedor de `FBANMOV`, se excluye su cuenta
contable y `BAMES` conserva el valor activo `1`. Cada fila acumula
`BAIMPOR` y `BAIMPORNEG` por cuenta con los signos de origen. Las filas se
ordenan por `BCOD` y el menor `BASEQ` del grupo sirve como identificador.
El panel muestra ambos totales.

Cuando el histórico carece de `FBANMOV.DSEQ`, la respuesta trae una lista
vacía, ambos totales en cero y el motivo. Un movimiento sin documento
enlazado queda fuera aun cuando exista la columna. En MySQL de German,
`BADNUM` estaba vacío en los 197 movimientos que cumplían el filtro
anterior para `35341`.

El 8 de diciembre, **Gastos comprados** abrió la ventana **Productos
comprados** vacía con dos totales de 0.00 para `35341` en México y
Monterrey. La póliza de `578141` pertenece a Monterrey. El control de
México con `30014A` también mostró la tabla vacía. La consulta SQL de
sólo lectura volvió a encontrar `578141` por $2,071.20 con los filtros
del contrato web. La captura de tráfico limitada a la conexión nativa
no registró paquetes útiles. Quedó pendiente identificar cómo ese
botón selecciona las filas en la sesión nativa. Captura de Monterrey
`closure-supplier-consultations-20261208-expenses-monterrey-final.png`
y control `closure-supplier-consultations-20261208-expenses-reference-stable.png`.

El cotejo posterior en German pruebas volvió a mostrar la ventana vacía y los
dos totales en 0.00 para `35341` en México. En el diseñador de esa misma
biblioteca, `EPRV#15/0` inicializa **Compras por gasto** y llama a
`EPRV#15/240` (**LOAD DOCTOS**). El procedimiento carga `FBANMOV` por
coincidencia exacta de `PRVSEQ` con `MSQL/276`. El filtro observado en el
diseñador es `(PRVSEQ<>0)&(DEST=CIAKYT)&(DMULTICIA=LVCIA)&(BAMES=1)&(BCOD<>PRVCTA)`.
Después ordena por `BCOD` y acumula `BAIMPOR` y `BAIMPORNEG` por cuenta.
Las capturas privadas son `supplier-expenses-approved-plan-native-baseline.png`
y `closure-supplier-expenses-approved-plan-eprv15-filter.png`.

`DEST` y `DMULTICIA` pertenecen a `FDOC`. La evidencia previa de `MSQL/276`
muestra que su rama SQL enlaza archivos por su campo de secuencia. El informe
[Gastos por prv. de Bancos](../treasury/banking.md) usa el mismo vínculo
`FBANMOV.DSEQ = FDOC.DSEQ`. En el MySQL de German y en el PostgreSQL aislado,
`FBANMOV` carece de `DSEQ`. Una consulta diagnóstica de sólo lectura que
probó ese enlace en German devolvió el error MySQL 1054. En cambio, el
movimiento `578141` pasa los filtros de la web con `BAMES = '1'`,
`BCOD = 1115002` y `PRVCTA = 2001001`. El `POCIA = 2` de su póliza
identifica Monterrey. El filtro de German usa la compañía del documento.

La falta de `FBANMOV.DSEQ` es la explicación probable del vacío. La
implementación se reconstruyó desde el procedimiento observado, la revisión
del esquema y las consultas diagnósticas. La sentencia literal del clic
queda sin confirmar. MySQL reportó `general_log = OFF`.

Antes del ajuste, Chrome sobre PostgreSQL aislado mostró el movimiento
`578141` por $2,071.20 en `1115002` y totales de $6,405,979.38 y $73,537.44
para `35341`. El filtro anterior devolvía 195 movimientos en ocho cuentas.
German tenía dos movimientos adicionales que sumaban $1,012.73 a
`BAIMPORNEG`. La evidencia web anterior quedó en
`captures/20261208-supplier-expenses-approved-plan-rea.json`.

La prueba HTTP aislada cubre los esquemas con y sin `DSEQ`, la agrupación
por cuenta, ambos totales, la cuenta contable del proveedor, los filtros de
compañía y estado, los movimientos inactivos y los vínculos faltantes.
En Chrome con REA, el frontend en `5187` consultó la API en `3028`
contra `tuvansa_erp_supplier_products_pg_qa`, con MySQL deshabilitado.
`35341` y `30003` mostraron la lista vacía, ambos totales en 0.00 y el
motivo. El importe de `578141` dejó de aparecer. Ambas peticiones
respondieron HTTP 200. Evidencia
`ev_830fc3895ceb506bc706ea2b693f701d70658f4da9df10d2e42d5729a8095add`
y `ev_d5d28f7f8d9b4d93b680eb6aa75003332dd6bb0fb4276b5a61457587114108db`,
en `captures/20261208-supplier-expenses-native-rule-rea.json`. El datasource
MySQL devolvió los mismos estados mediante una lectura de German pruebas.

### Compras anuales y Compras anuales resumen

| Vista y botón | Endpoint GET | Evidencia en Chrome | Lectura adaptada |
| --- | --- | --- | --- |
| Catálogo de proveedores / Compras anuales | `/:id/purchases/annual` | `closure-supplier-consultations-20261208-annual-product-range.png`, Chrome `ev_a58f4836f149254a5194f13456f58ea3199fd8cc250e71a033d13fae11f74e00` | `FAXINV + FPRV + FDOC + FINV`, `AIMES = 1`, `DEST = 0`, cantidad `AICANTF` |
| Catálogo de proveedores / Compras anuales resumen | `/:id/purchases/annual-summary` | `closure-supplier-consultations-20261208-annual-summary-loading.png`, Chrome `ev_b34bdd0fbd4b0a1badfb28a1c7bee09bf33512259f367fb2c8a0fb9ab81b30eb` | `FDOC + FPRV`, `DESFACT = 2`, `DEST = 0`, neto `DBRUTO - DDESC` |

Ambas rutas calculan mes y año a partir de `FDOC.DFECHA`. En PostgreSQL
las bajas web aportan cero si coinciden compañía, `DSEQ` y folio. El
detalle conserva la atribución de `FAXINV.PRVSEQ` y el resumen usa
`FDOC.PRVSEQ`. Se conservan los signos de las devoluciones.

Con MySQL deshabilitado, la baja de `RA09214` redujo febrero de 2025 de
48 a 42 unidades para `01629163` y de $342,584.21 a $341,710.91 en el
resumen de `35341`. Al reproducir por separado los ceros de la baja
nativa, ambos cortes devolvieron las mismas cifras. El MySQL de German
confirmó 42 unidades y $341,710.91 con la baja nativa. `30003` no tiene
resultados en ambas rutas. Las pruebas automatizadas comprobaron las
devoluciones, montos con descuento, cambios de mes y año, y coincidencias
parciales de identidad que deben quedar fuera de la proyección.

El detalle de German mostró 15 unidades en enero, 42 en febrero y 57
en 2025 para `01629163`. Los totales de todas las partidas de `35341`
coincidieron con la consulta de control. La ventana nativa de resumen
**Ventas Anuales** mostró 341,712 para febrero de 2025. Una consulta
de control en MySQL reprodujo los importes visibles de cada mes al
sumar `ROUND(DBRUTO - DDESC, 0)` por documento. La API conserva el
neto con centavos y devuelve $341,710.91 para ese mes.

### Validación de la migración

El 7 de diciembre de 2026, REA recorrió las 12 consultas de Proveedores en
Chrome desde `tuvansa-erp-frontend` en `5173`, usando la API de QA en
`3018` y PostgreSQL aislado `tuvansa_erp_supplier_products_pg_qa`. Ambas
carpetas principales estaban en `feat/supplier-consultations-postgres`.
Se comprobó el acceso directo y desde **Cuentas x pagar** en el encabezado
(`ev_812bbc9146d80f06444f0ead648a3d1348ba4527bf5c170653cc78abeb21c754`).
El recorrido incluyó Saldo, Movimientos, Facturas y los dos paneles de
Productos comprados. W.I.P. mostró el motivo documentado y una tabla
vacía (`ev_7d2c4f12a480ac886074dc0154aa968a327a4eb94a78db2269dca901d7227589`).
El paquete privado quedó en `captures/20261207-supplier-consultations-postgres-rea.json`.

En German se observó el Historial de precios abierto y se recorrieron
Productos ordenados y Fill · Rate. La evidencia previa conserva la fila
agrupada de Historial de precios y los valores antes y después de la
baja nativa de `RA09214`. La lectura de German confirmó los casos de
Cotizados, Gastos y Compras anuales, con `general_log = OFF`.

El 8 de diciembre se recorrieron los cuatro paneles pendientes en una
sesión nueva de German pruebas. Se confirmaron las dos partidas de
`OA03660`.
**Compras anuales** abrió inicialmente con la fila de totales vacía.
Tras interrumpir el procesamiento con Ctrl+Break, se mostraron los
datos del detalle y se pudo abrir **Compras anuales resumen**. Los
valores de ambos paneles quedaron cotejados con MySQL y PostgreSQL.
La diferencia del panel nativo de **Gastos comprados** motivó el ajuste
descrito en su sección.

El proceso principal de API en `3000` respondió a `/health` desde
`tuvansa-erp-api`, con MySQL y el entorno privado de esa carpeta.
El proceso llevaba en ejecución desde el 3 de diciembre, antes de la
migración. Factura Digital reportó entorno sandbox, timbrado y validación
desactivados y llave sandbox vacía. La revisión se limitó a la
configuración cargada por el proceso.

La API pasó lint, compilación y las 562 pruebas de la suite con dos
workers. El frontend pasó lint, comprobación de tipos y compilación.

### Productos comprados y Productos comprados desg.

| Vista y botón | Endpoint GET | Evidencia German pruebas | Origen adaptado |
| --- | --- | --- | --- |
| Catálogo de proveedores / Productos comprados CT | `/:id/products/purchased` | `closure-rea-productos-comprados-ct-final.png` | `FAXINV + FPRV + FINV + FDOC`, agrupado por código y descripción |
| Catálogo de proveedores / Productos comprados desg. | `/:id/products/purchased-detail` | `closure-rea-productos-comprados-desg-final.png` | Las mismas partidas, en orden de `FAXINV.AISEQ` |

La consulta usa el origen indicado por `ERP_HISTORY_SOURCE`. Ambas rutas
atribuyen las partidas al proveedor de `FAXINV.PRVSEQ` y conservan
`FDOC.DEST = 0`, `FDOC.DMULTICIA = 1` y `FAXINV.AIMES = 1`.
El acumulado ordena por código y suma en SQL la cantidad facturada por
el precio de cada partida. El desglose conserva **Pzas** de `AIPZAS`.

En PostgreSQL, la lectura cruza las bajas web de recepciones históricas
en la misma consulta, por compañía, `DSEQ` y folio. La partida sigue
visible con cantidad y precio cero, y su contribución al acumulado es
cero. Las bajas nativas conservan sus valores de origen. Las devoluciones
conservan su signo.

El 7 de diciembre de 2026 se abrieron ambos paneles en German pruebas
para el proveedor `35341`. La consulta de sólo lectura en su MySQL
confirmó que las partidas de `RA09190` y `RA09214` para `01629163`
cumplían el filtro. La primera aportó 3 unidades a $145.55 por unidad,
para un importe de $436.65. La segunda tenía cantidad y precio cero.
La evidencia previa de la baja
(`20261207-german-ra09214-before.json` y `20261207-german-ra09214-final.json`)
registra el cambio de 6 a 0 en la cantidad facturada. Se verificó
`general_log = OFF`.

En la copia aislada `tuvansa_erp_supplier_products_pg_qa` de PostgreSQL
17.12, ambas rutas devolvieron HTTP 200 con MySQL deshabilitado. Al
aplicar la baja web de `RA09214`, `01629163` pasó de 63 unidades y
$9,169.65 a 57 unidades y $8,296.35. Al reproducir por separado los
ceros históricos de la baja nativa en la copia, ambas rutas devolvieron
los mismos resultados. El desglose conservó la fila de `RA09214`,
las 3 unidades y $145.55 por unidad de `RA09190` y las −495 unidades
de `MA00592`. El proveedor `30001` devolvió listas vacías. Con la baja
aplicada, MySQL y PostgreSQL coincidieron en 160 productos, 589 partidas
y $3,322,727.04 de importe total.

REA abrió ambos paneles en Chrome desde el frontend `d6e55c7` en el
puerto `5187`, con la API de QA en `3017`. El acumulado mostró 57 unidades
y $8,296.35. En el desglose, REA comprobó los valores de ambas recepciones.
En la ventana web inicial, la columna **Pzas** queda a la derecha del
área visible y se ve al maximizar. Las capturas de ambos paneles quedaron
en `captures/ui/productos-comprados-postgres-*.png`. El archivo privado
`captures/20261207-productos-comprados-postgres-rea.json` conserva los escenarios
`ev_196b0780c2e3ac6b56a3f404ea3399fd1d79b696dc7622fdc38004f6a83b1e98`
y `ev_0ccb1b726f9c64dcb6432c6438a4f5144b855a8e2abafa765a9609d9fe056002`.

### Historial de precios

La consulta adaptada reutiliza las partidas de **Productos comprados**,
con la atribución por `FAXINV.PRVSEQ` y los filtros de México. El endpoint
entrega una fila por partida en orden de `AISEQ`, con código, descripción,
cantidad, precio y fecha. La ventana web pide `?view=grouped`. Esta vista
suma las cantidades por producto y precio, y devuelve la primera fecha
en **Del.** y la última en **Al**. Ambas vistas filtran la cantidad mayor
que 1 antes de agrupar, tras proyectar las bajas web en PostgreSQL.

El 7 de diciembre de 2026, German pruebas mostró para el proveedor
`35341` y el producto `01629163` una fila agrupada de 57 unidades a
$145.55, del 16 de enero al 5 de febrero de 2025. La consulta de sólo
lectura en MySQL cotejó las 3 partidas que componen ese grupo y comprobó
que `RA09214` tenía cantidad cero. Se verificó `general_log = OFF`.
La captura nativa quedó en
`captures/ui/closure-rea-historial-precios-final-lista.png`.

En la copia aislada de PostgreSQL 17.12, con MySQL deshabilitado, el
endpoint devolvió HTTP 200. Las 548 partidas previas a la baja pasaron
a 547 tanto al aplicar la baja web de `RA09214` como al reproducir el
cero nativo por separado. La partida vigente de `RA09190` conservó
3 unidades a $145.55, la devolución `MA00592` quedó fuera y el proveedor
`30001` obtuvo una lista vacía. La prueba automatizada cubre también el
límite de 1 unidad y una cantidad fraccionaria de 1.125 unidades.

REA volvió a comprobar los dos paneles de compras antes de la integración
(`ev_c0f17af7d9fd54c6d0a115e9de6dd747ed8d35d6c2baf02346c5976d7587c00b`)
y abrió el Historial de precios nuevo en Chrome
(`ev_c95e285d987968fe404f33a544200ab53fa9283980911c08dcac2057479a79e8`).
El paquete privado quedó en `captures/20261207-historial-precios-postgres-rea.json`
y la captura web en `captures/ui/historial-precios-postgres.png`.

El cotejo de la vista agrupada en Chrome sobre PostgreSQL aislado, con
MySQL deshabilitado, confirmó 57 unidades a $145.55 para `01629163`,
del 16 de enero al 5 de febrero de 2025. La ruta por partida devolvió
las tres filas del grupo y `30001` obtuvo una lista agrupada vacía.
Evidencia REA `ev_746bb56432a1947cc4c7d5b3edc2eae4991d31c2e1ea0fbdabd8d86498e9222c`.

### Facturas

La consulta adaptada usa el origen indicado por `ERP_HISTORY_SOURCE`.
En PostgreSQL lee `FDOC` y `FPRV` de `omnis_history`. Conserva el orden
por `DSEQ`, el importe `DCANTF` y la fecha de **Pago** de `DFECHAPAGO`.
**Retraso** corresponde a `DFECHA` menos `DFECHAPEDIDO` en días, incluso
cuando la recepción se adelantó. El endpoint expone ese valor en
`delayDays` y conserva `status` para el valor de `DESFACT`.

En German pruebas, el proveedor 35341 mostró `RA09214` con importe cero,
**Pago** del 7 de diciembre de 2026 y **Retraso** de 22 días tras la baja.
La póliza pendiente se cotejó en Contabilidad. `RA09190` apareció con
$1,196.43 y 8 días de retraso, y `RA08601` mostró −2 días. La captura
nativa se guardó en `captures/ui/closure-rea-facturas-proveedor-20261207-casos.png`.

Una baja de RA registrada en la web se proyecta sobre su fila por `DSEQ` y
folio, con importe cero y su fecha de cierre cuando falta una fecha histórica
de pago. El abono K y la póliza se consultan desde **Movimientos**. El
agrupamiento de saldos sigue aportando la fecha de liquidación a su
documento de origen cuando corresponde.

Se comprobó la consulta con MySQL local y en Chrome con PostgreSQL y
MySQL deshabilitado. En la restauración aislada se probó `RA09214` con
los campos observados tras la baja nativa y, por separado, con una baja
registrada por el ERP web sobre el histórico original. En ambos casos
la respuesta fue 200 y la fila mostró importe cero, la fecha de cierre
y 22 días de retraso. REA registró los escenarios
`ev_df8e8e79ef513ac3557551eff84295e736dcbb146bba3a853ba0aa5435c142a0`
y `ev_7fbfdbef2e1d4ca5aafefa5eb5f20b15b86e32cfae4522b21eeb5c9599308ec6`.

### Saldo · Agrupar documentos

| Vista y botón | Endpoint | Evidencia y origen |
| --- | --- | --- |
| Saldo / Agrupar | `GET /:id/balance` y `POST /:id/balance/grouping` | `20261125-EPRV2-PROCEDURES.txt`, `EPRV#2/3`, `/11`, `/240` y `/422`. Lectura adaptada de `FDOC`; escritura derivada en `supplier_balance_groupings` y `supplier_balance_grouping_transfers`. |
| Movimientos / Consulta | `GET /:id/movements` | `20261124-MBASE34-35-DOCUMENTA.txt`, `MBASE/34`. Cada traslado se proyecta como dos movimientos AT con referencias recíprocas. |

En German, marcar requiere `EPRV#2-9` y Agrupar requiere `EPRV#2-13`.
La fila enfocada sin marca recibe el pendiente `DCANT` de cada origen
marcado X de la misma moneda. El origen se salda y la suma del proveedor
se conserva. Un abono previo reduce lo que se traspasa. El original
`DCANTF` se conserva. TUVANSA usa la fecha del día de la sesión y registra AT
con cuentas corrientes, sin póliza ni movimiento bancario.

El alcance web cubre documentos históricos abiertos de TUVANSA México en
pesos con tipo de cambio 1 y pendiente positivo. Las marcas X viven en la
ventana. Al confirmar se envían los identificadores y revisiones de Saldo,
con el mismo UUID para reintentar. PostgreSQL bloquea y verifica destino y
orígenes en una transacción. El auxiliar de una RA muestra el AT propio y
su documento contraparte. Facturas muestra la fecha de liquidación del
origen cuando estaba vacía. Cancelar, documentar y cambiar proveedor se
bloquean si la recepción histórica tiene un AT web. Paga sigue disponible
para los documentos locales.

Una prueba HTTP con PGlite cubre un origen de 81,784.07 con 44,225.65
pendientes, revisiones vencidas, solicitudes concurrentes, reintentos,
protección de pagos y cancelación y un fallo durante el segundo traslado.
La consulta histórica en MySQL confirmó las variantes positivas y negativas
AT en México. El POST opera sobre PostgreSQL.

En Chromium se enfocó `RA09214`, se marcó `RA09295` y se confirmó
**Agrupar**. El pendiente del destino pasó de 1,013.03 a 45,238.68, el
origen salió de Saldo y el total del proveedor se mantuvo en 592,109.65.
Movimientos mostró 44,225.65 y −44,225.65 con las referencias recíprocas.
Se descartó el PostgreSQL temporal al cerrar la prueba.

El saldo local de una recepción se obtiene restando de su cargo original los pagos vigentes de `supplier_payments`. **Saldo** conserva ambos importes y muestra los documentos web con pendiente positivo. **Movimientos** conserva el cargo de origen y muestra cada abono **PP** con su folio de cheque o transferencia y su póliza. La correspondencia del abono proviene de `EPRV#25/120`.

El selector de cuenta y el registro PP usan el catálogo efectivo de Bancos.
Incluyen cuentas de German y cuentas web habilitadas para pagos en pesos.
En MySQL 5.1, la ficha convierte a `DATE` las fechas de alta, baja, última
compra y último pago después de sustituir los centinelas por nulos.

**Movimientos → Revertir PP** consulta y registra en `GET/POST /api/accounts-payable/suppliers/:supplierId/payments/:paymentId/reversal`. Requiere motivo, confirmación y fecha dentro del periodo abierto. La contrapartida **RP** reabre el documento por el importe exacto del PP elegido. Los demás pagos conservan su efecto. Movimientos conserva el abono PP y muestra el cargo RP vinculado a su póliza de reversión.

La consulta de un PP conciliado devuelve `originalReconciliation` con ID y fecha del corte. El POST requiere el mismo `expectedReconciliationId` y una fecha igual o posterior al último corte de la cuenta. Un cambio de conciliación obliga a consultar y confirmar de nuevo. La corrección de un PP conciliado genera un cargo bancario independiente que se puede incluir en un corte posterior.

## Correspondencia visual

- La ficha conserva los bloques **Catálogo de proveedores**, **Condiciones** y **Acumulados**.
- Acciones queda a la izquierda y Consultas a la derecha, como en OMNIS.
- Los modales usan tablas compactas, scroll XY, totales y la misma fila de botones inferiores. Esos botones internos permanecen deshabilitados hasta abordar sus operaciones específicas.
- La base usada por OMNIS durante la captura era de pruebas; la API se ejecuta contra la conexión configurada en `.env`.
La prueba de un PP conciliado sobre una recepción parcial verificó el
saldo del proveedor, el vínculo a la póliza y el corte independiente
del cargo RP. Los importes y el regreso de la orden al pendiente están
en [Recepciones](../purchasing/purchase-receptions.md#recepción-parcial-pago-y-reversión).
