# ---------- Build stage ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
# npm install (fallback sans lockfile); le lock sera généré au premier build
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY tests ./tests
RUN npm run build
# Copie la GUI statique à côté du code compilé (dist/src/public)
RUN rm -rf dist/src/public && cp -r src/public dist/src/public
# Élagage des devDependencies
RUN npm prune --omit=dev

# ---------- Runtime stage ----------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Utilisateur non-root `node` (UID/GID 1000, identique à l'utilisateur hôte Raspberry Pi OS)
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json
USER node
EXPOSE 80
CMD ["node", "dist/src/index.js"]
