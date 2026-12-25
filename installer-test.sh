#!/bin/bash
# Run only as a normal user. The fixture has no system tools in PATH.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp"/{bin,etc/domainroute,usr/local/bin,run/systemd/system}
cp server/*.mjs server/domainroute.service "$tmp/"
for f in install.sh renew.sh ip-renew.sh; do
  # Redirect the isolated client and deploy helper before rewriting paths.
  sed -e 's|/opt/domainroute-acme/bin/certbot|certbot|g' \
      -e 's|/opt/domainroute-acme/bin/python|python3|g' \
      -e 's|/opt/domainroute/ip-renew.sh --deploy-only|source "$ROOT/ip-renew.sh" --deploy-only|' \
      -e 's/\$EUID/0/g' -e 's|/etc/|$ROOT/etc/|g' -e 's|/opt/|$ROOT/opt/|g' \
      -e 's|/usr/local/|$ROOT/usr/local/|g' -e 's|/run/systemd|$ROOT/run/systemd|g' \
      -e 's|/usr/bin/node|mocknode|g' \
      -e '/RENEWED_LINEAGE=/s| \$ROOT/etc/letsencrypt/renewal-hooks/deploy/domainroute$| source "$ROOT/renew.sh"|' "server/$f" > "$tmp/$f"
done
rmdir "$tmp/etc/domainroute"
export ROOT=$tmp
export BASH_ENV="$tmp/mocks"
cat > "$BASH_ENV" <<'MOCK'
dirname() { echo "$ROOT"; }
cat() { "$CAT" "$@"; }
mktemp() { "$TEMPFILE" "$@"; }
mv() { "$MOVE" "$@"; }
rm() { "$REMOVE" "$@"; }
chown() { :; }
python3() { :; }
getent() { return 1; }
id() { [[ -f $ROOT/user ]]; }
useradd() { : > "$ROOT/user"; }
mocknode() {
  if [[ $1 == endpoint.mjs ]]; then
    if [[ $2 == auto ]]; then echo 1.1.1.1; else echo "$2"; fi
  elif [[ $1 == *certificate.mjs ]]; then
    [[ $(cat "$2") == validkey ]]
  fi
}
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
export CAT=$(command -v cat) TEMPFILE=$(command -v mktemp) MOVE=$(command -v mv) REMOVE=$(command -v rm)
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
export ROOT=$tmp/ip
live=$ROOT/etc/domainroute-acme/live/1.1.1.1
mkdir -p "$live" "$ROOT/run/systemd/system" "$ROOT/usr/local/bin"
cp "$tmp/ip-renew.sh" "$tmp/install.sh" "$ROOT/"
printf valid > "$live/fullchain.pem"
printf key > "$live/privkey.pem"
run auto admin@example.org --agree-tos
run 1.1.1.1 admin@example.org --agree-tos
grep -q 'cert certonly .*--required-profile shortlived --ip-address 1.1.1.1' "$ROOT/log"
grep -q 'service enable --now domainroute-renew.timer' "$ROOT/log"
PATH="$ROOT/bin" "$BASH" "$ROOT/ip-renew.sh"
grep -q 'cert renew .*--cert-name 1.1.1.1' "$ROOT/log"
printf invalid > "$live/fullchain.pem"
if PATH="$ROOT/bin" "$BASH" "$ROOT/ip-renew.sh"; then exit 1; fi
[[ $(cat "$ROOT/etc/domainroute/bundle.pem") == validkey ]]
echo 'OK IP install, timer and failed renewal preserving previous bundle'
