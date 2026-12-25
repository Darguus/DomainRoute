#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail "Run locally on the VPS with sudo."
[[ $# == 3 && $3 == --agree-tos ]] || fail "Usage: sudo bash server/install.sh auto|IPv4|hostname admin@example.org --agree-tos"
[[ $1 == auto || $1 =~ ^[a-z0-9][a-z0-9.-]*\.[a-z0-9]+$ ]] || fail "Invalid server address"
[[ $2 =~ ^[^[:space:]@]+@[^[:space:]@]+$ && $2 != -* ]] || fail "Invalid email"
[[ -d /run/systemd/system ]] || fail "Requires systemd"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends nodejs ca-certificates
/usr/bin/node -e 'if (parseInt(process.versions.node)<18) process.exit(1)' || fail "Requires Node 18+"
host=$(/usr/bin/node endpoint.mjs "$1")
echo "DomainRoute endpoint: $host"
if [[ -e /etc/domainroute/host ]]; then
  [[ $(cat /etc/domainroute/host) == "$host" ]] || fail "Hostname mismatch"
else
  if id domainroute &>/dev/null || getent group domainroute >/dev/null || [[ -e /opt/domainroute || -e /etc/domainroute || -e /usr/local/bin/domainroute ]]; then
    fail "Existing installation or account detected. Check manually."
  fi
fi
common=(certonly --standalone --non-interactive --agree-tos --email "$2" --keep-until-expiring --cert-name "$host")
if [[ $host =~ ^[0-9.]+$ ]]; then
  ip_mode=yes
  apt-get install -y --no-install-recommends python3-venv
  # Do not replace a system Certbot or change its renewal configuration.
  install -d -o root -g root -m 0700 /opt/domainroute-acme
  python3 -m venv /opt/domainroute-acme
  /opt/domainroute-acme/bin/python -m pip install --upgrade 'certbot>=5.4,<7'
  /opt/domainroute-acme/bin/certbot "${common[@]}" --required-profile shortlived --ip-address "$host" \
    --config-dir /etc/domainroute-acme --work-dir /var/lib/domainroute-acme --logs-dir /var/log/domainroute-acme
else
  ip_mode=no
  apt-get install -y --no-install-recommends certbot
  certbot "${common[@]}" -d "$host"
fi
if ! id domainroute &>/dev/null; then
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin domainroute
fi
install -d -o root -g domainroute -m 0750 /etc/domainroute
install -d -o root -g domainroute -m 2750 /etc/domainroute/devices
printf '%s\n' "$host" > /etc/domainroute/host
install -d -o root -g root -m 0755 /opt/domainroute
install -m 0644 admin.mjs devices.mjs proxy.mjs start.mjs certificate.mjs /opt/domainroute/
printf '%s\n' '#!/bin/sh' 'exec /usr/bin/node /opt/domainroute/admin.mjs "$@"' > /usr/local/bin/domainroute
chmod 0755 /usr/local/bin/domainroute
install -m 0644 domainroute.service /etc/systemd/system/
if [[ $ip_mode == yes ]]; then
  install -m 0755 ip-renew.sh /opt/domainroute/ip-renew.sh
  install -m 0644 domainroute-renew.service domainroute-renew.timer /etc/systemd/system/
  systemctl daemon-reload
  /opt/domainroute/ip-renew.sh --deploy-only
  systemctl enable --now domainroute-renew.timer
  systemctl restart domainroute.service
else
  install -D -m 0755 renew.sh /etc/letsencrypt/renewal-hooks/deploy/domainroute
  systemctl daemon-reload
  RENEWED_LINEAGE="/etc/letsencrypt/live/$host" /etc/letsencrypt/renewal-hooks/deploy/domainroute
  systemctl enable --now certbot.timer
fi
systemctl enable domainroute.service
systemctl is-active --quiet domainroute.service
echo 'Ready. Issue a key with sudo domainroute add laptop'
