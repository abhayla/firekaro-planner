#!/bin/bash
# Tests the release gate in throwaway folders: no server, database or network.
# npm, npx, pm2 and curl are stand-ins; git, tar, diff, flock and node are real.
set -uo pipefail
unset SSH_CONNECTION SSH_ORIGINAL_COMMAND

HERE=$(cd "$(dirname "$0")" && pwd)
GATE=$HERE/../firekaro-release
# shellcheck disable=SC2034 # used inside the check strings below
ROOT=$HERE/../../..
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
failures=0

expect() { # expect <label> <exit code> <text> -- <command...>
  local label=$1 code=$2 text=$3 out got
  shift 4
  out=$("$@" 2>&1)
  got=$?
  if [[ $got == "$code" && $out == *"$text"* ]]; then echo "ok    $label"; else
    echo "FAIL  $label (exit $got, wanted $code with '$text')"
    echo "$out" | sed 's/^/      /'
    failures=$((failures + 1))
  fi
}
check() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; failures=$((failures + 1)); fi; }

# --- stand-ins -----------------------------------------------------------------
mkdir -p "$T/bin" "$T/lib" "$T/flags"
cat >"$T/bin/npm" <<EOF
#!/bin/bash
case "\$*" in
  "run build") [[ -f BREAK_BUILD ]] && exit 1; mkdir -p dist; echo "assets/index-\$(cat version).js" >dist/index.html ;;
  "run prisma:migrate:deploy") [[ -f $T/flags/migrate_fails ]] && exit 1; rm -f $T/flags/pending ;;
esac
EOF
cat >"$T/bin/npx" <<EOF
#!/bin/bash
[[ ! -f $T/flags/pending ]]
EOF
cat >"$T/bin/pm2" <<EOF
#!/bin/bash
[[ \$1 == jlist ]] && echo '[{"name":"firekaro-api","pm2_env":{"status":"online","restart_time":1,"pm_out_log_path":"$T/app.log"}}]'
exit 0
EOF
cat >"$T/bin/curl" <<EOF
#!/bin/bash
url=\${!#}
case \$url in
  */check-runs*)
    result=success; [[ -f $T/flags/red ]] && result=failure
    printf '{"check_runs":['
    printf '{"name":"%s","status":"completed","conclusion":"%s","app":{"slug":"github-actions"}},' \
      "Backend (type-check · lint · unit)" "\$result"
    printf '{"name":"%s","status":"completed","conclusion":"success","app":{"slug":"github-actions"}}]}' \
      "Frontend (type-check · unit · build)" ;;
  */api/health)
    if [[ -f $T/live/BREAK_HEALTH ]]; then exit 22; fi
    echo '{"data":{"database":"connected"}}' ;;
  */api/internal/smoke) cat >/dev/null; echo '{"data":{"ok":true}}' ;;
  *) cat $T/live/dist/index.html ;;
esac
EOF
printf 'process.exit(0);\n' >"$T/lib/export-tables.cjs"
cat >"$T/bin/sleep" <<'EOF'
#!/bin/bash
exit 0
EOF
chmod +x "$T"/bin/*

# --- a small "main" and a live folder at its first commit -----------------------
git init -q -b main "$T/origin"
cd "$T/origin" || exit 1
git config user.email t@example.invalid
git config user.name test
commit() { git add -A && git commit -qm "$1" && git rev-parse HEAD; }
mkdir -p server
echo 1 >version
echo '{}' >server/package.json
printf '.env*\ndist\n' >.gitignore
A=$(commit A)
mkdir -p "$T/live/server"
git archive HEAD | tar -x -C "$T/live"
printf 'DATABASE_URL=x\nDIRECT_URL=x\nSMOKE_TOKEN=x\n' >"$T/live/server/.env"
echo keep >"$T/live/untracked.txt"
mkdir "$T/live/dist" && echo assets/index-1.js >"$T/live/dist/index.html"

echo 2 >version
echo gone >dropped.txt
B=$(commit B)
rm dropped.txt
touch BREAK_BUILD
BADBUILD=$(commit badbuild)
rm BREAK_BUILD
touch BREAK_HEALTH
echo 3 >version
BADHEALTH=$(commit badhealth)
rm BREAK_HEALTH
echo 4 >version
C=$(commit C)
mkdir -p server/prisma/migrations/1_new
echo 'select 1;' >server/prisma/migrations/1_new/migration.sql
MIGRATION=$(commit migration)
echo 'select 2;' >server/prisma/migrations/1_new/migration.sql
EDITED=$(commit edited)
git revert --no-edit HEAD >/dev/null
git checkout -q -b side
echo side >side
SIDE=$(commit side)
git checkout -q main
git merge -q --no-ff side -m merge
TIP=$(git rev-parse HEAD)

cat >"$T/conf" <<EOF
PATH=$T/bin:\$PATH
LIVE=$T/live
STATE_DIR=$T/state
BACKUP_DIR=$T/backups
LOG_DIR=$T/logs
LIB_DIR=$T/lib
REPO_URL=$T/origin
API_URL=https://api.invalid/repo
TOKEN_FILE=$T/no-token
MIN_FREE_KB=1000
NGINX_LOG=$T/access.log
HEALTH_TRIES=2
EOF
export FIREKARO_RELEASE_CONF=$T/conf
gate() { "$GATE" "$@"; }
over_ssh() { SSH_ORIGINAL_COMMAND=$1 "$GATE"; }
live_version() { cat "$T/live/version"; }

# --- what may be asked ------------------------------------------------------------
for bad in "" "id" "bash -i" "release" "release main" "release ${A:0:12}" "release $A; id" \
  "release $A"$'\n'"id" "release $A migrate now" "status; id" "rollback $A" "mark $A" "mark auto"; do
  expect "refuses over SSH: ${bad//$'\n'/\\n}" 2 "REFUSED" -- over_ssh "$bad"
done
expect "no release before the live version is recorded" 1 "no record" -- gate release "$B"
expect "mark rejects a commit that is not what is live" 1 "does not match" -- gate mark "$B"
expect "mark finds the live commit by itself" 0 "${A:0:12} recorded" -- gate mark auto
expect "no rollback before a first release" 1 "no previous version" -- over_ssh rollback

# --- releases -------------------------------------------------------------------------
expect "releases a good commit" 0 "RELEASED" -- over_ssh "release $B"
check "new code is live" '[[ $(live_version) == 2 ]]'
check "env file and other server files are kept" '[[ -f $T/live/server/.env && -f $T/live/untracked.txt ]]'
check "built page is readable by the web server" '[[ $(stat -c %a "$T/live/dist/index.html") == 644 ]]'
check "a code backup was made" 'ls "$T"/backups/gh-code-*.tar.gz >/dev/null'
expect "rolls back one release" 0 "ROLLBACK DONE" -- over_ssh rollback
check "previous code live after rollback" '[[ $(live_version) == 1 && $(cat "$T/state/current") == "$A" ]]'
expect "cannot roll back twice" 1 "no previous version" -- over_ssh rollback
expect "releases the same commit again" 0 "RELEASED" -- gate release "$B"
printf '{"level":50,"msg":"secret user@example.com"}\n' >"$T/app.log"
printf '1.2.3.4 - - [x] "GET /a HTTP/1.1" 500 1 "-" "-"\n' >"$T/access.log"
expect "status shows versions" 0 "live version: ${B:0:12}" -- over_ssh status
expect "status counts app errors" 0 "app errors in recent log lines: 1" -- over_ssh status
expect "status counts server errors" 0 "5xx answers in recent requests: 1" -- over_ssh status
check "status prints no log content or addresses" '! over_ssh status | grep -qE "secret|example|1\.2\.3\.4"'
expect "marking the live commit again" 0 "recorded" -- gate mark auto
check "keeps the way back" '[[ $(cat "$T/state/previous") == "$A" ]]'
expect "same commit again does nothing" 0 "already live" -- gate release "$B"
expect "refuses an older commit" 1 "older" -- gate release "$A"
expect "a failed build changes nothing" 1 "build failed" -- gate release "$BADBUILD"
check "old code still live" '[[ $(live_version) == 2 && ! -e $T/live.next ]]'
expect "a failed health check rolls back" 1 "ROLLED BACK" -- gate release "$BADHEALTH"
check "old code live after rollback" '[[ $(live_version) == 2 && ! -e $T/live/BREAK_HEALTH ]]'
check "record unchanged after rollback" '[[ $(cat "$T/state/current") == "$B" ]]'
check "the version before is still kept after a failed release" '[[ $(cat "$T/live.previous/version") == 1 ]]'
touch "$T/flags/red"
expect "refuses red checks" 1 "not all green" -- gate release "$C"
rm "$T/flags/red"
echo edit >>"$T/live/version"
expect "refuses when the live code was changed by hand" 1 "differs" -- gate release "$C"
echo 2 >"$T/live/version"
expect "releases the next good commit" 0 "RELEASED" -- gate release "$C"
check "a file removed from git is removed from the server" '[[ ! -e $T/live/dropped.txt && -f $T/live/untracked.txt ]]'
expect "a database change needs the explicit choice" 1 "database_change" -- gate release "$MIGRATION"
touch "$T/flags/pending"
expect "a failed database change stops before the switch" 1 "database change failed" -- \
  bash -c "touch $T/flags/migrate_fails; exec $GATE release $MIGRATION migrate"
check "old code still live after failed database change" '[[ $(cat "$T/state/current") == "$C" ]]'
rm "$T/flags/migrate_fails"
expect "applies the database change and releases" 0 "Applying database changes" -- gate release "$MIGRATION" migrate
expect "refuses an edited database change" 1 "edited or removed" -- gate release "$EDITED" migrate
expect "refuses a commit that was never the tip of main" 1 "never been the tip" -- gate release "$SIDE"
touch "$T/flags/pending"
expect "an unapplied database change stops without the choice" 1 "not up to date" -- gate release "$TIP"
rm "$T/flags/pending"
expect "releases a merge commit on main" 0 "RELEASED" -- gate release "$TIP"
check "nothing left behind" '[[ ! -e $T/live.next && ! -e $T/live.older && ! -e $T/live.leaving ]]'
expect "going back over a database change needs the choice" 0 "ROLLBACK DONE" -- gate rollback
for i in $(seq 1 14); do touch -d "-$i day" "$T/backups/gh-db-2000$i.jsonl.gz"; done
touch -d "-90 day" "$T/backups/gh-db-old.jsonl.gz" "$T/backups/manual.dump"
expect "release tidies old backups" 0 "RELEASED" -- gate release "$TIP"
check "at most ten exports, none over 30 days, other files untouched" \
  '[[ $(ls "$T"/backups/gh-db-* | wc -l) -le 10 && ! -e $T/backups/gh-db-old.jsonl.gz && -e $T/backups/manual.dump ]]'

cd "$T/origin" || exit 1
echo 5 >version
LAST=$(commit last)
cat >"$T/bin/npm" <<EOF2
#!/bin/bash
case "\$*" in "run build") mkdir -p dist; echo x >dist/index.html; echo hotfix >>$T/live/version ;; esac
EOF2
expect "a hand change during the build stops the release" 1 "changed while" -- gate release "$LAST"
check "the hand change survives" 'grep -q hotfix "$T/live/version"'

# --- going back must work when backups do not ----------------------------------------
cat >"$T/bin/npm" <<EOF3
#!/bin/bash
case "\$*" in "run build") mkdir -p dist; echo "assets/index-\$(cat version).js" >dist/index.html ;; esac
EOF3
git -C "$T/origin" show "$TIP:version" >"$T/live/version"
expect "releases once the hand change is undone" 0 "RELEASED" -- gate release "$LAST"
printf 'process.exit(1);\n' >"$T/lib/export-tables.cjs"
expect "goes back although the database export fails" 0 "going back anyway" -- gate rollback
check "the older version is live" '[[ $(cat "$T/state/current") == "$TIP" ]]'
expect "a release still stops when the export fails" 1 "database export failed" -- gate release "$LAST"
printf 'process.exit(0);\n' >"$T/lib/export-tables.cjs"

# --- which commit is live ------------------------------------------------------------
cd "$T/origin" || exit 1
echo extra >only-added
ADDED=$(commit added)
rm only-added
REMOVED=$(commit removed)
git archive "$ADDED" | tar -x -C "$T/live"
expect "finds the commit with the file, not a later one without it" 0 "${ADDED:0:12} recorded" -- gate mark auto

# --- the pasted setup block installs exactly these files -------------------------------
for f in firekaro-release export-tables.cjs setup-on-server.sh; do
  check "the setup block's fingerprint is current: $f" \
    "grep -qF \"'$(sha256sum "$HERE/../$f" | cut -d' ' -f1)  $f'\" \"\$ROOT/docs/RELEASE-FROM-GITHUB.md\""
done

check "the restore block's fingerprint is current" \
  "grep -qF \"$(sha256sum "$HERE/../restore-tables.cjs" | cut -d' ' -f1)  restore-tables.cjs\" \"\$ROOT/docs/RELEASE-FROM-GITHUB.md\""

# --- the workflow and the server must ask for the same checks that CI produces -------
for name in "Backend (type-check · lint · unit)" "Frontend (type-check · unit · build)"; do
  check "CI job, workflow and gate agree on: $name" \
    'grep -qF "name: $name" "$ROOT/.github/workflows/ci.yml" &&
     grep -qF "\"$name\"" "$ROOT/.github/workflows/release.yml" && grep -qF "\"$name\"" "$GATE"'
done
check "the release workflow is started by hand only" \
  '! grep -qE "^\s*(push|pull_request|pull_request_target|schedule|workflow_run):" "$ROOT/.github/workflows/release.yml"'

echo
((failures == 0)) && echo "all passed" || { echo "$failures failed"; exit 1; }
