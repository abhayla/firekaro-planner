# Releasing from GitHub (no laptop needed)

**Status: prepared, not switched on.** Nothing here works until the steps under "Switching it on" are done.

## How a release goes

Actions → **Release** → *Run workflow* on `main`, with the full commit. Tick **database_change** only when the commit adds a migration.

1. The workflow checks the commit is on `main` with both CI checks green, then sends the server one line: `release <commit>`.
2. The server (`deploy/release/firekaro-release`, installed as a root-owned copy) fetches `main` from GitHub itself and refuses unless the commit has been the tip of `main`, is newer than what is live, has green checks, and the live code still matches its record.
3. It backs up the code and exports every database table to `/root/backups/firekaro/` (kept on the server; remove old ones by hand).
4. It builds beside the live folder. A failed build changes nothing.
5. It applies database changes, if allowed. A failure stops here with the old code running.
6. It swaps the folders, restarts the API and checks health, the database smoke test, that the process stays up and that nginx serves the new page. Any failure puts the previous folder back.
7. The workflow checks the public health page, home page and the `www` redirect.

The public workflow log shows only fixed status lines. Details are in `/var/log/firekaro-release/` on the server.

Not repeated here from the laptop release: the Cloudflare-to-port-443 check (a code release cannot change that setting) and the "deploy green" Telegram ping.

## Who can release, and what a stolen key can do

- **Recommended:** environment `production`, limited to the `main` branch, **no required reviewer**. Going live already needs no approval from the founder once review and the full test have passed, and a click on every release would bring that back. Adding a required reviewer later is one setting (available free on public repositories).
- Anyone, or any app, with write access to Actions can start the workflow. That includes Claude sessions connected to the repository.
- The server key can only ask for `release <commit>`: no shell, no file copy, no forwarding. Stolen, it can put a newer, green commit of `main` live, and nothing else.
- **The real trust line is `main`.** A release builds and runs the code of `main` as root, as a laptop release does today. Whoever can push to `main` and start a release controls the server.
- If the repository becomes private: the server needs a read-only token in `/etc/firekaro-release.github-token` plus a git credential for fetching, and the environment protections need a paid GitHub plan. Redo this page first.

## When something goes wrong

| Message | What to do |
|---|---|
| required checks not all green | Wait for CI. A quick second merge cancels the older commit's run: release the newest commit. |
| live code differs from the record | Someone released by hand. On the server: `firekaro-release mark <commit that is live>`. |
| database change failed | The old code is running. On the server, look at the release log, then `npx prisma migrate resolve` for the failed migration before retrying. |
| URGENT: health check still fails | Restore by hand from the code backup (`docs/DEPLOY.md` "Rollback"). |
| connection dropped | The server carries on. Check the site, or run the same commit again: it answers "already live" or "another release is running". |

Rollback of the code is automatic only during a release. Database changes are never undone automatically. Going back to an older commit is a hand release (`docs/DEPLOY.md`), followed by `mark`. If the server loses power in the second between the two folder moves, restore with `mv /var/www/firekaro.previous /var/www/firekaro`.

A change to `deploy/release/` reaches the server only when `install-on-server.sh` is run again.

## Switching it on (once, from the laptop, Git Bash, in this branch's checkout)

Needs the founder's yes: it changes the server and adds secrets. `VPS_IP` and the key are the ones in `docs/DEPLOY.md`. Nothing is installed as a package; the installer stops if a tool is missing.

```bash
KEY=~/.ssh/firekaro_v6_vps; VPS="root@${VPS_IP:?set VPS_IP first}"; REPO=abhayla/firekaro-planner
LIVE_SHA=<full commit that is live now>
T=$(mktemp -d); ssh-keygen -q -t ed25519 -N '' -C firekaro-github-release -f "$T/release"

# 1. GitHub: the environment first, so no secret ever exists without its branch limit
gh api -X PUT repos/$REPO/environments/production \
  -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api -X POST repos/$REPO/environments/production/deployment-branch-policies -f name=main -f type=branch

# 2. Server: install the gate and the restricted key
ssh -i $KEY $VPS 'mkdir -p /root/firekaro-release-setup'
scp -i $KEY deploy/release/{firekaro-release,export-tables.cjs,install-on-server.sh} "$T/release.pub" $VPS:/root/firekaro-release-setup/
ssh -i $KEY $VPS "cd /root/firekaro-release-setup && bash install-on-server.sh release.pub $LIVE_SHA"

# 3. GitHub: the three secrets
gh secret set FIREKARO_SSH_KEY  --env production -R $REPO < "$T/release"
gh secret set FIREKARO_HOST     --env production -R $REPO --body "$VPS_IP"
gh secret set FIREKARO_HOST_KEY --env production -R $REPO --body "$(ssh -i $KEY $VPS "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub")"

# 4. Prove the new key can do nothing else (expect REFUSED), then remove the laptop's copy
ssh -i "$T/release" -o IdentitiesOnly=yes $VPS id
rm -rf "$T"
```

Then merge the pull request (this adds the **Release** button) and make the first release with the laptop at hand.

To switch it off: delete the `firekaro-github-release` line from `/root/.ssh/authorized_keys`, and delete the `production` environment.

## Not yet proven

Tested on a throwaway Linux server (real build, database, PM2, nginx and SSH): releases, refusals, a failed build, a failed migration, automatic return after a failed health check and a dropped connection. **Not** tested: the real server (its tool paths, disk space, firewall towards GitHub's runners), the Supabase pooler during the export, and the workflow itself, which GitHub can run only after it is on `main`.
