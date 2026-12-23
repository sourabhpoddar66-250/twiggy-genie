FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
COPY web/package.json web/package-lock.json ./web/

RUN npm ci --prefix server && npm ci --prefix web

COPY data ./data
COPY server ./server
COPY web ./web

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0

COPY --from=builder /app/package.json ./
COPY --from=builder /app/data ./data
COPY --from=builder /app/server/package.json /app/server/package-lock.json ./server/
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/src/db/schema.sql ./server/dist/db/schema.sql
COPY --from=builder /app/web/dist ./web/dist

EXPOSE 3001
CMD ["node", "server/dist/index.js"]
