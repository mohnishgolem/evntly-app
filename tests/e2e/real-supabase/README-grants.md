# Production permissions on the local stack

`prod-grants.sql` holds production's exact `anon` / `authenticated` grants on
the public schema (tables, columns, functions), generated 1 Dec 2026 from
production's catalog, read-only. `apply-prod-grants.sh`:
1. revokes every privilege those roles have on public tables and functions;
2. replays production's grants;
3. re-applies the grant/revoke statements of this release's new migrations
   (20261201100000 to 20261206090000), which production doesn't have yet.
After that, the local stack answers anonymous and signed-in requests the way
production would. Run it after loading migrations. It never touches production.
