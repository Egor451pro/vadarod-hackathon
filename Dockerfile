# syntax=docker/dockerfile:1

FROM node:20-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY api/package.json ./api/
COPY web/package.json ./web/
RUN npm install

FROM deps AS build
WORKDIR /app
COPY . .
RUN npm run build -w web

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./package.json
COPY packages/shared ./packages/shared
COPY api ./api
COPY --from=build /app/web/dist ./api/public
EXPOSE 3000 3001
WORKDIR /app/api
CMD ["npx", "tsx", "src/server.ts"]
