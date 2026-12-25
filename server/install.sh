#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail "Run locally on the VPS with sudo."
[[ $# == 3 && $3 == --agree-tos ]] || fail "Usage: sudo bash server/install.sh proxy.example.org admin@example.org --agree-tos"
host=$1
[[ $host =~ ^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$ && ${#host} -le 253 ]] || fail "Use a lowercase public hostname."
[[ $2 =~ ^[^[:space:]@]+@[^[:space:]@]+$ && $2 != -* ]] || fail "Invalid email"
[[ -d /run/systemd/system ]] || fail "Requires systemd"
if [[ -e /etc/domainroute/host ]]; then
  [[ $(cat /etc/domainroute/host) == "$host" ]] || fail "Hostname mismatch"
else
  if id domainroute &>/dev/null || getent group domainroute >/dev/null || [[ -e /opt/domainroute || -e /etc/domainroute || -e /usr/local/bin/domainroute ]]; then
    fail "Existing installation or account detected. Check manually."
  fi
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends nodejs certbot ca-certificates
/usr/bin/node -e 'if (parseInt(process.versions.node)<18) process.exit(1)' || fail "Requires Node 18+"
certbot certonly --standalone --non-interactive --agree-tos --email "$2" --keep-until-expiring --cert-name "$host" -d "$host"
if ! id domainroute &>/dev/null; then
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin domainroute
fi
install -d -o root -g domainroute -m 0750 /etc/domainroute
install -d -o root -g domainroute -m 2750 /etc/domainroute/devices
printf '%s\n' "$host" > /etc/domainroute/host
install -d -o root -g root -m 0755 /opt/domainroute
install -m 0644 admin.mjs devices.mjs proxy.mjs start.mjs /opt/domainroute/
printf '%s\n' '#!/bin/sh' 'exec /usr/bin/node /opt/domainroute/admin.mjs "$@"' > /usr/local/bin/domainroute
chmod 0755 /usr/local/bin/domainroute
install -m 0644 domainroute.service /etc/systemd/system/
install -D -m 0755 renew.sh /etc/letsencrypt/renewal-hooks/deploy/domainroute
systemctl daemon-reload
RENEWED_LINEAGE="/etc/letsencrypt/live/$host" /etc/letsencrypt/renewal-hooks/deploy/domainroute
systemctl enable domainroute.service
systemctl enable --now certbot.timer
systemctl is-active --quiet domainroute.service
echo 'Ready. Issue a key with sudo domainroute add laptop'
