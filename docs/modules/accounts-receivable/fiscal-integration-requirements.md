# Proveedor fiscal de Cuentas por Cobrar

**Verifica fiscal** usa los mismos datos fiscales efectivos que **Sellar**.
La consulta es informativa y no modifica la ficha ni el marcador CLICFDI4CS.

## Configuración

Activa `FACTURA_DIGITAL_CLIENT_VALIDATION=true` cuando la cuenta de Factura
Digital tenga saldo del módulo Validador. El timbrado tiene su propio indicador.

- `FACTURANDOLA_SANDBOX_CLIENT_VALIDATION=true` habilita **Validar RFC**. La API envía
  sólo el RFC en `{ rfcs: [rfc] }` a `POST https://api-sandbox.facturandola.com/api/v1/tools/rfc/validate`
  y lee `lrfc_exists`. El formato del request y las respuestas booleanas y numéricas
  se comprobaron con RFC registrados y un control ficticio. Nombre, código postal y
  régimen quedan **Sin cotejar**. [Documentación de Facturándola](https://docs.facturandola.com/)
- `FACTURA_DIGITAL_ENVIRONMENT=sandbox` usa `FACTURA_DIGITAL_SANDBOX_API_KEY` para **Validar datos fiscales** en lugar
  de la consulta de RFC. La API envía los cuatro campos en encabezados a
  `GET https://sandbox-app.facturadigital.com.mx/api/v5/validator/fiscalinfo`. El
  proveedor consume un crédito del validador cuando los datos pasan. Un rechazo
  documentado señala el campo afectado y los demás quedan sin cotejar. Si devuelve
  CFDI40161, el modal informa que el uso G03 de la prueba es incompatible.
  [Documentación de Factura Digital](https://www.facturadigital.com.mx/docs/validador#datos-fiscales-de-un-receptor)

- `FACTURA_DIGITAL_ENVIRONMENT=production` usa `FACTURA_DIGITAL_PRODUCTION_API_KEY` para el cotejo en Factura Digital Producción. Usa `GET https://app.facturadigital.com.mx/api/v5/validator/fiscalinfo`
  y autentica con la llave vigente de producción. Antes de activar, consulta
  `GET /api/v5/validator/balance` en ese dominio para confirmar créditos del módulo Validador.
  [Llave y ambientes de Factura Digital](https://www.facturadigital.com.mx/docs/autenticacion)

La consulta se habilita con la llave del ambiente seleccionado. El timbrado de prueba de Factura Digital requiere la configuración adicional documentada en [Facturación](../sales/invoices.md#timbrado-con-factura-digital-sandbox). Sustituye a `FACTURAMA_SANDBOX_CLIENT_VALIDATION`, cuyo validador
está limitado al RFC de ejemplo en ese ambiente.
[Referencia de Facturama](https://facturama.elevio.help/en/articles/98-rfc-validation-via-api)

## Contrato

La ruta es `/api/accounts-receivable/clients/:clientId/actions/fiscal-verification/verify`.

| Operación | Resultado |
|---|---|
| GET | `data: { values, version, issues, verificationAvailable, verificationMode, sandbox }`. Carga la ficha efectiva. `verificationMode` identifica el proveedor y su ambiente. `sandbox` conserva el indicador de compatibilidad para integraciones existentes. |
| POST `{ expectedVersion }` | `data: { version, fields }`. Cada campo indica `true`, `false` o `null` si quedó sin cotejar. |
| Conflicto | 409 `FISCAL_DATA_CHANGED`. Recargar y revisar los datos vigentes. |
| Datos incompletos | 422 `FISCAL_DATA_INVALID`. La vista previa señala los campos requeridos por el proveedor activo. |
| Régimen incompatible con la prueba | 422 `FISCAL_PROVIDER_UNSUPPORTED_REGIME`. |
| Saldo de validador agotado | 503 `FISCAL_PROVIDER_NO_CREDITS`. |
| Consulta deshabilitada o fallida | 501 cuando falta configuración, 503 por indisponibilidad y 502 por respuesta inválida. |

El servidor comprueba los permisos y la versión de la ficha antes y después de
una consulta válida. El código postal se transmite como texto para conservar sus
ceros iniciales. El editor **Ctrl + clic** se documenta en
[Clientes: Verifica fiscal](client-fiscal-verification.md).
