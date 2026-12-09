# One Dockerfile, three images:
#   build      sources + dev dependencies; also used to run the tests and the scenario checker
#   app        the application (API + built web UI)
#   simulator  the timer simulator: a single bundled file, no dependencies
#
# node:24-slim and postgres:17-alpine are official multi-arch images (amd64 and arm64).
# Nothing here compiles native code, so the same build works on both.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim AS runtime-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-slim AS app
ENV NODE_ENV=production
WORKDIR /app
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY package.json ./
COPY migrations ./migrations
COPY --from=build /app/dist/server.js /app/dist/server.js.map ./dist/
COPY --from=build /app/web/dist ./web/dist
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist/server.js"]

FROM node:24-slim AS simulator
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=build /app/dist/simulator.js /app/dist/simulator.js.map ./dist/
USER node
CMD ["node", "--enable-source-maps", "dist/simulator.js"]
