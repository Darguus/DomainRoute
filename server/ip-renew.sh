#!/bin/bash
set -euo pipefail
umask 077
base=/etc/domainroute
host=$(cat "$base/host")
[[ $host =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || exit 1
acme=/etc/domainroute-acme
live=$acme/live/$host
if [[ ${1:-} != --deploy-only ]]; then
  /opt/domainroute-acme/bin/certbot renew --non-interactive --no-random-sleep-on-renew \
    --config-dir "$acme" --work-dir /var/lib/domainroute-acme --logs-dir /var/log/domainroute-acme \
    --cert-name "$host"
fi
# Reconcile on every successful check, even after an interrupted deployment.
tmp=$(mktemp "$base/.bundle.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
cat "$live/fullchain.pem" "$live/privkey.pem" > "$tmp"
/usr/bin/node /opt/domainroute/certificate.mjs "$tmp" "$host"
chown root:domainroute "$tmp"
chmod 0640 "$tmp"
mv -f -- "$tmp" "$base/bundle.pem"
