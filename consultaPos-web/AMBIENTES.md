# Guía de Ambientes - ConsultaPos

## 🔑 Variables de Entorno (`.env`)

Toda la configuración dependiente de la VM está centralizada en `.env` (raíz del proyecto).
**Para migrar a otra IP, sólo hay que editar ese archivo.**

```bash
# Crear desde la plantilla (primera vez o nuevo ambiente)
cp .env.example .env

# Editar la IP y variables según la nueva VM
VM_IP=<nueva_ip>
CORS_ORIGIN_FRONTEND=http://<nueva_ip>:8080
CORS_ORIGIN_HOST=http://<nueva_ip>
```

> `.env` está excluido de git. `.env.example` es la plantilla versionada.

---

## 🔧 DESARROLLO (localhost)

### Iniciar:
```bash
ng serve
```

### Configuración:
- **Puerto:** `http://localhost:4200`
- **Archivo proxy:** `src/proxy.conf.json`
- **Redirige a:** IP producción `35.209.63.29:8001`

### Para usar backend LOCAL:
Editar `src/proxy.conf.json`:
```json
{
  "/api": {
    "target": "http://localhost:8001"
  }
}
```

---

## 🚀 PRODUCCIÓN (Docker)

### Build y Deploy:
```bash
# Cargar variables desde .env
source .env  # Linux/Mac
# En PowerShell: Get-Content .env | ForEach-Object { $k,$v = $_ -split '=',2; if ($k -and !$k.StartsWith('#')) { [System.Environment]::SetEnvironmentVariable($k,$v) } }

# 1. Compilar
ng build --configuration=production

# 2. Incrementar versión (actualizar DOCKER_VERSION en .env)
docker build -t ${DOCKER_IMAGE}:${DOCKER_VERSION} .
docker tag ${DOCKER_IMAGE}:${DOCKER_VERSION} ${DOCKER_REGISTRY}/${DOCKER_IMAGE}:${DOCKER_VERSION}
docker push ${DOCKER_REGISTRY}/${DOCKER_IMAGE}:${DOCKER_VERSION}

# 3. Desplegar
docker stop ${DOCKER_IMAGE}
docker rm ${DOCKER_IMAGE}
sudo docker run -d \
  --name ${DOCKER_IMAGE} \
  --network ${DOCKER_NETWORK} \
  -p ${PORT_FRONTEND}:80 \
  --restart always \
  ${DOCKER_REGISTRY}/${DOCKER_IMAGE}:${DOCKER_VERSION}
```

### Configuración:
- **Puerto:** `http://${VM_IP}:${PORT_FRONTEND}` (ver `.env`)
- **Proxy:** `nginx.conf` (usa nombres de servicio Docker, no IPs)
- **Microservicios:**
  - `servicio-productos` (puerto `${PORT_PRODUCTOS}`)
  - `ms-concentrador-energia` (puerto `${PORT_ENERGIA}`)
  - `ms-boletas` (puerto `${PORT_BOLETAS}`)
  - `ms-notifica` (puerto `${PORT_NOTIFICA}`)

---

## 📋 Resumen

| Ambiente | Comando | Puerto | Proxy | Backend |
|----------|---------|--------|-------|---------|
| **DEV** | `ng serve` | 4200 | `src/proxy.conf.json` | Producción (por defecto) |
| **PROD** | `docker run...` | 8080 | `nginx.conf` | Red Docker `springcloud` |

---

## ⚠️ Notas

- En **DEV**, `src/proxy.conf.json` apunta a `localhost:8001`. Si quieres apuntar a producción, cambia el target a `http://${VM_IP}:${PORT_PRODUCTOS}`.
- Al migrar a otra VM: edita sólo `.env` con la nueva `VM_IP`, actualiza `CORS_ORIGIN_FRONTEND` y `CORS_ORIGIN_HOST`, y re-despliega el backend con las nuevas variables de entorno.
