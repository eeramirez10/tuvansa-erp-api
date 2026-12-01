# Corte de México con PostgreSQL

El pase de México requiere la autorización operativa de una ventana de corte. En el ensayo, el origen local fue una copia InnoDB de PROSCAI y el destino fue una instancia PostgreSQL aislada. Los módulos habilitados para el piloto conservan sus permisos y las operaciones web siguen en el esquema `tuvansa`.

## Preparar y conciliar el histórico

1. Restaurar el respaldo de PostgreSQL de captura en una base aislada. Identificar la copia de MySQL y su fecha. Configurar una cuenta MySQL con acceso de lectura y `MEXICO_HISTORY_DATABASE_URL` para el destino del importador.
2. Ejecutar `pnpm history:import --apply <identificador-estable-del-origen> <base-PostgreSQL>`. El comando lee las tablas InnoDB con una vista consistente, conserva las claves nativas y coteja conteos, totales y agrupamientos. El resumen completo queda en `omnis_history.snapshot`.
3. Distinguir las operaciones que se habían emitido en la web de las ediciones web de un registro nativo. El importador aborta ante colisiones de identificadores o folios en las tablas de captura revisadas. Una segunda carga del mismo origen reemplaza la copia histórica en una transacción y conserva las transacciones web. La copia incluye catálogos compartidos y referencias necesarias de la base de origen. Las lecturas de cada módulo aplican su filtro de multicía.
4. Reutilizar `scripts/stage-postgres-product-catalog.ts --stage` para instalar y conciliar el catálogo de productos en una base aún sin ediciones de catálogo. Existe una apertura separada para la cancelación histórica de inventario, `scripts/stage-postgres-inventory-movements.ts --snapshot <archivo>`, que requiere las reglas y los saldos de apertura confirmados. No se debe sustituir un catálogo o apertura en operación sin conciliar los ajustes web existentes.
5. Ejecutar `pnpm history:xml --apply <base-PostgreSQL> <directorio-XML>` por cada directorio de archivos disponibles. Enlaza XML timbrados por UUID de los documentos y metadatos de México o compartidos. Conserva los bytes y SHA-256. Reporta archivos sin vínculo, formatos ilegibles y UUID con varias copias distintas para cotejo. Esos archivos no generan asientos ni acreditan el estado fiscal vigente.
6. Comparar contra OMNIS los folios y vínculos esperados del periodo, los saldos por cliente y proveedor, existencias por producto, almacén y lote, saldos bancarios, pólizas y reportes operativos. Cotejar el mayor consecutivo de cada tipo y multicía contra el histórico, `FTIPMV.TINUM` y lo emitido en la web. El control existente `pnpm pilot:cut-check` cubre las tres series del piloto con la configuración confirmada por Operación.

## Ensayar en PostgreSQL

Configurar `NEON_DATABASE_URL` hacia la copia aislada, `ERP_HISTORY_SOURCE=postgres` y arrancar sin variables `LEGACY_DB_*`. En este modo una ruta que conserve una llamada a MySQL devuelve un error de adaptador pendiente. Verificar inicio de sesión, restricciones y permisos, y los recorridos de Pedido → Remisión → Factura → Timbrado → Cobranza, Orden confirmada por 68 → Recepción → CxP → Pago, Inventarios → EI, SI y TR y Bancos → Conciliar → Imprimir Cheque.

Para un ensayo de recuperación, generar un `pg_dump --format=custom` de la copia con las operaciones web y el histórico. Restaurarlo con `pg_restore --exit-on-error` en otra base vacía. Cotejar el manifiesto, conteos, saldos y muestras. Arrancar las versiones candidatas de API y frontend contra la restauración y probar una sesión con los permisos efectivos y las lecturas críticas.

## Resultado del ensayo del 1 de diciembre

- PostgreSQL 17.12 recibi? dos veces los 5,135,293 registros de 47 tablas de la copia local. La segunda carga conserv? la cuenta web y el cat?logo PostgreSQL de 49,179 productos. Se cotejaron los auxiliares por cliente y proveedor, inventario por producto, almac?n y lote, bancos por cuenta y a?o, y documentos y p?lizas por multic?a.
- Se archivaron 17,230 archivos XML distintos enlazados por UUID. Cinco UUID tienen m?s de una variante y requieren cotejo. El conjunto local de `XML_FACTURAS` ten?a 2,132 archivos v?lidos sin v?nculo con el hist?rico de M?xico de esta copia.
- El respaldo en formato custom se restaur? en otra base local y se cotej? por manifiesto, archivo fiscal, cat?logo y usuarios. La compilaci?n web del ensayo us? el proxy local. La sesi?n, las restricciones de usuario y las lecturas se comprobaron con las variables MySQL ausentes y el pool deshabilitado.
- Desde el frontend de la restauraci?n se registraron EI, TR y SI. Cada reintento conserv? el folio original y se cancelaron los tres movimientos. Los PDFs web de `EI1981`, `SI1148` y `TR0004` se cotejaron tambi?n contra los nativos.
- Se repiti? la lectura de `FA25677` y `FA25678` desde PostgreSQL. Las cantidades, almacenes, cargos, abonos y comisiones coinciden con la evidencia de German. Las pruebas de API cubren el alta del proveedor y el bloqueo de una segunda liquidaci?n.
- En la restauraci?n se abri? `RA09214` con Comentarios, Cambia Prv y Piezas, con el l?piz de la barra deshabilitado. Se registr? una conciliaci?n bancaria hist?rica y se reintent? con la misma clave. La consulta de impresi?n de un cheque dado de baja devolvi? el bloqueo esperado. El PDF de prueba se valid? con datos sint?ticos.

## Bloqueos para autorizar el pase

| Requisito | Estado |
| --- | --- |
| Act. de Datos fiscales | Hace falta una versión/sesión QA que muestre la acción y permita medir el efecto en la ficha y `FYG.REGIMENES_DE_CAPITAL`. |
| CFDI | Hace falta identificar el PAC contratado, obtener el contrato oficial y acceder a su ambiente de pruebas. La simulación existente sólo sirve para QA. El ensayo de timbrado debe incluir espera, rechazo, timeout, consulta de estado antes de reenviar, reintento sin duplicados y cancelación con acuse. |
| Cheque en hoja preimpresa | La hoja PDF carta de prueba se cotejó con la posición del PDF nativo. Falta imprimir a tamaño real en la impresora y el papel de operación para confirmar el registro. |
| Adaptadores y ensayos de circuito | El modo PostgreSQL cubre acceso, Datos Generales, referencias de series, captura y lectura de Inventarios, ficha y acciones de consulta de Recepciones y Conciliar. Quedan llamadas de Ventas, ?rdenes de compra, cancelaci?n y contabilizaci?n de Recepciones, CxC, CxP, Contabilidad y reportes. Se debe completar el circuito con la versión candidata y el histórico conciliado. |
| Ventana y respaldo operativo | Pendientes de la autorización de Operación y de identificar el destino y el respaldo definitivos. |

## Ventana operativa

1. Pausar la captura en OMNIS y la web. Comprobar que las series tengan un solo emisor. Tomar respaldos consistentes, repetir la importación con el último estado del origen y volver a cotejar contra las operaciones web.
2. Arrancar la versión aprobada con PostgreSQL. Comprobar los flujos críticos en lectura y los permisos. Con la conformidad de Operación, habilitar la operación. Vigilar las primeras capturas, timbres, saldos y folios.
3. Si falla una comprobación crítica antes de habilitar escrituras, restaurar la versión anterior. Si aparece una discrepancia con escrituras nuevas, pausar la captura y conservar esas transacciones para conciliarlas antes de cambiar de origen.
