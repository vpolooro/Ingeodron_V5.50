# Manual de Instalación y Despliegue en Docker — Portal INGEODRON (v5.52)

Guía completa para instalar y ejecutar la aplicación en **Docker** directamente desde GitHub (`https://github.com/vpolooro/Ingeodron_V5.50.git`) mediante **Docker** y **Docker Compose**.

---

## 1. Archivos Docker Incluidos

- **`Dockerfile`** (Multi-stage):
  1. **Etapa 1 (`builder`)**: Instala dependencias, compila el frontend React con Vite (`dist/`) y elimina `devDependencies` para aligerar la imagen final.
  2. **Etapa 2 (`runner`)**: Imagen ligera con Node 22 que ejecuta el servidor Express (`server.ts`), sirve la SPA compilada y gestiona `/api/*`, `/files/*` y `/app/storage`.
- **`.dockerignore`**: Excluye `node_modules`, `dist`, `.git`, `.env`, `.aistudio` y `storage` para acelerar la compilación.
- **`docker-compose.yml`**: Construye la imagen `ingeodron-portal:5.52` directamente desde GitHub (`https://github.com/vpolooro/Ingeodron_V5.50.git#main`) usando el `Dockerfile`, expone el puerto `3000`, monta el volumen persistente `./storage:/app/storage` y configura `healthcheck`.
- **`docker-compose.git.yml`**: Alternativa pensada para **Portainer / Synology / repositorios privados**, que clona y compila al arrancar usando la variable `GITHUB_TOKEN` y soporta `AUTO_UPDATE=true`.
- **`docker-compose.https.yml`**: Extensión opcional con proxy inverso **Caddy** y HTTPS automático (Let's Encrypt).
- **`.env.example`**: Plantilla de variables de entorno (`APP_PORT`, `APP_URL`, `SESSION_SECRET`, etc.). Si no se define `SESSION_SECRET`, el servidor genera y persiste automáticamente una clave aleatoria en `./storage/.session-secret`.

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

### Opción A: Compilación directa desde GitHub con `docker-compose.yml` (Recomendado)

Solo necesitas el archivo `docker-compose.yml` en tu servidor (el `Dockerfile` y el código fuente se obtienen directamente desde `https://github.com/vpolooro/Ingeodron_V5.50.git#main`):

```bash
docker compose up -d --build
```

La aplicación quedará disponible en **`http://localhost:3000`**.

Para actualizar posteriormente a una nueva versión subida a GitHub:

```bash
docker compose build --no-cache && docker compose up -d
```

Si quieres compilar usando una copia local del repositorio en lugar de GitHub:

```bash
GIT_BUILD_CONTEXT=. docker compose up -d --build
```

### Opción B: Compilación directa con `docker build` desde GitHub

```bash
docker build -t ingeodron-portal:5.52 https://github.com/vpolooro/Ingeodron_V5.50.git#main
docker run -d --name ingeodron-portal -p 3000:3000 -v $(pwd)/storage:/app/storage --restart unless-stopped ingeodron-portal:5.52
```

---

### Opción C: Repositorio privado o despliegue en Portainer (`docker-compose.git.yml`)

Si el repositorio es **privado** o despliegas desde Portainer / Synology Container Manager:

- **Linux / macOS:**
  ```bash
  GITHUB_TOKEN="ghp_tu_token" SESSION_SECRET="tu_clave_segura" docker compose -f docker-compose.git.yml up -d
  ```
- **Windows PowerShell:**
  ```powershell
  $env:GITHUB_TOKEN="ghp_tu_token"
  $env:SESSION_SECRET="tu_clave_segura"
  docker compose -f docker-compose.git.yml up -d
  ```

---

### Opción D: Con dominio propio y HTTPS automático (Let's Encrypt)

```bash
DOMAIN=portal.tudominio.es SESSION_SECRET="tu_clave_segura" docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build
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
