#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$PWD/.local/go/bin:$PATH"
(cd api && go vet ./... && go test -race ./...)
(cd web && pnpm check && pnpm build && node contract.mjs)
docker compose up -d --build --wait
docker compose exec -T web wget -q -O- http://guard:8080/readyz
cd web
node schema.test.mjs
node metrika.test.mjs
node reports.test.mjs
node privacy.test.mjs
node smoke.mjs
