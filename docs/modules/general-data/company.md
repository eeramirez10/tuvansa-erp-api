# Datos de la empresa

La ficha `ECIA#1` usa la configuración de México (`FCIA.CIASEQ=1`, alias TUVANSA). Proscai → Datos Generales y F10 exigen `INICIO13`. La entrada contextual exige además `MCIA1`.

| Vista o botón | Endpoint relativo a `/api/general-data` | Permiso | Referencia y datos |
| --- | --- | --- | --- |
| Datos de la empresa | `GET /company` y `GET /company?contextual=true` | `INICIO13` y `MCIA1` en el menú contextual | `INICIO/13`, `MCIA/1`, `FCIA`. |
| Editar | `PATCH /company/general` | `MCIA21` | `ECIA#1/1` → `MCIA/21` prepara `FCIA`, restaura valores al cancelar y llama a `MBASE/69` al confirmar. |
| Monedas | `GET/PATCH /company/currencies` | `ECIA#1/61` | `ECIA#23B`, nombres `CIAPDD1…9`, paridades `CIATIP1…9` con ocho decimales. La paridad base es de consulta. |
| Cuentas | `GET/PATCH /company/accounts` | `ECIA#1/47` | `ECIA#23`, campos contables `FCIA.CIACTA*` agrupados por uso. |
| Dirección | `GET/PATCH /company/address` | `ECIA#1/109` | `ECIA#32/100` prepara y guarda `FCIA` mediante `MBASE/69`. Calle, números, colonia, municipio, ciudad, estado, CP, RFC, GLN y regímenes. |
| Parámetros Esp. | `GET/PATCH /company/special-parameters` | `ECIA#1/96` | `ECPAELTD/100`, etiquetas y valores del LTD `FYG.PARAMS_ESPECIALES`. Se pueden editar valores y agregar claves. |
| Vol. Comisiones | `GET/PATCH /company/commission-volume` | `MCIA49` | `ECIATLVFC`, `FYG` clave `>TabLimVolFamCom`. Familia de 13 caracteres y dos límites de hasta 10 dígitos. La familia debe ser única, el límite 1 mayor a cero y el 2 mayor al 1. |
| Especific Inv. | `GET/PATCH /company/inventory-specifications` | `ECIA#1/126` | `ECPAELTD/100` sobre `TITULOS_ESPECIFIC_INV`, 13 títulos. Las claves `Titulo1…13` permanecen fijas. |

En consulta, el formulario incluye la versión, la fecha límite de actualizaciones, el último cierre y otros datos de sistema. El grupo **Fechas de captura** usa `CIAFI/CIAFFU`, y **Ejercicio fiscal** usa `CIAFI/CIAFF`. Editar el inicio de captura cambia el inicio común. Se rechazan los cierres anteriores al inicio y las fechas con formato inválido.

Las siguientes acciones permanecen en la ficha con avisos según su integración. **Clave** requiere el servicio de licenciamiento de PROSCAI (`MCIA36`). **Clave de los CSD** requiere PROSCAI_SEP v2 (`ECIA#1/201B`). **CSD** y **Utilidades de CFDs** requieren servicios fiscales de certificado y timbrado. **JOY** usa `EJOYCON` (`ECIA#1/58`). **TTY.DRV** requiere impresión local de texto (`ECIA#1/36`). Las entradas de FHELP ausentes se pueden asignar de forma explícita desde permisos por grupo.

## Contrato web

Cada sección devuelve `section`, `fields`, `values`, `revision`, `updatedAt` y `updatedBy`. La respuesta principal conserva sus campos resumidos y agrega los permisos `actions`. Los campos marcan su tipo, grupo, restricciones y estado de consulta. La sección de comisiones presenta una fila adicional vacía para agregar una familia. Limpiar el nombre quita el límite de esa familia. Los parámetros especiales usan la fila **Agregar parámetro** y reservan las claves que identifican credenciales.

Para guardar, envía `requestKey` (UUID), `revision` y `values` con los campos modificados. La revisión pertenece a la ficha completa. Dos cambios con la misma revisión producen un guardado y un 409, aun si afectan secciones distintas. Al repetir la misma solicitud y actor se devuelve el recibo original. Un UUID reutilizado con otros datos devuelve 409. Las modificaciones web se guardan en `tuvansa.company_settings` y su auditoría en `tuvansa.company_settings_audit`. Las consultas a `FCIA` y `FYG` y las escrituras a PostgreSQL son SQL derivado.

## Consumidores

- Facturación usa `CIATMFACT` para configurar y guardar la remisión desde Pedido. El tipo debe tener los efectos requeridos para esa operación. La conversión consulta el tipo guardado en la remisión. La preparación devuelve también `creditNoteType`. La creación web de notas de crédito aún carece de flujo.
- El inicio común y los cierres efectivos se consultan en Facturación, Inventarios, Pedidos, Órdenes de compra y Recepciones. La remisión requiere una fecha en captura y ejercicio. Las reversiones contables consultan el ejercicio.
- Dirección y razón social se aplican en impresión de órdenes de compra. Las paridades se consultan para Compras y duplicación de pasivos. Las cuentas se aplican en las referencias de cobro, alta de proveedor y contabilización de recepciones.
- Los títulos de especificaciones se aplican en Inventarios → Especificaciones. Los editores conservan los parámetros especiales y los límites de volumen para sus integraciones. El reporte web de comisiones por cobranza conserva su cálculo de liquidación, ya que no hay una regla confirmada que lo vincule con `ECIATLVFC`.

## Evidencia y validación

Los procedimientos de `ECIA#1` y `MCIA` se cotejaron en los exports de OMD del 27/11/2026. `general-data-omd-currencies-dialog.png` en `captures/ui/` confirmó la cuadrícula de Monedas. La [matriz REA](rea-datos-generales.md) ubica los controles en la ficha principal.

La lectura estática de la copia LBR de German - pruebas (SHA-256 `390cec2c524214c134a2d3472b004a50ad900d07d794f47099b19784adb10279`) mostró el bloque de Cuentas desde el byte 5637387, los controles de Dirección desde 16053186 y el bloque de Vol. Comisiones desde 3602063. Los grupos y etiquetas contables de la web se derivaron de los campos de `FCIA`. El formulario de Dirección en OMD también referencia `CATPAIS`. El esquema de `FCIA` no contiene un país y queda pendiente confirmar su origen en esta acción. La tabla `>TabLimVolFamCom` estaba vacía en las bases accesibles. Las anchuras de la lectura se infieren del procedimiento.

Las lecturas de MySQL 5.1 corroboraron el esquema y el formato de valores de `FYG`. La conexión OMD observada llega a la instancia local del origen heredado. `pruebas2` contiene datos de documentos y un catálogo parcial, y no se confirmó como desechable. Las pruebas de escritura nativa quedan pendientes de una copia aislada con la conexión verificada. El estado observado de `general_log` fue `OFF`.

Las pruebas HTTP automatizadas comprueban permisos, validación de fechas, revisión compartida, reintentos y auditoría con PGlite. Los [ejemplos HTTP](../../../http/general-data/company.http) guardan datos de prueba en PostgreSQL.

