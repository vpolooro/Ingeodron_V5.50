# ==============================================================================
# DOCKERFILE MULTI-STAGE — PORTAL INGEODRON (v6.30)
# Compilación local en servidor:
#   docker build -t ingeodron-portal:6.30 .
# Compilación directa desde GitHub:
#   docker build -t ingeodron-portal:6.30 https://github.com/vpolooro/Ingeodron_V5.50.git#main
# ==============================================================================

# ------------------------------------------------------------------------------
# Etapa 1: Instalación de dependencias y compilación (Vite SPA + Servidor Node)
# ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS builder

WORKDIR /app

ENV NODE_OPTIONS=--max-old-space-size=2048

# Copiar manifiestos primero para aprovechar la caché de capas de Docker
COPY package.json package-lock.json* .npmrc* ./

# Instalar todas las dependencias necesarias para compilar frontend y backend
RUN npm install --include=dev --legacy-peer-deps --no-audit --no-fund

# Copiar código fuente y compilar frontend (dist/) + servidor (dist-server/)
COPY . .
RUN mkdir -p public \
 && NODE_ENV=production npm run build \
 && npm run build:server

# ------------------------------------------------------------------------------
# Etapa 2: Imagen final de producción (Node 22 + Express + SPA compilada)
# ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

LABEL org.opencontainers.image.title="Portal INGEODRON" \
      org.opencontainers.image.description="Portal de Gestión Topográfica, Fotogrametría y Cubicación" \
      org.opencontainers.image.version="6.30"

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV FILES_ROOT_DIR=/app/storage
ENV TZ=Europe/Madrid
ENV NODE_OPTIONS=--max-old-space-size=1536

# Instalar únicamente dependencias de producción limpias
COPY package.json package-lock.json* .npmrc* ./
RUN npm install --omit=dev --legacy-peer-deps --no-audit --no-fund \
 && npm cache clean --force

# Copiar artefactos compilados de frontend y servidor
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts

# Directorio persistente para archivos de clientes, logos, vuelos, usuarios y entregables
RUN mkdir -p /app/storage

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --retries=10 --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server.mjs"]
