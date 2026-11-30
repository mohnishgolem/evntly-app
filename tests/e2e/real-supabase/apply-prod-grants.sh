#!/bin/sh
# Make the LOCAL stack's anon/authenticated permissions match production
# (see README-grants.md). Local only: talks to the supabase_db_evntly-qa container.
set -eu
cd "$(dirname "$0")/../../.."
DB="docker exec -i supabase_db_evntly-qa psql -U postgres -v ON_ERROR_STOP=1 -q"
{
  echo "begin;"
  echo "revoke all on all tables in schema public from anon, authenticated;"
  echo "revoke all on all sequences in schema public from anon, authenticated;"
  echo "revoke all on all functions in schema public from anon, authenticated;"
  cat tests/e2e/real-supabase/prod-grants.sql
  # This release's migrations (not in production yet): their grant/revoke statements, in order.
  python3 - <<'PY'
import glob, re
files = sorted(f for f in glob.glob("supabase/migrations/2026120[1-9]*.sql") if "founding_facebook" not in f)
for f in files:
    sql = open(f).read()
    sql = re.sub(r"--[^\n]*", "", sql)
    # Skip dollar-quoted bodies, then take top-level grant/revoke statements.
    sql = re.sub(r"\$(\w*)\$.*?\$\1\$", "", sql, flags=re.S)
    for stmt in sql.split(";"):
        s = " ".join(stmt.split())
        if re.match(r"(?i)^(grant|revoke)\s", s):
            print(s + ";")
PY
  echo "commit;"
} | $DB
echo "local grants now mirror production (+ this release's migrations)"
