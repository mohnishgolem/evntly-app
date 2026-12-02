#!/usr/bin/env bash
# Adds the Vercel "Protection Bypass for Automation" secret to ~/.evntly-staging.env.
# You type it; nothing is echoed or logged.
set -euo pipefail
OUT="$HOME/.evntly-staging.env"
[ -f "$OUT" ] || { echo "$OUT is missing; run make-staging-env.sh first."; exit 1; }
echo "Vercel > evntly > Settings > Deployment Protection > Protection Bypass for Automation > copy the secret."
read -rsp "Bypass secret (hidden): " S; echo
S=$(printf '%s' "$S" | tr -d '[:space:]')
[ -n "$S" ] || { echo "Nothing entered; nothing written."; exit 1; }
URL=https://evntly-9xqxvkvze-mohnishgolems-projects.vercel.app/
R=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "x-vercel-protection-bypass: $S" "$URL")
case "$R" in
  200*) ;;
  *vercel.com/sso*) echo "Vercel didn't accept that secret (it sent the request to the Vercel login). Check you copied the whole secret from Protection Bypass for Automation, then try again. Nothing written."; exit 1;;
  *) echo "Unexpected answer from the preview: ${R%% *}. Nothing written."; exit 1;;
esac
TMP=$(mktemp); grep -v '^VERCEL_BYPASS_SECRET=' "$OUT" > "$TMP" || true
echo "VERCEL_BYPASS_SECRET=$S" >> "$TMP"; umask 077; cat "$TMP" > "$OUT"; rm -f "$TMP"; chmod 600 "$OUT"
unset S
echo "Saved. The staging preview accepts it. Claude will start the journeys now."
