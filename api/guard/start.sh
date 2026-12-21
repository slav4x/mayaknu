#!/bin/sh
set -eu
# This container owns only the Compose network namespace shared with the probe.
# New connections are denied unless explicitly allowed below.
rm -f /tmp/ready
iptables -P OUTPUT DROP
iptables -F OUTPUT
iptables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
for proto in udp tcp; do
  # The embedded Docker resolver may translate port 53 before OUTPUT.
  iptables -A OUTPUT -p "$proto" -d "$DNS_RESOLVER" -m conntrack --ctorigdstport 53 -j ACCEPT
done
for cidr in $(cat /blocked.txt) ${DENY_CIDRS:-}; do
  case "$cidr" in
    *:*) continue ;;
    *) iptables -A OUTPUT -d "$cidr" -j REJECT ;;
  esac
done
if [ -n "${TCI_WHOIS_IPV4:-}" ]; then
  iptables -A OUTPUT -p tcp -d "$TCI_WHOIS_IPV4/32" --dport 43 -j ACCEPT
fi
iptables -A OUTPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
touch /tmp/ready
exec setpriv --bounding-set=-all --no-new-privs sleep infinity
