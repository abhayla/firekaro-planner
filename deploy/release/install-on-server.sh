#!/bin/bash
# One-time server setup for releases from GitHub. Run as root ON THE SERVER, from a
# folder holding this file, firekaro-release and export-tables.cjs. Installs no packages.
#
#   bash install-on-server.sh <release-key.pub> <commit that is live now>
#
# Safe to run again (it replaces the earlier key).
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root"; exit 1; }
[[ $# -eq 2 ]] || { echo "usage: $0 <release-key.pub> <live commit>"; exit 1; }
PUBKEY_FILE=$1
LIVE_SHA=$2
HERE=$(cd "$(dirname "$0")" && pwd)
MARKER=firekaro-github-release

# Same bare environment the forced command will have.
missing=$(env -i HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin bash -c '
  for tool in git curl node npm npx pm2 tar gzip flock diff ssh-keygen; do
    command -v "$tool" >/dev/null || printf "%s " "$tool"
  done')
[[ -z $missing ]] || { echo "Missing on this server: $missing(nothing changed; installing needs Abhay's yes)"; exit 1; }

read -r key_type key_body _ <"$PUBKEY_FILE"
[[ $key_type == ssh-ed25519 && $key_body =~ ^[A-Za-z0-9+/=]+$ ]] || { echo "not an ed25519 public key"; exit 1; }

install -d -m 755 /usr/local/lib/firekaro-release
install -m 755 "$HERE/firekaro-release" /usr/local/sbin/firekaro-release
install -m 644 "$HERE/export-tables.cjs" /usr/local/lib/firekaro-release/export-tables.cjs

/usr/local/sbin/firekaro-release mark "$LIVE_SHA"

install -d -m 700 /root/.ssh
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
cp -p /root/.ssh/authorized_keys "/root/.ssh/authorized_keys.before-$(date +%Y%m%d-%H%M%S)"
new=$(mktemp /root/.ssh/authorized_keys.XXXXXX)
grep -v " $MARKER\$" /root/.ssh/authorized_keys >"$new" || true
[[ -z $(tail -c1 "$new") ]] || echo >>"$new"
echo "restrict,command=\"/usr/local/sbin/firekaro-release\" $key_type $key_body $MARKER" >>"$new"
chmod 600 "$new"
mv "$new" /root/.ssh/authorized_keys

echo "Done. Server host key, for the FIREKARO_HOST_KEY secret (first two fields):"
cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub
