#!/usr/bin/env bash
# PRODUCTION: sets the Magic link email (subject + body) and, only if they
# differ, Email OTP length 6 and expiry <= 3600 s. Nothing else is changed.
# Refuses any project other than production. Backs up the current auth
# config first and reads the values back. You type the access token; it is
# never echoed, logged or saved.
set -euo pipefail
echo "PRODUCTION project only: pzeosxtdulveuywhmkfe."
echo "Token: supabase.com/dashboard/account/tokens > Generate new token (revoke it afterwards)."
read -rsp "Supabase access token (hidden): " SB_TOKEN; echo
SB_TOKEN=$(printf '%s' "$SB_TOKEN" | tr -d '[:space:]')
[ -n "$SB_TOKEN" ] || { echo "Nothing entered; nothing changed."; exit 1; }
SB_TOKEN="$SB_TOKEN" python3 -I - <<'PY'
import os, json, sys, time, pathlib, urllib.request, urllib.error
REF = "pzeosxtdulveuywhmkfe"
TOK = os.environ["SB_TOKEN"]

def call(method, path, body=None):
    req = urllib.request.Request(
        "https://api.supabase.com/v1" + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + TOK, "Content-Type": "application/json",
                 "User-Agent": "evntly-auth-setup"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:300]
        sys.exit(f"Supabase refused ({e.code}): {msg}\n" + ("Nothing changed." if method == "GET" else "The change may not have applied; check the dashboard."))

# REF is fixed above, so only production's auth config can be read or changed.
# (No /projects lookup: that needs project_admin_read, which scoped tokens
# often lack; the auth config calls need only Auth config read/write.)
print(f"Project: Evntly production ({REF})")

cur = call("GET", f"/projects/{REF}/config/auth")
bdir = pathlib.Path.home() / "evntly-production-backups"; bdir.mkdir(mode=0o700, exist_ok=True)
bfile = bdir / f"{REF}-auth-config-{time.strftime('%Y%m%d-%H%M%S')}.json"
bfile.write_text(json.dumps(cur, indent=2)); bfile.chmod(0o600)
print(f"Backup of current auth settings: {bfile}")

patch = {
    "mailer_subjects_magic_link": "Your Evntly sign-in code",
    "mailer_templates_magic_link_content":
        '<h2>Your sign-in code</h2>\n<p>Enter this code on Evntly:</p>\n'
        '<p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>\n'
        '<p>On a different phone or computer? Tap the button, then press <strong>Continue</strong>. Your listing comes with you.</p>\n'
        '<p><a href="https://evntlyapp.com/auth/confirm?token_hash={{ .TokenHash }}&type=email&redirect_to={{ .RedirectTo }}">Sign in to Evntly</a></p>\n'
        "<p>If you didn't ask to sign in, you can ignore this email.</p>",
}
if cur.get("mailer_otp_length") != 6: patch["mailer_otp_length"] = 6
if int(cur.get("mailer_otp_exp") or 0) > 3600: patch["mailer_otp_exp"] = 3600
missing = [k for k in patch if k not in cur]
if missing: sys.exit("This project's API doesn't offer: " + ", ".join(missing) + ". Nothing changed.")
print("Changing:", ", ".join(patch))
call("PATCH", f"/projects/{REF}/config/auth", patch)

after = call("GET", f"/projects/{REF}/config/auth")
bad = [k for k, v in patch.items() if after.get(k) != v]
print("Magic link subject:", after.get("mailer_subjects_magic_link"))
ml = after.get("mailer_templates_magic_link_content") or ""
print("Magic link body: code", "yes" if "{{ .Token }}" in ml else "NO", "| type=email link", "yes" if "type=email" in ml else "NO")
print("OTP length:", after.get("mailer_otp_length"), "| OTP expiry (s):", after.get("mailer_otp_exp"))
cs = after.get("mailer_templates_confirmation_content") or ""
print("Confirm signup (not changed): code", "yes" if "{{ .Token }}" in cs else "NO",
      "| /auth/confirm type=signup link", "yes" if "/auth/confirm" in cs and "type=signup" in cs else "NO")
print("Site URL (not changed):", after.get("site_url"))
if bad: sys.exit("These didn't stick: " + ", ".join(bad))
print("Done. Production Magic link template applied. You can revoke the token now.")
PY
unset SB_TOKEN
