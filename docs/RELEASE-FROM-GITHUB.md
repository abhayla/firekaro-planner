# Releasing from GitHub (no laptop)

**Status: prepared, not switched on.** Until "Switching it on" is done, releases are still made from the laptop (`docs/DEPLOY.md`). After that, **this is the normal way to release**: releases do not wait for the laptop.

## Using it

GitHub → Actions → **Release** → *Run workflow* on `main`. Claude sessions with access to the repository can start it too.

| action | What happens | Changes anything? |
|---|---|---|
| `status` | Live and previous version, whether the API and database are healthy, disk, memory, **counts** of recent errors, last result | No |
| `release` + full commit | Backup, build beside the live folder, switch, check. Tick `database_change` only when the commit adds a migration | Yes |
| `rollback` | Back to the version before the last release (one step) | Yes |

The log of a public repository is public, so it shows only versions, numbers and fixed status lines, also kept as a note on the run. Full detail stays on the server in `/var/log/firekaro-release/` and `pm2 logs firekaro-api`.

### What a release does

1. The workflow checks the commit is on `main` with both CI checks green, then sends the server one line.
2. The server (`/usr/local/sbin/firekaro-release`, a root-owned copy of `deploy/release/firekaro-release`) fetches `main` itself and refuses unless the commit has been the tip of `main`, is newer than the live one, has green checks, and the files from git in the live folder still match its record.
3. It backs up the code and exports the data of every table in the `public` schema to `/root/backups/firekaro/`.
4. It builds beside the live folder. A failed build changes nothing.
5. It applies database changes, if allowed. A failure stops here with the old code running.
6. It checks again that the live folder has not changed, switches the folders, restarts the API and checks health, the database smoke test, that the process stays up and that nginx serves the new page. Any failure puts the previous folder back.
7. The workflow checks the public health page, home page and the `www` redirect. A failure here turns the run red but does **not** undo the release: look, then use `rollback`.

### Rollback

Checks the same things, takes a fresh backup (if a backup fails it says so and goes back anyway), puts the kept previous folder back (with today's server settings files) and checks health. If the live version added a migration, tick `database_change` to confirm: **the database change stays** and the older code runs against it. There is only one step back; for anything older, revert on `main` and release. Such a revert must **keep** any migration folder: removing one is refused.

### Backups

Code archives include the server's settings files and the exports contain user data, so both stay on the server, readable by root only. Each time the script releases or rolls back (successfully or not) it keeps at most ten of each and, beyond the newest three, removes those older than 30 days. The export holds **data only** (no structure). To put it back, see "Restoring the data".

## Restoring the data

Only when data was damaged, for example by a bad database change. **Everything users saved after the backup is lost**, so do not use it just to undo a release (`rollback` does that). All steps are typed in the server's web console.

**1. Fetch the restore step** (installs nothing, changes nothing):

```bash
( set -e
mkdir -p /root/firekaro-restore && cd /root/firekaro-restore
curl -fsSLO https://raw.githubusercontent.com/abhayla/firekaro-planner/31b6c01ebf5028f1fd12998b0e43188bae550dd4/deploy/release/restore-tables.cjs
echo '5238b1924dcffd07a6812e65eef5d14e6895e7a16ba33a840f79a40c9d5cde4b  restore-tables.cjs' | sha256sum -c )
```

Go on only if it says `restore-tables.cjs: OK`.

**2. Pick the backup** from before the damage. The name holds the date and time:

```bash
ls -t /root/backups/firekaro/gh-db-*.jsonl.gz | head -5
```

**3. Rehearse.** Put the chosen file's name in place of the example. This changes nothing:

```bash
F=/root/backups/firekaro/gh-db-YYYYMMDD-HHMMSS.jsonl.gz
node /root/firekaro-restore/restore-tables.cjs /var/www/firekaro/server $F
```

Go on only if it ends with `REHEARSAL OK`.

**4. Restore.** The site is offline for the moment this takes. Paste this one line. It keeps running even if the phone locks or the console closes, takes the release lock first so no release can start the app midway, and starts the app again afterwards:

```bash
setsid -w flock -n -o /var/lib/firekaro-release/lock bash -c 'pm2 stop firekaro-api; node /root/firekaro-restore/restore-tables.cjs /var/www/firekaro/server "$0" --replace; pm2 start firekaro-api' "$F" </dev/null >/root/firekaro-restore/result.txt 2>&1 || echo 'BUSY: a release is running, nothing was done. Try again.' >/root/firekaro-restore/result.txt; cat /root/firekaro-restore/result.txt
```

Look for `RESTORED` with a row count for each table, or `NOT RESTORED, nothing was changed`. If the console closed, open it again and type `cat /root/firekaro-restore/result.txt`. The data as it was just before is saved as `before-restore-*.jsonl.gz`, so this can itself be undone with the same steps. Those files hold user data and are not removed automatically: delete them once all is well.

**5. Put back what people took away.** A restore also brings back accounts deleted, WhatsApp consent withdrawn and sign-ins ended since the backup, and forgets messages sent since then. Delete those accounts and record those withdrawals again before any message is sent. The `before-restore-*` file shows them.

- The database structure must be the one the backup was made on, or a newer one that only added things. Columns added since get their default. A removed column, a new required column without a default, or a newer table that holds data **and refers to** a restored table stops the restore. A newer table that does not refer to one is left as it is.
- If the release also **changed existing data** (an `UPDATE` in its migration), restoring brings back the old values and the migration does not run again: run those `UPDATE` lines from `server/prisma/migrations/<name>/migration.sql` afterwards.
- If the database itself is lost: point `server/.env` at the new one, run `npm run prisma:migrate:deploy` in `/var/www/firekaro/server`, then steps 1 to 5.
- Not yet tried on Supabase. Run steps 1 to 3 once on the real server after the setup and the first release, so a problem shows before it matters.

## Who can release, and what a stolen key can do

- GitHub environment `production`, limited to the `main` branch, **no required reviewer**: going live needs no approval from the founder once review and the full test have passed. Anyone, or any app, with write access to Actions can start the workflow. A required reviewer can be added later in the environment's settings.
- The key can only send `status`, `release <commit> [migrate]` or `rollback [migrate]`: no shell, no file copy, no forwarding. Stolen, it could put a newer green commit of `main` live (including its database changes), go back one version, repeat that, and read the status lines.
- **The real trust line is `main`.** A release builds and runs the code of `main` as root, as a laptop release does. Whoever can push to `main` and start a release controls the server.
- If the repository becomes private: the server needs a read-only token in `/etc/firekaro-release.github-token` plus a credential for fetching, and environment protections need a paid GitHub plan. Redo this page first.

## When something goes wrong

| Message | What to do |
|---|---|
| required checks not all green | Wait for CI. A quick second merge cancels the older commit's run: release the newest commit. |
| live code differs from the record | Someone changed the server by hand. See "Files changed by hand" below. |
| database change failed | The old code is running. On the server, read the release log, then `npx prisma migrate resolve` for the failed migration before retrying. |
| URGENT: health check still fails | See "Restoring a code backup" below. |
| connection dropped | The server carries on. Run `status`. |

All of the following is typed in the server's web console, so it works from a phone.

**Restoring a code backup.** List the newest, then put one in place (code and settings only, not the database):

```bash
ls -t /root/backups/firekaro/gh-code-*.tar.gz | head -3
cd /var/www && mv firekaro firekaro.broken && tar -xzf <file from the list> \
  && (cd firekaro && npm ci) && (cd firekaro/server && npm ci && npm run prisma:generate) \
  && pm2 reload firekaro-api && firekaro-release mark auto
```

**Files changed by hand.** `firekaro-release mark auto` records the live version if the files from git match some commit. If it finds none, paste the setup block again: it stops and names the files that differ. Put each back with `git -C /var/lib/firekaro-release/repo.git show <live commit>:<file> > /var/www/firekaro/<file>` (`status` shows the live commit).

**Power lost during the switch.** If `/var/www/firekaro` is missing: `mv /var/www/firekaro.previous /var/www/firekaro`, then `pm2 reload firekaro-api`.

A hand release, if one is ever made again: run it while holding `/var/lib/firekaro-release/lock` (with `flock`), then `firekaro-release mark auto`.

**A change to `deploy/release/` reaches the server only when the setup block is run again**, and the block installs one pinned commit: whoever changes those files must update the commit and fingerprints in the block (the test suite fails until the fingerprints match).

## Switching it on (once, from a phone)

Needs the founder's yes: it adds a script and a restricted key on the server and one secret in GitHub. It installs no software and leaves the running site untouched.

### Step 1: on the server

Sign in at <https://hpanel.hostinger.com>, open **VPS**, press **Manage** next to the server, then open **Web console** (also labelled *Browser terminal*). No VPS listed there means the server is with another company: stop and say so.

Paste this whole block and press Enter. It downloads three files from one exact commit of this repository, refuses to run them unless their fingerprints match, and stops if this is not the FireKaro server.

```bash
( set -e
cd "$(mktemp -d /root/firekaro-setup.XXXXXX)"
U=https://raw.githubusercontent.com/abhayla/firekaro-planner/28ed537cfe30cf92f72151c6f23a9859848d1e48/deploy/release
for f in firekaro-release export-tables.cjs setup-on-server.sh; do curl -fsSLO "$U/$f"; done
printf '%s\n' \
'34e3d4395d6891f66ed63375709b01b1a718175181ac277edef8e4461a273b9e  firekaro-release' \
'64a877e80627eba91f4644eec162f34a30d41a86b83c918f4415f5dcc18b5d22  export-tables.cjs' \
'2f41051ec5ef36309cc62d4cff6d94b59bef64742d03a0b6a9b296ca3b31d768  setup-on-server.sh' | sha256sum -c
bash setup-on-server.sh )
```

It ends with **one long line** between "copy below" and "copy above". Copy that line. It is the key to releasing: do not send it in any chat.

### Step 2: on GitHub

Open <https://github.com/abhayla/firekaro-planner/settings/environments> (sign in as the owner).

1. **New environment**, name it `production`, **Configure environment**.
2. Under *Deployment branches and tags* choose **Selected branches and tags**, **Add deployment branch or tag rule**, type `main`, add it.
3. Under *Environment secrets*, **Add environment secret**: name `FIREKARO_CONNECTION`, paste the line, save. Do this only after the `main` limit shows.
4. Copy any other text, so the key does not stay on the clipboard. Type `clear` in the web console and close it.

Then say "done". The pull request is merged (which adds the **Release** button) and `status` is run first. It changes nothing and proves GitHub can reach the server.

Running step 1 again is safe: it replaces the script and the key. The old value stops working, so save the new one in step 2.

**To switch it off:** delete the `FIREKARO_CONNECTION` secret, and delete the `firekaro-github-release` line from `/root/.ssh/authorized_keys`.

## Not yet proven

Tested on a throwaway Linux server (real build, database, PM2, nginx and SSH, driven by the workflow's own commands): setup, status, releases, rollback, refusals, a failed build, a failed migration, return after a failed health check and a dropped connection, and a data restore (made-up data, a non-superuser database role: every table and the app's answers identical; also into a new empty database). **Not** tested: a restore on Supabase, the real server (tool paths, disk space, whether its firewall lets GitHub's machines in), the Hostinger web console on a phone, the export through the Supabase pooler, and the workflow on GitHub itself, which can run only after it is on `main`.
