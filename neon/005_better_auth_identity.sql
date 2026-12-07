-- Sign-in moved to Better Auth, run as a managed service by Neon (Neon Auth).
-- For a database created before that move: from here on, the private identity
-- map accepts only Better Auth identities.
--
-- NOT VALID applies the rule to new and changed rows and leaves the rows of
-- earlier sign-in providers in place, so nothing is deleted and every user
-- keeps the id their accounts and data hang from. A user from before the move
-- is linked to a Better Auth identity the first time they sign in with a
-- verified email (lib/auth-provisioning.ts).
--
-- Safe to run more than once. A database created from 001 already has this
-- rule and needs nothing from this file.
BEGIN;
-- If the table is busy, give up instead of holding every sign-in check behind
-- this change; run it again a moment later.
SET LOCAL lock_timeout = '5s';
ALTER TABLE vis_private.identity_map DROP CONSTRAINT IF EXISTS identity_map_provider_check;
ALTER TABLE vis_private.identity_map
  ADD CONSTRAINT identity_map_provider_check CHECK (provider = 'better-auth') NOT VALID;
COMMIT;

-- Optional, later, and only once every active user has signed in again: the
-- rows of earlier providers are no longer read by the app. Removing them is
-- permanent, so it is left to an operator:
--
--   DELETE FROM vis_private.identity_map WHERE provider <> 'better-auth';
--   ALTER TABLE vis_private.identity_map VALIDATE CONSTRAINT identity_map_provider_check;
