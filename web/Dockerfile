# syntax=docker/dockerfile:1
# Static SPA served by nginx; /api, /r, /sitemap.xml and /robots.txt are reverse-proxied to the API so the
# SameSite=Strict refresh cookie (Path=/api/v1/auth) stays same-origin and tracking links resolve at the public origin.
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-workspace
COPY . .
# VITE_* values are public. Never pass secrets as build args.
ARG VITE_API_BASE_URL=""
ARG VITE_SITE_URL=""
ARG VITE_ENV_LABEL=""
ARG VITE_DEMO_NOTICE=""
RUN pnpm build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV API_UPSTREAM=http://api:3000
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
