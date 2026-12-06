# Deployment

Production deploys are sourced from GitHub's `main` branch. Local working-tree
files are never copied to the server.

1. Develop on a branch and run `npm run verify`.
2. Commit and push the branch.
3. Open a pull request and merge it into `main` after checks pass.
4. Update the local checkout so it contains the merged `origin/main` commit.
5. Run `./scripts/deploy-vps.sh`.

The local script resolves the exact `origin/main` commit SHA. The VPS entrypoint
fetches GitHub, verifies that SHA belongs to `origin/main`, checks it out in a
server-side repository, synchronizes that checkout while preserving production
secrets and persistent data, builds, restarts PM2, and runs health checks.

The deployed revision is recorded at
`/var/www/html/webgridplus-next/.deployed-commit`.

## Cloudflare Workers

The origin instructions above describe the pre-migration revision. Keep the VPS
pinned to its recorded revision for rollback. The Cloudflare version requires
Workers bindings and cannot run as a standalone PM2 application.

Use Node 22 and npm ci. Copy .dev.vars.example to .dev.vars for local Next.js
development, then run npm run db:prepare. The Worker uses OpenNext, D1 and R2.
The default Wrangler configuration targets synthetic staging. The production
environment has separate storage, no workers.dev endpoint and no preview URLs.
A production custom domain must be added to its routes at cutover. Never point
staging at the live database or give it the production signing key.

Run npm run verify in the feature worktree and merge the PR after verification.
From a clean worktree on the merged origin/main revision, run
scripts/deploy-cloudflare.sh staging. The script installs locked dependencies,
runs the full verification suite and tags the deployment with the Git revision.
Set STAGING_TEST_URL to the deployed staging workers.dev URL and run
npm run test:e2e:smoke to repeat the browser and API checks remotely.
Use the same script with production after the identical revision passes staging.
Put SESSION_SECRET in each Worker with Wrangler secrets. Preserve the origin's
exact key for production and generate a separate key for staging.

### Data and traffic cutover

1. Back up the deployed SHA, environment, virtual host and uploaded files into
   a restricted directory. Use SQLite's online backup API to include WAL writes.
   Check integrity and foreign keys. Inventory both public/uploads and
   public/profile-pictures. Do not publish private snapshots or SQL.
2. Apply both D1 migrations. Seed only synthetic staging. Prepare the initial
   import with scripts/d1-snapshot.py prepare SNAPSHOT PRIVATE.sql, execute that
   file on production D1 and run scripts/d1-snapshot.py verify SNAPSHOT DB
   --remote --env production. The guard requires the target to be empty.
3. Export all registrar host records, mail configuration, forwarding aliases
   and catch-all settings. Reproduce and verify unrelated services before
   changing delegation. Namecheap free forwarding depends on its nameservers.
4. Fence writes at both ends before final sync. For example stop only the
   webgridplus-next PM2 process while the production Worker has no public route.
   Take a fresh online backup, repeat the upload inventory, copy any pictures
   with their original basenames, and verify bytes. Prepare a new import with
   --base INITIAL to reject unexpected target changes. Verify every row against
   the final snapshot before routing traffic. Keep stale-DNS clients from
   writing to the old SQLite store.
5. Verify external DNS and the HTTPS certificate, home and mode navigation,
   public leaderboard/profile data and auth behavior. Check that only one backend
   accepts writes. Record the Worker version and final snapshots.

### Rollback

Before the first Cloudflare write, restore the saved web DNS configuration and
restart the pinned origin. After any Cloudflare write, first fence the Worker,
export and verify D1, restore the reconciled SQLite snapshot while PM2 is stopped,
and copy new R2 pictures into the original public/profile-pictures directory.
Verify schema, records, sequences, file bytes and the original signing secret
before reopening the origin. Never switch to a stale database for rollback.

For first deployment, WORKER_SECRETS_JSON may point to a private JSON file
outside the worktree containing only SESSION_SECRET. Wrangler uploads it with
the version. Remove the file after deployment. On rollback the restore-sqlite
subcommand takes the original snapshot, the DB binding and a new local filename
followed by --remote --env production. It verifies the resulting SQLite copy.
