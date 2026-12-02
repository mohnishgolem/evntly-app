#!/usr/bin/env bash
# Writes ~/.evntly-staging.env for the hosted STAGING project only.
# You type the secrets; nothing is echoed, logged or sent anywhere except a
# test connection to the staging database.
set -euo pipefail

REF=ksrsjavkfulhznjhexqj          # evntly-staging (production is pzeosxtdulveuywhmkfe)
HOST=aws-0-ap-southeast-2.pooler.supabase.com
OUT="$HOME/.evntly-staging.env"

echo "Staging project: $REF (evntly-staging)"
echo "Database password: Supabase dashboard > evntly-staging > Project Settings > Database."
echo "(If you don't know it, use 'Reset database password' there; staging is empty.)"
OK=""
for try in 1 2 3 4 5; do
  read -rsp "Staging database password (hidden): " PW; echo
  [ -n "$PW" ] || { echo "No password entered."; continue; }
  ENC=$(PW="$PW" python3 -c 'import os,urllib.parse;print(urllib.parse.quote(os.environ["PW"],safe=""))')
  URL="postgresql://postgres.$REF:$ENC@$HOST:5432/postgres?sslmode=require"
  echo "Testing the connection to staging..."
  if ERR=$(docker exec -e PGCONNECT_TIMEOUT=10 supabase_db_evntly-qa psql "$URL" -qAtc "select 1" 2>&1 >/dev/null); then OK=1; break; fi
  echo "Refused: $(printf '%s' "$ERR" | grep -o 'FATAL:.*' | head -1)"
  echo "Tips: copy it with no spaces at the start or end. If you just reset it, wait a minute (it takes a moment to reach the connection pooler) and try again."
done
[ -n "$OK" ] || { echo "Nothing was written."; exit 1; }
echo "Connected."

echo "Service-role key: dashboard > evntly-staging > Project Settings > API Keys (secret / service_role)."
read -rsp "Staging service-role key (hidden, Enter to skip for now): " KEY; echo

umask 077
{
  echo "TARGET_DB_URL=$URL"
  if [ -n "$KEY" ]; then echo "STAGING_SERVICE_ROLE_KEY=$KEY"; fi
} > "$OUT"
chmod 600 "$OUT"
unset PW ENC URL KEY
echo "Saved $OUT (only you can read it). Claude will start the staging rebuild now."
