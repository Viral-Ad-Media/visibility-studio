-- Migration 004: Web Push subscriptions & auto-provisioned VAPID key storage.
-- Idempotent so it can be safely re-run across environments.
BEGIN;

CREATE TABLE IF NOT EXISTS public.vis_push_vapid_keys (
  id integer PRIMARY KEY CHECK (id = 1),
  public_key text NOT NULL,
  private_jwk text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vis_push_vapid_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_push_vapid_keys FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.vis_push_subscriptions (
  id serial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.vis_users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, endpoint)
);
CREATE INDEX IF NOT EXISTS vis_push_subscriptions_account_idx
  ON public.vis_push_subscriptions (account_id);
ALTER TABLE public.vis_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vis_push_subscriptions TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.vis_push_subscriptions_id_seq TO authenticated;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'vis_push_subscriptions'
      AND policyname = 'vis_tenant_isolation'
  ) THEN
    CREATE POLICY vis_tenant_isolation ON public.vis_push_subscriptions
      FOR ALL TO authenticated
      USING (vis_private.is_member(account_id) AND user_id = vis_private.current_user_id())
      WITH CHECK (vis_private.is_member(account_id) AND user_id = vis_private.current_user_id());
  END IF;
END $$;

COMMIT;
