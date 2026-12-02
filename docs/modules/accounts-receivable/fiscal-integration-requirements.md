# Proveedor fiscal de Cuentas por Cobrar

**Verifica fiscal** usa los mismos datos fiscales efectivos que **Sellar**.
La consulta es informativa y no modifica la ficha ni el marcador CLICFDI4CS.

## Configuración

- `FACTURANDOLA_SANDBOX_CLIENT_VALIDATION=true` habilita **Validar RFC**. La API envía
  sólo el RFC en `{ rfcs: [rfc] }` a `POST https://api-sandbox.facturandola.com/api/v1/tools/rfc/validate`
  y lee `lrfc_exists`. El formato del request y las respuestas booleanas y numéricas
  se comprobaron con RFC registrados y un control ficticio. Nombre, código postal y
  régimen quedan **Sin cotejar**. [Documentación de Facturándola](https://docs.facturandola.com/)
- `FACTURA_DIGITAL_SANDBOX_API_KEY` selecciona **Validar datos fiscales** en lugar
  de la consulta de RFC. La API envía los cuatro campos en encabezados a
  `GET https://sandbox-app.facturadigital.com.mx/api/v5/validator/fiscalinfo`. El
  proveedor consume un crédito del validador cuando los datos pasan. Un rechazo
  documentado señala el campo afectado y los demás quedan sin cotejar. Si devuelve
  CFDI40161, el modal informa que el uso G03 de la prueba es incompatible.
  [Documentación de Factura Digital](https://www.facturadigital.com.mx/docs/validador#datos-fiscales-de-un-receptor)

La consulta se configura independientemente de las claves y los folios de timbrado
de Facturama. Sustituye a `FACTURAMA_SANDBOX_CLIENT_VALIDATION`, cuyo validador
está limitado al RFC de ejemplo en ese ambiente.
[Referencia de Facturama](https://facturama.elevio.help/en/articles/98-rfc-validation-via-api)

## Contrato

La ruta es `/api/accounts-receivable/clients/:clientId/actions/fiscal-verification/verify`.

| Operación | Resultado |
|---|---|
| GET | `data: { values, version, issues, verificationAvailable, sandbox }`. Carga la ficha efectiva. `sandbox` identifica el servicio o es `null`. |
| POST `{ expectedVersion }` | `data: { version, fields }`. Cada campo indica `true`, `false` o `null` si quedó sin cotejar. |
| Conflicto | 409 `FISCAL_DATA_CHANGED`. Recargar y revisar los datos vigentes. |
| Datos incompletos | 422 `FISCAL_DATA_INVALID`. La vista previa señala los campos requeridos por el proveedor activo. |
| Régimen incompatible con la prueba | 422 `FISCAL_PROVIDER_UNSUPPORTED_REGIME`. |
| Consulta deshabilitada o fallida | 501 cuando falta configuración, 503 por indisponibilidad y 502 por respuesta inválida. |

El servidor comprueba los permisos y la versión de la ficha antes y después de
una consulta válida. El código postal se transmite como texto para conservar sus
ceros iniciales. El editor **Ctrl + clic** se documenta en
[Clientes: Verifica fiscal](client-fiscal-verification.md).
