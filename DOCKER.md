# Manual de Instalación y Actualización en Docker (Linux) — Portal INGEODRON (v6.30)

Guía completa para instalar, ejecutar y **actualizar desde GitHub** el **Portal INGEODRON v6.30** en un **servidor local Linux** mediante **Docker Compose** usando el repositorio oficial:
`https://github.com/vpolooro/Ingeodron_V5.50.git`

---

## 1. Cómo funciona la descarga directa desde GitHub

El archivo **`docker-compose.yml`** ya incluye integrado el enlace de descarga y compilación directa desde GitHub:

```yaml
build:
  context: ${GIT_BUILD_CONTEXT:-https://github.com/vpolooro/Ingeodron_V5.50.git#main}
  dockerfile: Dockerfile
```

Esto permite que Docker Compose descargue el código fuente directamente desde GitHub al compilar la imagen, tanto si usas únicamente el archivo `docker-compose.yml` como si utilizas el instalador automático `install-docker.sh`.

> **Persistencia garantizada:** Todos los clientes, usuarios, **enlaces directos con token (y su clave de firma `.session-secret`)**, vuelos, fotografías, logos y entregables se guardan fuera del contenedor en **`./storage/`**. Al actualizar la aplicación nunca se pierden los datos ni caducan los enlaces activos de los clientes.

---

## 2. Requisitos Previos en el Servidor Linux

- Servidor **Linux** (Ubuntu, Debian, Rocky/Alma, Raspberry Pi OS o NAS con Docker).
- **Docker Engine**, **Docker Compose** (`docker compose`) y **Git** (necesario para descargar el contexto desde GitHub).

```bash
docker --version
docker compose version
git --version
```

---

## 3. Instalación Inicial en Servidor Linux

### Opción A: Instalador automático Linux desde GitHub (Recomendado)

```bash
curl -fsSL https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh | bash
```

O descargando primero `install-docker.sh` para indicar puerto personalizado, proxy Nginx o compilación local:

```bash
curl -fsSLO https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh
chmod +x install-docker.sh
./install-docker.sh               # Puerto 3000 por defecto
./install-docker.sh 8080          # Puerto personalizado (ej. 8080)
./install-docker.sh 3000 --proxy  # Activa también proxy Nginx en el puerto 80
./install-docker.sh --local       # Compila código local sin hacer git pull
```

### Opción B: Solo con `docker-compose.yml` (descarga directa desde GitHub sin clonar)

Crea una carpeta en tu servidor Linux, descarga únicamente `docker-compose.yml` y levanta el servicio:

```bash
mkdir -p ingeodron && cd ingeodron
curl -fsSLO https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/docker-compose.yml
docker compose build --pull --no-cache
docker compose up -d
```

*(Si quieres activar el proxy inverso Nginx en el puerto 80 sin clonar el repositorio, descarga también `nginx.conf`:
`curl -fsSLO https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/nginx.conf` y arranca con `docker compose --profile proxy up -d --build`.)*

### Opción C: Clonando el repositorio completo

```bash
git clone https://github.com/vpolooro/Ingeodron_V5.50.git
cd Ingeodron_V5.50
docker compose build --pull --no-cache
docker compose up -d
```

### Opción D: Portainer / Dockge (Git Stack)

- **Repository URL:** `https://github.com/vpolooro/Ingeodron_V5.50.git`
- **Branch:** `main`
- **Compose path:** `docker-compose.yml`

La aplicación quedará accesible en **`http://localhost:3000`** (o `http://<IP_DEL_SERVIDOR>:3000`).

---

## 4. Cómo Actualizar la Aplicación desde GitHub

Cada vez que haya cambios nuevos en `https://github.com/vpolooro/Ingeodron_V5.50.git`, actualiza el contenedor siguiendo el método que corresponda a cómo lo instalaste. **Tu carpeta `./storage/` y tu archivo `.env` se mantienen intactos.**

### Método 1: Si instalaste con `install-docker.sh`

Dentro de la carpeta `Ingeodron_V5.50` ejecuta de nuevo el instalador (hará `git pull`, recompilará desde cero sin caché y reiniciará el contenedor):

```bash
cd Ingeodron_V5.50
./install-docker.sh
```

*(O vuelve a lanzar directamente: `curl -fsSL https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh | bash` desde la carpeta padre donde está `Ingeodron_V5.50`.)*

### Método 2: Si usas solo `docker-compose.yml` (descarga directa desde GitHub)

Como `docker-compose.yml` apunta directamente a `https://github.com/vpolooro/Ingeodron_V5.50.git#main`, basta con actualizar el propio `docker-compose.yml` (por si cambió configuración) y recompilar sin caché:

```bash
curl -fsSLO https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/docker-compose.yml
docker compose build --pull --no-cache
docker compose up -d --force-recreate --remove-orphans
docker image prune -f
```

> **Importante:** Usa siempre `--no-cache` al actualizar para obligar a Docker a descargar los últimos commits de GitHub en lugar de reutilizar capas cacheadas.

### Método 3: Si clonaste el repositorio con `git clone`

```bash
cd Ingeodron_V5.50
git pull origin main
docker compose build --pull --no-cache
docker compose up -d --force-recreate --remove-orphans
docker image prune -f
```

### Método 4: Si usas Portainer o Dockge

- **Portainer (Stacks):** Entra en el Stack -> pulsa **Pull and redeploy** (o **Update the stack** activando **Re-pull image and redeploy**).
- **Dockge:** Pulsa **Update** / **Rebuild** sobre el stack para descargar el último código desde GitHub y recrear el contenedor.

### Comprobar que la actualización se aplicó correctamente

```bash
curl -s http://localhost:3000/api/health
```

Debe devolver `"ok":true` con la nueva versión (por ejemplo `"version":"6.30"`).

---

## 5. Comandos Útiles de Administración

| Acción | Comando |
| :--- | :--- |
| Ver estado y healthcheck | `docker compose ps` |
| Ver logs en tiempo real | `docker compose logs -f ingeodron-portal` |
| Comprobar salud y versión de la API | `curl http://localhost:3000/api/health` |
| Reiniciar contenedor | `docker compose restart` |
| Detener servicios | `docker compose down --remove-orphans` |
| Limpiar imágenes antiguas sin uso | `docker image prune -f` |
