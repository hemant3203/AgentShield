# =============================================================================
# AgentShield dashboard image
#
# Stage 1 (build): install exact dependencies from package-lock.json and run
#                  `npm run build` (tsc type-check + Vite production bundle).
# Stage 2 (serve): copy only the static files into nginx. No Node.js, no
#                  source code and no node_modules end up in the final image.
#
# nginx listens on port 80 inside the container; docker-compose publishes it
# on host port 8780 and nginx proxies /api/ to the backend service
# (http://backend:8700/), see nginx.conf.
#
#   docker build -t agentshield-dashboard ./frontend
#   docker run --rm -p 8780:80 agentshield-dashboard
# =============================================================================

# ---- Stage 1: build ----------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

# Copy the manifests first so the `npm ci` layer is cached until they change.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

# ---- Stage 2: serve ----------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

# /healthz is answered by nginx itself (see nginx.conf), so the container is
# healthy as soon as it can serve the dashboard, even if the backend is down.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
