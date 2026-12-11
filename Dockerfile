# Builds the Svelte client, then runs the Bun API which also serves it.
FROM oven/bun:1 AS client
WORKDIR /app/client
COPY client/package.json client/bun.lock ./
RUN bun install --frozen-lockfile
COPY client/ ./
RUN bun run build

FROM oven/bun:1-slim
WORKDIR /app/server
# Pass DATABASE_URL (Supabase) at runtime. Without it, an embedded Postgres in /app/server/data is used.
ENV NODE_ENV=production PORT=3000 CLIENT_DIST=/app/client/dist
COPY server/package.json server/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server/src ./src
COPY --from=client /app/client/dist /app/client/dist
VOLUME /app/server/data
EXPOSE 3000
CMD ["bun", "src/index.ts"]
