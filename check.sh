#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$PWD/.local/go/bin:$PATH"
fresh_api() {
  docker compose up -d --wait --no-deps --force-recreate api
  for attempt in 1 2 3 4 5; do
    if docker compose exec -T web wget -q -O- http://guard:8080/readyz; then return; fi
    sleep 1
  done
  return 1
}
(cd api && go vet ./... && go test -race ./...)
(cd web && pnpm check && pnpm build && node contract.mjs)
docker compose up -d --build --wait
cd web
node schema.test.mjs
node metrika.test.mjs
node reports.test.mjs
node batch.test.mjs
node catalog.test.mjs
node email.test.mjs
node broken-links.test.mjs
node compare.test.mjs
node robots-editor.test.mjs
node page-checks.test.mjs
fresh_api
node privacy.test.mjs
fresh_api
node privacy.test.mjs --page-checks
fresh_api
node smoke.mjs
