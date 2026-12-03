#!/usr/bin/env bash
# ==============================================================================
# INSTALADOR DOCKER SOLO LINUX — PORTAL INGEODRON v6.30
# Repositorio: https://github.com/vpolooro/Ingeodron_V5.50.git
#
# Uso directo en servidor Linux (con Docker Compose):
#   curl -fsSL https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh | bash
#
# Con puerto personalizado o proxy Nginx:
#   curl -fsSL https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh | bash -s -- 8080
#   curl -fsSL https://raw.githubusercontent.com/vpolooro/Ingeodron_V5.50/main/install-docker.sh | bash -s -- 3000 --proxy
#
# O ejecutándolo localmente:
#   chmod +x install-docker.sh
#   ./install-docker.sh [PUERTO] [--proxy] [--local]
# ==============================================================================

set -euo pipefail

APP_VERSION="6.30"
REPO_URL="https://github.com/vpolooro/Ingeodron_V5.50.git"
REPO_BRANCH="main"
DEFAULT_DIR="Ingeodron_V5.50"

# 1. Verificar que el sistema operativo es Linux
if [ "$(uname -s)" != "Linux" ]; then
  echo "[ERROR] Este instalador es exclusivamente para servidores Linux."
  exit 1
fi

CUSTOM_PORT=""
USE_PROXY=false
LOCAL_ONLY=false

for arg in "$@"; do
  case "$arg" in
    --proxy)
      USE_PROXY=true
      ;;
    --local)
      LOCAL_ONLY=true
      ;;
    *[!0-9]*)
      ;;
    *)
      if [ -n "$arg" ]; then
        CUSTOM_PORT="$arg"
      fi
      ;;
  esac
done

echo "======================================================================"
echo "  PORTAL INGEODRON v${APP_VERSION} — Instalador Docker Compose (Linux)"
echo "  Repositorio: ${REPO_URL}"
echo "======================================================================"

# 2. Comprobar Docker
if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker no está instalado en este servidor Linux."
  echo "        Instálalo con: curl -fsSL https://get.docker.com | sh"
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "[ERROR] El demonio Docker no responde o tu usuario no tiene permisos."
  echo "        Ejecuta con sudo o añade tu usuario al grupo docker."
  exit 1
fi

# 3. Comprobar Docker Compose (plugin v2 o binario v1)
if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD=(docker-compose)
else
  echo "[ERROR] Docker Compose no está disponible ('docker compose')."
  echo "        Instala el paquete 'docker-compose-plugin' en tu distribución Linux."
  exit 1
fi

# 4. Comprobar Git
if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] Git no está instalado. Instálalo con 'sudo apt install -y git' (o equivalente) y vuelve a ejecutar."
  exit 1
fi

echo "[OK] Sistema: Linux ($(uname -m))"
echo "[OK] Docker:  $(docker --version)"
echo "[OK] Compose: $("${COMPOSE_CMD[@]}" version 2>/dev/null | head -n 1)"

update_git_repo() {
  if [ "$LOCAL_ONLY" = true ]; then
    echo "[INFO] Modo --local activado: compilando el código local sin descargar de GitHub."
    return 0
  fi

  echo "[INFO] Actualizando código desde ${REPO_URL} (${REPO_BRANCH})..."
  git remote set-url origin "$REPO_URL" 2>/dev/null || true
  git fetch origin "$REPO_BRANCH"

  if [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    echo "[AVISO] Se detectaron cambios locales sin confirmar en el repositorio."
    echo "        Se mantiene el estado actual para evitar perder modificaciones."
    echo "        (Usa 'git reset --hard origin/${REPO_BRANCH}' si deseas sobrescribirlos)."
    return 0
  fi

  git checkout "$REPO_BRANCH" 2>/dev/null || git checkout -b "$REPO_BRANCH" "origin/${REPO_BRANCH}"
  git pull --ff-only origin "$REPO_BRANCH"
}

# 5. Clonar o actualizar el repositorio https://github.com/vpolooro/Ingeodron_V5.50.git
if [ -f "./docker-compose.yml" ] && [ -f "./Dockerfile" ]; then
  APP_DIR="$(pwd)"
  echo "[OK] Proyecto detectado en: ${APP_DIR}"
  if [ -d "./.git" ]; then
    update_git_repo
  fi
elif [ -d "./${DEFAULT_DIR}/.git" ]; then
  APP_DIR="$(cd "./${DEFAULT_DIR}" && pwd)"
  echo "[OK] Repositorio existente en: ${APP_DIR}"
  cd "$APP_DIR"
  update_git_repo
else
  echo "[INFO] Clonando ${REPO_URL} (${REPO_BRANCH})..."
  git clone --branch "$REPO_BRANCH" "$REPO_URL" "$DEFAULT_DIR"
  APP_DIR="$(cd "./${DEFAULT_DIR}" && pwd)"
  cd "$APP_DIR"
fi

# 6. Detectar IP local del servidor Linux para acceso desde la red LAN
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
[ -z "$LAN_IP" ] && LAN_IP="localhost"

# 7. Crear o actualizar .env (la clave SESSION_SECRET vacía delega la firma persistente en ./storage/.session-secret)
if [ ! -f ".env" ]; then
  PORT_VALUE="${CUSTOM_PORT:-3000}"

  cat > .env <<EOF
# Configuración generada automáticamente para Portal INGEODRON v${APP_VERSION}
APP_PORT=${PORT_VALUE}
PORT=3000
APP_URL="http://${LAN_IP}:${PORT_VALUE}"
STORAGE_PATH="./storage"
FILES_ROOT_DIR="./storage"
TZ="Europe/Madrid"
SESSION_SECRET=""
NGINX_PORT=80
EOF
  echo "[OK] Archivo .env creado (clave de firma persistente en ./storage/.session-secret)."
else
  echo "[OK] Usando configuración existente en .env"
  if [ -n "$CUSTOM_PORT" ]; then
    if grep -q '^APP_PORT=' .env; then
      sed -i.bak "s/^APP_PORT=.*/APP_PORT=${CUSTOM_PORT}/" .env && rm -f .env.bak
    else
      echo "APP_PORT=${CUSTOM_PORT}" >> .env
    fi
    echo "[OK] Puerto actualizado en .env -> APP_PORT=${CUSTOM_PORT}"
  fi
fi

ACTIVE_PORT="$(grep -E '^APP_PORT=' .env | tail -n 1 | cut -d '=' -f2 | tr -d '"' | tr -d "'" | tr -d '[:space:]' || true)"
ACTIVE_PORT="${ACTIVE_PORT:-3000}"

# 8. Preparar carpeta persistente de almacenamiento
mkdir -p ./storage
echo "[OK] Almacenamiento persistente listo: ${APP_DIR}/storage"

# Verificar nginx.conf si se solicita --proxy
if [ "$USE_PROXY" = true ] && [ ! -f "./nginx.conf" ]; then
  echo "[ERROR] Falta ./nginx.conf necesario para --proxy."
  exit 1
fi

# 9. Compilar e iniciar con Docker Compose usando el repositorio actualizado en APP_DIR
echo ""
echo "[1/2] Compilando imagen Docker Compose (${APP_DIR})..."
if [ "$USE_PROXY" = true ]; then
  GIT_BUILD_CONTEXT=. "${COMPOSE_CMD[@]}" --profile proxy build --pull --no-cache
  echo "[2/2] Levantando contenedores (portal + proxy Nginx)..."
  GIT_BUILD_CONTEXT=. "${COMPOSE_CMD[@]}" --profile proxy up -d --force-recreate --remove-orphans
else
  GIT_BUILD_CONTEXT=. "${COMPOSE_CMD[@]}" build --pull --no-cache
  echo "[2/2] Levantando contenedor ingeodron-portal..."
  GIT_BUILD_CONTEXT=. "${COMPOSE_CMD[@]}" up -d --force-recreate --remove-orphans
fi

# Limpiar imágenes huérfanas antiguas sin romper en caso de fallo
docker image prune -f >/dev/null 2>&1 || true

# 10. Verificar estado del servicio (/api/health)
echo ""
echo "Esperando respuesta del servidor en http://127.0.0.1:${ACTIVE_PORT}/api/health ..."
HEALTH_OK=false
HEALTH_RESPONSE=""
for _ in $(seq 1 35); do
  if command -v curl >/dev/null 2>&1; then
    if HEALTH_RESPONSE="$(curl -fsS "http://127.0.0.1:${ACTIVE_PORT}/api/health" 2>/dev/null)"; then
      HEALTH_OK=true
      break
    fi
  else
    if docker exec ingeodron-portal node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
      HEALTH_OK=true
      break
    fi
  fi
  sleep 2
done

echo ""
if [ "$HEALTH_OK" = true ]; then
  echo "======================================================================"
  echo "  INSTALACIÓN COMPLETADA — PORTAL INGEODRON v${APP_VERSION}"
  echo "======================================================================"
  echo "  Carpeta proyecto: ${APP_DIR}"
  echo "  Acceso local:     http://localhost:${ACTIVE_PORT}"
  if [ "$LAN_IP" != "localhost" ]; then
    echo "  Acceso red LAN:   http://${LAN_IP}:${ACTIVE_PORT}"
  fi
  if [ "$USE_PROXY" = true ]; then
    echo "  Proxy Nginx:      http://${LAN_IP}"
  fi
  echo "  Datos en disco:   ${APP_DIR}/storage"
  if [ -n "$HEALTH_RESPONSE" ]; then
    echo "  Estado API:       ${HEALTH_RESPONSE}"
  fi
  echo "  Ver logs:         cd ${APP_DIR} && ${COMPOSE_CMD[*]} logs -f ingeodron-portal"
  echo "======================================================================"
else
  echo "[AVISO] El contenedor arrancó pero aún no respondió al healthcheck."
  echo "        Revisa los logs con: cd ${APP_DIR} && ${COMPOSE_CMD[*]} logs -f ingeodron-portal"
  exit 1
fi
