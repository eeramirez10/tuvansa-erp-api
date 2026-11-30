# Comportamientos

**Datos generales → Comportamientos → Todos** abre la consulta de México. El
menú también ofrece Clientes, Inventarios, Pedidos, Facturacion, POS, Proveedores,
O.C., Recepciones, Produccion, Contabilidad y Generales.

| Control | Permisos | Consulta | Origen |
| --- | --- | --- | --- |
| Todos | `INICIO13` y `MCIA5` | `GET /api/general-data/behaviors` | Lectura derivada de `FCIA.CIACOMPORTA` |
| Filtro por módulo | Los mismos | `GET /api/general-data/behaviors?module=PED` | Mismas opciones, seleccionadas por su módulo acreditado |

La sesión devuelve `capabilities.behaviors`. La ruta comprueba el permiso
efectivo del grupo, incluidos sus permisos heredados, excepciones y requisitos
de supervisor según las reglas de acceso web. La lectura selecciona
`CIASEQ=1` y `CIAALIAS='TUVANSA'` con parámetros.

`data.items` ordena las opciones por posición y devuelve `position`, `label`,
`modules` y `enabled`. La posición inicia en 1. Los caracteres `1` y `0`
se muestran como **Activo** e **Inactivo**. La posición ausente o un valor
distinto se devuelve como `null` y se muestra como **Sin dato**.
`data.pendingModules` indica los módulos donde falta confirmar opciones.

## Evidencia de OMNIS

El export de `MCOMPORTA/21` confirma el acceso `MCIA5`, los filtros y la
llamada a `ECIA#5B/100`. En la copia de German - pruebas con SHA-256
`390cec2c524214c134a2d3472b004a50ad900d07d794f47099b19784adb10279`, los
operandos literales del procedimiento 104 permiten cotejar 69 opciones con
etiqueta, categoría y posición inequívocas. Entre ellas están Facturar pedidos
sólo con inventarios (posición 2, offset decimal 3964586), Facturar pedidos
únicamente asignados (10, 3964235) y Sugerencia de productos en POS (121,
3965296). El procedimiento de entrada y los consumidores de MySQL corroboran
la lectura posicional de `CIACOMPORTA`.

Las opciones con categorías combinadas aparecen en ambos filtros. El
identificador `CONT` de las opciones contables se presenta con el filtro
`CON` del menú. La cobertura permanece parcial en los once filtros.
El SQL de la API es derivado. La evidencia de la biblioteca es estática.

[Matriz de Datos Generales](rea-datos-generales.md) · [Ejemplos HTTP](../../../http/general-data/behaviors.http)
