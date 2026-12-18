#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .local/release
ranges=$(grep -v ':' api/blocked.txt | paste -sd, -)
sed "s|BLOCKED_IPV4|$ranges|" deploy/firewall.nft >.local/release/mayaknu.nft
sed -e '1s/:80/mayaknu.ru/' -e 's/guard:8080/127.0.0.1:8080/' -e 's|/srv|/opt/mayaknu/current/site|g' -e '/X-Content-Type-Options/a\
    Strict-Transport-Security "max-age=86400"
' web/Caddyfile >.local/release/Caddyfile
printf '\nwww.mayaknu.ru {\n  redir https://mayaknu.ru{uri} 308\n}\n' >>.local/release/Caddyfile
