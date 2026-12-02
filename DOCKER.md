# Manual de Instalación y Despliegue en Docker — Portal INGEODRON (v6.20)

Guía para instalar y ejecutar la aplicación en **Docker** directamente desde GitHub (`https://github.com/vpolooro/Ingeodron_V5.50.git`) mediante **Docker** y **Docker Compose**.

---

## 1. Archivos Docker Incluidos

- **`Dockerfile`** (Multi-stage):
  1. **Etapa 1 (`builder`)**: Instala dependencias y compila el frontend React con Vite (`dist/`) y el servidor Express en JavaScript puro (`dist-server/server.mjs`).
  2. **Etapa 2 (`runner`)**: Imagen limpia con Node 22 e instalación exclusiva de dependencias de producción, ejecutando `node dist-server/server.mjs` sin requerir `tsx` ni herramientas de compilación en ejecución.
- **`.dockerignore`**: Excluye `node_modules`, `dist`, `dist-server`, `.git`, `.env`, `.aistudio` y `storage`.
- **`docker-compose.yml`**: Construye y levanta el contenedor usando el `Dockerfile` del repositorio (`build: ${GIT_BUILD_CONTEXT:-.}`), expone el puerto `3000`, monta el volumen persistente `./storage:/app/storage` y configura `healthcheck`. Compatible con `git clone`, **Portainer**, **Dockge**, **Synology Container Manager**, Docker Compose v1 y v2.
- **`.env.example`**: Plantilla opcional de variables de entorno (`APP_PORT`, `APP_URL`, `SESSION_SECRET`, etc.). Si `SESSION_SECRET` se deja vacío, el servidor genera y persiste automáticamente una clave aleatoria segura en `./storage/.session-secret`.

> **Persistencia de datos:** Todos los entregables, logos de clientes, clientes y usuarios se guardan en el host en `./storage/`.

---

## 2. Requisitos Previos

- **Docker Desktop** (Windows / macOS) o **Docker Engine + Docker Compose** (Linux / NAS).

```bash
docker --version
docker compose version
```

---

## 3. Instalación en Docker desde GitHub

### Opción A: Clonar el repositorio y arrancar con Docker Compose (Recomendado)

```bash
git clone https://github.com/vpolooro/Ingeodron_V5.50.git
cd Ingeodron_V5.50
docker compose build --pull --no-cache
docker compose up -d
```

La aplicación quedará disponible en **`http://localhost:3000`** (o `http://<IP_DEL_SERVIDOR>:3000`).

Para actualizar posteriormente a una nueva versión subida a GitHub:

```bash
git pull
docker compose build --pull --no-cache
docker compose up -d --force-recreate
```

### Opción B: Desde Portainer / Dockge / Coolify (Git Repository Stack)

- **Repository URL:** `https://github.com/vpolooro/Ingeodron_V5.50.git`
- **Repository reference / branch:** `refs/heads/main` (o `main`)
- **Compose path:** `docker-compose.yml`

### Opción C: Sin clonar el repositorio (compilación directa desde GitHub)

Con `docker compose`:

```bash
GIT_BUILD_CONTEXT=https://github.com/vpolooro/Ingeodron_V5.50.git#main docker compose build --pull --no-cache
GIT_BUILD_CONTEXT=https://github.com/vpolooro/Ingeodron_V5.50.git#main docker compose up -d
```

O con `docker build` directamente:

```bash
docker build --pull --no-cache -t ingeodron-portal:6.20 https://github.com/vpolooro/Ingeodron_V5.50.git#main
docker run -d --name ingeodron-portal -p 3000:3000 -v $(pwd)/storage:/app/storage --restart unless-stopped ingeodron-portal:6.20
```

---

## 4. Comandos Útiles y Diagnóstico

| Acción | Comando |
| :--- | :--- |
| Compilar y arrancar | `docker compose up -d --build` |
| Ver estado y healthcheck | `docker compose ps` |
| Ver logs en tiempo real | `docker compose logs -f ingeodron-portal` |
| Reiniciar contenedor | `docker compose restart` |
| Detener y limpiar contenedores previos | `docker compose down --remove-orphans` |
| Recompilar actualizando imagen base Node 22 | `docker compose build --pull --no-cache && docker compose up -d --force-recreate` |
