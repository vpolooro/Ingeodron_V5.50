# Manual de Instalación y Despliegue en Docker — Portal INGEODRON (v5.52)

Guía para instalar y ejecutar la aplicación en **Docker** directamente desde GitHub (`https://github.com/vpolooro/Ingeodron_V5.50.git`) mediante **Docker** y **Docker Compose**.

---

## 1. Archivos Docker Incluidos

- **`Dockerfile`** (Multi-stage):
  1. **Etapa 1 (`builder`)**: Instala dependencias y compila el frontend React con Vite (`dist/`) y el servidor Express en JavaScript puro (`dist-server/server.mjs`).
  2. **Etapa 2 (`runner`)**: Imagen limpia con Node 22 e instalación exclusiva de dependencias de producción, ejecutando `node dist-server/server.mjs` sin requerir `tsx` ni herramientas de compilación en ejecución.
- **`.dockerignore`**: Excluye `node_modules`, `dist`, `dist-server`, `.git`, `.env`, `.aistudio` y `storage`.
- **`docker-compose.yml`**: Construye y levanta el contenedor directamente desde GitHub (`https://github.com/vpolooro/Ingeodron_V5.50.git#main`), expone el puerto `3000`, monta el volumen persistente `./storage:/app/storage` y configura `healthcheck`.
- **`.env.example`**: Plantilla opcional de variables de entorno (`APP_PORT`, `APP_URL`, `SESSION_SECRET`, etc.). Si `SESSION_SECRET` se deja vacío, el servidor genera y persiste automáticamente una clave aleatoria segura en `./storage/.session-secret`.

> **Persistencia de datos:** Todos los entregables, logos de clientes, clientes y usuarios se guardan en el host en `./storage/`.

---

## 2. Requisitos Previos

- **Docker Desktop** (Windows / macOS) o **Docker Engine + Docker Compose v2** (Linux).

```bash
docker --version
docker compose version
```

---

## 3. Instalación en Docker desde GitHub

### Opción A: Con `docker-compose.yml` (Recomendado)

Solo necesitas el archivo `docker-compose.yml` en tu servidor (el código fuente y el `Dockerfile` se descargan automáticamente desde `https://github.com/vpolooro/Ingeodron_V5.50.git#main`):

```bash
docker compose up -d --build
```

La aplicación quedará disponible en **`http://localhost:3000`**.

Para actualizar posteriormente a una nueva versión subida a GitHub:

```bash
docker compose build --no-cache && docker compose up -d
```

Si ya clonaste el repositorio en local y quieres compilar desde tu carpeta local:

```bash
GIT_BUILD_CONTEXT=. docker compose up -d --build
```

Si el repositorio fuera privado, añade tu token de GitHub en `GIT_BUILD_CONTEXT`:

```bash
GIT_BUILD_CONTEXT="https://<GITHUB_TOKEN>@github.com/vpolooro/Ingeodron_V5.50.git#main" docker compose up -d --build
```

### Opción B: Compilación directa con `docker build` desde GitHub

```bash
docker build -t ingeodron-portal:5.52 https://github.com/vpolooro/Ingeodron_V5.50.git#main
docker run -d --name ingeodron-portal -p 3000:3000 -v $(pwd)/storage:/app/storage --restart unless-stopped ingeodron-portal:5.52
```

---

## 4. Comandos Útiles

| Acción | Comando |
| :--- | :--- |
| Instalar / compilar y arrancar desde GitHub | `docker compose up -d --build` |
| Ver estado y healthcheck | `docker compose ps` |
| Ver logs en tiempo real | `docker compose logs -f ingeodron-portal` |
| Reiniciar contenedor | `docker compose restart` |
| Detener contenedores | `docker compose down` |
| Actualizar desde GitHub sin caché | `docker compose build --no-cache && docker compose up -d` |
