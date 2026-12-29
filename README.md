# API de campañas

CRUD de campañas en Node.js con SQLite en un archivo local. No usa dependencias externas.

> **No apta para producción:** no tiene autenticación. Por eso solo escucha en `127.0.0.1`.

## Uso

Requiere Node.js 26.2.0 o superior.

```bash
nvm use
pnpm start
```

La API queda en http://127.0.0.1:3000/campaigns.

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `PORT` | `3000` | Puerto |
| `DB_FILE` | `campaigns.db`, junto a `index.js` | Archivo de la base; se crea si no existe |

## Endpoints

| Método | Ruta | Descripción | Éxito |
|---|---|---|---|
| POST | `/campaigns` | Crea una campaña | 201 |
| GET | `/campaigns` | Lista campañas | 200 |
| GET | `/campaigns/:id` | Obtiene una campaña | 200 |
| PUT | `/campaigns/:id` | Reemplaza todos los campos | 200 |
| PATCH | `/campaigns/:id` | Cambia solo los campos enviados | 200 |
| DELETE | `/campaigns/:id` | Elimina definitivamente | 204 |

```bash
curl -X POST http://127.0.0.1:3000/campaigns \
  -H 'Content-Type: application/json' \
  -d @campagna.json

curl 'http://127.0.0.1:3000/campaigns?status=ACTIVE&limit=10'
```

### Listado

| Parámetro | Descripción |
|---|---|
| `status`, `sellerId` | Filtran por valor exacto |
| `limit` | Campañas por página, de 1 a 200. Por defecto, 50 |
| `offset` | Campañas que se saltan. Por defecto, 0 |

El encabezado `X-Total-Count` trae el total que cumple los filtros, sin contar la paginación.

### Campos

| Campo | Regla |
|---|---|
| `campaignId` | Entero positivo. Opcional al crear; no se puede modificar |
| `campaignName` | Texto no vacío |
| `sellerId` | Entero positivo |
| `amount` | Entero mayor o igual a 0 |
| `moneda` | Código ISO 4217 en mayúsculas, por ejemplo `CLP` |
| `status` | Texto no vacío |
| `createdAt` | `YYYY-MM-DD HH:mm:ss`. Al crear, si falta, se usa la hora local del servidor |
| `endingAt` | `YYYY-MM-DD HH:mm:ss`, posterior a `createdAt` |

### Errores

Responden `{ "error": "...", "details": { "campo": "motivo" } }`; `details` solo aparece en errores de validación.

| Código | Causa |
|---|---|
| 400 | JSON, campos o parámetros inválidos |
| 404 | La campaña o la ruta no existe |
| 405 | Método no permitido en esa ruta |
| 409 | Ya existe una campaña con ese `campaignId` |
| 413 | El cuerpo supera 100 KB |
| 415 | Falta `Content-Type: application/json` al crear o modificar |
| 503 | La base estuvo bloqueada más de 2 segundos; se puede reintentar |

## Pruebas

```bash
pnpm test
```

Cada prueba levanta la API real con una base temporal, sin tocar `campaigns.db`. GitHub Actions las ejecuta en cada pull request y en cada push a `main`.
