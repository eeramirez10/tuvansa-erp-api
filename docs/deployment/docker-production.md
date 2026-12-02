# Despliegue de producción con Docker

La API se construye como una imagen multi-stage. La etapa final contiene Node.js,
las dependencias de producción y `dist/`; no contiene TypeScript, pnpm, pruebas,
scripts de captura ni credenciales.

## Requisitos del servidor

- Linux con Docker Engine y Docker Compose v2.
- Acceso de red desde el contenedor hacia la base MySQL heredada.
- Un proxy inverso como Nginx, Caddy o Traefik si se publicará con HTTPS.
- El repositorio clonado en una ruta dedicada al servicio.

## Configuración inicial

Desde la raíz del repositorio:

```bash
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

Configure las credenciales MySQL y sustituya `CORS_ORIGINS` por el dominio real
del frontend. Puede declarar varios orígenes separados por comas:

```dotenv
CORS_ORIGINS=https://erp.tuvansa.com.mx,https://erp-admin.tuvansa.com.mx
```

Por seguridad, el puerto se publica en `127.0.0.1` de forma predeterminada para
que solamente lo consuma un proxy inverso en el mismo servidor. Para exponerlo
directamente en la red debe cambiar conscientemente:

```dotenv
API_BIND_ADDRESS=0.0.0.0
```

`.env.production` está ignorado por Git y no debe copiarse al repositorio.

Para la beta servida en Firebase, usa
`WEB_SESSION_ORIGIN=https://tuvansa-erp.web.app` y
`WEB_SESSION_CROSS_ORIGIN_PATH=/tuvansa-erp-api/api` en el servidor Docker.
La ruta incluye el prefijo público que Nginx retira al reenviar. Con esta
configuración, el backend acepta solicitudes con credenciales desde el
origen indicado y guarda la sesión en una cookie particionada, restringida
a dicha ruta. Mantén el valor vacío para el acceso desde el mismo origen.

## Primer despliegue

```bash
git checkout main
git pull --ff-only origin main
docker compose --env-file .env.production -f compose.production.yml build --pull
docker compose --env-file .env.production -f compose.production.yml up -d --remove-orphans
docker compose --env-file .env.production -f compose.production.yml ps
curl --fail http://127.0.0.1:3000/health
```

La respuesta esperada es:

```json
{"status":"ok"}
```

## Actualización habitual

```bash
git checkout main
git pull --ff-only origin main
docker compose --env-file .env.production -f compose.production.yml up -d --build --remove-orphans
```

El servicio usa `restart: unless-stopped`, healthcheck, un filesystem de solo
lectura, usuario sin privilegios y límites configurables de CPU, memoria y
procesos.

El healthcheck se ejecuta dentro del contenedor contra
`http://127.0.0.1:3000/health`. `API_PORT` solamente cambia el puerto publicado
en el servidor; no cambia el puerto interno del contenedor.

## Operación

### Corte de folios del piloto México

1. Confirma con Operación la ventana y las series de **Ventas (Pedidos)**, **Órdenes de compra** y **Recepciones**. Operación debe cerrar la emisión de cada serie en OMNIS, confirmar que tenga un solo emisor y registrar la clave, el ancho y el mayor entre `FTIPMV.TINUM` y el sufijo del mayor folio histórico. Para Pedidos y Órdenes de compra se revisa `FPENC.PENUM`. Para Recepciones se revisa `FDOC.DNUM`.
2. Configura `NEON_DATABASE_URL` y los pares `_OMNIS_SERIES` y `_OMNIS_LAST_NUMBER` de las tres series en `.env.production`. Deja vacía `MEXICO_WEB_SALES_SERIES`. Usa los valores confirmados por Operación para este corte.
3. Ejecuta la comprobación con el mismo entorno que usará la API.

   ```bash
   DOTENV_CONFIG_PATH=.env.production pnpm pilot:cut-check
   ```

   También puedes ejecutarla desde la imagen nueva, una vez construida:

   ```bash
   docker compose --env-file .env.production -f compose.production.yml run --rm --no-deps api node dist/scripts/pilot-cut-check.js
   ```

   El comando lee MySQL y reporta la clave, el ancho total, `TINUM`, el mayor folio histórico y el consecutivo confirmado. El código de salida 1 señala un corte pendiente. Si el consecutivo cambió o la serie está compartida, Operación debe revisar la emisión en OMNIS y volver a confirmar el corte. Continúa cuando las tres series estén en `OK` y Operación haya confirmado el cierre de emisión.
4. Actualiza la API con el procedimiento habitual y verifica su estado. Desde **Usuarios → Permisos por grupo**, habilita para los grupos piloto **Capturar cotizaciones y pedidos web de México** (`WEB_SALES_MX_CAPTURE`), **Capturar órdenes de compra web de México** (`WEB_OC_MX_CAPTURE`) y **Registrar recepciones web de México** (`WEB_REC_MX_CAPTURE`) según sus funciones. Comprueba el primer folio web de cada serie contra el último confirmado y revisa los documentos emitidos.
5. Para detener el piloto, retira esos permisos a los grupos piloto y conserva los documentos y consecutivos web para conciliación. Antes de reanudar la emisión en OMNIS, Operación concilia los folios ya emitidos por ambos sistemas y confirma el consecutivo de reanudación.

Para una serie de Pedidos exclusiva del ERP, configura
`MEXICO_WEB_SALES_FOLIO_PREFIX` con una o dos letras libres en OMNIS y deja
vacías `MEXICO_WEB_SALES_SERIES`, `MEXICO_WEB_SALES_OMNIS_SERIES` y
`MEXICO_WEB_SALES_OMNIS_LAST_NUMBER`. El folio combina el prefijo con seis
dígitos y se reserva en PostgreSQL. La comprobación de Ventas valida que
el prefijo esté libre en OMNIS. Las series de Compras y Recepciones se
comprueban por separado.

### Estado y logs

Consultar estado y logs:

```bash
docker compose --env-file .env.production -f compose.production.yml ps
docker compose --env-file .env.production -f compose.production.yml logs -f --tail=200 api
```

Reiniciar o detener:

```bash
docker compose --env-file .env.production -f compose.production.yml restart api
docker compose --env-file .env.production -f compose.production.yml down
```

Inspeccionar el healthcheck:

```bash
docker inspect --format '{{json .State.Health}}' tuvansa-erp-api-api-1
```

Si Compose asignó otro nombre al contenedor, obténgalo con `docker compose ps`.

## Rollback básico

Antes de actualizar, conserve el hash actualmente desplegado:

```bash
git rev-parse HEAD
```

Para volver temporalmente a ese commit sin modificar el historial remoto:

```bash
git checkout <commit-anterior>
docker compose --env-file .env.production -f compose.production.yml up -d --build
```

Después del diagnóstico puede regresar a la rama estable:

```bash
git checkout main
git pull --ff-only origin main
docker compose --env-file .env.production -f compose.production.yml up -d --build
```

## Consideraciones de red

- `LEGACY_DB_HOST` debe ser resoluble y alcanzable desde la red de Docker.
- No use `localhost` para una base que vive fuera del contenedor de la API.
- Si MySQL filtra por dirección IP, autorice la dirección del servidor o la red
  de Docker correspondiente.
- Termine TLS en el proxy inverso y reenvíe tráfico al puerto configurado en
  `API_PORT`.
