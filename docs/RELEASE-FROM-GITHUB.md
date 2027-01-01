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

Checks the same things, takes a fresh backup, puts the kept previous folder back (with today's server settings files) and checks health. If the live version added a migration, tick `database_change` to confirm: **the database change stays** and the older code runs against it. There is only one step back; for anything older, revert on `main` and release.

### Backups

Code archives include the server's settings files and the exports contain user data, so both stay on the server, readable by root only. The script keeps at most ten of each and, beyond the newest three, none older than 30 days. The export holds **data only** (no structure, no sequences) and **there is no restore script; a restore has never been tested.**

## Who can release, and what a stolen key can do

- GitHub environment `production`, limited to the `main` branch, **no required reviewer**: going live needs no approval from the founder once review and the full test have passed. Anyone, or any app, with write access to Actions can start the workflow. A required reviewer can be added later in the environment's settings.
- The key can only send `status`, `release <commit> [migrate]` or `rollback [migrate]`: no shell, no file copy, no forwarding. Stolen, it could put a newer green commit of `main` live (including its database changes), go back one version, repeat that, and read the status lines.
- **The real trust line is `main`.** A release builds and runs the code of `main` as root, as a laptop release does. Whoever can push to `main` and start a release controls the server.
- If the repository becomes private: the server needs a read-only token in `/etc/firekaro-release.github-token` plus a credential for fetching, and environment protections need a paid GitHub plan. Redo this page first.

## When something goes wrong

| Message | What to do |
|---|---|
| required checks not all green | Wait for CI. A quick second merge cancels the older commit's run: release the newest commit. |
| live code differs from the record | Someone changed the server by hand. Run the setup again ("Switching it on", step 1) and save the new value. |
| database change failed | The old code is running. On the server, read the release log, then `npx prisma migrate resolve` for the failed migration before retrying. |
| URGENT: health check still fails | Restore by hand from the code backup (`docs/DEPLOY.md` "Rollback"). |
| connection dropped | The server carries on. Run `status`. |

If the server loses power in the second between the two folder renames, restore with `mv /var/www/firekaro.previous /var/www/firekaro`.

A hand release, if one is ever made again: hold the same lock and record it, `flock /var/lib/firekaro-release/lock …` and afterwards `firekaro-release mark auto`.

A change to `deploy/release/` reaches the server only when the setup is run again.

## Switching it on (once, from a phone)

Needs the founder's yes: it adds a script and a restricted key on the server and one secret in GitHub. It installs no software and leaves the running site untouched.

### Step 1: on the server

Sign in at <https://hpanel.hostinger.com>, open **VPS**, press **Manage** next to the server, then open **Web console** (also labelled *Browser terminal*). No VPS listed there means the server is with another company: stop and say so.

Paste this whole block and press Enter. It downloads three files from one exact commit of this repository, refuses to run them unless their fingerprints match, and stops if this is not the FireKaro server.

```bash
( set -e
cd "$(mktemp -d /root/firekaro-setup.XXXXXX)"
U=https://raw.githubusercontent.com/abhayla/firekaro-planner/3306df0a4a9261953d55a076e4aa48f90407656f/deploy/release
for f in firekaro-release export-tables.cjs setup-on-server.sh; do curl -fsSLO "$U/$f"; done
printf '%s\n' \
'f077383b5f7f641911bad355c75eb76cf3c012945096155253ffa4d02ba432f2  firekaro-release' \
'64a877e80627eba91f4644eec162f34a30d41a86b83c918f4415f5dcc18b5d22  export-tables.cjs' \
'e85d42fa7cc1c527410323d77828575487e4f96d45597147066a04f1ee671520  setup-on-server.sh' | sha256sum -c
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

Tested on a throwaway Linux server (real build, database, PM2, nginx and SSH, driven by the workflow's own commands): setup, status, releases, rollback, refusals, a failed build, a failed migration, return after a failed health check and a dropped connection. **Not** tested: the real server (tool paths, disk space, whether its firewall lets GitHub's machines in), the Hostinger web console on a phone, the export through the Supabase pooler, and the workflow on GitHub itself, which can run only after it is on `main`.
