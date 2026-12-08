# Implementación Backend: Endpoint de Abonos Transbank (Conciliación)

## Problema actual

En producción, al entrar a `/conciliacion` el frontend llama a estos endpoints y recibe 404 porque aún no están implementados en `servicio-productos`:

```
GET  /api/abonos/transbank/{mes}      -> ej: /api/abonos/transbank/2026-09
POST /api/productos/registrar-auditoria
```

Nginx enruta correctamente `/api/*` hacia `servicio-productos:8001/api/*` (ver `nginx.conf`), el 404 viene del propio microservicio, no de un problema de routing en Angular ni en nginx.

## Endpoint requerido

### GET /api/abonos/transbank/{mes}

**Descripción:** Retorna el listado de abonos de Transbank agrupados por fecha para el mes indicado.

**Parámetros:**
- `mes` (String): formato `YYYY-MM`, ej. `2026-09`.

**Respuesta exitosa (200 OK):** Array de objetos con los campos consumidos por el frontend (`src/app/components/conciliacion/conciliacion.component.ts`):

```json
[
  {
    "fechaAbono": "2026-09-01",
    "totalAbonos": 150000,
    "montoVenta": 160000,
    "comisiones": 3000,
    "ivaComisiones": 570,
    "montoCobros": 1000,
    "ivaCobros": 190
  }
]
```

Si no hay abonos para el mes, retornar `200 OK` con arreglo vacío `[]` (no 404), para que el frontend muestre el estado "sin datos" en lugar de un error.

## Nota sobre /api/productos/registrar-auditoria

Este endpoint también devuelve 404 y es usado por múltiples pantallas (`clientes`, `gastos`, `productos`, `home`, `conciliacion`), por lo que su ausencia afecta a todo el sistema, no solo a conciliación. Requiere implementarse en `servicio-productos` como `POST /api/productos/registrar-auditoria` recibiendo el body:

```json
{
  "hostorigen": "string",
  "modulo": "string",
  "accionrealizada": "string",
  "usuario": "string",
  "detalles": "string",
  "dataprocesada": "string (JSON serializado)",
  "latitud": 0,
  "longitud": 0,
  "ciudad": "string",
  "region": "string",
  "pais": "string"
}
```

## Cambio ya aplicado en el frontend

`conciliacion.component.ts` ya no reemplaza el 404 con datos de prueba (esto generaba una tabla con montos ficticios que parecían reales). Ahora, si el endpoint falla, se muestra un mensaje de error y la tabla queda vacía hasta que el backend esté disponible.
