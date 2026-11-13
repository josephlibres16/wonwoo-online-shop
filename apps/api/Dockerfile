# The API is bundled by tsup (shared code and dependencies included) BEFORE this image
# is built, so the build context only needs apps/api. Run `npm run build -w @wonwoo/api` first.
FROM node:22-alpine
ENV NODE_ENV=production
# Vercel's container runtime defaults to port 80 unless PORT is set; docker-compose overrides it.
ENV PORT=80
WORKDIR /app
COPY dist/ ./dist/
EXPOSE 80
CMD ["node", "dist/server.cjs"]
