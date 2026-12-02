# Datos Generales de PROSCAI México

La implementación web y sus endpoints están en [Empresa](company.md), [Catálogos](catalogs.md), [Tipos de movimiento](movement-types.md) y [Usuarios](users.md). Estas páginas documentan el alcance implementado. La matriz conserva el levantamiento por sesión.

## Sesión y fuentes

El 27 de noviembre de 2026 se abrió `C:\PROSCAI\OMNIS\OMD\OMNIS7.exe`, se eligió **File → Open Library** y se cargó `C:\PROSCAI\proscai_German - pruebas.LBR`. El flujo observado fue **portada → Usuario → Cancelar → Seleccion de multicia → doble clic en MEXICO → Datos Generales**. El botón del inicio abrió **Datos de la empresa** y agregó **Datos generales** al menú superior. **Proscai → Datos Generales** anuncia F10 en el menú nativo. El clic del botón es la entrada comprobada en esta sesión.

La referencia web es API `21fc8bf` y frontend `4a9ad68`. Las capturas nuevas `datos-generales-omd-multicia.png`, `datos-generales-omd-antes-entrada.png` y `datos-generales-omd-empresa.png` están en `captures/ui/`. Los nombres y el orden del menú se leyeron por Win32 después de abrir el módulo. Todos los elementos del inventario eran seleccionables en esa sesión. Eso describe el estado del menú y deja pendiente la autorización dentro de cada acción.

La lectura estática de German - pruebas tuvo SHA-256 `07efb3209b8813497c792e8286236429d7e95714c8bd822aea4aa39926d4dc5b`. El bloque de Datos de la empresa contiene `FCIA`, `INICIO` y `ECIA#1`. El bloque de Tipos de movimiento contiene `MCATALOGOS1`, `FTIPMV` y `ECIA#4`. Son referencias de biblioteca. Una consulta de metadatos a MySQL local 5.1.45 confirmó `FCIA`, `FTIPMV`, `FUSERS`, `FHELP` y `FALMCAT` en el origen configurado para la API. La sesión nativa y esa conexión de metadatos se evidencian por separado.

## Procedimientos originales

Se exportaron desde el editor de OMD con **Modify → Print All Procedures**. Los textos privados están en `captures/ui/omnis7-developer-check/20261127-*-PROCEDURES.txt`. `INICIO`, `MCIA`, `MCATALOGOS`, `MCOMPORTA`, `MEXPIMP`, `ECIA#1`, `ECIA#4` y `EMAIL#1` se identificaron por el encabezado del export de German - pruebas.

`INICIO/13` verifica `INICIO13` mediante `INICIO/30`. Si está permitido, limpia el contexto, instala los menús `INICIO`, `MRCIA` y `MCIA`, oculta la barra superior y abre `ECIA#1`. `MCIA` instala los submenús `MCATALOGOS`, `MCOMPORTA` y `MEXPIMP`. Las llamadas de código que siguen identifican el efecto previsto. Los literales SQL de ejecución requieren una captura por acción.

## Menú contextual

Las entradas se observaron en el runtime. La columna de código identifica el procedimiento y el permiso cuando están explícitos. Los nombres se conservan como los devuelve el menú.

| Entrada de Datos generales | Código y efecto | Cobertura web |
| --- | --- | --- |
| Datos de la empresa | `MCIA/1` exige `MCIA1`, carga `FCIA` con `INICIO/22` y abre `ECIA#1`. | La ruta `/datos-generales` abre una tarjeta de navegación. Los módulos leen parte de la configuración. |
| Catalogos | `MCIA/2` instala `MCATALOGOS`. Despliega 18 opciones. | 13 fichas web con mantenimiento. Ver [Catálogos](catalogs.md). |
| Comportamientos | `MCIA/4` instala `MCOMPORTA`. Despliega 12 opciones. | [Consulta web de las opciones verificadas](behaviors.md). |
| Impresoras de etiquetas | `MCIA/5` exige `MCIA6` y llama a `ECPAEDIETI/100`. | Pendiente. |
| Precierre | `MCIA/6` exige `MCIA8`. Tras confirmar, llama a `MSQL/326` para borrar en `FAXINV` filas con `AIMES=0`, `DESCXC=0` y `DESFACT=0`. | Pendiente. |
| Cierre de período | `MCIA/7` exige `MCIA7` y deriva a `MCIA/140` en modo SQL o a `MCIA/121` en la variante ordinaria. El ramo `MCIA/129` es condicional a una instalación específica. | Los flujos consumen el periodo abierto. |
| Preacumula ventas | `MCIA/8` exige `MCIA9` y confirma la acumulación anual. `MCIA/24` recorre `FAXINV` y mantiene un avance en `FCIA`. | Pendiente. |
| Cierre anual | `MCIA/9` exige `MCIA9N`. Pide confirmación y, si se acepta, llama al borrado de `FVANU2` y `FCANU2`. | Pendiente. |
| Borra comentarios de facturas | `MCIA/10` exige `MCIA10`, abre `ECIA#11D` y pide fecha límite y confirmación. `MCIA/25` recorre `FCOMENT`, comprueba vínculos con `FDOC` o `FPENC` y elimina las filas elegibles. | Pendiente. |
| Skeens | `MCIA/12` requiere una biblioteca desbloqueada y abre `ECIASKEENS#1`. | Pendiente. |
| Puertos | `MCIA/13` exige `MCIA13`, carga la compañía y abre `ECIA#15`. | Pendiente. |
| Seguridad | `MCIA/15` consulta `MCIA15` y abre `EWIZARD1`. Se comprobó el guardado de **Pedidos → Autorizar** en la matriz de grupos. | La web administra permisos por grupo en Usuarios. Véase [Usuarios y permisos](users.md#guardado-nativo-verificado). |
| Sincronización | `MCIA/16` instala `MEXPIMP`. Despliega diez operaciones. | Pendiente. |
| Servidor WEB | `MCIA/18` exige `MCIA18` y llama a `EWEBSERVER/100`. | Pendiente. |

### Catalogos

| Opción | Código y efecto | Cobertura web |
| --- | --- | --- |
| Tipos de movimiento | `MCATALOGOS/1`, permiso `MCATALOGOS1`. Lee el primero de `FTIPMV` por `TICLA` y abre `ECIA#4`. | Consulta, alta, cambio, duplicación y baja de tipos web sin uso. |
| Unidades de medida | `MCATALOGOS/2`, permiso `MCATALOGOS2`. Abre `ECIA#6` y lee `FUNIDAD` por `UCOD`. | Los flujos de inventario y captura ya manejan unidades. |
| Parámetros | `MCATALOGOS/4`, permiso `MCATALOGOS4`. Abre `ECIA#2`, usa `FAG` y llama a `MBASE/74` sobre `FCIA.CIACODN` al entrar. | Pendiente. |
| Familias | `MCATALOGOS/5`, permiso `MCATALOGOS5`. Llama a `MBASE/74` sobre `FCIA.CIAFAMCODN` al entrar, abre `ECIA#2F` y lee `FFAM`. | Inventarios y reportes consumen familias. |
| Almacenes | `MCATALOGOS/6`, permiso `MCATALOGOS6`. Requiere multialmacenes en `CIAPLUGS[22]` y abre `ECIA#16`. | Consultas y selectores por módulo. |
| Usuarios | `MCATALOGOS/7`, permiso `MCATALOGOS8`. Comprueba `CIACLAVES` para la sesión, carga compañía y abre `EMAIL#1`. El atajo es Ctrl+U. | Directorio, ficha, altas, cambios, bajas y permisos por grupo. |
| Listas de precios | `MCATALOGOS/9`, permiso `MCAT1`. Abre `ECIA#25` con `LIS`. | Consulta, alta y cambio de descripción. Consumo de la ficha pendiente. |
| Aranceles | `MCATALOGOS/10`, permiso `MCAT2`. Abre `ECIA#25` con `ARA`. | Consulta, alta y cambio. Inventarios lee la configuración efectiva. |
| Politicas | `MCATALOGOS/11`, permiso `MCAT3`. Abre `ECIA#25` con `POL`. | Consulta, alta y cambio. |
| Centros de costos | `MCATALOGOS/12`, permiso `MCAT4`. Abre `ECIA#25A` con `CEN`. | Consulta, alta y cambio. Contabilidad lee la configuración efectiva. |
| Cias. | `MCATALOGOS/13` requiere `CIACOMPORTA[120]='1'` y permiso `MCATALOGOS6`. Abre `ECIA#33`. La selección usa `FALMCAT` con `CATTIPO='CIA'`. | Selector y contexto en `GET /api/companies` y `GET /api/companies/:id/context`. |
| Localizaciones | `MCATALOGOS/14`, permiso `MCAT4`. Abre `ECIA#25` con `LOC`. | Consulta, alta y cambio. |
| Sastreria | `MCATALOGOS/15`, permiso `MCAT4`. Abre `ECIA#25` con `SAS`. | Consulta, alta y cambio de la ficha común. Asociación de servicios pendiente. |
| Titulos | `MCATALOGOS/16`, permiso `MCAT16`. Abre `ECIA#25` con `TIT` para títulos de contactos. | Consulta, alta y cambio. Selector de títulos en Contactos pendiente. |
| Tallas EDI | `MCATALOGOS/17`, permiso `MCIA19`. Llama a `ECPAEDITTT/100`. | Pendiente. |
| Colores EDI | `MCATALOGOS/18`, permiso `MCIA20`. Llama a `ECPAEDITTC/100`. | Pendiente. |
| Mapeo SIP | `MCATALOGOS/19`, permiso `MCAT17`. Abre el editor de `FYG` para `UBI_TIPMOV_SIP`. | El perfil web conserva datos de SIP. |
| Filtros | `MCATALOGOS/20`, permiso `MCIA19A`. Abre `ECIADEFQUERIES`. | Pendiente. |

**Comportamientos**, en orden. Todos, Clientes, Inventarios, Pedidos, Facturacion, POS, Proveedores, O.C., Recepciones, Produccion, Contabilidad y Generales. Todas llaman a `MCOMPORTA/21` con permiso `MCIA5` y abren `ECIA#5B/100`. Todos no envía filtro. Las demás pasan `CLI`, `INV`, `PED`, `FACT`, `POS`, `PRV`, `OCOM`, `REC`, `PDC`, `CON` o `CIA`. Al regresar, las posiciones 2 y 10 de `CIACOMPORTA` disparan un aviso sobre la baja automática del pedido surtido y se vuelve a `STARTUP/0`. La persistencia por opción requiere leer `ECIA#5B`.

### Sincronización

| Opción | Procedimiento | Permiso explícito en el menú | Efecto que indica el código |
| --- | --- | --- | --- |
| Automático... | `MEXPIMP/1` | `MEXPIMP/A1` | Comprueba licencia TOL y abre `EEXPIMP/100`. |
| Importar a HQ... | `MEXPIMP/3` | `MEXPIMP/A3` | Comprueba licencia, solicita confirmación y llama a `/406`. |
| Exportar de HQ... | `MEXPIMP/4` | `MEXPIMP/A4` | Comprueba licencia, solicita confirmación y llama a `/408`. |
| Traspasos de HQ... | `MEXPIMP/5` | `MEXPIMP/A5` | Abre `EEXPIMPTRA/100`. |
| Importar de SA... | `MEXPIMP/7` | `MEXPIMP/A11` | Confirma importación de tickets del Servidor Auxiliar y llama a `MFACT/171`. |
| Exportar para Blanquear... | `MEXPIMP/9` | `MEXPIMP/A7` | Solicita confirmación y llama a `/416`. |
| Importar para Blanquear... | `MEXPIMP/10` | `MEXPIMP/A8` | Solicita confirmación y llama a `/417`. |
| Configurar... | `MEXPIMP/12` | `MEXPIMP/A21` | Inicializa configuración y abre el editor de `FYG`. |
| Sincronizar SQL... | `MEXPIMP/14` | `MEXPIMP/N14` | Llama a `MSQL/121` para sincronización por lotes. |
| Exportar a SQL... | `MEXPIMP/15` | Guardas de `ESQLEXPORT/100` pendientes. | Abre `ESQLEXPORT/100`. |

Las variantes, destinos y diferencias entre importación y exportación requieren cotejar sus procedimientos auxiliares en una copia aislada.

## Fichas y botones

### Datos de la empresa

La ficha abre con los controles de consulta y tiene desplazamiento vertical. Muestra empresa, almacén, moneda, tipos predeterminados de factura y nota de crédito, último cierre, fechas de captura, impuestos y opciones de impresión. En `ECIA#1` se identificaron `CIATMFACT` y los controles `CIAFI` y `CIAFFU`. El origen MySQL de la API confirma `FCIA.CIATMFACT`, `CIAFI` y `CIAFF`, que la API usa al preparar una remisión y verificar el ejercicio de conversión a FEW. Cotejar los límites de captura y de ejercicio al definir el contrato de la ficha. Los extremos que muestra la ficha pertenecen a la configuración de la sesión observada.

| Botón | Evidencia | Validación pendiente |
| --- | --- | --- |
| Editar | `ECIA#1/1` llama a `MCIA/21`, con permiso `MCIA21`. Carga `FCIA`, prepara cambios y, al confirmar, llama a `MBASE/69`. | Campos editables y transacción en ejecución. |
| Clave | `ECIA#1/2` deriva a las rutinas de clave según el modo de la biblioteca. | Resultado funcional sin registrar credenciales. |
| Monedas | `ECIA#1/3`, permiso `ECIA#1/61`. Abre `ECIA#23B` y vuelve a inicio al salir. | Ficha y guardado. |
| Cuentas | `ECIA#1/4`, permiso `ECIA#1/47`. Abre `ECIA#23` y vuelve a inicio al salir. | Grupos, vínculo contable y guardado. |
| Dirección | `ECIA#1/5`, permiso `ECIA#1/109`. Llama a `ECIA#32/100`. | Campos y guardado. |
| Parámetros Esp. | `ECIA#1/6`, permiso `ECIA#1/96`. Abre el editor de `FYG` para `PARAMS_ESPECIALES` en su flujo ordinario. | Campos y efecto por parámetro. |
| Vol. Comisiones | `ECIA#1/7`, permiso `MCIA49`. Llama a `ECIATLVFC/100`. | Criterios y relación con Ventas. |
| Clave de los CSD | `ECIA#1/8` usa `ECIA#1/201B`. La rama de configuración interactúa con SEP y `FYG`. | Validar entorno fiscal sin registrar secretos. |
| CSD | `ECIA#1/9` llama a `EFACTCFDCSD/100` para la empresa. | Selección, almacenamiento y alcance fiscal. |
| Utilidades de CFDs | `ECIA#1/10`, permiso `MCIA/17`. Llama a `EFACTCFDUTIL/100`. | Operaciones y efectos de los botones internos. |
| JOY | `ECIA#1/11`, permiso `ECIA#1/58`. Deriva a `EJOYCON/100` o `/101`. | Comportamiento de los modos. |
| Especific Inv. | `ECIA#1/126` abre el editor de `FYG` para títulos de especificaciones de inventario. | Persistencia y consumidores de cada título. |
| TTY.DRV | `ECIA#1/49` tiene ramas de permisos `ECIA#1/36A` y `ECIA#1/36`. Una rama actualiza la impresora de `FCIA` máster. | Selección de variante por instalación. |

### Usuarios

| Control | Contrato y dependencia web | Código nativo |
| --- | --- | --- |
| Abrir / Ctrl+U | `/datos-generales/usuarios`. La API exige acceso efectivo y rol administrador. | `MCATALOGOS/7` abre `EMAIL#1`. `EMAIL#1/0` selecciona `FUSERS`. |
| Encuentra | `GET /api/general-data/users` filtra por código o nombre. | `EMAIL#1/37` llama a `MSQL/331` sobre `FUSERS`. |
| Anterior / Siguiente | `GET /api/general-data/users?anchor=:id&direction=previous\|next` conserva los filtros. | `EMAIL#1/35–36` usa `USRCOD` y `MSQL/311` o `/317`. |
| Alta | `POST /api/general-data/users`. | `EMAIL#1/38`, permiso `ECIA#14/7`. Inserta `FUSERS` al confirmar, completa la referencia del usuario y puede configurar registros asociados en `FAG`. |
| Cambio | `PATCH /api/general-data/users/:id` valida revisión. | `EMAIL#1/39`, permiso `ECIA#14/9`. Prepara y guarda cambios en `FUSERS` y ajusta `FAG` en ramas condicionadas. |
| Eliminar | La baja web modifica el estado y revoca sesiones. | `EMAIL#1/40`, permiso `EMAIL#1/40`. Advierte pérdida de referencia, pide confirmar y llama a `MBASE/72` para borrar `FUSERS`. |
| Huellas digitales | El perfil web conserva referencias. La integración con el dispositivo queda pendiente. | `EMAIL#1/41`, permiso `EMAIL#1/39`. Llama a `EHUELLAS/100`. |
| Reinicia Clave / Restablecer | La web genera un enlace con `POST /api/general-data/users/:id/activation`. | `EMAIL#1/42`, permiso `EMAIL#1/36`. Tras confirmar, cambia credencial y fecha en `FUSERS`. |
| Permisos | `GET` y `PATCH /api/general-data/permission-groups/:group`, base heredada de `FHELP` y cambios en PostgreSQL. | Lectura adaptada y escritura web derivada. |

Los grupos se relacionan con `FUSERS.USRGROUP`. `FHELP` contiene `HKEY`, columnas de grupo y `HVALIDACLAVE`. La ficha web controla restricciones como costos, saldos y clientes propios. El cotejo detallado y las operaciones de cuenta están en [Usuarios y permisos](users.md).

### Tipos de movimiento

La ventana se abrió en la sesión actual y muestra identificación y descripción, folios, IVA y retenciones, efectos por módulo, conversión, formato e impresión, almacén, multicía, CFD y usuarios. **Cambio** muestra **OK** y **Cancel** en la ficha histórica. La biblioteca conserva en el bloque del formulario `TICLA`, `TIDESCR`, `TINUM`, `TICEROS`, `TIIVA0`, `TIAFCXC`, `TIAFINV`, `TIAFVTS`, `TICONVERTIR` y `FTIPMV`.

| Botón | Evidencia | Validación pendiente |
| --- | --- | --- |
| Siguiente | `ECIA#4/44`, permiso `ECIA#4/34`. Llama a `MSQL/311` por `TICLA`. | Límites y filtros efectivos. |
| Anterior | `ECIA#4/45`, permiso `ECIA#4/35`. Llama a `MSQL/317` por `TICLA`. | Límites y filtros efectivos. |
| Encuentra | `ECIA#4/46`, permiso `ECIA#4/36`. Llama a `MSQL/331` sobre `FTIPMV`. Se conservan capturas históricas con FA y TA. | Modalidades de búsqueda y SQL literal. |
| Alta | `ECIA#4/47`, permiso `ECIA#4/37`. Limpia ficha, prepara campos, instala `/411` y llama a `MBASE/71` tras confirmar. | Valores iniciales y transacción en ejecución. |
| Cambio | `ECIA#4/48`, permiso `ECIA#4/38`. Exige registro cargado. Clic ordinario prepara y guarda con `MBASE/69`. `#COMMAND` abre `ECIA#4A/100` y `#SHIFT` entra a `/200` para `FNUMEROS`. | Campos editables y alcance de opciones modificadas. |
| OK | Evidencia histórica de cambio y restauración de **Acepta traspasos** para FA en una prueba previa. | SQL literal, concurrencia y auditoría. |
| Cancel | `ECIA#4/48` recarga por `TISEQ` al cancelar. `/411` redibuja al cancelar y comprueba clave única con `MSQL/293` al salir de `TICLA` si cambió. | Cotejo de foco y descarte en ejecución. |
| Duplica | `ECIA#4/75` exige registro y permiso `ECIA#4/37`. Limpia `TICLA`, usa los valores de la ficha y llama a `MBASE/71` al confirmar. Al cancelar recupera el tipo original. | Campos que preserva el ensamblado y validación de folio. |
| Imp. adicionales… | `ECIA#4/32`, permiso `ECIA#4/31`. Abre `ECIA#4IMP/100` con `TIIMPLTD`. Al confirmar llama a `MBASE/74` sobre ese campo de `FTIPMV`. | Columnas, formato y destinos del subeditor. |
| TST | `ECIA#4/49` muestra el puerto y la impresora activos en un mensaje. | Verificar presentación del mensaje. |

| Dato | Dependencia comprobada en el ERP web |
| --- | --- |
| `TIMULTICIA`, `TIMODULO`, `TICLA` | Identifican el tipo en el contexto de compañía y módulo. Los módulos deciden cuándo pueden usar configuración compartida. |
| `TINUM`, `TICEROS`, `TIIVA0` | Pedidos consulta serie, ancho e IVA para el tipo P. La numeración de documentos web se registra en PostgreSQL según cada flujo. |
| `TIAFINV` | Inventarios consulta el sentido de EI y SI. |
| `TIREPNAME`, `TIADHOC` | Impresión de inventario y órdenes de compra consulta referencias de formato. |
| `TICONVERTIR`, `TIFISCAL`, `TIAFVTS` | Facturación cruza FA y FE antes de habilitar la conversión a FEW. El ejercicio se consulta en `FCIA`. |
| `TITRASPASOS` | Facturación verifica que FA acepte traspasos. La prueba histórica también requirió un tipo TA compatible. |
| `FALMCAT.CATMCIATMR`, `CATMCIATMDR`, `CATMCIATMP` | La multicía aporta referencias de tipos. Recepciones valida el tipo configurado contra `FTIPMV`. |

Fuentes de relaciones ya implementadas en [Facturación](../sales/invoices.md), [Movimientos de inventario](../inventories/movement-documents.md), [Recepciones](../purchasing/purchase-receptions.md) y [Multicía](../companies.md).

## Validación y alcance de la evidencia

El export de OMD marcó un diagnóstico de control en `INICIO/16` y otro en `EMAIL#1/411`. El primero está fuera de la entrada de Datos Generales. El segundo se debe cotejar al probar validaciones de la ficha de Usuarios en una copia aislada.

El inventario y sus tres submenús se observaron en la sesión actual, junto con la apertura de Empresa, Tipos de movimiento y Usuarios. Las exportaciones identifican el código nativo por acción. Las capturas históricas ayudan a corroborar el modo Cambio. Las lecturas de esquema corroboran tablas y columnas.

La primera etapa cubre la entrada, el menú y las rutas de sus procedimientos, además del detalle de Empresa, Usuarios y Tipos de movimiento. El siguiente corte de réplica funcional puede reutilizar la entrada y el catálogo de Usuarios. Para Tipos de movimiento, la prioridad es definir la ficha de lectura, sus filtros y los permisos por acción antes de acordar la persistencia del mantenimiento.

El 30 de noviembre se verificó el guardado nativo de Seguridad para Pedidos en una copia aislada. Las demás pruebas de escritura nativa requieren verificar el destino aislado de cada sesión y su autorización. La captura de SQL por botón requiere identificar el hilo de OMNIS y separar el intervalo de cada acción. En este levantamiento se usaron capturas de interfaz, referencias de biblioteca, código y lecturas de metadatos. Pasaron `pnpm lint`, `pnpm build` y las 441 pruebas de la API.
