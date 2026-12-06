# Deployment

The production Next.js application runs on Cloudflare Workers with OpenNext,
D1 and R2. Each deployment uses the exact verified revision from GitHub's
`origin/main`. The pre-migration Hetzner installation is a rollback archive.
Keep it pinned to its recorded SHA
(`/var/www/html/webgridplus-next/.deployed-commit`). The Cloudflare revision
requires Worker bindings and cannot run as a standalone PM2 application.
Do not run the legacy VPS deployment scripts against current main.
The initial restricted backup on Hetzner is
`/var/backups/webgridplus/20261206T004131Z`. Use the separately timestamped
final cutover snapshot for reconciliation and retain both backups.

## Request services

The Next.js handlers retain their Promise interfaces. The application resolves D1 and R2 bindings inside the active request and supplies them to Effect services. Database queries retain the original atomic D1 batches. The refresh workflow uses typed lookup, signing and rotation failures. It never stores a token or logs its contents. Cookie names, expiry windows and storage formats are unchanged.

Run `npm run effect:source` for a local checkout of the official source tag matching the pinned dependency. See [Effect v4](https://effect.website/docs/v4/getting-started) for the runtime and service conventions. `npm run verify` checks formatting of the ported server modules, lint, TypeScript, unit and migration tests, and the OpenNext build and browser smoke tests.

## Cloudflare Workers

Use Node 22 and npm ci. Copy .dev.vars.example to .dev.vars for local Next.js
development, then run npm run db:prepare. The Worker uses OpenNext, D1 and R2.
The default Wrangler configuration targets synthetic staging. The production
environment has separate storage, no workers.dev endpoint and no preview URLs.
Wrangler manages a production Workers Route on `webgridplus.com/*` in the
`webgridplus.com` zone. It covers only the apex and leaves `www`, mail and
other subdomains alone. Staging has no zone routes. Never point staging at
the live database or give it the production signing key.

The route and DNS proxy are separate controls. Deploying the production
revision installs the route. Traffic reaches it only when requests resolve to
Cloudflare's proxy. Preserve the origin address on the apex A record and
enable its proxy separately at cutover. Keep it DNS-only during preparation.
If it is already proxied, deploying this routing config can switch traffic
immediately. Check the live DNS and route state before each cutover step.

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
   webgridplus-next PM2 process and keep the production Worker unreachable
   from the public hostname until reconciliation is complete.
   Take a fresh online backup, repeat the upload inventory, copy any pictures
   with their original basenames, and verify bytes. Prepare a new import with
   --base INITIAL to reject unexpected target changes. Verify every row against
   the final snapshot before routing traffic. Keep stale-DNS clients from
   writing to the old SQLite store. Once parity is confirmed, verify the
   production route is installed, enable proxying for the apex A record, and
   check the Worker through the public hostname. The cutover vhost on Hetzner
   forwards stale-DNS requests to a verified Cloudflare IP with TLS hostname
   verification for webgridplus.com. Keep the WebGridPlus PM2 process stopped
   so clients resolving either address use the same database.
5. Verify external DNS and the HTTPS certificate, home and mode navigation,
   public leaderboard/profile data and auth behavior. Check that only one backend
   accepts writes. Record the Worker version and final snapshots.

### Rollback

Fence Worker writes before changing the serving backend. Before the first
Cloudflare write, the verified final origin snapshot can be reused. After any
Cloudflare write, export and verify D1, restore the reconciled SQLite snapshot
while PM2 is stopped,
and copy new R2 pictures into the original public/profile-pictures directory.
Verify schema, records, sequences, file bytes and the original signing secret
before reopening the origin. Keep public writes fenced while restoring the
archived origin vhost and starting the pinned WebGridPlus PM2 application.
Check the origin directly using HTTPS with the apex hostname. Leaving the
cutover vhost in place while disabling the Worker route can loop requests
between Hetzner and Cloudflare. Restore the apex proxy and route state recorded
before cutover, account for cached DNS, and verify public HTTPS and writes on
the origin. Leave unrelated DNS and email untouched. The checked-in production
route returns on the next production deploy. Suspend those deploys during
rollback or merge the intended rollback routing change before resuming them.

For first deployment, WORKER_SECRETS_JSON may point to a private JSON file
outside the worktree containing only SESSION_SECRET. Wrangler uploads it with
the version. Remove the file after deployment. On rollback the restore-sqlite
subcommand takes the original snapshot, the DB binding and a new local filename
followed by --remote --env production. It verifies the resulting SQLite copy.
