#!/bin/bash
# One-time setup for releases from GitHub. Runs as root ON THE SERVER (the hosting
# company's browser terminal is enough), pasted from docs/RELEASE-FROM-GITHUB.md.
#
# It installs no packages and does not touch the running app. It adds the release script,
# a key that can only run that script, and prints ONE value to store in GitHub. Safe to
# run again: the earlier key stops working and a new value is printed.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
MARKER=firekaro-github-release
LIVE=/var/www/firekaro
stop() { echo; echo "STOPPED: $1"; echo "Nothing about the running site was changed."; exit 1; }

[[ $EUID -eq 0 ]] || stop "log in as root"

# --- is this the right server? --------------------------------------------------
# Same bare environment the release will have when GitHub calls it.
bare() { env -i HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin bash -c "$1"; }
[[ -f $LIVE/server/.env ]] || stop "this is not the FireKaro server ($LIVE/server/.env is not here)"
# shellcheck disable=SC2016 # expands in the inner shell
missing=$(bare 'for t in git curl node npm npx pm2 tar gzip flock diff base64 ssh-keygen; do
  command -v "$t" >/dev/null || printf "%s " "$t"; done')
[[ -z $missing ]] || stop "missing here: $missing(installing software needs your yes)"
bare 'pm2 jlist' | grep -q '"name":"firekaro-api"' || stop "PM2 has no app called firekaro-api"
if command -v sshd >/dev/null && sshd -T 2>/dev/null | grep -qx 'permitrootlogin no'; then
  stop "this server refuses root logins by SSH, so GitHub could not call it"
fi
curl -fsS --max-time 20 -o /dev/null https://api.github.com/repos/abhayla/firekaro-planner ||
  stop "this server cannot reach GitHub"

# The address GitHub will connect to: the server's own public IPv4.
address=${FIREKARO_HOST_IP:-$(ip -4 route get 1.1.1.1 2>/dev/null | grep -oE 'src [0-9.]+' | awk '{print $2}')}
[[ $address =~ ^[0-9.]+$ && ! $address =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.) ]] ||
  [[ -n ${FIREKARO_HOST_IP:-} ]] ||
  stop "could not work out the public address; type  export FIREKARO_HOST_IP=<address>  and paste the block again"
host_key=$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub) || stop "no ed25519 host key"

# --- install ----------------------------------------------------------------------
install -d -m 755 /usr/local/lib/firekaro-release
install -m 755 "$HERE/firekaro-release" /usr/local/sbin/firekaro-release
install -m 644 "$HERE/export-tables.cjs" /usr/local/lib/firekaro-release/export-tables.cjs

if [[ -d /var/lib/firekaro-release ]] && ! flock -n /var/lib/firekaro-release/lock true; then
  stop "a release is running right now; wait for it and paste the block again"
fi
echo "Finding which version is live (a minute or two)..."
/usr/local/sbin/firekaro-release mark auto || {
  echo
  echo "The live folder does not match any recent version. Files that differ from the newest:"
  tmp=$(mktemp -d)
  git -C /var/lib/firekaro-release/repo.git archive refs/heads/main | tar -x -C "$tmp"
  { diff -rq --strip-trailing-cr "$tmp" "$LIVE" || true; } | { grep -v "^Only in $LIVE" || true; } | head -n 15 || true
  rm -rf "$tmp"
  stop "send Claude a screenshot of the file names above"
}

# --- the key ------------------------------------------------------------------------
work=$(mktemp -d -p /dev/shm firekaro.XXXXXX) # memory only, never on disk
trap 'rm -rf "$work"' EXIT
ssh-keygen -q -t ed25519 -N '' -C "$MARKER" -f "$work/key"

install -d -m 700 /root/.ssh
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
cp -p /root/.ssh/authorized_keys "/root/.ssh/authorized_keys.before-$(date +%Y%m%d-%H%M%S)"
new=$(mktemp /root/.ssh/authorized_keys.XXXXXX)
# grep exits 1 when nothing is left over, which is fine; 2 is a read error, which is not.
grep -v " $MARKER\$" /root/.ssh/authorized_keys >"$new" || [[ $? -eq 1 ]] || stop "could not read authorized_keys"
[[ -z $(tail -c1 "$new") ]] || echo >>"$new"
echo "restrict,command=\"/usr/local/sbin/firekaro-release\" $(cut -d' ' -f1,2 "$work/key.pub") $MARKER" >>"$new"
chmod 600 "$new"
mv "$new" /root/.ssh/authorized_keys

value=$({ printf 'FK1\n%s\n%s\n' "$address" "$host_key"; cat "$work/key"; } | base64 -w0)

cat <<EOF

DONE. Copy the ONE line between the two marks into GitHub as the secret
FIREKARO_CONNECTION. Do not send it to anyone, including Claude.

----- copy below -----
$value
----- copy above -----

After saving it in GitHub, type   clear   here and close this window.
EOF
