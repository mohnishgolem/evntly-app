# One Evntly account for planning and business (audit and plan, 1 Dec 2026)

**Status:** implemented on local branch `feat/unified-account` (based on `feat/home-vendor-cta`), not pushed. No migration. Read-only checks only on production.

## Verdict

**No database restructuring is needed.** Every record that matters is already owned by the user id, not by a role, so one identity can already own events and a listing. What's missing is the experience: navigation, the header menu and a few pages pick one perspective from `users.role`. The work is an app-only change (a "mode" for people who have a listing, and per-record perspective where pages still use the role), with no migration.

## Audit

| Area | What exists | Effect on one account |
|---|---|---|
| Identity | Supabase Auth: one `auth.users` row per verified email; `public.users` profile with `role` in (`customer`, `vendor`, `admin`) | One login already; email-code and password sign-in, Google sign-in where enabled, all preserved |
| Role changes | `enforce_users_lockdown()` trigger: a user may only change `customer → vendor`; anything else needs `is_admin()`; terms and suspension fields need a privileged writer | A customer becomes a vendor on the **same account** when they save a listing (`vendor-listing-create.ts` sets `role = 'vendor'`). Admin can never be self-granted |
| Admin | `is_admin()` = admin role **and** an `aal2` (MFA) session; admin pages use `requireAdminPage` / `getAdminSession` | Completely separate; switching modes can never touch it |
| Listings | `service_providers.owner_user_id`; vendor pages use `requireVendor()` = "owns a listing" via `my_service_providers()` (RLS) | Ownership, not role, already guards vendor pages |
| Events / planning | `events.organiser_user_id`; RLS by organiser; `/plan` works for anyone signed in or not | A vendor can already create events; nothing blocks it |
| Quotes | `my_quote_requests(as_role)` returns the caller's quotes as customer **or** vendor | Already supports both perspectives |
| Bookings | `bookings/[id]` uses the caller's **party role on that booking** (`partyRole`) | Already correct per record |
| Messages | `messages/page.tsx` decides the perspective from `profile.role` | **Gap**: for someone who is both, threads where they are the customer are framed as vendor threads (to confirm in the e2e test) |
| Navigation | `navRole()` from `profile.role`; header bell/messages, drawer, tab bar, sidebars, onboarding gate, notification settings follow it | **Gap**: a vendor never sees planning navigation; a vendor's events are reachable by URL only |
| Middleware | `src/proxy.ts`: sessions and redirects; no role-based data access | No change |
| RLS | Ownership-based (`owner_user_id`, `organiser_user_id`, `client_user_id`, participants); a few SQL functions read `role = 'vendor'` for reporting and legal consent wording | No change needed |
| Duplicate accounts (production, read-only) | 1 group of accounts sharing a display name; **0** pairs where one is a customer and the other a vendor; 4 unverified accounts | Very small; reconcile by hand (below) |

## Design (Airbnb-style switching)

- **Mode** is a presentation preference, stored in a cookie (`evntly_mode = planning | business`), only meaningful for someone who owns a listing. It grants nothing: every page and action keeps checking ownership, RLS and `is_admin()` exactly as today.
- **Customers:** unchanged, plus "List your business" in the menu (already added on `feat/home-vendor-cta`), which builds a listing on the same account.
- **Vendors:** default to business mode. The drawer and header menu get one row: "Switch to planning" (→ `/dashboard`, customer navigation, their own events, quotes and bookings as a customer) or "Switch to business" (→ `/vendor-dashboard`).
- **Admins:** no switcher; admin navigation unchanged.
- **Verification:** unchanged. Business mode shows the listing whatever its status; publishing still needs ownership verification, the submit gate and admin approval.

## As built (differences from the original plan)

- No server action: the mode follows the area you open. The proxy sets `evntly_mode` on `/vendor-dashboard` (business) and `/dashboard`, `/plan`, `/saved` (planning; `/dashboard/settings` is shared), on the request too so the first render is right, and only when a session cookie is present. "Switch to …" links simply open that area.
- `ModeSync` refreshes the header once when a client-side link crosses into the other area (the root layout doesn't re-render on its own).
- Messages: threads are labelled Business / Planning using `my_conversations.i_am_vendor`.
- Verified on the local Supabase stack with a synthetic vendor (draft listing + a birthday event): desktop and phone, switching both ways, tab bar and menu follow, header updates, no console errors. 23 new unit tests (including the proxy cookie); full unit suite 1,036 passing.
- Not yet exercised: a real conversation thread for a dual account (the test account had none), and the e2e access probes against this branch.

## Original implementation plan

1. `src/lib/nav.ts`: `navRole(role, signedIn, mode)`; a vendor in planning mode gets the customer sets. Unit tests for every role × mode, including "admin ignores mode".
2. `src/lib/account-mode.ts`: read/write the cookie (httpOnly not required; it's presentation only), plus a server action `switchMode(mode)` that only accepts the two values and only sets `business` when the caller owns a listing.
3. Header, drawer, tab bar, sidebars, `AccountFrame`, onboarding gate: use the mode-aware nav role.
4. `messages/page.tsx`: decide perspective per thread (is the caller the thread's vendor owner or its customer), not from the role.
5. `dashboard/settings/notifications`: show both audiences' settings when the user has a listing.
6. Tests: unit (nav, mode action), the existing access probes (anon / customer / vendor / non-MFA admin), plus a new e2e: customer plans an event → adds a business → switches back to planning and still sees the event, quotes and messages; vendor plans a personal event → switches; admin sees no switcher and keeps MFA.

Estimated size: about 10 files, no SQL.

## Duplicate account reconciliation (never automatic)

1. Read-only report for admins: accounts sharing a verified email domain + display name, or a listing whose owner also has a separate customer account, with record counts only.
2. Merge only when the person proves control of **both** verified emails (a code sent to each) and asks for it.
3. Merge = move ownership (`organiser_user_id`, `client_user_id`, `owner_user_id`, message participants) inside one transaction with an audit row; the emptied account is suspended, not deleted. Never by name, phone or an unverified email.
4. Today's data (1 same-name group, no customer/vendor pairs) means this can wait until someone asks.

## Migration and rollback

- **Migration:** none for the mode switch. A future reconciliation tool would need one audited function (`admin_merge_accounts`), designed and reviewed separately.
- **Rollback:** revert the branch (or Vercel Instant Rollback). The cookie is ignored by older builds; no data changes to undo.

## Security checks to run before shipping

- Mode cookie set to `business` by a customer without a listing → vendor pages still redirect (`requireVendor`).
- Vendor in planning mode can't see another user's events or quotes (RLS unchanged; access probe).
- Admin role can't be reached by any mode value; admin pages still require `aal2`.
- Role trigger still refuses `vendor → admin` and `vendor → customer` from the client.
