# Self-contained build of the API image. The build context is the REPO ROOT (vercel.json sets the
# api service root to "./"; docker-compose sets context "."), because the API bundles
# packages/shared. Nothing needs to be built beforehand: stage 1 installs and runs tsup, stage 2
# keeps only the one bundled file (shared code and dependencies included).

FROM node:22-alpine AS build
WORKDIR /repo
# Manifests first so the install layer is cached until a dependency changes. Every workspace's
# package.json is copied so npm ci can check the lockfile, but only the API's and shared's
# dependencies are installed (no web, no root dev tools such as the Supabase CLI).
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @wonwoo/api --workspace @wonwoo/shared --ignore-scripts --no-audit --no-fund
COPY packages/shared/ packages/shared/
COPY apps/api/ apps/api/
RUN npm run build -w @wonwoo/api

FROM node:22-alpine
ENV NODE_ENV=production
# Vercel's container runtime defaults to port 80 unless PORT is set; docker-compose overrides it.
ENV PORT=80
WORKDIR /app
COPY --from=build /repo/apps/api/dist/ ./dist/
EXPOSE 80
CMD ["node", "dist/server.cjs"]
