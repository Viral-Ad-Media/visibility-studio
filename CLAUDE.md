# Visibility Studio

Audit hardening update: see `README.md` for the current database rollout and operating contract. The older deployment notes below describe the historical baseline. Current code uses Next.js 16, `proxy.ts`, active account claims, `vis_enqueue_job_guarded`, `vis_claim_job_v2`, and `vis_start_trial_for_account`. CLI `complete`/`fail` require the claimed `--attempt`; completion metadata must include measured `estimated_cost_usd`. The database is Neon (schema in `neon/`) and auth is Better Auth, run by Neon as a managed service (Neon Auth) — see "Authentication" below. The Supabase project was retired in October 2026, so ignore any Supabase-era instruction you find in old notes.

Multi-tenant business-visibility audit SaaS. The Next.js app (deployed on Vercel) is the visual
cockpit; **Neon (Postgres) is the database** and **Better Auth** (managed by Neon) handles sign-in, with every tenant-owned table scoped by
Row Level Security via `account_id`. Both audits (`run_audit`/`audit_business` jobs) and campaigns
(`build_redesign`/`create_booking_link` jobs — turning a selection of audited businesses into a
coded homepage redesign mockup + a real Calendly booking link per business) are handled by **an
automated Anthropic-API-based worker** (`lib/engine/*`) that drains `vis_jobs` the instant a row is
inserted — no human runs anything (Phase C, verified live in production). There is no Google Drive
integration — as a SaaS product, audit CSVs export directly from the app (`/api/audits/{id}/csv`)
rather than backing up to anyone's personal Drive. Sending outreach stays a human action, outside
this app.

## The automated engine

`run_audit`/`audit_business`/`build_redesign`/`create_booking_link` jobs all process
automatically, near-instantly, with no human trigger:

- **Trigger**: the app wakes the engine itself (`lib/engine/dispatch.ts`). Routes that queue jobs
  POST to `app/api/engine/run` right after responding (`wakeEngineAfterResponse()`), and each
  engine run wakes the next while claimable work remains, keeping at most three runs in flight —
  that chain is what drives multi-business audits forward and reclaims anything that died
  mid-run. A daily Vercel cron (`vercel.json`, `GET` with `CRON_SECRET`) is the last-resort
  backstop. This replaced the old Supabase `pg_net` trigger + `pg_cron` job, which Neon doesn't
  have.
- **Auth**: `POST` checks an `x-engine-secret` header against `ENGINE_WEBHOOK_SECRET` (a Vercel
  env var, never committed to git); the cron `GET` checks `Authorization: Bearer $CRON_SECRET`.
- **Processing**: `lib/engine/worker.ts` claims one job per invocation via the `vis_claim_job_v2()` RPC
  (`SECURITY DEFINER`, `FOR UPDATE SKIP LOCKED`); the route allows up to 300 seconds
  (`maxDuration = 300`), since one business audit can take about three minutes. A `run_audit` job (`lib/engine/discover.ts`) discovers up to `target_count` candidate
  businesses via the Claude API + `web_search`, then fans out one `audit_business` job row per
  candidate — those get drained independently (and concurrently, across separate invocations) by
  the same worker. Each `audit_business` job (`lib/engine/auditBusiness.ts`) researches one
  business via `web_search`/`web_fetch`, then submits findings via a forced tool call
  (`submit_business`, validated with `zod`) and upserts through the shared
  `lib/business-upsert.ts` (also used by `scripts/engine.ts`, so the two paths can never diverge).
  A job that fails is retried once: after 2 attempts (`MAX_ATTEMPTS` in
  `lib/engine/worker.ts`, counted in `vis_jobs.attempts`) it is marked terminally `error`, and a
  job reclaimed past that cap fails without calling the provider again; a single business permanently
  failing doesn't fail the whole audit. The last `audit_business` job for an audit to finish
  triggers a **deterministic templated** `summary_md` (top opportunities, counts) — not another
  Claude call — and marks the audit `ready`. `build_redesign`/`create_booking_link` jobs work the
  same way through the same worker/claim/retry mechanics — `lib/engine/redesign.ts` generates the
  mockup via a plain-text Claude call, `lib/engine/booking.ts` creates a real Calendly booking
  link (per-tenant OAuth token, see "Calendly OAuth" below) — the only difference is which stage
  function `lib/engine/worker.ts` dispatches to based on `job.type`.
- `scripts/engine.ts` (the old `/run-audits`/`/run-campaigns` CLI) still exists as a **manual/debug
  fallback** for all four job types — useful for inspecting a job's context or manually
  driving/failing something stuck — but it is no longer the primary path for any of them.

**Vercel hosts the cockpit and the entire automated engine** — audits and campaigns alike drain
with no human involvement.

## Authentication

Sign-in is **Better Auth, run by Neon as a managed service (Neon Auth)**. Users, sessions and
passwords live in the `neon_auth` schema of the same database. Never call `betterAuth()`, add a
Better Auth database adapter, run Better Auth migrations, or pin/override the `better-auth`
package: Neon hosts the auth server and `@neon/auth` chooses the version.

- **Everything goes through the server.** `lib/auth-server.ts` builds the SDK's server client from
  `@neon/auth/server` (the toolkit, not `@neon/auth/next/server`): its cookie writer tolerates the
  read-only cookie store of a rendering page, which the stock Next adapter does not. Sign-in,
  sign-up, the emailed code, password reset, password change and sign-out are Server Actions in
  `app/(auth)/actions.ts`. There is deliberately **no `/api/auth` route and no client SDK**.
- **Settings**: `NEON_AUTH_BASE_URL` (falls back to the Vercel integration's
  `vs_NEON_AUTH_BASE_URL`) and `NEON_AUTH_COOKIE_SECRET` (the app's own, ≥ 32 characters,
  Production only). `lib/auth-config.ts` validates them; `proxy.ts` answers protected routes with
  503 when they are missing, which is how Preview runs with sign-in off. Never give the cookie
  secret a placeholder: whoever knows it can forge a session.
- **`proxy.ts`** gates `/app`, `/api`, `/admin`, `/billing`, `/onboarding` with the toolkit's
  `processAuthMiddleware` (401 JSON for `/api/*`, redirect to `/login?next=` for pages).
  `/api/engine/run` and `/api/billing/webhook` stay exempt.
- **`lib/auth.ts`** is the only place that turns a session into an application user.
  `getSessionState()` returns `signed_out`, `unverified`, `blocked` or `signed_in`;
  `getAuthenticatedUser()` and `requireUser()` are built on it. An unverified address never gets a
  `vis_users` row. A session that started before the user record last changed is refused, so a
  session opened by someone who registered an address they don't own dies when the owner verifies
  it or resets the password; the verify and reset actions also end every other session.
- **Identity map**: `(provider 'better-auth', issuer = auth base URL, subject = auth user id)` →
  `vis_users.id`. `lib/auth-provisioning.ts` creates a user for a new verified address, and links a
  user from before Better Auth by verified email exactly once. A user who already has a Better
  Auth identity is never linked to another one by email.
- **Addresses never go in URLs.** The screens pass outcomes as short codes (`lib/auth-forms.ts`)
  and remember the address a step is about in an httpOnly cookie (`lib/auth-pending-email.ts`).
  The cookie also records which step. The code screen confirms an address for whatever account
  holds it, so it opens only for the `verify` step (set after a sign-up or a correct password in
  this browser) or the browser's own unverified session, never for an address that was only typed
  into the sign-in or reset form. Someone locked out of an account they did not create goes through
  password reset, which replaces the password and ends every other session.
- **The SDK renames errors** to lower-case codes (`invalid_credentials`, `email_not_confirmed`,
  `validation_failed`…) and email-code failures only differ by message; `authErrorCode()` in
  `lib/auth-forms.ts` is the one place that knows this.
- Not available on managed Better Auth: MFA, passkeys, changing the sign-in email.

## Routes

The app root is a **public marketing site** (`app/(marketing)/` route group — `/`, `/about`,
`/pricing`, `/faq`, `/terms`), pitching Visibility Studio as a product. It has its own layout
(`MarketingNav` + `MarketingFooter`, no sidebar) and is fully static — none of it touches the
database. The actual cockpit (audits, campaigns, settings — everything that used to live at `/`)
now lives under **`/app/*`** (`app/app/`), with its own layout carrying the sidebar `Nav`. Don't
add cockpit pages back at the root, and don't add marketing pages under `/app`.

## Pages opened before a release

A form sent from a page that was loaded before the last release can carry a Server Action id the
new build does not have (`Failed to find Server Action` in the runtime log). `app/error.tsx`
recognises that error (`unstable_isUnrecognizedActionError`) and shows "This page is out of date"
with a Reload button, because the general error page's "Try again" would resend the same request.
Ids change when a build makes a new key: a redeploy without the build cache, or a cached key older
than 14 days. `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in Vercel pins them (see README.md).
`tests/stale-page.test.ts` fails if a Next.js upgrade changes the check.

## Preview database copies

Each Git branch with a Vercel preview gets its own Neon branch, `preview/<git branch>`, copied
from production (previews read it through `vs_DATABASE_URL`). Neon's free plan allows 10 branches
per project; when they run out, previews fail in about a second with "Resource provisioning
failed", before any build output. `.github/workflows/preview-database-cleanup.yml` deletes a
branch's copy when its pull request closes, and can be run by hand to delete or list copies. It
needs the `NEON_PROJECT_ID` variable and the `NEON_API_KEY` secret (see README.md). The Neon
project lives in the Vercel-managed organization, which the Neon MCP tools here cannot reach.

## Contacts and Emails

Two read/write UI surfaces over data the engine already produces — no new tables, no new job
types. Deliberately **not** a port of what a sibling project (clickbank-studio) calls "Contacts"/
"Broadcast" there: that app captures third-party leads via a public opt-in form and sends real
automated email through a connected mail provider, neither of which exists (or is wanted) here —
scope was explicitly confirmed with the user before building rather than assumed from the name.

- **Contacts** (`app/app/contacts/page.tsx` + `components/ContactsTable.tsx`) is a unified CRM
  view over `vis_businesses`: every business, across every audit, that has a found email —
  `DISTINCT ON (b.id)` joined to its audit and (if any) its latest `vis_campaign_businesses`
  membership, so a business shows its campaign context if it has one. Search, per-row CRM status
  change (reuses the existing `PATCH /api/businesses/[id]`), and a client-side CSV export — same
  shape as every other CSV export in this app.
- **Emails** (`app/app/emails/page.tsx` + `components/EmailQueue.tsx`, originally named
  "Broadcast" — renamed for clarity, no behavior change) is a bulk outreach queue, narrowed to
  businesses that also have a drafted `outreach_email`. Multi-select + a sticky bottom action bar
  (same fixed-bottom-bar pattern as `CreateCampaignBar.tsx`) to copy every selected draft at once
  or bulk-mark them `Contacted`. Per-row actions are a `mailto:` link (opens the user's own mail
  client, prefilled) and a single-draft copy button. **There is no send button and no mail
  provider integration** — this stays consistent with content rule 8 below (outreach delivery is
  always a manual, human step); it only makes queuing/copying/tracking that manual step across
  many contacts faster.
- **`PATCH /api/businesses/bulk-status`** (new) is the only new route — updates `crm_status` for
  an array of business ids in one call (`WHERE id = ANY(?)`), used by Emails' bulk
  "Mark as Contacted". Scoped by the same impersonated `db` connection (real RLS) as every other
  business write in this app; no service-role bypass.

## The skills

| Skill            | Trigger                                                                                    | What it does                                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/run-audits`    | manual/debug fallback only — audits now drain automatically, see "The automated engine"    | drains pending `run_audit` / `audit_business` jobs by hand — finds businesses in the niche + location, audits each website, scrapes public contact emails, scores 1–5, drafts personalized outreach, and writes each business row back into the DB as it finishes |
| `/run-campaigns` | manual/debug fallback only — campaigns now drain automatically, see "The automated engine" | drains pending `build_redesign` / `create_booking_link` jobs by hand — builds a self-contained HTML redesign mockup addressing that business's own findings and creates a real single-use Calendly booking link                                                   |

## Database

Postgres on Neon. Every table is `vis_`-prefixed (a holdover from when the database was shared
with other apps): `vis_audits`, `vis_businesses`, `vis_campaigns`, `vis_campaign_businesses`,
`vis_jobs`, `vis_settings`, plus `vis_users` (the app's own user directory, keyed by the original
UUIDs) and `vis_private.identity_map` (Better Auth user id → `vis_users.id`). The schema is
`neon/001_visibility_schema.sql`; there is no bootstrap-on-boot step.

`lib/db.ts` is a thin `pg`-based compatibility shim, not a real ORM — it exists so the app's
original better-sqlite3-shaped code (`db.prepare(sql).get/.all/.run(...)`) didn't need a full
rewrite when this app moved off local SQLite onto Postgres. It supports both parameter styles the
SQL already uses (positional `?`, named `@word`), auto-appends `RETURNING id` to bare INSERTs so
`.lastInsertRowid` keeps working, and exposes `db.transaction(async (tx) => ...)` for multi-statement
transactions. New code should keep using this shape rather than reaching for raw `pg.Pool` calls.

`vis_jobs.payload` is stored as JSON-encoded TEXT (not `jsonb`) — queries that need to filter on a
payload field use `(payload::json->>'field')::bigint = ?` rather than SQLite's old
`json_extract(payload, '$.field')`.

Tables: `vis_audits` (one per niche+location request), `vis_businesses` (one row per audited
business — mirrors the Business Visibility Auditor sheet schema; `crm_status` is the CRM column),
`vis_campaigns` (one per audit — a named selection of that audit's businesses to pursue),
`vis_campaign_businesses` (join table: `stage` is manual/user-only, never touched by the engine;
`redesign_status`/`redesign_html` and `booking_status`/`booking_link`/`booking_event_type` are
engine-owned), `vis_jobs` (the queue: pending → running → done/error), `vis_settings`.

**CLI contract for manual/debug driving of any job type — always use the CLI, never hand-write SQL
for queue mutations:**

```bash
npm run engine -- pending                                    # list pending jobs + context (JSON)
npm run engine -- claim <jobId>                              # mark running (UI shows progress)
npm run engine -- add-business <auditId> --meta biz.json     # upsert one finished business row
npm run engine -- complete <jobId> [--content file] [--meta meta.json]
npm run engine -- fail <jobId> --message "why"
```

Business fields, campaign summaries, and booking-link meta go through `--meta` JSON files
(scratchpad) — this avoids SQL-escaping entirely. `--content <file>` is for raw, unescaped output
(currently just the redesign mockup HTML — painful to hand-escape into JSON). `add-business`
dedupes on normalized website, then name+location. Read-only inspection queries can run directly
against Neon.

## RLS lockdown (what clients may write directly)

RLS is the real boundary, not the routes: the impersonated `db` connection runs every request as
the `authenticated` role with the user's claims, so a bug in a route can't widen access. (This
section dates from Supabase, when the public anon key also exposed PostgREST.) Migration `vis_rls_lockdown`
narrowed the tables where a plain tenant-member `FOR ALL` policy was too broad:

- **Jobs are queued only via `vis_enqueue_job(p_type, p_target_id)`** (`lib/jobs.ts`'s
  `enqueueJob()`) — `SECURITY DEFINER`, `authenticated`-only. It checks the target (audit id for
  `run_audit`, campaign_business id for `build_redesign`/`create_booking_link`) belongs to the
  caller's account, builds the payload itself from that row (never trusts a client payload),
  refuses at a `<= 0` credit balance (raises `insufficient_credits` → routes return `402`), and for
  campaign jobs resets that row's `redesign_`/`booking_` status+error to `pending`. `audit_business`
  jobs are never client-enqueueable — only the worker fans them out (via `serviceDb`).
- `vis_campaign_businesses`: insert requires the business to belong to the same account as the
  campaign; `redesign_*`/`booking_*` are engine-owned.
- `vis_audit_log`: members read only; written via `serviceDb` (`lib/auditLog.ts`).
- `vis_calendly_connections`: members can read connection status (name/URIs) and delete, but have
  no column privilege on `access_token`/`refresh_token` — only `serviceDb` code reads tokens.
- `vis_create_account_with_owner()`/`vis_start_trial()`: `authenticated` only (were executable by
  `anon`); a user can own at most one account (`createAccount()` treats that refusal as "already
  onboarded" and redirects to `/app`). Invitation memberships don't count toward the cap.
- Defense in depth: `lib/engine/worker.ts`'s `assertCampaignBusinessOwnedBy()` re-checks that a
  campaign job's row belongs to the job's account before the worker (RLS-bypassing) touches it.

**Phase 2** (`vis_jobs` SELECT-only, column grants on `vis_campaign_businesses`) was held back
at first because the deployed code still wrote those tables directly. The code no longer does:
job deletes in the audit/campaign DELETE routes do an impersonated ownership read, then run on
`serviceDb` scoped by `account_id`. It is already part of the Neon schema:

```sql
drop policy if exists vis_tenant_isolation on public.vis_jobs;
create policy vis_jobs_member_read on public.vis_jobs for select
  using (exists (select 1 from vis_account_users au where au.account_id = vis_jobs.account_id and au.user_id = vis_private.current_user_id()));
revoke insert, update, delete, truncate on public.vis_jobs from anon, authenticated;
revoke insert, update on public.vis_campaign_businesses from anon, authenticated;
grant insert (campaign_id, business_id) on public.vis_campaign_businesses to authenticated;
grant update (stage, updated_at) on public.vis_campaign_businesses to authenticated;
```

When adding a table or RPC, grant clients the narrowest thing that works rather than copying the
old `FOR ALL` tenant policy, then verify with a rolled-back impersonation transaction
(`set_config('request.jwt.claims', ...)` + `SET LOCAL ROLE authenticated`) that the blocked paths
return `42501`.

## Settings

`GET`/`PUT /api/settings` (or the `/settings` page) reads/writes the `settings` key/value table.
Currently one key: `calendly_event_type_uri` — which Calendly event type `create_booking_link`
jobs should use for booking links (both the automated engine and the `/run-campaigns` manual
fallback read this same setting). Empty means best match: the first booking link picks one via a
Claude judgment call over the connected account's active event types (no call when there is only
one) and saves it here, so every later link uses the same event type and Settings shows it.

## Calendly OAuth

Each account connects its own Calendly (`lib/engine/calendly.ts`, tokens in
`vis_calendly_connections`, readable only through `serviceDb`).

- **Connect**: `GET /api/calendly/authorize?return_to=/app/...` → Calendly → `/api/calendly/callback`
  → back to `return_to` (default Settings → Integrations). `safeReturnPath()` in
  `lib/calendly-connect.ts` only accepts cockpit paths. The outcome comes back as
  `calendly_connected=1&queued=N` or `calendly_error=<code>`; `calendlyNotice()` maps known codes to
  text and never displays the address bar's own text. A refusal on Calendly's screen
  (`error=access_denied`) is `cancelled`.
- **PKCE is required** for every Calendly OAuth app, server apps included (S256). The authorize
  route sends the challenge and keeps the verifier in an httpOnly cookie; the callback sends the
  verifier with the code and treats a missing one as `expired`. Without a challenge Calendly's
  page shows "The authorization server encountered an unexpected condition". The token endpoint
  takes the client ID and secret as HTTP Basic authentication; revoking takes them in the body.
- **After connecting** the callback clears a saved event type that the new account doesn't have,
  saves the event type when the account has exactly one, and queues again every booking link
  waiting on Calendly (`requeueWaitingBookingLinks()`, `lib/calendly-waiting.ts`, through the
  guarded enqueue). Choosing an event type in Settings queues the links waiting on the event type.
- **Waiting, not failed**: booking errors in `CALENDLY_WAITING_MESSAGES` (`lib/engine/errors.ts`:
  not connected, reconnect, no event types, chosen event type gone, nothing suitable) are fixed by
  the account. Campaign rows show them as "waiting" with the fix (connect from the campaign, or
  Settings), and the campaign page has one notice with the button. The stored texts are matched
  exactly, so changing one strands rows that already carry it.
- **A dead connection** (refresh token answered `invalid_grant`, or a 401 from the API) throws
  `CalendlyAuthError`, a `PermanentJobError`: no retry, no operator alert. Settings detects it when
  loading event types and offers Reconnect. Refresh tokens are single-use, which is why
  `getValidToken()` refreshes inside a `FOR UPDATE` transaction.
- **Disconnect**: `DELETE /api/calendly/connection` — ownership read on the impersonated `db`, then
  `disconnectCalendly()` on `serviceDb` deletes the row and the event type setting and revokes both
  tokens at Calendly (best effort). Links already created keep working.
- **A chosen event type that was turned off** stops the link with
  `CALENDLY_EVENT_TYPE_GONE_MESSAGE` rather than quietly using a different meeting.

## Billing (Stripe) and access control

- One-time access fee and credit top-ups are both Stripe Checkout Sessions created ad-hoc
  (`price_data`, no pre-created Stripe Products needed) — see `lib/pricing.ts` for amounts ($97
  access, $50/$100/$250 credit packs).
- The **only** place that grants `vis_accounts.access_granted` or writes `vis_credits_ledger` is
  the Stripe webhook (`app/api/billing/webhook/route.ts`), which verifies the Stripe signature and
  uses `serviceDb`. Never grant access or add credits from anywhere else, including the engine
  worker or a manual script — the worker only ever _deducts_ (see below). `proxy.ts` exempts
  `/api/billing/webhook` from the auth gate the same way it already exempts `/api/engine/run` —
  both are called server-to-server with no browser session, verified by their own signature/secret
  instead.
- Access = `access_granted OR trial_ends_at > now()` — `hasAppAccess()` in `lib/shared.ts`, used
  by both `app/app/layout.tsx` (the paywall gate — redirects to `/billing`) and the billing page
  itself. `app/billing/page.tsx` lives outside the `/app/*` route group specifically so it's never
  itself gated (would be a redirect loop otherwise); it checks for a session directly and redirects
  to `/login` if there isn't one, same as every `(auth)` page.
- **30-day free trial**: `vis_accounts.trial_ends_at`, set once via the `vis_start_trial()`
  Postgres RPC — `SECURITY DEFINER`, callable only by `authenticated`, self-limiting (no-ops if
  `access_granted` is already true or a trial was already started, so it can't be replayed). Also
  grants a **$20 starter credit** (`vis_credits_ledger`, reason `trial_starter_credit`) so the
  trial is actually usable, not a paywall around a paywall. Client calls it via
  `POST /api/billing/start-trial` (`StartTrialButton` in `components/BillingActions.tsx`), which
  runs the RPC through the impersonated `db` connection (not `serviceDb`) — impersonation is what
  makes `vis_private.current_user_id()` resolve inside the function body, same pattern as
  `vis_create_account_with_owner()` in `app/(auth)/actions.ts`.
- **Credits fund real audit/campaign job cost** — a deliberately different model from a flat
  access-only paywall. `vis_credits_ledger` is append-only (`delta_usd` per row, balance =
  `SUM(delta_usd)`, `lib/billing.ts`'s `getCreditBalance()`/`deductCredits()`). Every `run_audit`/
  `audit_business`/`build_redesign`/`create_booking_link` job the worker completes deducts its own
  real `estimated_cost_usd` (`lib/engine/worker.ts`) — the same number already surfaced on the
  audits/campaigns list badges and the audit trail, now also the thing that actually draws down the
  balance, not just a display figure. `app/api/audits/route.ts` and `app/api/campaigns/route.ts`
  both refuse (`402`) to queue new work once `getCreditBalance(accountId) <= 0` — already-running
  jobs are unaffected, this only blocks starting new ones. A job's cost is only known after the
  Claude call completes, so a single expensive job can push balance slightly negative before the
  block kicks in on the _next_ attempt — acceptable, same shape as most usage-based metering.
- **Existing accounts were grandfathered when this shipped** (migration `vis_billing_trial_credits`
  set `access_granted = true` and seeded a $100 credit balance for every account that existed at
  the time) — never assume that's still true for a _future_ schema change; recheck before reusing
  this "no backfill breaks existing data" pattern.
- **Usage/cost audit trail**: `/app/audit-trail` (`app/app/audit-trail/page.tsx`) is a read-only
  account activity log — team member add/remove, password changes, Calendly connections, plus
  audit-completed/redesign-built/booking-link-created events, each optionally tagged with a real
  `cost_usd` (`vis_audit_log`, written via `lib/auditLog.ts`'s `logAuditEvent()`). This is a
  _display_ of the same spend `vis_credits_ledger` deducts, not a second ledger — `vis_credits_ledger`
  is the one source of truth for "can this account afford to run something," `vis_audit_log` is
  just "what happened and what did it cost."
- **Env vars**: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (dashboard.stripe.com → Developers →
  API keys / Webhooks — register `${NEXT_PUBLIC_SITE_URL}/api/billing/webhook` listening for
  `checkout.session.completed`). For local testing:
  `stripe listen --forward-to localhost:3300/api/billing/webhook`.

## Referrals

Every account gets a stable, unique `vis_accounts.referral_code` (auto-generated by column
default, backfilled for existing rows in migration `vis_referrals`). Sharing
`{SITE_URL}/signup?ref=CODE` links a new signup to the referrer; once the referred account
actually **starts its trial** (not just signs up), both sides get a one-time **$10 credit** via
the existing `vis_credits_ledger` — reusing the billing system above rather than building a
second reward mechanism.

- **`vis_referrals`** (one row per referred account, `referred_account_id unique`): `status`
  `'pending' → 'rewarded'`, `reward_usd` (currently a flat `10`), `rewarded_at`. Owner-select RLS
  scoped to `referrer_account_id`, same shape as `vis_credits_ledger`/`vis_payments` — no client
  write policy, the two RPCs below are the only writers.
- **`vis_create_account_with_owner(account_name text, p_referral_code text default null)`** —
  extended (not a new function; the old 1-arg overload was dropped so the existing call site in
  `app/(auth)/actions.ts` resolves to this one via the default param) to resolve the code to a
  referrer account, set `vis_accounts.referred_by_account_id`, and insert a `pending`
  `vis_referrals` row. An unknown/garbage code is a silent no-op — never blocks a real signup
  over a bad referral link, same "never block on a bad optional input" shape as `create_booking_link`'s
  auto-pick fallback.
- **`vis_start_trial()`** — unchanged trial/starter-credit behavior, plus one more step: if the
  account has a `pending` referral, grant `reward_usd` to both `referrer_account_id` and the
  account itself (two `vis_credits_ledger` rows, reasons `referral_reward:referrer:<id>` /
  `referral_reward:referred:<id>`) and flip the referral to `rewarded`. Gated on trial-start
  rather than raw signup deliberately — a reward requires the referred account to actually engage,
  and doesn't depend on Stripe (unlike the access-fee/credit-pack flows above), so referrals work
  even before real Stripe keys are configured.
- **The `?ref=` query param is threaded through, not stored in a cookie/session**: `/signup` reads
  it into a hidden form field; the `signUp()` action carries it in the `next` path it hands to
  `/verify-email` (`/onboarding?ref=CODE`), so it survives the emailed-code step; `/onboarding`
  carries it from step 1's link into step 2's hidden field; `createAccount()` passes it to the RPC.
- **UI**: `/app/referrals` (`app/app/referrals/page.tsx` + `components/ReferralLinkCard.tsx`) shows
  the account's own link/code (copy buttons), total earned, and a table of everyone referred with
  pending/rewarded status — all read directly via the impersonated `db` connection, no new API
  route needed (RLS already scopes it correctly).
- **Rewards are capped per referrer** (20 for life, 5 per day by default) on top of being gated on
  trial-start, and the trial itself is limited — see "Sign-up limits" below. A referral over the
  cap keeps `status = 'pending'` and gets `ineligible_reason` (`referrer_limit` /
  `referrer_daily_limit`); the referred account's own trial still starts. `/app/referrals` shows
  those as "limit reached". Sign-up itself has an invisible bot check — also under "Sign-up
  limits".
- **Verified via a rolled-back transaction** against production (fake user row +
  `set_config('request.jwt.claims', ...)` impersonation, wrapped in `BEGIN`/`ROLLBACK`) rather
  than a real signup: referral created `pending` on signup, flipped to `rewarded` with both
  `$10` ledger rows written on trial-start, then confirmed zero residue after rollback.

## Platform admin

`/admin` (`app/admin/page.tsx`) is a cross-tenant operator dashboard — not a tenant feature, and
not reachable through the normal `/app/*` cockpit at all (it's a standalone top-level route, same
shape as `/billing`, outside both the `(auth)`/`(marketing)` route groups and `/app/*`'s sidebar
layout).

- **Access control is a dedicated `vis_accounts.is_platform_admin boolean`**, deliberately
  separate from `vis_account_users.role` (`'owner'`/`'member'`), which is scoped to one tenant's
  own account and has no concept of platform-wide privilege. Migration `vis_platform_admin`
  grandfathered the one real account (`id = 1`) to `true`; there is no self-service or UI path to
  set this flag on any other account — it's operator-only, set by hand with SQL/a
  migration, same trust tier as everything else that bypasses RLS in this app.
- **The page does its own session + admin check**, the same self-gating pattern `/billing` already
  established — the proxy only checks that a session exists, so a
  top-level route like this is never protected by middleware and must check
  `getAuthenticatedUser()` itself (redirect `/login`), then read the current
  account's `is_platform_admin` via the impersonated `db` connection and redirect to `/app` if
  false.
- **Every cross-tenant read goes through `serviceDb`** (bypasses RLS by design) — same trust
  boundary as the Team feature's `vis_users` join. Shows: platform-wide stat cards (account
  count, access/trial split, total credit balance, total estimated Claude spend all-time, job
  queue depth by status), a per-account table (members/audits/campaigns/credit balance), and the
  last 20 errored jobs across every tenant (account, type, attempts, error text) — meant for
  spotting a stuck queue or a billing problem (e.g. a dead Anthropic key) before a tenant reports
  it.
- **A real bug caught during verification, not assumed away**: `vis_accounts.created_at`/
  `trial_ends_at` are genuine `timestamptz` columns (unlike `vis_audits`/`vis_jobs`, which store
  these as `TEXT` for historical reasons) — `pg`'s driver returns those as JS `Date` objects, not
  strings, so the naive `.slice(0, 10)` pattern used everywhere else in this codebase threw at
  runtime here. Fixed with `new Date(value).toISOString().slice(0, 10)`. Worth remembering before
  copy-pasting that date-formatting idiom onto any other `timestamptz` column.
- **Sidebar link is conditional**, not a hardcoded route only you know about: `app/app/layout.tsx`
  selects `is_platform_admin` alongside the existing account row and passes it to `Nav.tsx`, which
  renders a distinctly-styled (rose, not indigo) "Admin" link only when true — every other account
  never sees it at all.

## Operator alerts

Problems the people running the platform should hear about before a tenant reports them.
`lib/alerts.ts` is the only writer; the schema is in `neon/006_alerts_and_signup_guard.sql` (and
`001` for a fresh install).

- **One row per kind of problem, not per event.** `vis_operator_alerts` is keyed by `alert_key`
  (`provider:key`, `provider:funds`, `provider:capacity`, `job:<type>`, `queue:stalled`,
  `signup:<refusal>`, `signup:bot_refused`, `signup:bot_check_unavailable`).
  `raiseOperatorAlert()` upserts: a repeat raises `occurrences`, updates the detail and reopens a
  resolved row. It never throws into the flow that raised it, and tolerates the table not
  existing yet.
- **Push is cooldown-gated.** `notified_at` is claimed in one `UPDATE … RETURNING`, so two
  concurrent raises push once. `sendOperatorPushNotification()` (`lib/web-push.ts`) sends to every
  push subscription whose user is in `vis_platform_admins`. An operator who has not turned
  notifications on in the cockpit gets nothing pushed and only sees `/admin`.
- **Failed jobs**: `failJob()` in `lib/engine/worker.ts` calls `alertJobFailed()` only when that
  attempt moved the job to terminal `error` (not on a retry, not for a stale attempt).
  `classifyJobFailure()` folds provider failures into three shared alerts, so a dead
  `ANTHROPIC_API_KEY` during a 20-business audit is one alert with a count, not twenty.
  `expected` failures do not alert: `PermanentJobError` (tenant-fixable, e.g. no Calendly
  connection) and the per-audit budget stop. A `run_audit` that ends in error also pushes
  "Audit couldn't finish" to the account itself.
- **Stalled queue**: `checkQueueHealth()` — claimable work exists and no job row has changed for
  ten minutes. A long audit is not a stall, because its other jobs keep finishing. It runs from
  the daily cron `GET`, from `/admin`, and from `app/app/layout.tsx` after the response
  (`queueHealthCheckDue()`, at most every five minutes per server instance). It resolves its own
  alert once work moves. It reports; it does not wake the engine.
- **`/admin`** lists open alerts with a "Mark resolved" Server Action (`app/admin/actions.ts`,
  which re-checks `isPlatformAdmin`). Resolving clears `notified_at`, so a recurrence is pushed
  straight away.

## Sign-up limits

Limits on free credit and on the screens anyone can reach without an account. The enforcement
is in the database, not in routes.

- **`vis_start_trial_for_account()` refuses** by raising `trial_already_used` (another user's
  claim has the same mailbox), `trial_network_limit` (default 5 trials per network per 30 days) or
  `trial_daily_limit` (default $200 of starter + referral credit per 24 hours, platform-wide). A
  refusal changes nothing, so the account can retry later or pay. It takes one advisory lock so two
  starts cannot both slip under a limit. `lib/signup-guard.ts`'s `trialRefusal()` maps each name to
  the customer message, the HTTP status and an operator alert; `POST /api/billing/start-trial` uses
  it.
- **The limits are one row**, `vis_private.trial_limits`, changed with SQL and no deploy. A missing
  row disables the limits rather than blocking every trial.
- **The function never trusts the caller for its signals.** The route records what the server saw
  (`recordTrialSignal()` → `vis_private.trial_signals`, on `serviceDb`) before calling the function
  on the impersonated connection; the function reads that row by `current_user_id()`.
  `authenticated` has no privilege on the signals, limits, counters or alerts tables. With no
  signal recorded, only the daily budget applies.
- **Only hashes are stored.** Network = HMAC-SHA256 keyed with `NEON_AUTH_COOKIE_SECRET` over the
  IPv4 address or the IPv6 /64, taken from `x-vercel-forwarded-for`; null for private and loopback
  addresses, so local development is never limited. Mailbox = SHA-256 of the normalized address
  (`+tag` removed, Gmail dots removed, `googlemail.com` folded into `gmail.com`).
- **Request limits**: `lib/rate-limit.ts`, fixed windows in `vis_private.rate_limits`, used by the
  Server Actions in `app/(auth)/actions.ts` (sign-in, sign-up, emailed codes per network and per
  mailbox) and the trial route. `withinLimit()` **fails open** on a database error or a null
  subject: a broken counter must not lock everyone out of signing in. Outcomes reach the screens
  as the `limit` and `email_disposable` codes in `lib/auth-forms.ts`.
- **Throwaway inboxes**: `isDisposableEmail()` holds a short built-in list of common domains and
  is checked at sign-up only. It is a speed bump; the daily budget is the backstop.
- **Bot check on sign-up** (Vercel BotID, nothing for the person to solve).
  `instrumentation-client.ts` adds proof of a real browser to the sign-up form's own request
  (`POST /signup`, the Server Action). `signUp()` asks for the verdict through
  `checkSignUpForBot()` (`lib/bot-check.ts`) after field validation and before the throwaway-inbox
  check, the rate limit and the auth service. A refusal reaches the screen as the `bot` code in
  `lib/auth-forms.ts` and raises `signup:bot_refused` (pushed once a day at most).
  - **Vercel only.** `next.config.mjs` writes `BOT_CHECK` into the browser and server code at
    build time (`on` when `VERCEL` is set), so the server never asks for proof the browser was not
    built to send. It is off in `next dev`, the Docker build and CI. `SIGNUP_BOT_CHECK=off` turns
    the server half off (an environment change, so it needs a redeploy).
  - **Fails open.** If `checkBotId()` throws (for example the project's OIDC option is off), the
    sign-up goes through and `signup:bot_check_unavailable` is raised with the reason.
  - **The request must be sent by the page's scripts.** A form posted before they run, or with
    JavaScript off, carries no proof. So the sign-up button stays disabled until they run
    (`SubmitButton`'s `waitForPage`) and a `<noscript>` note says why. If the script that makes
    the proof cannot load, `sendWithoutProofOnFailure()` (`lib/bot-check-fetch.ts`) sends the
    request anyway, so the person gets the `bot` message instead of the error page.
  - **Moving the sign-up form** to another path means updating `BOT_CHECKED_REQUESTS` in
    `lib/bot-check-fetch.ts`; a request the server checks but that list misses is refused every
    time. `tests/bot-check.test.ts` holds the two together.
  - **Testing it.** It can only be proven on a live deployment: a sign-up sent with `curl` must
    come back as `/signup?error=bot`, and one from the page must not. Locally `checkBotId()` has
    no verdict service to ask.
  - **Deep Analysis** is a paid Vercel setting (Firewall → Rules), billed per check. The code
    works at either level; never turn it on without the owner's say-so.
- **Deploy order**: apply `neon/006_alerts_and_signup_guard.sql` first (additive; the previous app
  keeps working against it), then deploy the app. The new code tolerates the tables being absent,
  but the limits only exist once the function is replaced. Keep the function body in `001` and
  `006` identical — `tests/trial-limits.test.ts` compares them.

## Content rules (non-negotiable)

1. **Never fabricate** emails, phone numbers, ratings, review counts, rankings, or site facts.
   Unverifiable → `not found` / omit, with the attempt noted in `audit_notes`.
2. Emails must be **publicly visible** (site pages, indexed search results, open directory
   listings). Never guess/construct addresses; nothing from behind logins, CAPTCHAs, or paid tools.
3. Every business row cites its `source_urls`.
4. Outreach drafts never promise rankings, revenue, or guaranteed results; regulated industries
   (healthcare, legal, finance) get compliant, outcome-free language.
5. Findings are factual and observable; recommendations are specific, framed as opportunities.
6. Never leave a job stuck in `running` — complete it or fail it with a message. Save each
   business via `add-business` as soon as it's finished so partial progress is never lost.
7. Redesign mockups use original copy and never fabricate customer testimonials; every mockup is
   labeled as a concept, never presented as the business's real site (see `/run-campaigns` for the
   full rules).
8. Booking links are real (created via the connected Calendly account) but the engine never sends
   anything and never books on a prospect's behalf — outreach delivery is a manual, human step.

## Dev

Requires `DATABASE_URL` (the Neon pooled connection string) plus `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET` in the
environment (or `.env.local`). Without it, `npm run dev` and `npm run engine`
both fail at the first query, not at startup (the `pg.Pool` constructor doesn't validate eagerly).

```bash
DATABASE_URL="postgres://..." npm run dev        # app on http://localhost:3300
DATABASE_URL="postgres://..." npm run engine -- pending
```

Campaign research/generation needs no other external services when run via `/run-campaigns` —
Claude Code's own web tools handle it, and the Calendly MCP connector already authorized in this
environment handles booking links (no new API keys needed). CSV export (per audit) matches the
Business Visibility Auditor Google Sheets schema exactly, so it imports cleanly into a master
sheet if needed.

The automated engine additionally needs `ANTHROPIC_API_KEY` (a dedicated key with billing
enabled — this makes real, metered Messages API calls including `web_search` at $10/1,000 calls)
and `ENGINE_WEBHOOK_SECRET`. The wake-ups go to `NEXT_PUBLIC_SITE_URL`, so set it to your local
origin to drain jobs locally, or POST to `/api/engine/run` with the `x-engine-secret` header
yourself.

On Vercel, set `DATABASE_URL`, `ANTHROPIC_API_KEY`, and `ENGINE_WEBHOOK_SECRET` as project
environment variables — see the "Vercel hosts the cockpit and the entire automated engine" note
above for what that does and doesn't mean.
