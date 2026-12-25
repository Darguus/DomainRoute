#!/bin/bash
# Run only as a normal user. The fixture has no system tools in PATH.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp"/{bin,etc/domainroute,usr/local/bin,run/systemd/system}
cp server/*.mjs server/domainroute.service "$tmp/"
for f in install.sh renew.sh; do
  sed -e 's/\$EUID/0/g' -e 's|/etc/|$ROOT/etc/|g' -e 's|/opt/|$ROOT/opt/|g' \
      -e 's|/usr/local/|$ROOT/usr/local/|g' -e 's|/run/systemd|$ROOT/run/systemd|g' \
      -e 's|/usr/bin/node|mocknode|g' \
      -e '/^RENEWED_LINEAGE=/s| \$ROOT/etc/letsencrypt/renewal-hooks/deploy/domainroute$| source "$ROOT/renew.sh"|' "server/$f" > "$tmp/$f"
done
rmdir "$tmp/etc/domainroute"
export ROOT=$tmp
export BASH_ENV="$tmp/mocks"
cat > "$BASH_ENV" <<'MOCK'
dirname() { echo "$ROOT"; }
cat() { local data; read -r data < "$1"; echo "$data"; }
getent() { return 1; }
id() { [[ -f $ROOT/user ]]; }
useradd() { : > "$ROOT/user"; }
mocknode() { :; }
apt-get() { echo "apt $*" >> "$ROOT/log"; }
chmod() { :; }
systemctl() { echo "service $*" >> "$ROOT/log"; }
certbot() { echo "cert $*" >> "$ROOT/log"; }
install() {
  echo "install $*" >> "$ROOT/log"
  if [[ $* == *" -m 0750 "* ]]; then "$MKDIR" -p "$ROOT/etc/domainroute"; fi
}
MOCK
export MKDIR=$(command -v mkdir)
run() { PATH="$ROOT/bin" "$BASH" "$ROOT/install.sh" "$@"; }
if run invalid admin@example.org --agree-tos; then exit 1; fi
if run proxy.example.org admin@example.org; then exit 1; fi
[[ ! -f $ROOT/log ]]
run proxy.example.org admin@example.org --agree-tos
run proxy.example.org admin@example.org --agree-tos
if run other.example.org admin@example.org --agree-tos; then exit 1; fi
[[ $(grep -c 'service restart domainroute.service' "$ROOT/log") == 2 ]]
grep -q 'service enable --now certbot.timer' "$ROOT/log"
grep -q 'cert certonly .*proxy.example.org' "$ROOT/log"
echo 'OK mock install, re-run, renewal hook, input checks'
