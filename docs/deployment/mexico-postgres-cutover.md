# Corte de México con PostgreSQL

El pase de México requiere la autorización operativa de una ventana de corte. En el ensayo, el origen local fue una copia InnoDB de PROSCAI y el destino fue una instancia PostgreSQL aislada. Los módulos habilitados para el piloto conservan sus permisos y las operaciones web siguen en el esquema `tuvansa`.

## Preparar y conciliar el histórico

1. Restaurar el respaldo de PostgreSQL de captura en una base aislada. Identificar la copia de MySQL y su fecha. Configurar una cuenta MySQL con acceso de lectura y `MEXICO_HISTORY_DATABASE_URL` para el destino del importador.
2. Ejecutar `pnpm history:import --apply <identificador-estable-del-origen> <base-PostgreSQL>`. El comando lee las tablas InnoDB con una vista consistente, conserva las claves nativas y coteja conteos, totales y agrupamientos. El resumen completo queda en `omnis_history.snapshot`.
3. Distinguir las operaciones que se habían emitido en la web de las ediciones web de un registro nativo. El importador aborta ante colisiones de identificadores o folios en las tablas de captura revisadas. Una segunda carga vuelve a leer el origen completo, incorpora los cambios desde la última copia y reemplaza el histórico en una transacción y conserva las transacciones web. La copia incluye catálogos compartidos y referencias necesarias de la base de origen. Las lecturas de cada módulo aplican su filtro de multicía.
4. Reutilizar `scripts/stage-postgres-product-catalog.ts --stage` para instalar y conciliar el catálogo de productos en una base aún sin ediciones de catálogo. Existe una apertura separada para la cancelación histórica de inventario, `scripts/stage-postgres-inventory-movements.ts --snapshot <archivo>`, que requiere las reglas y los saldos de apertura confirmados. No se debe sustituir un catálogo o apertura en operación sin conciliar los ajustes web existentes.
5. Ejecutar `pnpm history:xml --apply <base-PostgreSQL> <directorio-XML>` por cada directorio de archivos disponibles. Enlaza XML timbrados por UUID de los documentos y metadatos de México o compartidos. Conserva los bytes y SHA-256. Reporta archivos sin vínculo, formatos ilegibles y UUID con varias copias distintas para cotejo. Esos archivos no generan asientos ni acreditan el estado fiscal vigente.
6. Comparar contra OMNIS los folios y vínculos esperados del periodo, los saldos por cliente y proveedor, existencias por producto, almacén y lote, saldos bancarios, pólizas y reportes operativos. Cotejar el mayor consecutivo de cada tipo y multicía contra el histórico, `FTIPMV.TINUM` y lo emitido en la web. El control existente `pnpm pilot:cut-check` cubre las tres series del piloto con la configuración confirmada por Operación.

## Ensayar en PostgreSQL

Configurar `NEON_DATABASE_URL` hacia la copia aislada, `ERP_HISTORY_SOURCE=postgres` y arrancar sin variables `LEGACY_DB_*`. En este modo una ruta que conserve una llamada a MySQL devuelve un error de adaptador pendiente. Verificar inicio de sesión, restricciones y permisos, y los recorridos de Pedido → Remisión → Factura → Timbrado → Cobranza, Orden confirmada por 68 → Recepción → CxP → Pago, Inventarios → EI, SI y TR y Bancos → Conciliar → Imprimir Cheque.

Para un ensayo de recuperación, generar un `pg_dump --format=custom` de la copia con las operaciones web y el histórico. Restaurarlo con `pg_restore --exit-on-error` en otra base vacía. Cotejar el manifiesto, conteos, saldos y muestras. Arrancar las versiones candidatas de API y frontend contra la restauración y probar una sesión con los permisos efectivos y las lecturas críticas.

## Resultado del ensayo del 1 de diciembre

- PostgreSQL 17.12 recibió dos veces los 5,135,293 registros de 47 tablas de la copia local. La segunda carga conservó la cuenta web y el catálogo PostgreSQL de 49,179 productos. Se cotejaron los auxiliares por cliente y proveedor, inventario por producto, almacén y lote, bancos por cuenta y año, y documentos y pólizas por multicía.
- Se archivaron 17,230 archivos XML distintos enlazados por UUID. Cinco UUID tienen más de una variante y requieren cotejo. El conjunto local de `XML_FACTURAS` tenía 2,132 archivos válidos sin vínculo con el histórico de México de esta copia.
- El respaldo en formato custom se restauró en otra base local y se cotejó por manifiesto, archivo fiscal, catálogo y usuarios. La compilación web del ensayo usó el proxy local. La sesión, las restricciones de usuario y las lecturas se comprobaron con las variables MySQL ausentes y el pool deshabilitado.
- Desde el frontend de la restauración se registraron EI, TR y SI. Cada reintento conservó el folio original y se cancelaron los tres movimientos. Los PDFs web de `EI1981`, `SI1148` y `TR0004` se cotejaron también contra los nativos.
- Se verificaron las series P, O y RA en la copia restaurada con `pilot:cut-check`. Las listas y fichas de `P019407` y `OA05036` respondieron desde PostgreSQL. Se repitió la lectura de `FA25677` y `FA25678` desde la API con el histórico importado. Las cantidades, almacenes, cargos, abonos y comisiones coinciden con la evidencia de German. Las pruebas de API cubren el alta del proveedor y el bloqueo de una segunda liquidación.
- En la restauración se abrió `RA09214` con Comentarios, Cambia Prv y Piezas, con el lápiz de la barra deshabilitado. Se registró una conciliación bancaria histórica y se reintentó con la misma clave. La consulta de impresión de un cheque dado de baja devolvió el bloqueo esperado. El PDF de prueba se validó con datos sintéticos.

## Ensayo de Ventas y Cobranza

Se restauró una base de ensayo independiente en PostgreSQL 17.12 y se avanzó el ejercicio a 2026 mediante la configuración de la copia. La serie `P` partió del último folio histórico verificado, `P019407`. Se usaron tres sesiones web con permisos de captura, autorización y facturación, con `ERP_HISTORY_SOURCE=postgres`.

- Desde Pedidos se capturó `P019411` por tres unidades. La sesión de venta recibió 403 al intentar autorizarlo. La sesión con `MPED5` lo autorizó y asignó las tres unidades.
- En Facturación se registró `FAW00000004` por dos unidades y $1,160. Quedó una unidad pendiente de surtir. **Tiket > Factura** emitió `FEW00000004` con estado **Pendiente de timbrar**.
- En Clientes → Saldo se abrió **Cobrar** desde el folio FEW y se registraron $100 en `PAW00000002`. El saldo quedó en $1,060. **Ver póliza** abrió `1CW00000002` con $100 de cargo, $100 de abono y diferencia cero.
- Se repitió la solicitud del navegador para cada alta con el mismo UUID. PostgreSQL conservó un pedido, una remisión, una conversión, un cobro y una salida de dos unidades, vinculados a los folios originales. Los folios del ensayo viven en `tuvansa`.
- En otro pedido se enviaron dos solicitudes concurrentes por cada alta con el mismo UUID. Ambas devolvieron el mismo resultado. La reversión de `PAW00000003` se verificó por API. Restituyó el saldo de $696 y generó la póliza compensatoria `1CV00000001` con diferencia cero.

## Ensayo de Compras y Cuentas por pagar

El 2 de diciembre se reutilizó la restauración del ensayo de Ventas con ejercicio 2026, `ERP_HISTORY_SOURCE=postgres` y el acceso a MySQL deshabilitado. El catálogo de Tipos de movimiento aportó las series `O` y `RA`, con ancho 7 y consecutivos nativos verificados de 7 y 9299.

- El alta por API guardó `O000008` por dos unidades. El comportamiento 68 bloqueó la recepción antes de confirmar la orden. Después de confirmar las dos unidades, el alta por API guardó `RA09300` por una unidad y $580. La orden conservó una unidad pendiente y se verificó la entrada a Inventarios en el almacén 01. Las dos solicitudes concurrentes con la misma clave de cada alta devolvieron el mismo documento.
- En Chrome se abrieron ambas fichas. Desde Proveedores → Saldo → **Paga** se registró `TW00000001` por $580. El reintento devolvió el mismo pago, el saldo de la recepción quedó en cero y se verificaron el abono en Bancos y la póliza `2PW00000001`, con $580 de cargo, $580 de abono y diferencia cero.

El 3 de diciembre se restauró el respaldo de México en una base local nueva y se arrancó la API con `ERP_HISTORY_SOURCE=postgres` y el acceso a MySQL deshabilitado. Desde **Cancelar recepción** en Chrome se compensó `RA09214`. La orden `OA05036` pasó de 3,614 a 3,620 unidades pendientes y la recepción quedó con saldo cero. `RA09190`, de la misma orden, conservó su saldo de $1,196.43.

- Inventarios mostró una salida K de seis unidades del almacén 01. En el Auxiliar de la recepción y en Movimientos del proveedor se verificó la contrapartida con la póliza `3KR00000001`. La póliza mostró $1,013.03 de cargo, $1,013.03 de abono y diferencia cero.
- El reintento con la misma clave devolvió la misma cancelación. El pago PP de `RA09260`, la existencia insuficiente de `RA09280` y una fecha de compensación fuera del periodo abierto bloquearon la confirmación. Con el ejercicio 2026 en la copia, la vista previa y la confirmación bloquearon la recepción original de 2025.

### Validación de la rama consolidada con REA

El 7 de diciembre se validaron la API `525d783` y el frontend `7eef3ec` desde sus ramas `integrate/erp-consolidado`. Se restauró el respaldo de México en una base local nueva con las 47 tablas nativas y el manifiesto `omnis_history.snapshot`. La API de ensayo usó el puerto 3314, el histórico en PostgreSQL y MySQL deshabilitado. El frontend usó el puerto 5184.

- Como referencia nativa se cotejaron las exportaciones conservadas de German. `MCONTROL/6` llama a `MRECEP/25`, que descuenta el surtido mediante `MBASE/124`, ajusta el inventario, genera la contrapartida K y emite la póliza. La observación en vivo de la cancelación nativa queda pendiente de una sesión de pruebas identificada.
- REA ejecutó **Cancelar recepción** en Chrome y capturó la vista previa y el POST 201 de `RA09214` (`ev_fe0aa0f9974f1afb0b13d2d9b49a6d5f5eb56ab3b43f803fb65eb485bea2db11`). Una segunda captura abrió la póliza `3KR00000001` desde **Ver cancelación** (`ev_23b337531bc3a76b3c90a30890e4eb0387a4d3d297a27bdea7af28f54b40c596`). Las recargas que quedaron en curso al cerrar las capturas se verificaron por API. El archivo privado de evidencia quedó bajo `captures/`.
- Las consultas posteriores confirmaron saldo cero, seis unidades devueltas al pendiente de `OA05036`, salida K del almacén 01 y póliza con $1,013.03 de cargo, $1,013.03 de abono y diferencia cero. La recepción hermana conservó su saldo. También se comprobaron el reintento idempotente y los bloqueos por pago PP, falta de existencias y periodo contable cerrado. Pasaron lint, compilación y las 558 pruebas de la API.

## Bloqueos para autorizar el pase

| Requisito | Estado |
| --- | --- |
| Act. de Datos fiscales | Hace falta una versión/sesión QA que muestre la acción y permita medir el efecto en la ficha y `FYG.REGIMENES_DE_CAPITAL`. |
| CFDI | Facturama sandbox se verificó desde **Sellar**, incluyendo rechazo y recuperación del timbre tras perder la respuesta. Falta confirmar el proveedor y el contrato productivos, ensayar el complemento de pagos y verificar la cancelación fiscal con un acuse que corresponda al UUID. [Ensayo de Sellar](../modules/sales/invoices.md#sellar-una-few-en-el-sandbox) |
| Cheque en hoja preimpresa | La hoja PDF carta de prueba se cotejó con la posición del PDF nativo. Falta imprimir a tamaño real en la impresora y el papel de operación para confirmar el registro. |
| Adaptadores y ensayos de circuito | El modo PostgreSQL cubre acceso, Datos Generales, referencias de series, captura y lectura de Inventarios, Ventas hasta Cobranza y su póliza, Compras hasta Pago y su póliza, cancelación de recepciones históricas RA y Conciliar. Quedan consultas de CxC, CxP, Contabilidad y reportes previstos para el corte. Se debe repetir el ensayo con la versión candidata y el histórico operativo conciliado. |
| Conciliación de la serie P | La consulta de producción del 2 de diciembre encontró siete folios emitidos en OMNIS y en la web. `P019411` tiene vinculada la remisión web `FAW00000033`. La comprobación de corte muestra las coincidencias con sus identificadores y documentos web vinculados. |
| Ventana y respaldo operativo | Pendientes de la autorización de Operación y de identificar el destino y el respaldo definitivos. |

## Ventana operativa

1. Pausar la captura en OMNIS y la web. Comprobar que las series tengan un solo emisor. Tomar respaldos consistentes, repetir la importación con el último estado del origen y volver a cotejar contra las operaciones web.
2. Arrancar la versión aprobada con PostgreSQL. Comprobar los flujos críticos en lectura y los permisos. Con la conformidad de Operación, habilitar la operación. Vigilar las primeras capturas, timbres, saldos y folios.
3. Si falla una comprobación crítica antes de habilitar escrituras, restaurar la versión anterior. Si aparece una discrepancia con escrituras nuevas, pausar la captura y conservar esas transacciones para conciliarlas antes de cambiar de origen.
