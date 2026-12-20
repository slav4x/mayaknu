#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/.local/go/bin:$PATH"
sh deploy/render.sh
(cd api && go vet ./... && go test -race ./... &&
 GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../.local/release/api .)
(cd web && pnpm install --frozen-lockfile && pnpm check && SITE_ORIGIN=https://mayaknu.ru pnpm build)
mkdir -p web/dist/journal-fonts
cp web/src/fonts/*.woff2 web/dist/journal-fonts/
COPYFILE_DISABLE=1 tar -C web/dist -czf .local/release/site.tar.gz .
cp deploy/mayaknu.service .local/release/
(cd .local/release && shasum -a 256 api site.tar.gz Caddyfile mayaknu.nft mayaknu.service >SHA256SUMS)
