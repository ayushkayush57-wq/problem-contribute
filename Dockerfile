# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# ── build: full dependency set, compiles TypeScript, generates the Prisma client ──
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate && pnpm build

# ── migrate / tools: runs `prisma migrate deploy` and admin scripts (ts-node). NOT the runtime image. ──
FROM build AS tools
ENV NODE_ENV=production
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ── runtime: production dependencies only, non-root, no compilers or CLIs ──
FROM base AS runtime
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --ignore-scripts
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# API:    node dist/main.js
# Worker: node dist/worker.js   (override CMD; same image)
CMD ["node", "dist/main.js"]
