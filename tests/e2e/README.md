# Isolated browser QA (no production access)

These scripts drive real Chrome against a **local** dev server whose Supabase
URL points at `mock-supabase.mjs`, an in-memory stand-in for the REST/Auth API.
Nothing here can reach the production database, Vercel or Meta: every
request that isn't to localhost or the mock is aborted.

1. `node tests/e2e/mock-supabase.mjs` (port 54399). Sample listings (all
   `is_demo`, no reviews), one test customer, an upcoming event and a booking.
   Optional photos: set `FIXTURE_DIR` to a folder with a `photos/` subfolder.
2. Start the dev server on port 3100 with:
   `SHOW_SAMPLE_LISTINGS=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54399 NEXT_PUBLIC_SUPABASE_ANON_KEY=isolated SUPABASE_SERVICE_ROLE_KEY=isolated-mock NEXT_PUBLIC_META_PIXEL_ID=1234567890 NEXT_PUBLIC_META_PIXEL_ENABLED=true STRIPE_SECRET_KEY=sk_test_isolated npm run dev -- -p 3100`
   (the pixel id is fake; Meta requests are blocked by the scripts).
   `SHOW_SAMPLE_LISTINGS=true` is needed because the mock's listings are all
   samples, and sample listings are hidden by default since Dec 2026.
3. `node tests/e2e/signed-in.mjs [screenshot dir]` — tab bar, unread badge,
   Continue planning, Recently viewed, save/unsave across sessions, event
   board, messages, profile, sign-out.
4. `node tests/e2e/consent.mjs [screenshot dir]` — ad-consent banner placement,
   No thanks / Allow / GPC, nothing sent to Meta before Allow.

Restart the mock between runs to reset its state. Browsers use a normal
iPhone Safari user agent because `/api/track` ignores headless browsers.
5. `node tests/e2e/vendor-journey.mjs [screenshot dir]` — vendor acquisition
   journey: landing, scenario calculator, one-question builder, private draft
   save + recovery on another device, email-a-link token rotation, assisted
   claim link, ABN + agreement save, funnel events, existing pages. Set
   `QA_BASE` / `QA_MOCK` (and `MOCK_PORT` for the mock) to run a second
   stack beside another one.
6. `node tests/e2e/quote-link.mjs [screenshot dir]` — vendor quote links:
   the vendor creates a link on Quotes, a signed-out customer opens it,
   signs up (mocked Google) and accepts, the vendor sees Accepted; preview
   bots and HEAD don't count as views; a second claim fails; a withdrawn
   link says so. Needs `QUOTE_LINKS=pilot` on the app and a fresh mock
   started with `QA_APP_ORIGIN` (see the file header).
