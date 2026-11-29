# Noor API server. Build from the repository root (compose does this):
#   docker build -f server/Dockerfile .
# Debian (glibc) rather than Alpine: the argon2 and TypeScript native binaries are built for glibc.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server/drizzle ./drizzle
COPY server/package.json ./
# The seed reads the verified verse catalog bundled with the desktop app.
COPY app/src-tauri/data/taskbar-verses.json ./seed-data/taskbar-verses.json
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
