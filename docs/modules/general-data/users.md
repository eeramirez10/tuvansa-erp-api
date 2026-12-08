# Usuarios y permisos

**Proscai → Datos Generales → Catálogos → Usuarios** abre el catálogo de
TUVANSA México. F10 abre Datos Generales y Ctrl+U abre Usuarios en los
navegadores que entregan el evento. La vía directa al catálogo es
`/datos-generales/usuarios` y la ficha seleccionada tiene su propia ruta
`/datos-generales/usuarios/:userId`.

## Procedencia

La biblioteca German de pruebas contiene el vínculo de Datos Generales
con `INICIO13`. El bloque de **Usuarios (Ctrl+U)** contiene `MCATALOGOS8`,
una llamada a `INICIO/30` y una referencia a `EMAIL#1` (ventana **USUARIOS**).
El registro compilado de la ventana contiene `FUSERS` y las etiquetas
**Encuentra**, **Alta**, **Cambio**, **Anterior**, **Siguiente** y **Reinicia Clave**. REA rechazó el
contenedor Omnis 7 `.LBR`. Se conservaron las referencias de la lectura
binaria y se cotejaron las claves con `FHELP`. La lectura del menú
del runtime Windows confirmó **Proscai → Datos Generales (F10)** y la ficha
**Usuarios** con la columna izquierda de acciones y los datos a la derecha. El procedimiento
`INICIO/30` está exportado en
`captures/ui/omnis7-developer-check/20261123-INICIO30-ACCESOS.txt`.
El alcance de la ficha web es el perfil de cuenta y los permisos por grupo.
### Asignar un grupo y configurar sus permisos en OMNIS

En **Datos Generales → Catálogos → Usuarios**, el campo **Grupo** corresponde a `FUSERS.USRGROUP` en `EMAIL#1`. El procedimiento del botón **Cambio** pide `ECIA#14/9`, valida el grupo y confirma el cambio de ficha con `MBASE/69` sobre `FUSERS`. Así se cambia el grupo al que pertenece el usuario.

El menú **Datos generales → Seguridad** llama a `MCIA/15`, que comprueba `MCIA15` mediante `INICIO/30` y abre `EWIZARD1`. La rutina `INICIO/30` también contiene una rama para `#UL=0` que abre `ECIA#9` para la acción actual y guarda sus cambios en `FHELP` al confirmar. Cuando el comportamiento 39 está activo, la comprobación ordinaria lee la columna `HUSER` del grupo de la sesión. El bloque compilado de **Autorizar pedido** referencia `MPED5` y llama a la rutina de accesos.

Ambas entradas se confirmaron en el menú de OMNIS mediante Win32. Los procedimientos se cotejaron en los exports de `EMAIL#1/39`, `MCIA/15` e `INICIO/30` y en la copia de German de pruebas con SHA-256 `390cec2c524214c134a2d3472b004a50ad900d07d794f47099b19784adb10279`.

### Guardado nativo verificado

El 30 de noviembre de 2026, en la copia aislada confirmada por el operador, **Datos generales → Seguridad → Pedidos** abrió una matriz con las acciones en filas y los grupos 1 a 8 en columnas. La fila **Autorizar** guardó `MPED5` para el grupo 1, que estaba vacío. Se corroboró el valor antes y después con lecturas de `tuvansa.FHELP` en MySQL 5.1.45.

| Acción en OMNIS | Lectura y resultado observado |
| --- | --- |
| Marcar **Autorizar** en la columna del grupo 1 | La casilla se marcó. `FHELP.HUSER1` todavía valía `0`. |
| Pulsar **OK** | La fila `MPED5` guardó `HUSER1=1`. Al cerrar y volver a abrir **Seguridad → Pedidos**, la casilla seguía marcada. |
| Desmarcar y pulsar **OK** | La fila volvió a `HUSER1=0`. Los valores de los 42 grupos en las 1142 filas de la matriz coincidieron con el estado inicial. |

La evidencia privada está en `captures/ui/native-user-permissions-20261130/`. Las lecturas comparativas son derivadas y `general_log` se mantuvo apagado. Durante esta prueba de guardado, `CIACLAVES=0` hizo que `INICIO/30` concediera el acceso antes de consultar la matriz.

En una sesión separada se inició con la cuenta de grupo 0 indicada para QA. El registro de `FUSL` comprobó la identidad de la sesión y **Pedidos → Autorizar pedido** apareció habilitado. `FHELP.HUSER0` ya valía `1` para `MPED5` y la matriz coincidió con la lectura anterior.

En una segunda prueba se activó **Seguridad** en **Datos generales → Datos de la empresa** y se inició sesión con una cuenta temporal de grupo 1. Se confirmó `CIACLAVES=1` y `MPED5.HUSER1=0`. Tanto el ejecutable de desarrollo como el runtime registraron `USLUL=0` en `FUSL`. Al abrir Pedidos, ambos siguieron la rama `#UL=0` de `INICIO/30` y abrieron **ACCESO**, el editor de permisos. La prueba de rechazo de **Autorizar pedido** sigue pendiente en una sesión que ejecute la comprobación ordinaria del grupo.

Al cerrar la prueba se eliminó la cuenta temporal y se verificó `CIACLAVES=0` y la coincidencia de los valores de los 42 grupos en las 1142 filas de `FHELP` con el estado inicial.

### Aplicación web

- **Lectura adaptada de German.** `FUSERS` acotado por `USRMULTICIA IN (0,1)`,
  con `USRBAJA='1900-12-31'` como marca de vigencia. Campos de directorio
  `USRSEQ`, `USRCOD`, `USRNAME` y `USRGROUP`. La API consulta sólo estos
  datos y la pertenencia y vigencia en la búsqueda. La consulta exacta
  agrega los campos de referencia de la ficha y **No ver costos**,
  **No ver saldos** y **Solo ver a sus clientes** desde `USRNOCOSTOS`,
  `USRNOSALDOS` y `USRSOLOEL`. **Status mail** muestra correo pendiente
  con `USRSTATUS=1`, según `INICIO/27`. Alta y Cambio guardan las modificaciones de
  cada cuenta en PostgreSQL y las cuentas existentes conservan los valores
  heredados para los campos sin modificación web.
- **Permisos.** La matriz se lee de `FHELP.HKEY, HUSER0…HUSER41` y
  `HVALIDACLAVE`. **Permisos por grupo** encuentra `MPED5` por el módulo
  **Pedidos** cuando German deja `HMODULO` vacío. Los valores web pueden
  conservar el valor de German, concederlo o retirarlo. El grupo 0 requiere
  un permiso efectivo web como los demás grupos. La API verifica que México
  conserve el modo de visión por grupo en `FCIA.CIACOMPORTA[39]`. La solicitud
  de supervisor devuelve acceso denegado.
- **Escritura derivada.** Altas, cambios, activaciones, sesiones y permisos
  locales se registran en PostgreSQL. MySQL es de lectura. El permiso
  `INICIO13` habilita Datos Generales, `MCATALOGOS8` y el rol de
  administrador habilitan Usuarios, y `MPED5` habilita Autorizar en
  Pedidos. Las escrituras en Usuarios también verifican el permiso vigente
  de la acción dentro de la transacción.

El grupo del piloto de Ventas recibe `WEB_SALES_MX_CAPTURE` desde **Usuarios → Permisos por grupo**. Su valor inicial es denegado y la API vuelve a comprobarlo en cada captura. `MPED5` sigue siendo el permiso para autorizar. Retirar cualquiera de estos permisos surte efecto en la siguiente operación de una sesión abierta.

## Restricciones en operación

Los módulos de negocio requieren la sesión del mismo origen y verifican
el perfil vigente en cada petición. La baja desde **Eliminar** revoca
las sesiones de la cuenta y deja el historial disponible.

- **No ver costos.** Oculta columnas e importes de costo y protege las
  consultas con costos o valuaciones. Pedidos conserva su validación de
  precio frente al costo en el servidor.
- **No ver saldos.** Oculta saldos, disponible y límite en las fichas e
  impide abrir los paneles y reportes de saldos.
- **Solo ver a sus clientes.** Usa el clasificador `USRES` y el valor
  `USRPAR`. German compara `mid(fld('CLIPAR',CIAUSRES),2,9)` con
  `CIAUSRPAR`. La API aplica el filtro a Cliente, Pedidos y Facturación,
  incluidos los accesos por identificador y la navegación. Las consultas
  globales con datos de otros clientes requieren una cuenta sin este filtro.
- **Proveedores y capturas.** El clasificador de proveedores se comprueba
  al autorizar una orden de compra o cambiar proveedor desde autorización.
  La API comprueba los límites Del y Al en las fechas de documentos
  enviadas por los módulos de captura.

Los datos de la ficha, incluidos impresora, SIP, observaciones y nómina,
se conservan por perfil. La ficha muestra que **Huellas digitales** requiere
la integración con un lector y que **Accesos POS** requiere la integración
con Punto de Venta. El procedimiento `EMAIL#1/41` llama a `EHUELLAS/100`;
la instalación web actual carece de ese adaptador.

## Puesta en marcha

Configurar PostgreSQL mediante `NEON_DATABASE_URL` y, en producción, la
URL pública HTTPS en `WEB_SESSION_ORIGIN`. El dominio público debe enviar
`/api/**` a la API antes de aplicar la regla de rutas React. En desarrollo,
Vite usa el proxy local hacia el puerto 3000, configurable con
`ERP_API_PROXY_TARGET`. Configurar el origen explícito si el servidor web
de desarrollo usa un nombre distinto de localhost o una IP no local.

Ejecutar en la API con la conexión del entorno revisada.

```powershell
pnpm users:admin create <USRSEQ> [identificación-web]
```

El comando vincula un registro activo de German, concede al grupo los
permisos de entrada que le falten y entrega un enlace de 24 horas. Dar el
enlace al titular por un canal privado. En desarrollo, abrir la ruta
relativa en el frontend. El administrador puede crear y habilitar cuentas
desde Usuarios. Para recuperar un administrador existente desde la
consola, ejecutar `pnpm users:admin reset <ID web>`. El ID de un usuario
vinculado es `g-<USRSEQ>`.

## API web

| Método | Ruta relativa a `/api` | Operación |
| --- | --- | --- |
| GET, POST, DELETE | `/session` | Consultar, iniciar o cerrar sesión |
| POST | `/session/activation` | Consumir enlace y establecer contraseña |
| GET, POST | `/general-data/users` | Listar o crear cuentas |
| GET | `/general-data/users/:userId` | Consultar la ficha exacta, los valores efectivos y el vencimiento del enlace pendiente |
| PATCH | `/general-data/users/:userId` | Guardar la ficha con su revisión o dar de baja mediante `{ "revision": 1, "active": false }` |
| POST | `/general-data/users/:userId/activation` | Emitir enlace y revocar sesiones previas |
| GET, PATCH | `/general-data/permission-groups/:group` | Consultar o cambiar permisos con revisión |

| Acción | Permiso | Referencia nativa |
| --- | --- | --- |
| Alta | `ECIA#14/7` | `EMAIL#1/38` inserta en `FUSERS`. |
| Cambio | `ECIA#14/9` | `EMAIL#1/39` actualiza `FUSERS`. Deshabilitar una cuenta también exige permiso de Eliminar. |
| Eliminar | `EMAIL#1/40` | `EMAIL#1/40` consulta la confirmación y elimina en German. La baja web conserva el perfil histórico. |
| Reinicia Clave / Activar | `EMAIL#1/36` | `EMAIL#1/42` cambia la credencial de German. El enlace web se guarda por separado. |
| Huellas digitales | `EMAIL#1/39` | `EMAIL#1/41` abre `EHUELLAS`. |

La ficha usa **Encuentra** para ubicar cuentas por código o nombre.
En la lista, `edge=first|last` carga el extremo inicial y `anchor` con
`direction=previous|next` solicita un vecino con los mismos filtros.
La ficha acepta `position=true` con `search`, `group` y `state` para
consultar su posición y habilitar sólo las direcciones disponibles.

La cookie y la sesión en PostgreSQL duran 8 horas desde el inicio de sesión.
La actividad no extiende el plazo. Las sesiones emitidas antes del cambio
conservan su vencimiento registrado hasta que el usuario vuelva a iniciar
sesión. La contraseña web debe tener entre 6 y 128 caracteres.
**Restablecer** invalida las sesiones y la contraseña anteriores
al generar el enlace. La gestión de cuentas y permisos usa el actor de
la sesión y conserva los cambios en `tuvansa.web_access_changes`.
