# Inicio y selección de multicía

## Flujo de Omnis 7

En `PROSCAI_GERMAN - PRUEBAS`, un clic en la portada abre **Usuario**.
**Cancelar** muestra **Seleccion de multicia**. Un doble clic en **MEXICO**
abre TUVANSA con UBI 0. La lista visible contiene MEXICO, MONTERREY, VERACRUZ,
MEXICALI, QUERETARO y CANCUN, en ese orden.

| Vista o botón | Procedimiento y evidencia | Contrato web |
| --- | --- | --- |
| PROSCAI / Usuario | `STARTUP/0` llama a `STARTUP/311` y prepara los valores de `FCIA`. Usuario y el resultado de Cancelar se observaron en ejecución. Capturas locales `multicia-07`, `multicia-09`, `multicia-61-startup`, `multicia-62-startup`. | `/inicio`, campos deshabilitados y Cancelar activo |
| Selección de multicía | `ECIAS#1/0 → /240` forma la lista con `FALMCAT.CATCOD`, `CATDESCR` y `CATCOMENTARIO`, carga `CATTIPO='CIA'` y ordena por `CATCOD`. El alias visible viene de `CATCOMENTARIO`. Capturas `multicia-52` y `multicia-55-load`. | `GET /api/companies` |
| Doble clic en México | `ECIAS#1/99` toma `CATCOD` como `LVMULTICFD`. `MMULTICIAS/21` carga la ficha de compañía por `CATKEY`, asigna `LVCIA` según el comportamiento activo y copia cliente, almacén, lista de costo y tipos de movimiento. Capturas `multicia-45-find` y `multicia-58-confirm`. | `GET /api/companies/1/context` |

La ficha `CIA1` de `FALMCAT` en los respaldos MySQL consultados tiene
`CATMCIAALM='01'`, `CATMCIACLI=''`, `CATMCIALCOSTO=5` y los tipos de
movimiento `RA`, `NA` y `P` en `CATMCIATMR`, `CATMCIATMDR` y
`CATMCIATMP`. El almacén del contexto web sale de `CATMCIAALM`. La
verificación de esos campos fue una lectura derivada del procedimiento,
independiente de las consultas de reportes.

## API

El catálogo es una proyección de las seis filas del selector de la biblioteca
de pruebas. La API entrega la descripción completa de `CATDESCR`. Ambos
endpoints usan datos de referencia fijados para esta fase y no consultan bases
en tiempo de ejecución. La presencia de otras compañías en respaldos distintos
no afecta el selector aprobado.

- `GET /api/companies` responde `{data: [{id, alias, description, enabled}]}`.
- `GET /api/companies/:id/context` responde para México con
  `{data: {company, databaseAlias, warehouseCode, locationId}}`, con
  `databaseAlias='TUVANSA'`, `warehouseCode='01'` y `locationId=0`.
- Compañía conocida deshabilitada devuelve `403 COMPANY_DISABLED`. ID
  desconocido devuelve `404 COMPANY_NOT_FOUND`. Un ID mal formado devuelve
  `400 VALIDATION_ERROR`.
- El contexto es de navegación. Los endpoints existentes conservan sus
  contratos y la autenticación se incorporará en otra fase.

Los ejemplos de petición están en `http/companies.http`.

## Alta de documentos por multicía

| Acción nativa observada | Procedimiento y configuración | Aplicación web |
| --- | --- | --- |
| Pedidos → Alta | `MPED/21 → /31` abre almacén, valida el tipo base P mediante `MBASE/30` y abre `EPED#1`. `MMULTICIAS/21` carga `CATMCIATMP` y `CATMCIAALM`. `MOCOM/404` también referencia `LVMCIATMP` al preparar un pedido en su variante intercompañía. | Opciones y guardado de captura reciben `companyId` y resuelven `CATMCIATMP` contra `FTIPMV` del módulo 3. Se reservan serie y número y se calcula el IVA de partidas con el tipo resuelto. |
| Órdenes de compra → Alta | `EOC#1/401` carga O al iniciar. `EOC#1/412` valida el tipo capturado por módulo y multicía, propone folio con `TICLA`, `TICEROS` y `TINUM+1`, y toma `TIIVA0`. `/401` registra `PEMULTICIA=LVCIA`. | El alta ofrece los tipos compatibles del módulo 6 para la multicía. Cambiar el tipo refresca IVA por proveedor, límite de partidas y configuración de impresión. |
| Recepciones → Recepción de orden de compra | `MRECEP/39` exige que `PEMULTICIA=LVCIA`. `/201` toma almacén e IVA del tipo y propone el folio. `/38` registra `DMULTICIA=LVCIA` y llama a inventario, CxP, surtido y póliza. | La API resuelve `CATMCIATMR` del módulo 7 a partir de la multicía de la orden guardada. La recepción ordinaria exige efectos de entrada en inventario, cargo a proveedor y compras. Usa `TIALM` cuando el tipo fija un almacén. |

Evidencia de German - pruebas. Se leyó `MPED/21,31` en el editor OMD
y se cotejaron los exports `20261123-EOC1-ALTA`,
`20261123-MRECEP-REGLAS` y `20261120-MOCOM-PROCEDURES`. Los campos
`PESUCURSAL` y `PLSUC` son campos del documento y sus partidas.
`FALMCAT.CATCOD` identifica la multicía que resuelve el tipo.

La consulta derivada a MySQL confirmó los siguientes vínculos.

| Multicía | Almacén | Pedido configurado | Tipos de compra | Recepción configurada |
| --- | --- | --- | --- | --- |
| México | 01 | P | O, OA, QA | RA |
| Monterrey | 02 | PB | OB, OF | RB |
| Veracruz | 03 | PV | OC | RC |
| Mexicali | 04 | PD | OD | RD |
| Querétaro | 05 | PF | OE | RE |
| Cancún | 06 | PG | OG | RF |

Veracruz referencia PV y RC en FALMCAT. La lectura de FTIPMV encontró PE y R
para sus módulos y compañía. La captura marca la configuración incompleta
hasta que las referencias y el catálogo coincidan. La orden de compra OC
tiene una referencia válida. Para compras con varias opciones, el usuario
elige la clave del catálogo. México propone O como en `EOC#1/401`.

El selector operativo pertenece a la captura de Pedidos y Órdenes de
compra. Recepciones obtiene la multicía de la orden y conserva su vínculo
con surtido y pendientes. Los endpoints de alta validan el acceso del
usuario a la multicía. La API consulta las diferencias PostgreSQL antes de
validar el tipo. Pedidos conserva su reserva de serie. Órdenes de compra y
Recepciones usan la clave del tipo seguida de W para reservar folios
web en PostgreSQL. Los folios y partidas existentes se conservan.

La prueba integrada consultó MySQL de solo lectura y generó en PostgreSQL
desechable un pedido PB, una orden OFW y su recepción RBW para Monterrey.
Verificó almacén 02, folios consecutivos en altas nuevas, reintento de alta
de la orden y registro de la entrada de inventario RB con la multicía 2.
Para Veracruz guardó y confirmó una orden OC y verificó el aviso de
configuración al intentar preparar su recepción. En Chrome se recorrieron
el selector de Pedidos, la selección de OF y la vista previa de RB.
