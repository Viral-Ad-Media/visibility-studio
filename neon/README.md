# Neon schema

Neon is the production database. These scripts create and verify the schema on an empty Neon branch. They are not a data migration or a replacement for session verification.

1. Apply `001_visibility_schema.sql` using a direct PostgreSQL connection and stop on any SQL error. It refuses an existing public vis_* installation.
2. Run `002_rehearsal_checks.sql` with stop-on-error enabled. It creates two synthetic users/accounts, tests RLS and trial behavior as the authenticated role, and rolls back the rows. PostgreSQL sequences may still advance.

The schema preserves the existing application tables and security functions, adds an application user directory and private provider identity map, and replaces Supabase-specific identity helpers. Queue dispatch lives in the app (`lib/engine/dispatch.ts`), not the database, so the schema has no HTTP or cron extensions. Neon Auth objects are not modified.

Verified on an isolated Neon branch: schema creation, authenticated role switching, two-tenant isolation, forged account denial, missing-identity denial, verified trial credits, denied identity-table writes, and test-row rollback. These checks are not a complete production acceptance suite.

## Authentication

Better Auth is the only authentication provider, run by Neon as a managed service (Neon Auth). Its users, sessions and passwords live in the `neon_auth` schema of this database; these scripts never create or change that schema, and the app never calls `betterAuth()` or runs Better Auth migrations. Each request checks the session with the auth service (or a signed copy of it at most 60 seconds old) and the mapped application user's disabled flag.

A new address is provisioned transactionally the first time it signs in with a verified email. A user from before Better Auth is linked to their existing application user the same way, once, by that verified address; a user who already has a Better Auth identity is never linked to another by email and needs an operator.

`005_better_auth_identity.sql` is for a database created before the move to Better Auth. It makes the identity map accept only Better Auth identities for new rows and leaves earlier rows in place. Apply it before deploying the Better Auth version of the app. Deleting the earlier rows is optional, permanent, and described at the end of that file.

## Alerts and sign-up limits

`006_alerts_and_signup_guard.sql` is for a database created before operator alerts and the limits on free trial credit. It adds four tables (`vis_operator_alerts`, `vis_private.rate_limits`, `vis_private.trial_signals`, `vis_private.trial_limits`), three nullable columns, and a new body for `vis_start_trial_for_account` with the same signature, owner and grants. Everything is additive and the file can be run more than once; a re-run keeps whatever limits are already in `vis_private.trial_limits`.

Apply it before deploying the app version that uses it. The earlier app keeps working against the upgraded database. The newer app also runs against a database without it, but then nothing is limited and no alert is stored. Apply it with the role that owns the existing objects, so the function keeps its owner. It waits at most five seconds for a lock and gives up instead of holding requests behind it; run it again if that happens.

To undo it, restore the earlier function body from `001` at the commit before this file was added. The new tables and columns can stay: nothing else reads them.

Unit tests do not replace a live check: after changing auth settings, sign up, confirm the code, sign out, sign in, reset the password and check membership isolation on the deployment itself.
