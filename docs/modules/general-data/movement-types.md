# Datos Generales y Tipos de movimiento en la web

Los contratos y ejemplos de [Datos de la empresa](company.md) y los [cuatro catálogos de mantenimiento](catalogs.md) complementan esta ficha.

| Vista o botón | Endpoint relativo a `/api/general-data` | Permiso | Origen |
| --- | --- | --- | --- |
| Proscai → Datos Generales / F10 | `GET /company` | `INICIO13` | `FCIA`, ficha `ECIA#1` |
| Datos Generales → Datos de la empresa | `GET /company?contextual=true` | `MCIA1` | `FCIA`, procedimiento `MCIA/1` |
| Catálogos → Tipos de movimiento | `GET /movement-types/first`, `GET /movement-types/:id` | `MCATALOGOS1` | `FTIPMV` y PostgreSQL, procedimiento `MCATALOGOS/1` |
| Encuentra | `GET /movement-types` | `ECIA#4/36` | `FTIPMV` y PostgreSQL, procedimiento `ECIA#4/46` |
| Anterior | `GET /movement-types/:id/previous` | `ECIA#4/35` | `FTIPMV` y PostgreSQL, procedimiento `ECIA#4/45` |
| Siguiente | `GET /movement-types/:id/next` | `ECIA#4/34` | `FTIPMV` y PostgreSQL, procedimiento `ECIA#4/44` |
| Alta → OK | `POST /movement-types` | `ECIA#4/37` | PostgreSQL, procedimiento de referencia `ECIA#4/47` |
| Cambio → OK | `PATCH /movement-types/:id` | `ECIA#4/38` | PostgreSQL, procedimiento de referencia `ECIA#4/48` |
| Duplica → OK | `POST /movement-types/:id/actions/duplicate` | `ECIA#4/37` | PostgreSQL, procedimiento de referencia `ECIA#4/75` |

Las consultas y las sentencias de persistencia son derivadas. Los
controles y permisos proceden de la [matriz REA](rea-datos-generales.md).
Los endpoints heredan `INICIO13` y los de tipos heredan `MCATALOGOS1`.
Aplicar filtros a una ficha o a la navegación exige permiso de Encuentra.

## Contrato

- Empresa lee México (`FCIA.CIASEQ=1`, alias `TUVANSA`). Moneda usa
  `CIAPDD1`, IVA usa `CIATASAIVA` y Alta y Último cierre usan `CIAALTA` y
  `CIACIERRE`. Captura usa `CIAFI/CIAFFU` y ejercicio usa `CIAFI/CIAFF`.
  Las fechas centinela se devuelven como `null`.
- Encuentra admite `search`, `company` (0 compartido, 1 México),
  `module`, `limit` y `offset`. Busca por clave o descripción sin
  distinguir acentos ni mayúsculas. Ordena por clave, compañía, módulo e
  identificador. Los vecinos aplican los mismos filtros. Al llegar al
  límite, el endpoint del vecino devuelve `{ "data": null }`.
- El identificador nativo es `TISEQ`. Los identificadores locales
  comienzan en 5000000000. Cambio conserva la identidad y recibe un objeto
  `settings` parcial. Duplica toma el módulo y la configuración efectiva
  del origen, aplica los campos editados y crea el tipo en México con una
  clave nueva. Los tipos compartidos admiten consulta y duplicación.
- Las escrituras exigen `requestKey` UUID y el mismo origen de la sesión.
  Cambio y Duplica exigen la revisión de la ficha. Una revisión local
  anterior devuelve 409. El reintento de la misma solicitud y actor
  devuelve el recibo original, incluso después de cambios posteriores.
  La auditoría registra revisión, operación, actor y fecha.
- Número (`TINUM`) es configuración base. Último folio (`TIAVISO`) se
  muestra en consulta. Los módulos conservan sus mecanismos de numeración.

## Consumo de la configuración

Los flujos de captura, conversión, transferencias, impresión y
contabilización consultan la relación efectiva de tipos. Se combina la
identidad nativa con las diferencias y altas locales antes de ejecutar
los filtros de cada consulta. Las lecturas que reconstruyen descripciones
del auxiliar histórico o cuentas de una contabilización histórica usan
sus referencias heredadas. Si falla la lectura PostgreSQL configurada,
las consultas de configuración devuelven `503 MOVEMENT_TYPES_UNAVAILABLE`.
Si la falla impide validar la sesión, la API devuelve `503 WEB_ACCESS_UNAVAILABLE`.

Los [ejemplos HTTP](../../../http/general-data.http) usan sesión web y
PostgreSQL desechable para escrituras. Para cotejar **Tiket > Factura**
con una remisión web FA de prueba, abre el panel antes y después de
cambiar `convertTo` de FE a otra clave. La fecha de prueba debe pertenecer
al ejercicio de la compañía.

La validación local usó Chrome visible, PostgreSQL 16 desechable y MySQL en
consulta. El recorrido comprobó F10, Ctrl+U, accesos directos, Alta, Cambio,
cancelación, Duplica, recarga y navegación filtrada. Con una remisión
ficticia y el reloj de prueba dentro del ejercicio, cambiar **Convertir a**
de FE a XX deshabilitó la confirmación de **Tiket > Factura** y restaurar FE
la habilitó de nuevo.
