#!/usr/bin/env bash
# Sets the STAGING project's auth settings (Site URL, redirect URLs, OTP,
# email templates) through the Supabase Management API.
# Staging only: refuses any other project. Backs up the current auth config
# first. You type the access token; it is never echoed, logged or saved.
set -euo pipefail
echo "Staging project only: ksrsjavkfulhznjhexqj (evntly-staging)."
echo "Token: supabase.com/dashboard/account/tokens > Generate new token (revoke it afterwards)."
read -rsp "Supabase access token (hidden): " SB_TOKEN; echo
SB_TOKEN=$(printf '%s' "$SB_TOKEN" | tr -d '[:space:]')
[ -n "$SB_TOKEN" ] || { echo "Nothing entered; nothing changed."; exit 1; }
SB_TOKEN="$SB_TOKEN" python3 -I - <<'PY'
import os, json, sys, time, pathlib, urllib.request, urllib.error
REF = "ksrsjavkfulhznjhexqj"
SITE = os.environ.get("STAGING_SITE", "https://evntly-staging-claim.vercel.app")
TOK = os.environ["SB_TOKEN"]

def call(method, path, body=None):
    req = urllib.request.Request(
        "https://api.supabase.com/v1" + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + TOK, "Content-Type": "application/json",
                 "User-Agent": "evntly-staging-setup"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:300]
        sys.exit(f"Supabase refused ({e.code}): {msg}\nNothing changed." if method == "GET" else f"Supabase refused the change ({e.code}): {msg}")

proj = call("GET", f"/projects/{REF}")
if proj.get("id") != REF or "staging" not in proj.get("name", "").lower():
    sys.exit(f"That project isn't evntly-staging ({proj.get('name')}). Nothing changed.")
print(f"Project: {proj['name']} ({REF})")

cur = call("GET", f"/projects/{REF}/config/auth")
bdir = pathlib.Path.home() / "evntly-staging-backups"; bdir.mkdir(mode=0o700, exist_ok=True)
bfile = bdir / f"{REF}-auth-config-{time.strftime('%Y%m%d-%H%M%S')}.json"
bfile.write_text(json.dumps(cur, indent=2)); bfile.chmod(0o600)
print(f"Backup of current auth settings: {bfile}")

allow = [u.strip() for u in (cur.get("uri_allow_list") or "").split(",") if u.strip()]
if SITE + "/**" not in allow: allow.append(SITE + "/**")

def link(kind, label):
    return (f'<p><a href="{{{{ .SiteURL }}}}/auth/confirm?token_hash={{{{ .TokenHash }}}}'
            f'&type={kind}&redirect_to={{{{ .RedirectTo }}}}">{label}</a></p>')
CODE = '<p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>'
want = {
    "site_url": SITE,
    "uri_allow_list": ",".join(allow),
    "mailer_otp_length": 6,
    # STAGING ONLY: automated test runs come from one machine and sign in
    # hundreds of times; production keeps Supabase's defaults.
    "rate_limit_verify": max(int(cur.get("rate_limit_verify") or 30), 500),
    "rate_limit_otp": max(int(cur.get("rate_limit_otp") or 30), 200),
    "rate_limit_token_refresh": max(int(cur.get("rate_limit_token_refresh") or 150), 1000),
    "mailer_otp_exp": min(int(cur.get("mailer_otp_exp") or 3600), 3600),
    "mailer_subjects_confirmation": "Confirm your Evntly account",
    "mailer_templates_confirmation_content":
        "<h2>Confirm your email</h2>\n<p>Enter this code on Evntly to finish signing up:</p>\n" + CODE +
        "\n<p>Or tap the button, then press <strong>Continue</strong>:</p>\n" + link("signup", "Confirm my email") +
        "\n<p>If you didn't sign up for Evntly, you can ignore this email.</p>",
    "mailer_subjects_magic_link": "Your Evntly sign-in code",
    "mailer_templates_magic_link_content":
        "<h2>Your sign-in code</h2>\n<p>Enter this code on Evntly:</p>\n" + CODE +
        "\n<p>On a different phone or computer? Tap the button, then press <strong>Continue</strong>. Your listing comes with you.</p>\n" +
        link("email", "Sign in to Evntly") + "\n<p>If you didn't ask to sign in, you can ignore this email.</p>",
    "mailer_subjects_recovery": "Reset your Evntly password",
    "mailer_templates_recovery_content":
        "<h2>Reset your password</h2>\n<p>Tap the button, then press <strong>Continue</strong> to choose a new password. It works on any phone or computer.</p>\n" +
        link("recovery", "Reset my password") + "\n<p>If you didn't ask to reset your password, you can ignore this email.</p>",
}
missing = [k for k in want if k not in cur]
if missing: print("Not offered by this project's API, skipped:", ", ".join(missing))
patch = {k: v for k, v in want.items() if k in cur}
call("PATCH", f"/projects/{REF}/config/auth", patch)

after = call("GET", f"/projects/{REF}/config/auth")
bad = [k for k, v in patch.items() if after.get(k) != v]
print("Site URL:", after.get("site_url"))
print("Redirect URLs:", after.get("uri_allow_list"))
print("OTP length:", after.get("mailer_otp_length"), "| OTP expiry (s):", after.get("mailer_otp_exp"))
print("Staging rate limits: verify", after.get("rate_limit_verify"), "| otp", after.get("rate_limit_otp"), "| token refresh", after.get("rate_limit_token_refresh"))
print("Templates set: confirm signup, magic link, reset password (links use {{ .SiteURL }})")
if bad: sys.exit("These didn't stick: " + ", ".join(bad))
print("Done. All staging auth settings applied. You can revoke the token now.")
PY
unset SB_TOKEN
