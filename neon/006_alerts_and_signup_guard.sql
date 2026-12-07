-- Operator alerts, request limits, and limits on free trial credit.
--
-- For a database created before these existed. Everything here is additive:
-- new tables, three new nullable columns, and a new body for
-- vis_start_trial_for_account with the same signature, owner and grants. The
-- app from before this change keeps working against it, so apply this file
-- first and deploy the app second.
--
-- Safe to run more than once. A database created from 001 already has all of
-- it and needs nothing from this file.
BEGIN;
-- If a table is busy, give up instead of queueing every request behind this
-- change; run it again a moment later.
SET LOCAL lock_timeout = '5s';

-- One row per kind of problem, not per event: a repeat raises the count and
-- reopens the row. Read and written only by the server's own connection.
CREATE TABLE IF NOT EXISTS public.vis_operator_alerts (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  alert_key text NOT NULL UNIQUE,
  title text NOT NULL,
  detail text,
  url text,
  occurrences integer NOT NULL DEFAULT 1 CHECK (occurrences > 0),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  resolved_at timestamptz
);
ALTER TABLE public.vis_operator_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_operator_alerts FROM PUBLIC, anon, authenticated;

-- Fixed-window counters for sign-in, sign-up, emailed codes and trial starts.
-- `subject` is a keyed hash of a network or a mailbox, never the raw value.
CREATE TABLE IF NOT EXISTS vis_private.rate_limits (
  bucket text NOT NULL,
  subject text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket, subject, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON vis_private.rate_limits (window_start);
ALTER TABLE vis_private.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.rate_limits FROM PUBLIC, anon, authenticated;

-- What the server saw when a user asked for a trial. The trial function reads
-- it, so the limits never depend on a value the caller passes in.
CREATE TABLE IF NOT EXISTS vis_private.trial_signals (
  user_id uuid PRIMARY KEY,
  network_key text,
  mailbox_key text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vis_private.trial_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.trial_signals FROM PUBLIC, anon, authenticated;

-- The limits themselves, in one row an operator can change without a deploy:
--   UPDATE vis_private.trial_limits SET daily_free_credit_usd = 500;
CREATE TABLE IF NOT EXISTS vis_private.trial_limits (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Trials one network may start inside the window below.
  trials_per_network integer NOT NULL DEFAULT 5 CHECK (trials_per_network >= 0),
  network_window_days integer NOT NULL DEFAULT 30 CHECK (network_window_days > 0),
  -- Starter and referral credit handed out across all accounts per 24 hours.
  daily_free_credit_usd numeric NOT NULL DEFAULT 200 CHECK (daily_free_credit_usd >= 0),
  referral_rewards_per_referrer integer NOT NULL DEFAULT 20 CHECK (referral_rewards_per_referrer >= 0),
  referral_rewards_per_day integer NOT NULL DEFAULT 5 CHECK (referral_rewards_per_day >= 0)
);
INSERT INTO vis_private.trial_limits DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE vis_private.trial_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.trial_limits FROM PUBLIC, anon, authenticated;

-- Trial history keeps the signals it was granted on.
ALTER TABLE public.vis_trial_claims ADD COLUMN IF NOT EXISTS network_key text;
ALTER TABLE public.vis_trial_claims ADD COLUMN IF NOT EXISTS mailbox_key text;
CREATE INDEX IF NOT EXISTS vis_trial_claims_network_idx ON public.vis_trial_claims (network_key, claimed_at);
CREATE INDEX IF NOT EXISTS vis_trial_claims_mailbox_idx ON public.vis_trial_claims (mailbox_key);
-- Set when a referral will never be rewarded; its status stays 'pending'.
ALTER TABLE public.vis_referrals ADD COLUMN IF NOT EXISTS ineligible_reason text;

-- Same checks and grants as before, plus: one trial per mailbox, a cap per
-- network, a platform-wide daily budget for free credit, and caps on referral
-- rewards. A refused trial changes nothing, so it can be asked for again.
CREATE OR REPLACE FUNCTION public.vis_start_trial_for_account(aid bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  me uuid := vis_private.current_user_id();
  account public.vis_accounts; referral public.vis_referrals;
  signal vis_private.trial_signals; limits vis_private.trial_limits;
  granted_today numeric; refusal text;
BEGIN
  IF me IS NULL OR NOT EXISTS(SELECT 1 FROM public.vis_users WHERE id=me AND email_confirmed_at IS NOT NULL)
    OR NOT EXISTS(SELECT 1 FROM public.vis_account_users WHERE account_id=aid AND user_id=me AND role='owner') THEN RAISE EXCEPTION 'unauthorized'; END IF;
  IF nullif(vis_private.current_claims()->>'vis_account_id','') IS NOT NULL AND aid<>(vis_private.current_claims()->>'vis_account_id')::bigint THEN RAISE EXCEPTION 'unauthorized'; END IF;
  -- One trial start at a time, so two requests cannot both slip under a limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('vis_trial_guard',0));
  SELECT * INTO account FROM public.vis_accounts WHERE id=aid FOR UPDATE;
  IF account.access_granted OR account.trial_ends_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO limits FROM vis_private.trial_limits LIMIT 1;
  SELECT * INTO signal FROM vis_private.trial_signals WHERE user_id=me;
  IF signal.mailbox_key IS NOT NULL AND EXISTS(
    SELECT 1 FROM public.vis_trial_claims WHERE mailbox_key=signal.mailbox_key AND user_id<>me
  ) THEN RAISE EXCEPTION 'trial_already_used'; END IF;
  IF signal.network_key IS NOT NULL AND (
    SELECT count(*) FROM public.vis_trial_claims WHERE network_key=signal.network_key
      AND claimed_at > now()-make_interval(days => limits.network_window_days)
  ) >= limits.trials_per_network THEN RAISE EXCEPTION 'trial_network_limit'; END IF;
  SELECT coalesce(sum(delta_usd),0) INTO granted_today FROM public.vis_credits_ledger
    WHERE (reason='trial_starter_credit' OR reason LIKE 'referral\_reward:%')
      AND created_at::timestamptz > now()-interval '24 hours';
  IF granted_today+20 > limits.daily_free_credit_usd THEN RAISE EXCEPTION 'trial_daily_limit'; END IF;
  INSERT INTO public.vis_trial_claims(user_id,account_id,network_key,mailbox_key) VALUES(me,aid,signal.network_key,signal.mailbox_key);
  UPDATE public.vis_accounts SET trial_ends_at=now()+interval '30 days',updated_at=now() WHERE id=aid;
  INSERT INTO public.vis_credits_ledger(account_id,delta_usd,reason) VALUES(aid,20,'trial_starter_credit');
  SELECT * INTO referral FROM public.vis_referrals WHERE referred_account_id=aid AND status='pending' AND ineligible_reason IS NULL FOR UPDATE;
  IF found AND referral.referrer_account_id<>aid AND NOT EXISTS(
    SELECT 1 FROM public.vis_account_users WHERE account_id=referral.referrer_account_id AND user_id=me
  ) THEN
    IF (SELECT count(*) FROM public.vis_referrals WHERE referrer_account_id=referral.referrer_account_id AND status='rewarded')
      >= limits.referral_rewards_per_referrer THEN refusal := 'referrer_limit';
    ELSIF (SELECT count(*) FROM public.vis_referrals WHERE referrer_account_id=referral.referrer_account_id AND status='rewarded'
      AND rewarded_at > now()-interval '24 hours') >= limits.referral_rewards_per_day THEN refusal := 'referrer_daily_limit';
    END IF;
    IF refusal IS NULL THEN
      INSERT INTO public.vis_credits_ledger(account_id,delta_usd,reason) VALUES
        (referral.referrer_account_id,referral.reward_usd,'referral_reward:referrer:'||referral.id),
        (aid,referral.reward_usd,'referral_reward:referred:'||referral.id);
      UPDATE public.vis_referrals SET status='rewarded',rewarded_at=now() WHERE id=referral.id;
    ELSE
      UPDATE public.vis_referrals SET ineligible_reason=refusal WHERE id=referral.id;
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.vis_start_trial_for_account(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vis_start_trial_for_account(bigint) TO authenticated;
COMMIT;
