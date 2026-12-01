# Inventarios P.T. → Consultas → Documentos

El panel abre **Consulta de movimientos de inventario** y su ventana
**Búsqueda** empieza vacía. El documento buscado se selecciona por sus
propios filtros, independientemente del producto que se estaba consultando.

| Control de Omnis 7 | Endpoint | Tablas | Procedencia |
| --- | --- | --- | --- |
| Búsqueda | `GET /api/inventories/movements` | FDOC, FCLI, FPRV | Derivada de `EINV#24/243` → `EMOVSINVFIND/100`; reglas en `/131` y lista en `/133` |
| Abrir el documento | `GET /api/inventories/movements/:id` | FDOC, FAXINV, FINV, FCLI, FPRV | Adaptación basada en el procedimiento `EINV#24/240` |
| Comentarios | `GET /api/inventories/movements/:id` | `FCOMENT.COML1` por `COMSEQFACT = FDOC.DSEQ` | Consulta de la nota del folio sin guardar cambios |
| Imprimir | `GET /api/inventories/movements/:id/actions/print` | Documento vigente, `FTIPMV`, `FCIA`, `FALMCAT`, `FLOTES` o capas web | Consulta derivada de `EINV#24/495` y `MFACT/21` con los formatos de México |
| Cancelar | `DELETE /api/inventories/movements/:id` | `tuvansa.inventory_movement_documents` y los saldos de apertura de PostgreSQL | Derivada de `EINV#24/41`, `MFACT/112` y `MCPAR03/21` |

El marcador histórico [INV_QUERY_DOCUMENTOS_RETRY](product-buttons-capture.md#inv_query_documentos_retry)
registra la apertura de `EINV#24` y consultas de sesión y configuración.
Los SELECT de la API se implementaron con los campos de la ventana y su
procedimiento. El marcador histórico no contiene los SELECT de Búsqueda.

La búsqueda acepta `document`, `date` en formato ISO, `reference`,
`reference2`, `warehouse`, `supplier`, `customer`, `page` y `pageSize`. Los
filtros de texto son por prefijo y la fecha es exacta. La búsqueda vacía
entrega cero resultados. La lista se limita a 1000 filas con `DESINV=1` y
ordena por el primer filtro activo de fecha, referencia, REF2, proveedor o
cliente. El listado usa el folio como orden predeterminado y desempata por
`DSEQ`.

El detalle usa el `DSEQ` seleccionado y presenta las líneas por `AISEQ`.
Conserva la cantidad firmada de `AICANT` y el costo unitario de `AICOSTO`.
El costo total es la suma de los costos por cantidad. `piecesText` conserva
el valor de origen de `AIPZAS`; `pieces` representa su valor numérico.

La API usa `FDOC.DITIPMV` para exponer el tipo de movimiento del encabezado.

En German, **Comentarios** mostró la nota de los folios `EI1981` y
`SI1148` en un cuadro con **OK**. Para `TR0005` abrió el mismo cuadro
vacío. Chromium reprodujo los tres resultados y el cierre del cuadro
con **OK**, conservando el folio abierto. La ficha web incluye `comment`
cuando el documento tiene una nota de origen. Una apertura PostgreSQL
o un documento web puede omitir ese campo. La consulta conserva `DFECHA`
como fecha para que MySQL 5.1 la devuelva en formato ISO. **CT** no mostró
un panel para la entrada `EI1981`.

## Documentos → Imprimir

**Imprimir** controla el permiso `EINV#24/495` en German, carga el `DSEQ`
actual y llama a `MFACT/21`. La variante con Shift envía el reporte a
pantalla. Para México, `FTIPMV.TIREPNAME` tiene `QTUVANSA007` en EI y TR
y `QTUVANSA002` en SI. Los tres tipos tienen cero copias adicionales
y usan el dispositivo predeterminado.

`FORMATOS.LBR` contiene los rótulos de ambos reportes, incluidos almacén,
fecha, referencia, número de partida, cantidad, código, descripción, costo
unitario, importe, comentarios, total y firmas. Las definiciones están en las páginas
`0x979–0x9E1` para `QTUVANSA007` y `0x892–0x8FA` para `QTUVANSA002`.
La evidencia está vinculada al SHA-256
`E27867BD2FEE8FE74DC39043783F29F0FB9ABCC76A0D926F30F928E9174BA0C5`.
Procedimientos exportados el 20 y 23 de noviembre de 2026 en
`20261120-EINV24-FIELDS-AND-PROCEDURES.txt` y
`20261123-MFACT-SALES-PROCEDURES.txt`.

La vista previa web cubre EI, SI y TR vigentes de México con sus formatos
configurados. Relee el folio con sus partidas en el orden de la ficha, conserva
el signo de la cantidad y calcula el importe como cantidad por costo.
El pedimento, la fecha y la aduana se resuelven mediante el `LOSEQ` histórico
o el identificador de la capa PostgreSQL. La API devuelve la fecha como
texto ISO, también al consultar `FLOTES.LOFECHA` en MySQL 5.1. El navegador abre su diálogo de
impresión al confirmar la vista previa. En TR muestra el almacén origen
desde `FDOC.DREFERELLOS`, el destino desde `FDOC.DALMACEN` y el almacén de
cada partida. La operación es de lectura.

Se comprobaron por lectura MySQL `EI1981` con `QTUVANSA007` y `SI1148`
con `QTUVANSA002` y pedimento. Chromium abrió ambas vistas previas
desde Documentos y ejecutó Imprimir para `SI1148` y `TR0004`. El botón
quedó deshabilitado para `TR0005`, cancelado, y su consulta de impresión
devolvió `422`. Un `TRW` creado mediante la API con PGlite en memoria
devolvió las dos partidas y el total neto de `0.00`.

En German, **Documentos** aplica la búsqueda `SFACT` con la condición
`DSEQ = [#40]` (`closure-tr-print-sfact-rule.png`). La impresión desde la
pantalla de captura de **Traspasos** usa su propio filtro
`AICANT > 0` en `EINV#17/405` para el flujo habitual de México.
La definición archivada de `QTUVANSA007` usa la cantidad firmada, el importe
por partida y su acumulado. La vista previa web de `TR0004` incluye cuatro
partidas ordenadas por `AISEQ`, con dos salidas de `13` y dos entradas a
`01`, y suma un importe neto de `0.00`.

El 25 de noviembre de 2026, la ficha nativa de `TR0004` mostró las cuatro
partidas (`closure-tr-print-open-tr0004.png`). Shift + **Imprimir** llegó a
`MFACT/21`. German devolvió `[E101201] Unable to find format QTUVANSA007`
en `Set report name [TIREPNAME]`, incluso con una copia de `FORMATOS.LBR`
abierta en la sesión. Se observó el mismo error con `EI1981`
(`closure-20261125-inv-ei-print-preview-settled.png`). En esa sesión
quedó pendiente la comparación del traspaso con la salida nativa.

El cotejo de las fichas de German con `GET /api/inventories/movements/:id/actions/print`
confirmó este orden, los almacenes y el signo de inventario de cada cantidad.

| Folio | Formato | Partidas en orden (almacén, cantidad de inventario) | Total de vista previa |
| --- | --- | --- | ---: |
| `EI1981` | `QTUVANSA007` | `01301157` (`01`, +12.38) | 4,555.45 |
| `SI1148` | `QTUVANSA002` | `01302290` (`01`, −1,620.00) | 1,867,293.00 |
| `TR0004` | `QTUVANSA007` | `01301070` (`13`, −12.38), `01301070` (`01`, +12.38), `01301135` (`13`, −1,513.80), `01301135` (`01`, +1,513.80) | 0.00 |

`TR0004` suma 1,526.18 unidades por lado. El cotejo usa las fichas
`closure-20261125-inv-ei-confirmed-native.png`,
`closure-approved-plan-si-loaded-confirmed-settled.png` y
`closure-tr-print-open-tr0004.png`. La distribución impresa de EI y TR
sigue pendiente para estos folios por `E101201`. En `SI1148`, el intento
de vista en pantalla con Shift no produjo una salida visible en esa sesión.

Se volvió a localizar el catálogo de los dos formatos en
`C:\PROSCAI\FORMATOS - copia.LBR` y `C:\PRUEBAS\FORMATOS--.LBR`.
Los PDF históricos de `EI1664`, `SI1034` y `SI1056` confirman el orden
de **Referencia** o **Salida de**, almacén y partidas. El pedimento sale
bajo la descripción. El pie muestra cantidad total, fecha, comentarios,
importe total y firmas. Ambos formatos muestran cantidades e importes
con dos decimales. El costo unitario usa cuatro decimales en
`QTUVANSA007` y dos en `QTUVANSA002`.

La ficha y la respuesta API contienen el signo de inventario. La vista
previa de `QTUVANSA002` invierte la cantidad y el importe para presentar
las salidas en positivo, como en los PDF de `SI1034` y `SI1056`. La
inversión conserva el sentido relativo de las partidas de signo contrario.
Falta una referencia impresa de una partida de corrección con cantidad
positiva en el respaldo. El importe total de impresión suma importes
redondeados por partida. Esa suma reproduce `146,154.43` en `EI1664`,
`221,859.80` en `SI1034` y `206,941.64` en `SI1056`.

En Chromium, **Documentos → Imprimir** abrió seis folios con lectura del
respaldo MySQL y una sesión web de prueba. Se compararon las partidas,
almacenes, cantidades e importes de la vista previa. Se comprobó la
invocación de impresión del navegador al confirmar en los seis folios.
El cotejo posterior de los PDF históricos de `EI1664` y `SI1034` confirmó
los encabezados grises, las líneas verticales de la tabla, el signo
monetario junto a costo e importe y los recuadros de totales y firmas.
La vista previa web incorporó esos elementos. En Chrome se repitió la
impresión simulada de los seis folios, se verificó el total neto cero y
los dos almacenes de `TR0004`, y `TR0005` conservó el rechazo `422`.

German volvió a mostrar las cuatro partidas de `TR0004`, con 1,526.18
unidades por cada lado. Con una copia de `FORMATOS.LBR` seleccionada
como biblioteca de diseño, **Documentos → Imprimir** volvió a mostrar
**Unable to find format QTUVANSA007** en `MFACT/21`. Queda pendiente
obtener la salida nativa de `EI1981`, `SI1148` y `TR0004` directamente de
German.

El 1 de diciembre se repitió **Shift + Imprimir** para `TR0004`. La
biblioteca activa era una copia de `C:\PROSCAI\FORMATOS.LBR` verificada
por SHA256 y contenía `QTUVANSA007`. La ejecución se detuvo de nuevo en
`MFACT/21`, en **Set report name**, con `E101201`. La copia de formatos
estaba abierta y la ejecución terminó sin salida. Evidencia en
`captures/ui/closure-truck-ac-print-tr-native-state.png`.

### Resolución del formato de TR0004

`EINV#24/495` entrega el `DSEQ` del movimiento a `MFACT/21`. La rutina
lee `FTIPMV.TIREPNAME` y ejecuta **Set report name** antes de elegir
el dispositivo o llamar a `INICIO/63`. Ese último procedimiento usa
la biblioteca externa `FE` cuando el reporte ya está calificado y está
configurada esa integración. El fallo `E101201` observado ocurre antes
de ese paso. En el navegador de formatos, la copia de `FORMATOS.LBR`
muestra `QTUVANSA007` como formato de entrada de mercancía. Ese es el
nombre configurado para el tipo TR de México. El mismo navegador muestra
`QTUVANSA003` con una descripción de traspaso. La prueba conserva
`QTUVANSA007` porque es el formato activo de `FTIPMV`.

La búsqueda literal de nombres en el archivo de la biblioteca German
que estaba ejecutándose encontró `QCFDG88_33`. Los nombres
`QTUVANSA007` y `QTUVANSA002` estaban en `FORMATOS.LBR` y faltaban
en German. El SHA-256 de German tras cerrar esa sesión era
`3d3451a8e6cde74945e8ade7c9e8e24cf1c162aa8d703cad68177f6738eed459`.

Como control, **Shift + Imprimir** en el folio `FE0060418` llegó a
`MSQLREP/102` con `QCFDG88_33`. Se detuvo con `E108139` al seleccionar
el archivo principal `[UMFILE]`, después de resolver el formato. Evidencia
en `captures/ui/closure-tr-pdf-positive-result.png`.

En la copia de QA, se calificó el formato de TR como
`FORMATOS.QTUVANSA007` en `MFACT/21`. La copia se abrió desde
`C:\PROSCAI`, se conectó a la base local y se inició sesión en México.
Con `FORMATOS.LBR` abierta, **Shift + Imprimir** en `TR0004` superó
la resolución del formato. Llegó a `MSQLREP/102` y se detuvo con el
mismo `E108139` del control, en `[UMFILE]`. Evidencia en
`captures/ui/closure-tr-pdf-qualified-result.png`.
`MSQLREP/100` obtiene `UREP` mediante `$clib.$reports.[sys(80)]`
y asigna `UMFILE` desde `UREP.$head.$mainfile`. Esta búsqueda sigue
partiendo de German aunque el reporte seleccionado pertenezca a
`FORMATOS`. Evidencia en `captures/ui/closure-tr-pdf-msqlrep-100-report-ref.png`.
Durante la ejecución, `sys(80)` devolvió `QTUVANSA007`, con lo que
`UREP` quedó sin una clase de reportes y `UMFILE` quedó vacío.
Evidencia en `captures/ui/closure-tr-pdf-diag-runtime-values.png`.
La referencia directa a `FORMATOS` devolvió `FAXINV` como archivo
principal de `QTUVANSA007`. Evidencia en
`captures/ui/closure-tr-pdf-direct-ref-probe-runtime.png`.
Al resolver `UREP` en esa biblioteca para el reporte de TR, la vista
previa nativa abrió con cuatro renglones. Mostró el encabezado estático,
el logotipo y las columnas, con el folio y los códigos vacíos y las
cantidades e importes en cero. El documento consultado en German
conservaba sus datos. Evidencia en
`captures/ui/closure-tr-pdf-native-rendered.png`.
Se guardó el PDF estructural directamente desde OMNIS con Microsoft
Print to PDF en
`captures/tr-print-formatos-20261201/TR0004-QTUVANSA007-nativo-campos-sin-vincular.pdf`.
La extracción del texto confirmó los cuatro renglones con ceros y el
folio vacío. El archivo sirve para revisar la estructura del formato.
`INICIO/76` describe cómo PROSCAI sincroniza registros y campos de
memoria con la biblioteca `FE` mediante sus procedimientos receptores
`STARTUP/36` y `/37`. En `FORMATOS` se encontró la utilidad de
renombrado y las llamadas dirigidas a `FE`, sin identificar un receptor
equivalente. La salida de `FORMATOS` aún requiere resolver ese enlace de
datos para poder cotejar el PDF nativo del folio con el web.

La función **Library File Tools → Copy** de OMNIS 7 permite copiar
formatos. Las copias de `FORMATOS.LBR`, sus dos variantes locales y
la biblioteca con el formato integrado solicitaron la contraseña de
biblioteca al abrirlas para esta operación. Ninguna clase se copió.
Evidencia en `captures/ui/closure-tr-copy-formatos-no-startup.png`,
`closure-tr-copy-alternate-a-state.png`,
`closure-tr-copy-alternate-b-state.png` y
`closure-tr-copy-bundle-no-startup.png`.

En otra copia de German, `MSQLREP/156` conservó el `SELECT` y probó
calificar los destinos de los 18 campos host con `FORMATOS`. El
depurador confirmó `TICLA=TR` y los campos de cabecera y partida,
incluido `AICANT`, pero la biblioteca de formatos abierta en ejecución
expuso cero objetos de archivo. Los destinos quedaron sin calificar y
la vista previa mantuvo los cuatro renglones con valores vacíos o en
cero. Evidencia en `captures/ui/closure-tr-map-target-formats-tail-result.png`
y `closure-tr-map-runtime-verdict.png`.

En el primer renglón, después de `Fetch` y antes de `Print record`,
German tenía `DNUM=TR0004`, `ICOD=01301070` y `AICANT=-12.380`.
La lectura de `FORMATOS.FAXINV.AICANT` quedó vacía incluso después de
un `Calculate` explícito hacia ese campo. Evidencia en
`captures/ui/closure-tr-map-fetched-local-values.png` y
`captures/ui/closure-tr-map-buffer-after-qualified-calculate.png`.
En esas sesiones aún faltaba un contexto que alimentara los campos
del formato. La sesión de German abierta por el operador permitió
verificar la ruta de diseño e imprimir con datos.

Chromium generó `captures/ui/closure-tr0004-web-preview-code-width.pdf`
con los datos del endpoint local de solo lectura para `DSEQ=115003`.
La extracción del PDF mostró los dos códigos `01301070` completos
después de ajustar el ancho de **Código**. Se verificó que un código
largo conserve el ajuste dentro de su celda. El encabezado mostró
origen `13` y destino `01`.

| Orden | Código | Almacén | Cantidad | Costo unitario MXN | Importe MXN |
| ---: | --- | --- | ---: | ---: | ---: |
| 1 | `01301070` | `13` | −12.38 | 2,561.0244 | −31,705.48 |
| 2 | `01301070` | `01` | 12.38 | 2,561.0244 | 31,705.48 |
| 3 | `01301135` | `13` | −1,513.80 | 187.3844 | −283,662.50 |
| 4 | `01301135` | `01` | 1,513.80 | 187.3844 | 283,662.50 |

La cantidad y el importe netos quedaron en 0.00. La consulta nativa
del mismo folio confirmó las cuatro partidas, los almacenes, los
costos unitarios y el saldo de cantidad. Evidencia en
`captures/ui/closure-tr-pdf-clone-tr-loaded.png`.

El commit `5d6e99f` llevó el ajuste a la rama que sirve el frontend local
en `localhost:5173`. Chromium recorrió **Documentos → Imprimir** desde
esa instancia con un servidor de QA de solo lectura para las consultas.
Guardó `captures/ui/closure-tr0004-frontend-5173.pdf`. La extracción
del texto confirmó los códigos completos, los almacenes, los signos y
el saldo neto de 0.00.

#### Cotejo con el PDF nativo de TR0004

El operador indicó abrir German de pruebas, cancelar el diálogo de
inicio y escribir `QTUVANSA007` en un buscador. En la sesión que dejó
abierta, se hizo clic derecho sobre el texto en **Encuentra producto**
sin ejecutar la búsqueda y se eligió **Modify**. OMNIS identificó
`Report QTUVANSA007` y mostró el diseñador con `DNUM`, `DALMACEN`, `ICOD`
y los campos de detalle. Evidencia en
`captures/ui/closure-tr-operator-context-menu.png` y
`captures/ui/closure-tr-operator-designer.png`.

En la misma sesión de México, **Documentos → Shift + Imprimir** abrió
el reporte con los datos de `TR0004`. Se guardó en Microsoft Print To PDF
como `captures/tr-print-formatos-20261201/TR0004-QTUVANSA007-nativo-German-3524.pdf`.
Se cotejaron las cuatro partidas con el PDF web de `localhost:5173`.
Coincidieron el folio, la fecha de entrada, los códigos, el orden, las
cantidades con signo, los costos unitarios, los importes y el total
neto de `0.00`.

El PDF nativo imprime `01` en el encabezado. La consulta nativa muestra
`13`, `01`, `13`, `01` por renglón y confirma el origen y el destino
que la web rotula en el encabezado. El PDF nativo lleva el título
**TRASPASOS ENTRE ALMACENES** y descripciones con prefijos de producto
como `TSC1440 - 2 -`. La web usa **Traspaso de material** y las
descripciones de la consulta. El diseño del reporte se consultó sin
guardar cambios.

#### Cotejo de entrada y salida en German

En la misma sesión de México se guardaron `EI1981` con `QTUVANSA007`
y `SI1148` con `QTUVANSA002` en `captures/tr-print-formatos-20261201`.
La entrada imprime el código `01301157`, cantidad 12.38, costo 367.9684,
importe y total 4,555.45. La salida imprime el EAN `TCC11/480TME2`,
cantidad 1,620.00, costo 1,152.65, importe y total 1,867,293.00.
También imprime el pedimento `244316004008225`, fecha 26/12/2024
y aduana `430`. Los dos encabezados muestran el almacén `01`.

En el diseñador, `QTUVANSA007` imprime el código `ICOD` y forma
la descripción de las partidas con `IEAN`, `IMONEDA` e `I2DESCR`.
`QTUVANSA002` enlaza su columna Código a `IEAN` y usa `I2DESCR`
para la descripción. Evidencia en
`captures/ui/closure-tr-pair-description-first-calculation.png`
y `closure-tr-pair-si-native-design.png`.

La API amplía la respuesta de impresión con el título efectivo
`FTIPMV.TIDESCR` y `printedCode` cuando Salida tiene un producto
histórico. Mantiene `productCode` como código de inventario. La lectura
derivada consulta una vez `FINV` y la primera descripción `FINV2.I2DESCR`
de cada producto histórico del folio. Las partidas sin esa descripción
conservan su descripción registrada. El PDF web ajusta el texto al ancho
de la columna y conserva las etiquetas de origen y destino para TR.

Chromium recorrió **Documentos → Imprimir** en `localhost:5173` con
los datos de QA de solo lectura. Los tres PDF web quedaron en
`captures/ui/closure-{ei1981,si1148,tr0004}-frontend-5173-native-fields.pdf`.
La extracción del texto confirmó los títulos, códigos, descripciones,
pedimento, importes y totales de los folios. Cada reporte salió en una
página. Los cambios están integrados localmente en API `6bcf4ae` y
frontend `e4d0919`.

### Evidencia histórica de CT

La consulta por color y talla queda fuera del alcance vigente de TUVANSA
México. **CT** pide el permiso `EFACT#13/38` y abre `EFACT#6AA`, el formato
de factura por color y talla. La consulta histórica de México no encontró
partidas vigentes de EI, SI o TR asociadas a un producto con `FINV.ICT`
activo. German tampoco mostró un panel al pulsar CT con `EI1981`.

## Prueba de cancelación en Omnis 7

En la biblioteca German de pruebas, el documento `EI1000` (`DSEQ=65047`)
tenía una partida del producto `01300935` con entrada de 2, costo unitario
de 5,777.0850 y costo total de 11,554.17. **Cancelar** pidió confirmación,
mostró **Eliminando movimientos** y terminó en **El documento ha sido
eliminado**. Al aceptar el mensaje, la ventana quedó vacía. Al volver a
buscar el folio, se pudo abrir el mismo encabezado con la partida de tipo
`K`, sin cantidad y con costo cero.

El procedimiento `EINV#24/41` comprueba `DESINV` y `DESFACT`, confirma con
el usuario y recorre las partidas del folio. `MFACT/112` revierte
`FINV.ISTKACT` y `FINV.ISTKPZS`, llama a `MCPAR03/21` y marca el auxiliar
`FAXINV` con `AITIPMV='K'`, cantidad, costo y precio en cero y, para la
compañía probada, piezas en blanco. `MCPAR03/21` deriva la actualización
de almacén a `INICIO/51` cuando corresponde. Otros flujos aplican efectos
en lotes, capas de costo o tránsito. Esta descripción proviene de la
prueba visual y de los procedimientos de la biblioteca. Los comandos de
PostgreSQL son una implementación derivada.

## PostgreSQL

La anulación revierte en una transacción las cantidades y piezas del
producto y, si la apertura lleva saldos por almacén, sus cantidades. Conserva
la versión original y el detalle con partidas `K`. El folio se mantiene en
la búsqueda para consulta histórica y su detalle indica que ya está anulado.
El primer `DELETE` y sus reintentos devuelven `204`. Un documento que carece
de los saldos o de las reglas necesarias se rechaza con `409` antes de
afectar el inventario. Las partidas con lotes, los efectos de capas y los
flujos de tránsito requieren validación adicional. El `GET` de detalle
indica cuándo el botón puede usarse mediante `cancellationAvailable` y
`cancellationReason`.

El valor predeterminado de `INVENTORY_MOVEMENTS_SOURCE` es `mysql` y habilita
la consulta en PROSCAI. El cambio a `postgres` usa los documentos y saldos
cargados en `NEON_DATABASE_URL`. Prepara una apertura conciliada antes del
cambio. El siguiente comando instala la migración `003_inventory_movements`
y carga la apertura una sola vez.

```powershell
pnpm exec tsx scripts/stage-postgres-inventory-movements.ts --snapshot archivo-de-apertura.json
```

En la prueba de noviembre con PostgreSQL habilitado se usó una copia
temporal del histórico `EI2096`. Desde **Documentos → Buscar → Cancelar**,
existencias, piezas y cantidad por almacén pasaron de cinco a tres. Las
partidas quedaron tipo `K` con importes y cantidades en cero. Dos
solicitudes de cancelación devolvieron `204`. Se retiró la copia y se
verificó que el documento de apertura original conservaba su estado.

El archivo contiene `policy` con `warehouseTracking`, `layerEffects` y
`transitEffects`, `documents` con `header`, `lines` y `totals` del detalle,
`products` con `productId`, `quantity` y `pieces`, y `warehouses` con
`productId`, `warehouse` y `quantity`. Los saldos usan cadenas decimales.
Si una regla se desconoce, usa `null` y el sistema bloqueará la anulación.
El selector afecta únicamente esta ventana. El catálogo y las consultas
de existencias de otros módulos conservan sus fuentes actuales.

## Inventarios → Movimientos

| Control de Omnis 7 | Endpoint | Tablas | Procedencia |
| --- | --- | --- | --- |
| Inventarios → Movimientos | `GET /api/inventories/movements/capture` | FCIA, FTIPMV, FALMCAT | Derivada de `MINV/1`, `EINV#3/401`, `EINV#3/411` y `EALM#1/240` |
| OK | `POST /api/inventories/movements` | FINV, FALM, FDOC de lectura, `tuvansa.inventory_adjustments`, `tuvansa.inventory_adjustment_stock` | Derivada de `EINV#3/401–402` |
| Consultas → Documentos → Cancelar EI/SI web | `DELETE /api/inventories/movements/:id` | `tuvansa.inventory_adjustments`, `tuvansa.inventory_adjustment_stock` | Derivada de la cancelación observada de `EI1000` |

La edición de pruebas de Omnis 7 inicia `EINV#3` con EI y toma el signo de
`FTIPMV.TIAFINV`. La configuración local de TUVANSA confirma EI Entrada de
inventario `+1` y SI Salida de inventario `−1`. La cantidad se captura en la
unidad base. Omnis propone `ILISTA5 + IADVALOREM` como costo unitario. La API
acepta el costo capturado con cuatro decimales.

La API aplica el alcance de almacenes de captura configurado y habilita los
almacenes ordinarios de la compañía. Los usuarios de Omnis están delimitados
en `TIUSUARIOS` y `CATUSUARIOS`. La sesión web usa la política de acceso de
la API y no identifica al operador por esos nombres históricos. La captura
admite productos activos en unidad base, incluidas las entradas y salidas
con PEPS automático de TUVANSA México. La captura manual de pedimentos y
los productos con control de piezas siguen en sus flujos dedicados.
Los productos web nuevos requieren **No manejar capa** en **Otros**
para registrar EI, SI o TR.

El POST requiere `requestKey` para reintentos. Permite usar un folio con el
prefijo del tipo o dejar que PostgreSQL genere `EIW…` o `SIW…`. Los folios
se comparan con los existentes y no incrementan `FTIPMV.TINUM`. La fecha
se propone con la zona horaria de México. La salida suma las partidas por
producto y valida disponibilidad del almacén con las asignaciones y los
movimientos locales. El alta y la cancelación comparten el bloqueo de
existencias utilizado por Pedidos y Compras.

Cancelar una entrada exige que la cantidad todavía esté disponible. Cancelar
una salida repone la cantidad. El documento conserva el mismo folio y se
puede consultar con las partidas `K` en cero. PostgreSQL conserva el original
y los movimientos de stock firmados de aplicación y cancelación. Las consultas
de documentos incluyen los folios web con ambas fuentes de lectura.

### Entradas y salidas con PEPS

German de pruebas confirma PEPS automático con las posiciones 24, 45 y 51
de `FCIA.CIACOMPORTA` activas y las posiciones 46, 67, 75 y 94 inactivas.
`MCPAR03/21` usa capas en los productos con `INOCAPAS` distinto de 1.

- **Entrada (EI).** `MCPAR03/28` y `/51` abren una capa con saldo inicial,
  folio y almacén. Con el encabezado de pedimento vacío, la capa usa lista 5,
  advalorem y datos de importación de `FINV`. El costo registrado en la
  partida puede ser distinto al de la capa.
- **Salida (SI).** `MCPAR03/33` y `/37` recorren las capas por `LOKEY` en la
  cola del producto y separan la partida por `LOSEQ` al consumir varias.
  TUVANSA tiene la posición 94 desactivada, por lo que la cola es común entre
  almacenes. La salida descuenta el almacén elegido y se registra a
  `ILISTA4 + IADVALOREM`, incluyendo la valoración generada por las
  recepciones con PEPS.
- **Anulación.** `MFACT/112` y `MCPAR03/35` restituyen las cantidades por
  `LOSEQ`, conservan la cantidad inicial y asignan una nueva clave al
  reactivar una capa agotada. La API exige el saldo completo de la capa
  antes de anular una EI y aplica ambas actualizaciones en una transacción.

`FLOTES` se lee en MySQL y se complementa con
`tuvansa.inventory_adjustment_layers` y
`tuvansa.inventory_adjustment_layer_stock` en PostgreSQL. Los paneles
**Lotes** y **UEPS / PEPS** consultan el saldo combinado. La captura web
con capas cubre EI y SI, y la anulación cubre sus folios web.

## Inventarios → Traspasos

`MINV/2` abre `EINV#17` en el flujo multi-almacén. `EINV#17/401` guarda un
folio `FDOC` cuando `CIACOMPORTA[94]=0` y registra el destino en `DALMACEN`
y el origen en `DREFERELLOS`. `/402` genera una partida negativa en el
origen y una positiva en el destino, ambas con el costo capturado. En
`TR0004` (`DSEQ=115003`), el almacén `13` tiene −1,526.18 unidades y el `01`
tiene +1,526.18 en el mismo folio, con costos opuestos en el auxiliar.
`/411` propone `ILISTA4 + IADVALOREM` con el costeo promedio vigente en
TUVANSA y comprueba `ALMCANT − ALMASIGNADO` en el origen.

`GET /api/inventories/movements/capture` oferta TR cuando hay al menos dos
almacenes habilitados y la configuración corresponde a un traspaso ordinario
de un solo folio. El POST usa `type: "TR"`, `warehouse` para el origen y
`destinationWarehouse` para el destino. La API propone `TRW…` y conserva
ambas partidas con sus almacenes. **Documentos** encuentra el TR por el
código de ambos almacenes y **Auxiliar** refleja cada signo en su almacén.
El costo tiene cuatro decimales y el efecto neto de cantidad y costo es cero.
La operación aplica a productos en unidad base, incluidos los que usan
PEPS automático en TUVANSA. El destino y el origen usan el mismo costo
capturado o el promedio vigente más advalorem, incluida la valoración
generada en las recepciones web. `FTIPMV.TR` tiene efecto de inventario y
flags de Cuentas por cobrar, ventas, bancos y fiscal en cero.

Para el PEPS global con `CIACOMPORTA[94]=0`, `EINV#17/402` envía las
dos partidas con `PSOLOALM=1`. La captura web registra el saldo por
almacén con `lotId=0` en ambas partidas. Las salidas desde el almacén
destino usan la cola PEPS común del producto.

`EINV#24/41` recorre todas las partidas del folio y aplica `MFACT/112`.
En `TR0001` (`DSEQ=37842`) las dos partidas de `01` y `13` conservan tipo
`K`, cantidad cero y costo cero. En la web, el `DELETE` requiere las
existencias libres del destino para regresar el traspaso. Registra los dos
deltas inversos, conserva el detalle original y muestra las partidas `K` con
el mismo folio. El registro y la cancelación bloquean ambos almacenes en el
mismo orden y se aplican en una sola transacción de PostgreSQL.

Al cancelar un TR con PEPS global activo, la entrada de la reversión crea
una capa con el folio y el almacén de destino del TR. La salida descuenta
de la cola global en orden PEPS. Las partidas `K` conservan las referencias
a las capas afectadas y la salida usa una partida por capa si necesita
varias. El alta original queda guardada con sus cantidades y costos.
La lógica deriva de `MFACT/112` y `MCPAR03/21, /28, /33, /37`.

| Vista | Botón | Endpoint | Evidencia | Tablas |
| --- | --- | --- | --- | --- |
| Inventarios → Documentos | Cancelar | `DELETE /api/inventories/movements/:id` | `tr-sistemas-cancelado.json` y procedimientos de German | `FAXINV`, `FALM`, `FLOTES` en German. `inventory_adjustments`, `inventory_adjustment_stock`, `inventory_adjustment_layers` e `inventory_adjustment_layer_stock` en PostgreSQL |

La reversión bloquea los almacenes y la cola PEPS de cada producto.
Existencias, capas y partidas `K` se guardan juntas. Repetir el DELETE
responde `204` y conserva el resultado de la primera cancelación.
Si se consume una capa de recepción, la recepción requiere recuperar el
saldo de esa misma capa para poder cancelarse.

### Prueba nativa de un traspaso PEPS global

El 24 de noviembre de 2026, el usuario de pruebas **SISTEMAS** en México
registró en German el folio `TR0005` (`FDOC.DSEQ=346526`, fecha 31/12/2025)
por una unidad del producto `01511263` del almacén 01 al 12. Después
canceló ese folio desde **Inventarios → Documentos → Cancelar**.

| Momento | Existencias 01 | Existencias 12 | Capas PEPS globales |
| --- | ---: | ---: | --- |
| Antes | 5 | 0 | 17836: 5 unidades |
| Alta | 4 | 1 | 17836: 5 unidades |
| Cancelación | 5 | 0 | 17836: 4 unidades, 18118: 1 unidad |

La entrada de la reversión creó la capa `18118` con `LODOC='TR0005'`,
`LOALM='12'` y costo unitario de 159.4801. La salida consumió una unidad
de la capa anterior `17836` de `RA09139`. Los dos renglones de
`FAXINV` quedaron con tipo `K`, cantidad y costo cero, y referencias a
las capas `18118` (almacén de la partida 01) y `17836` (partida 12).
El total del producto y el saldo global de las capas quedaron en cinco
unidades. El encabezado conservó `DCANCELADA=0`.

Evidencia local: `tr-sistemas-antes.json`, `tr-sistemas-registrado.json`,
`tr-sistemas-cancelado.json`, `20261124-tr-sistemas-registrado.png` y
`20261124-tr-sistemas-baja-confirmada.png`. La captura previa
`20261124-native-transfer-tr-user-blocked.png` registra el rechazo de
`TR` al probar con el perfil anterior.

Las pruebas web verifican el bloqueo por existencia libre insuficiente
en el destino, el ajuste de capas después de recuperar esa existencia,
la cancelación que consume varias capas y la respuesta a un DELETE repetido.
En PostgreSQL de pruebas, `TRW00000019` regresó las existencias de 01 y 12
de 4 y 1 a 5 y 0, consumió una unidad de la capa que encabezaba la cola
en ese momento y creó otra en el 12. Dos DELETE simultáneos devolvieron
`204` y aplicaron una sola reversión. Se retiró el folio temporal al terminar.
