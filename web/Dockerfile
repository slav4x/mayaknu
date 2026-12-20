FROM node:24-alpine AS build
WORKDIR /app/web
RUN npm install -g pnpm@10.34.9
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY docs/copy /app/docs/copy
COPY contracts/openapi.json /app/contracts/openapi.json
COPY web/ ./
ARG SITE_ORIGIN
RUN pnpm build
FROM caddy:2-alpine
COPY --from=build /app/web/dist /srv
COPY --from=build /app/web/src/fonts/*.woff2 /srv/journal-fonts/
COPY web/Caddyfile /etc/caddy/Caddyfile
