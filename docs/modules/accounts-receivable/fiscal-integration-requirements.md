# Proveedor fiscal de Cuentas por Cobrar

**Verifica fiscal** consulta a Facturama Sandbox al pulsar **Validar con Facturama**.
La vista previa usa los mismos datos fiscales efectivos que **Sellar** en Facturación.
El resultado es informativo. La consulta no escribe datos del cliente ni el marcador
`CLICFDI4CS`. [Referencia de Facturama](https://facturama.mx/blog/wp-content/uploads/2023/08/ebook-automatiza-facturacion-api.pdf#page=24)

## Configuración

Activa `FACTURAMA_SANDBOX_CLIENT_VALIDATION=true` y configura en el servidor
`FACTURAMA_SANDBOX_USER` y `FACTURAMA_SANDBOX_PASSWORD`. El adaptador usa autenticación
Basic y `POST https://apisandbox.facturama.mx/customers/validate`. La consulta está
disponible independientemente del folio habilitado para timbrado.

## Contrato

La ruta relativa es `/api/accounts-receivable/clients/:clientId/actions/fiscal-verification/verify`.

| Operación | Resultado |
|---|---|
| GET | `data: { values, version, issues, verificationAvailable }`. Carga la ficha efectiva sin consultar al proveedor. |
| POST `{ expectedVersion }` | `data: { version, fields }`. Los resultados en `fields` usan booleanos por campo. Cuando el RFC no se localiza, los otros campos quedan en `null`. |
| Conflicto | 409 `FISCAL_DATA_CHANGED`. Recargar y revisar los datos vigentes. |
| Datos incompletos | 422 `FISCAL_DATA_INVALID`. La vista previa señala los campos a corregir. |
| Consulta deshabilitada o fallida | 501 cuando falta configuración, 503 por indisponibilidad y 502 por respuesta inválida. |

El servidor toma los campos de la ficha, aplica sus permisos y comprueba la versión
antes y después de la consulta. Facturama recibe únicamente RFC, nombre, código postal
y régimen. El código postal se envía como texto para conservar los ceros iniciales.
La UI muestra resultados por campo de Facturama Sandbox. Para el RFC sin localizar,
el modal muestra **Sin cotejar** en nombre, código postal y régimen.

El editor **Ctrl + clic** y la evidencia de las operaciones legadas están en
[Clientes: Verifica fiscal](client-fiscal-verification.md).
