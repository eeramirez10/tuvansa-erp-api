# Catálogos de Datos Generales

| Ficha | Apertura | Siguiente / Anterior | Encuentra | Alta / Cambio / Baja / Duplica | Datos |
| --- | --- | --- | --- | --- | --- |
| Unidades de medida (`ECIA#6`) | `MCATALOGOS2` | `ECIA#6/3` / `ECIA#6/4` | `ECIA#6/21` | `ECIA#6/6` / `ECIA#6/7` / `ECIA#6/5` / `ECIA#4/37` | FUNIDAD. Unidad, descripción, AMECE, abreviación, tipo, equivalencia, tallas y corrida. |
| Parámetros (`ECIA#2`) | `MCATALOGOS4` | `ECIA#2/14` / `ECIA#2/15` | `ECIA#2/16` | `ECIA#2/17` / `ECIA#2/119` / `ECIA#2/18` / — | FAG y FCIA. Clave compuesta por grupo y número, tipo de módulo, contacto, comisiones, Friedman y nómina. |
| Familias (`ECIA#2F`) | `MCATALOGOS5` | `MCIA#2F/9` / `MCIA#2F/10` | `MCIA#2F/11` | `MCIA#2F/12` / `MCIA#2F/14` / `MCIA#2F/13` / — | FFAM y FCIA. Grupo, clave, padre, proveedor, precios, factores y límites de inventario. |
| Almacenes (`ECIA#16`) | `MCATALOGOS6` y `CIAPLUGS[22]='X'` | `ECIA#16/3` / `ECIA#16/13` | `ECIA#16/5` | `ECIA#16/6` / `ECIA#16/7` / — / — | FALMCAT. Identidad, multicía, domicilio, distribución, usuarios, clasificadores, POS y depósitos. |

Todas las fichas requieren `INICIO13`. Los cambios de grupo de Parámetros usan `ECIA#2/20–28` y sus módulos usan `ECIA#2/61–65`. Familias usa `MCIA#2F/15–21` y `ECIA#2F/27–28` según el grupo. Las claves de permisos que faltan en FHELP quedan disponibles para asignación explícita. Cambiar de grupo en la web conserva la selección en la URL. La apertura inicial usa `CIACODN` o `CIAFAMCODN`.

## API

Usa `/api/general-data/catalogs/:kind`, con `kind` igual a `units`, `parameters`, `families` o `warehouses`.

| Acción | Método y sufijo | Datos |
| --- | --- | --- |
| Abrir | `GET /schema`, `GET /first` | Campos, permisos, grupos y primera ficha. |
| Ficha | `GET /:id` | Registro, revisión y límites de navegación. |
| Encuentra | `GET /` | `search`, `offset` y `limit`. Busca clave o descripción. |
| Anterior / Siguiente | `GET /:id/previous`, `GET /:id/next` | Conserva los filtros y devuelve `data: null` al alcanzar un límite. |
| Alta | `POST /` | `requestKey`, `code`, `group`, `module` cuando aplique y `fields`. |
| Cambio | `PATCH /:id` | `requestKey`, `revision`, diferencias en `fields`. |
| Baja | `POST /:id/actions/remove` | `requestKey` y `revision`. |
| Duplica | `POST /:id/actions/duplicate` | `requestKey`, `revision`, clave nueva y diferencias en `fields`. |

Los filtros admiten `companyId`, `group` y `module` donde corresponden. Almacenes consulta filas de la multicía actual y compartidas con `CATTIPO` vacío. Los cambios se aplican a filas propias de la multicía. El ID nativo permanece estable y los nuevos comienzan en 5000000000.

Los guardados verifican el origen de sesión y el permiso de la acción. Una revisión obsoleta o reutilizar el UUID para otro contenido devuelve 409. Reenviar una solicitud idéntica con el mismo actor devuelve el recibo original. Las bajas dejan una referencia histórica y reservan la clave. Se impide dar de baja una unidad ligada a un producto o una familia con hijos. La familia padre debe pertenecer al mismo grupo y la relación debe ser acíclica.

## Configuración efectiva

El origen de consulta es MySQL. Las escrituras web guardan diferencias en PostgreSQL, junto con el actor, revisión, acción y recibo. Las consultas de configuración combinan ambas fuentes y ocultan las bajas en selectores de captura. Las consultas históricas conservan las referencias. Los almacenes siguen las reglas de multicía y las listas de almacenes habilitados de cada flujo. Los cambios de unidades se reflejan en los selectores y en la equivalencia de Compras. Los módulos conservan sus filtros sobre clasificadores y familias.

El SQL de la API es derivado. Las referencias nativas proceden de los exports `20261127-ECIA6-PROCEDURES.txt`, `20261127-ECIA2-PROCEDURES.txt`, `20261127-ECIA2F-PROCEDURES.txt` y `20261127-ECIA16-PROCEDURES.txt`. Las capturas privadas están bajo `captures/ui/`. OMD mostró las fichas en runtime para Unidades y Parámetros y en el diseñador para Familias y Almacenes. La inspección de procedimientos identificó las reglas de confirmación, clave única y CRUD.

El editor web conserva las claves referenciadas aunque el procedimiento nativo de Cambio pueda modificarlas. Las acciones auxiliares de Definir títulos, Escala de comisiones y Formas de pago del POS requieren sus flujos propios. Los pasos opcionales del alta nativa de almacén que crean un cliente, clasificador o centro de costos también requieren flujos propios. Las escrituras nativas de aceptación quedan pendientes de un destino OMD confirmado como aislado.

## Validación web

Chrome recorrió el menú, los accesos directos, la búsqueda, el foco y los límites de navegación. Los cambios de los cuatro catálogos se verificaron con registros ficticios y recarga. Las pruebas HTTP con PostgreSQL aislado comprobaron permisos denegados, multialmacenes, las bajas, la revisión concurrente y los reintentos. Se reabrió el almacenamiento de prueba y se consultó su configuración efectiva en Inventarios, Pedidos, Órdenes de compra, Facturación y Recepciones, usando MySQL en lectura.

[Ejemplos HTTP](../../../http/general-data/catalogs.http) · [Empresa](company.md) · [Tipos de movimiento](movement-types.md) · [Usuarios](users.md) · [Matriz REA](rea-datos-generales.md)

