#!/bin/bash
set -euo pipefail
host=$(cat /etc/domainroute/host)
[[ $RENEWED_LINEAGE == "/etc/letsencrypt/live/$host" ]] || exit 0
install -o root -g domainroute -m 0640 "$RENEWED_LINEAGE/privkey.pem" /etc/domainroute/key.pem
install -o root -g domainroute -m 0640 "$RENEWED_LINEAGE/fullchain.pem" /etc/domainroute/cert.pem
systemctl restart domainroute.service
