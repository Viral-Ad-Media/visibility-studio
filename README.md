# Visibility Studio

Multi-tenant SaaS that turns a local-business niche and location ("Dentists in Austin, TX") into a scored, sourced prospect list with drafted outreach, then builds a homepage redesign concept and a real Calendly booking link for the businesses you choose to pursue. Research runs automatically on an Anthropic-API worker; sending outreach always stays a manual, human step.

The app has two halves:

- **Marketing site** at `/` (`/about`, `/pricing`, `/faq`, `/terms`, `/privacy`): static pages that pitch the product.
- **Cockpit** under `/app/*`, behind sign-in and the trial/access paywall: audits, campaigns, contacts, the email queue, referrals, the audit trail and settings. Platform operators also get `/admin`.

## Screenshots

All screenshots use fictional demo data (`*.example` domains), not real businesses.

| | |
| --- | --- |
| **Marketing home** (`/`) <br> ![Marketing home page](docs/screenshots/marketing-home.png) | **Audits** (`/app`) — every niche + location request, with live status, counts and estimated spend <br> ![Audits list](docs/screenshots/audits.png) |
| **New audit** (`/app/new`) — queue a niche, location and target count <br> ![New audit form](docs/screenshots/new-audit.png) | **Audit detail** (`/app/audit/[id]`) — engine summary plus each business's SEO, conversion, trust and opportunity scores, priority and CRM status <br> ![Audit detail](docs/screenshots/audit-detail.png) |
| **Campaign** (`/app/campaigns/[id]`) — redesign mockup and booking link status per selected business <br> ![Campaign detail](docs/screenshots/campaign-detail.png) | **Contacts** (`/app/contacts`) — every audited business with a public email, across all audits <br> ![Contacts](docs/screenshots/contacts.png) |
| **Emails** (`/app/emails`) — bulk outreach queue: copy drafts or open them in your own mail client; there is no send button <br> ![Email queue](docs/screenshots/emails.png) | **Audit trail** (`/app/audit-trail`) — account activity with the cost of each engine run <br> ![Audit trail](docs/screenshots/audit-trail.png) |

## How it works

1. **Queue an audit.** `/app/new` enqueues a `run_audit` job through `vis_enqueue_job_guarded`, which checks entitlement and reserves estimated credit.
2. **Discovery.** The worker (`lib/engine/discover.ts`) finds up to `target_count` candidate businesses with Claude + web search and fans out one `audit_business` job per candidate.
3. **Per-business audit.** `lib/engine/auditBusiness.ts` researches each site, scores it 1–5 on SEO, conversion, trust and opportunity, records only publicly visible contact details with their source URLs, and drafts an outreach email. When the last one finishes, the audit gets a templated summary and turns **Ready**.
4. **Campaigns.** Select businesses from an audit to create a campaign. Each gets a `build_redesign` job (a labelled concept mockup of their homepage) and a `create_booking_link` job (a single-use link from the account's connected Calendly). Links made before Calendly is connected wait, and are created once it is connected from Settings or from the campaign page.
5. **Outreach.** Contacts and Emails help you copy, open and track drafts. Delivery is always done by a person, outside the app.

Jobs are woken by the app itself (`lib/engine/dispatch.ts` → `POST /api/engine/run`), with a daily Vercel cron as a backstop. Each completed job deducts its measured cost from the account's credit ledger.

## Tech stack

Next.js 16 (App Router, `proxy.ts`), React 19, Tailwind CSS 4, Better Auth for authentication (run as a managed service by Neon), Neon PostgreSQL with row-level security on every tenant table, the Anthropic SDK for the engine, Stripe Checkout for access and credit packs, and Vitest + PGlite for tests.

## Development

Use Node.js 22.12 or newer. Run `npm ci`, copy `.env.example` to `.env.local`, fill in your own credentials, and run `npm run dev`. Never commit credentials. `DATABASE_URL` must use the application database's privileged server connection; it must never be exposed to a client. Database TLS certificates are verified; provide `DATABASE_CA_CERT` when your provider requires its CA. `DATABASE_SSL=disable` is only for a local database without TLS.

Run `npm test`, `npm run typecheck`, `npm run build`, and `npm audit`. CI runs these checks without credentials: sign-in settings are only read when a request arrives, so the build needs none (`.github/workflows/ci.yml`). Database tests run the Neon schema (`neon/001_visibility_schema.sql`) in PGlite. They verify tenant isolation and the onboarding, trial, audit, campaign and worker contracts, and that the `006` upgrade brings an older schema to the same trial function as a fresh install.

## Database

Production runs on **Neon** PostgreSQL, with authentication by **Better Auth**, which Neon runs as a managed service (Neon Auth) in the same database. The schema is `neon/001_visibility_schema.sql`: it runs in one transaction, refuses an existing `vis_*` installation, and creates the application tables, the `vis_users` directory, the private identity map, membership policies, column grants, onboarding/trial functions and the audited queue functions. `neon/002_rehearsal_checks.sql` is a rolled-back authorization smoke test. `neon/005_better_auth_identity.sql` brings a database created before the move to Better Auth to the same identity rule, and `neon/006_alerts_and_signup_guard.sql` adds operator alerts, request limits and the limits on free trial credit to a database created before they existed; a database created from `001` needs neither. See `neon/README.md`.

The original Supabase project was retired in October 2026 after its data was imported into Neon. Supabase Auth, Vault, `pg_net` and `pg_cron` are no longer used anywhere in the app. Roll back the app and database together from a tested Neon backup or branch, rather than dropping structures with active jobs.

## Behavior and operating limits

- Platform authority belongs to explicitly listed users. Account owners manage invitations and removals; acceptance requires a verified email. An account cannot lose its final owner. Members cannot grant themselves ownership through the public API.
- The account menu selects an authorized membership. Tenant queries carry that active account in their database claims. Referral names are fetched through a server query restricted to the current account's referral rows, without granting access to referred accounts.
- Owner trials require a verified email, serialize on the account, retain user trial history, and issue starter/referral credits in one transaction. Shared-account referrals do not earn rewards. Free credit is limited as described under "Sign-up limits" below.
- Queue admission checks entitlement and serializes estimated reservations per account. Reservations are $1 for discovery plus $1 per target business, $1 per redesign, and $0.10 per booking job. These are conservative admission estimates, not hard caps on provider usage. Completion deducts measured estimated cost and releases the reservation atomically. Provider failures release it after two attempts; exhausted reclaimed jobs stop before making another provider call. Discovery is charged even with no candidates.
- Claimed attempts fence all final artifact, fan-out and billing writes. Six-minute abandoned leases are reclaimed after the 300-second request limit; provider calls have explicit timeouts. A remote provider request can still repeat after a crash before its result is committed; local charges and child jobs remain idempotent. Failed provider calls may incur upstream costs without a usable result.
- Main lists show 50 rows per page. Contacts/Emails filtering and selected CSV exports apply to the displayed page. Use pagination to browse the rest. Polling runs only for active work while the tab is visible.
- The operator CLI requires `VIS_OPERATOR_ACCOUNT_ID`. `claim` only takes pending work and returns its attempt token. `complete` and `fail` require `--attempt`; completion metadata requires measured `estimated_cost_usd` (explicitly use `0` when no provider usage occurred). Completion uses the same transactional artifact/debit logic as the worker. CLI mutations are for a paused or supervised queue; inspection remains read-only.

Sonnet 5 pricing was rechecked against the [official model reference](https://platform.claude.com/docs/en/models/sonnet-5/overview) on October 5, 2026. Recheck token, cache and research-tool rates before changing models. Default calls use standard global pricing; estimates are not a provider invoice reconciliation.

## Sign-in configuration on Vercel

Sign-in needs two settings. `NEON_AUTH_BASE_URL` is the address of the project's Neon Auth service; the Neon integration for Vercel supplies it (this project reads the integration's `vs_NEON_AUTH_BASE_URL` when the unprefixed name is unset). `NEON_AUTH_COOKIE_SECRET` is the app's own: at least 32 random characters (`openssl rand -base64 32`), stored as a sensitive variable in Vercel Production only. It signs a short-lived copy of the session, so anyone who holds it can sign in as anyone: never reuse it between environments or give it a placeholder value. Also set `NEXT_PUBLIC_SITE_URL` to the deployment's canonical origin. When it is unset on Vercel, `lib/site-url.ts` falls back to the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`), so the Calendly redirect, referral links, sitemap and share metadata never point at localhost; set the variable explicitly once a custom domain is attached. Next.js inlines public variables at build time, so redeploy after changing them.

`vercel.json` builds with `npm run build:deploy`, which checks these settings and `DATABASE_URL` without printing them. A production build fails without both sign-in settings. A preview build passes without the cookie secret and runs with sign-in off: the proxy answers every protected route with a non-cacheable 503, so branch code cannot reach account data even though each preview's database is a copy of production's data (see "Preview database copies" below). Give Preview its own cookie secret only together with its own database and its own Neon Auth branch.

Sign-in, sign-up, email confirmation, password reset and account security are the app's own screens (`/login`, `/signup`, `/verify-email`, `/forgot-password`, `/reset-password`, `/app/security`). They call the auth service from the server (`app/(auth)/actions.ts`, `lib/auth-server.ts`); no auth API is mounted under `/api`, and the browser only holds httpOnly cookies. A new address must be confirmed with an emailed code before the app creates a user for it. Neon's shared mail sender is meant for development; configure your own SMTP in the Neon console before opening sign-up to the public.

## Pages opened before a release

Every form in the app (sign-in, sign-up, password reset, onboarding, billing, the admin page) calls a Server Action. Next.js gives each action an id derived from a key it makes at build time and keeps in the build cache for 14 days. After a build with a new key, a page that was opened before the release still sends the old id. The server cannot find the action and logs `Failed to find Server Action`.

- `app/error.tsx` recognises this case and shows "This page is out of date" with a Reload button. The general error page's "Try again" would send the same request again.
- A build makes a new key when it runs without the build cache (a Vercel redeploy with the cache turned off) or when the cached key is more than 14 days old. Deployments from `main` restore the cache, so their ids stay the same.
- To keep the ids the same in every build, set `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (`openssl rand -base64 32`) as a sensitive variable in Vercel Production and redeploy. Next.js also uses this key to encrypt values a Server Action closes over, so treat it as a secret. It is optional: without it, the reload message covers the case.

## PostgreSQL configuration on Vercel

`connect ECONNREFUSED 127.0.0.1:5432` means `DATABASE_URL` is missing and `pg` fell back to localhost. The app validates the connection string before creating a pool, and deployment preflight rejects missing or malformed values without printing credentials. Pool creation is lazy so credential-free CI builds still work.

Use Neon's **pooled** connection string (the `-pooler` host) as a **Secret** named `DATABASE_URL` in Vercel Production (and Preview if used), then rebuild. Never expose it under `NEXT_PUBLIC_`. Neon's certificate is publicly trusted, so leave `DATABASE_CA_CERT` unset; a CA for another provider makes TLS verification fail.

## Preview database copies

The Neon integration gives each Git branch with a Vercel preview its own copy of the database: a Neon branch named `preview/<git branch>`, made from the production branch the first time that Git branch deploys and reused after that. Previews read it through `vs_DATABASE_URL`. Neon deletes a copy only when Vercel deletes the branch's last preview deployment, which can take months. Neon's free plan allows 10 branches per project, and once they are used up every new preview fails before it builds, with "Resource provisioning failed".

`.github/workflows/preview-database-cleanup.yml` deletes a branch's copy when its pull request is closed or merged. Run it by hand from the Actions tab with a Git branch name to delete an older copy, or with the name empty to list the copies. It needs a repository variable `NEON_PROJECT_ID` (the Neon project behind the Vercel database) and a repository secret `NEON_API_KEY`. Use a project-scoped organization API key, which can reach only this project. Create it in the Neon console of the `Vercel: <team>` organization (Vercel → Storage → the database → Open in Neon). The workflow only deletes a branch with exactly that name, never the default or a protected branch, and a preview of a closed pull request loses its database when it runs.

## Automated worker setup

Each `/api/engine/run` call processes one job. The app wakes the engine itself (`lib/engine/dispatch.ts`): routes that queue jobs wake it after responding, and each engine run wakes the next while claimable work remains, keeping at most three runs in flight. The wake-up is a short `POST` with the `x-engine-secret` header to `NEXT_PUBLIC_SITE_URL` (or the Vercel production URL); Vercel keeps the engine running after the caller hangs up. A daily Vercel cron (`vercel.json`, `GET /api/engine/run`) is the backstop for a job whose run died with nothing else queued; it only runs when `CRON_SECRET` is set on the project.

In Vercel Production, configure `ANTHROPIC_API_KEY` and a random `ENGINE_WEBHOOK_SECRET` of at least 32 characters, then rebuild. Verify job attempts/status and the engine's response codes after configuration.

## API usage controls

Business research allows at most 3 searches and 3 page fetches, with 2,048 research output tokens and 1,536 submission tokens. Discovery allows at most 4 searches. Submission uses only the findings tool, and missing source URLs can be recovered solely from provider citations or successfully fetched pages. Research and submission timeouts are 200 and 40 seconds, below the 300-second function limit. Provider failures retry at most once; jobs reclaimed after two attempts do not call providers again.

Each audit stops new research once its **completed-job estimated usage** reaches $5. This is an admission safeguard, not a hard provider invoice ceiling: concurrent in-flight requests can exceed it, and failed/timed-out provider requests may be charged upstream without reported usage. The testing credit ledger is separate from actual Anthropic funds. Set an organization or non-default workspace spend limit in Claude Console for an enforced monthly ceiling; do not rely on the $500 testing balance to restrict the provider account.

## Operator alerts

`/admin` lists open alerts, and each one is also pushed to every device where a platform operator has turned notifications on in the cockpit. With no such device, alerts are only shown on `/admin`. An alert is one row per kind of problem (`vis_operator_alerts`): a repeat raises its count instead of adding a row, and it is pushed again only after a cooldown, so a queue of failing jobs cannot flood a phone. "Mark resolved" closes an alert; it reopens if the problem returns.

| Alert | Raised when |
| --- | --- |
| Provider key, funds or capacity | A job ends in `error` because the research provider rejected the key, the provider account ran out of funds, or requests were rate limited, overloaded or timed out. One alert each, however many jobs fail. |
| Job failed | A job ends in `error` for any other reason, one alert per job type. Retries do not alert, and neither do failures the account can fix itself (no Calendly connection) or the per-audit budget stop. |
| Queue stopped moving | Work is waiting and no job has started, finished or failed for ten minutes. Checked by the daily cron, when `/admin` is opened, and every few minutes while someone uses the cockpit. Closes itself once work moves. |
| Trial refused | A trial was refused by one of the limits below. |
| Sign-up turned away | The bot check refused a sign-up. Pushed once a day at most. |
| Bot check not running | The bot check could not get a verdict, so sign-ups are going through unchecked. The alert carries the reason. |

The account that owns an audit is also notified when the audit could not finish, the same way it is notified when one is ready.

## Sign-up limits

Free credit is limited in the database, inside `vis_start_trial_for_account`, so no route can skip the check:

- **One trial per mailbox.** `name+tag@` spellings, and dots in Gmail addresses, count as the same mailbox.
- **A cap per network**: 5 trials per 30 days from one IPv4 address or one IPv6 /64.
- **A daily budget**: $200 of starter and referral credit per 24 hours across the whole platform. Past it, new trials wait until the next day.
- **Referral rewards per referrer**: 20 in total and 5 per day. A referral over the cap earns nothing; the referred account's own trial is unaffected.

A refused trial changes nothing, so the account can try again later or unlock access instead. The numbers above are defaults held in one row, `vis_private.trial_limits`, and can be changed with SQL without a deploy, for example `UPDATE vis_private.trial_limits SET daily_free_credit_usd = 500;`.

Sign-in, sign-up, emailed codes and trial starts are also rate limited per network, emailed codes per mailbox as well, and common throwaway mail domains cannot register. Only keyed hashes of networks and mailboxes are stored, never the addresses. The network hash is keyed with `NEON_AUTH_COOKIE_SECRET`; where that is unset, or the caller's address is private or unknown (local development), the per-network limits do not apply. If a counter cannot be read the request is allowed, so a database problem never locks people out of signing in.

Sign-up also has an invisible bot check (Vercel BotID). The sign-up page attaches proof that the request comes from a real browser, and the sign-up action asks Vercel for a verdict before an account is created or a code is emailed. A refused sign-up is sent back to the form with a message asking the person to reload and try again. Things to know when operating it:

- It is built in only when the app is built on Vercel. In local development, the Docker image and CI it is off, and sign-up works as before.
- It needs the Vercel project's OIDC option (Secure Backend Access with OIDC Federation), which is on by default. If a verdict cannot be fetched, sign-ups go through and the "Bot check not running" alert says why.
- The form has to be sent by the page's own scripts, so the sign-up button is disabled until the page has finished loading, and signing up needs JavaScript.
- To turn it off, set `SIGNUP_BOT_CHECK=off` in Vercel and redeploy.
- The basic level is free. Deep Analysis is a paid setting in the Vercel dashboard (Firewall → Rules), billed per check; the app works with either.

These limits bound how much free credit the platform gives away; they do not verify who a person is. The daily budget is the backstop for everything the other limits do not catch.

## Users from before Better Auth

Application users live in `vis_users` and keep one id for life; everything a tenant owns hangs from it. `vis_private.identity_map` records which sign-in identity belongs to which user. A user who predates Better Auth registers again with the same address, confirms it with the emailed code, and is linked to their original user on that first sign-in (`lib/auth-provisioning.ts`). Passwords could not be carried over, so each of those users chooses a new one. An address that already has a Better Auth identity is never linked to a second one by email.
