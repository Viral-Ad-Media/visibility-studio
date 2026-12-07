-- NEON REHEARSAL ONLY: schema adapted from the versioned fresh bootstrap.
-- No customer data, credential import, HTTP dispatch or production cutover.
-- Fresh installation only: baseline plus the audited security upgrade.
-- Apply this entire file as one transaction to an empty Visibility Studio project.
BEGIN;
-- Fresh Visibility Studio schema only. Refuse any existing vis_* installation.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'vis\_%' ESCAPE '\') THEN
    RAISE EXCEPTION 'Existing Visibility Studio tables detected; use the upgrade path instead';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN NOBYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN NOBYPASSRLS; END IF;
END $$;
-- Migration connection must be able to enter the non-bypass runtime role.
GRANT authenticated TO CURRENT_USER;
CREATE SCHEMA vis_private;
CREATE TABLE public.vis_users (
  id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz,
  disabled_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vis_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_users FROM PUBLIC, anon, authenticated;
CREATE TABLE vis_private.identity_map (
  provider text NOT NULL CHECK (provider = 'better-auth'),
  issuer text NOT NULL CHECK (length(issuer)>0), subject text NOT NULL CHECK (length(subject)>0),
  user_id uuid NOT NULL REFERENCES public.vis_users(id),
  PRIMARY KEY (provider,issuer,subject), UNIQUE(provider,issuer,user_id)
);
ALTER TABLE vis_private.identity_map ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.identity_map FROM PUBLIC,anon,authenticated;
CREATE FUNCTION vis_private.current_claims() RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$$;
CREATE FUNCTION vis_private.current_user_id() RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT nullif(vis_private.current_claims()->>'sub','')::uuid
$$;
REVOKE ALL ON FUNCTION vis_private.current_claims(),vis_private.current_user_id() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION vis_private.current_claims(),vis_private.current_user_id() TO authenticated;
REVOKE ALL ON SCHEMA vis_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA vis_private TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated;
CREATE TABLE public.vis_accounts (
  id serial PRIMARY KEY, name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  access_granted boolean NOT NULL DEFAULT false, trial_ends_at timestamptz,
  is_platform_admin boolean NOT NULL DEFAULT false,
  referral_code text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-',''),
  referred_by_account_id bigint REFERENCES public.vis_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.vis_account_users (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.vis_users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK(role IN ('owner','member')), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,user_id)
);
CREATE INDEX vis_account_users_user_id_idx ON public.vis_account_users(user_id);
CREATE TABLE public.vis_audits (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  query text NOT NULL, category text NOT NULL, location text NOT NULL,
  target_count integer NOT NULL DEFAULT 10, notes text,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','ready','error')),
  summary_md text, error text, created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text
);
CREATE TABLE public.vis_businesses (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  audit_id bigint NOT NULL REFERENCES public.vis_audits(id) ON DELETE CASCADE,
  name text NOT NULL, category text, location text, website text, maps_url text, phone text, email text,
  rating text, review_count text, source_urls_json text, homepage_headline text, main_cta text,
  seo_score integer, conversion_score integer, trust_score integer, opportunity_score integer,
  priority text CHECK(priority IN ('High','Medium','Low')), visibility_issues text, website_improvements text,
  local_seo_opportunities text, content_opportunities text, outreach_angle text, outreach_subject text,
  outreach_email text, audit_notes text, crm_status text NOT NULL DEFAULT 'New',
  created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text
);
CREATE INDEX vis_businesses_audit_id_idx ON public.vis_businesses(audit_id);
CREATE TABLE public.vis_campaigns (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  audit_id bigint NOT NULL REFERENCES public.vis_audits(id) ON DELETE CASCADE, name text NOT NULL,
  created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text
);
CREATE INDEX vis_campaigns_audit_id_idx ON public.vis_campaigns(audit_id);
CREATE TABLE public.vis_campaign_businesses (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  campaign_id bigint NOT NULL REFERENCES public.vis_campaigns(id) ON DELETE CASCADE,
  business_id bigint NOT NULL REFERENCES public.vis_businesses(id) ON DELETE CASCADE,
  stage text NOT NULL DEFAULT 'Selected' CHECK(stage IN ('Selected','Ready to Send','Sent','Replied','Booked','Won','Lost')),
  redesign_status text NOT NULL DEFAULT 'pending' CHECK(redesign_status IN ('pending','running','ready','error')),
  redesign_html text, redesign_error text,
  booking_status text NOT NULL DEFAULT 'pending' CHECK(booking_status IN ('pending','running','ready','error')),
  booking_link text, booking_event_type text, booking_error text,
  created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text,
  UNIQUE(campaign_id,business_id)
);
CREATE INDEX vis_campaign_businesses_business_id_idx ON public.vis_campaign_businesses(business_id);
CREATE TABLE public.vis_jobs (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  type text NOT NULL CHECK(type IN ('run_audit','audit_business','build_redesign','create_booking_link')),
  payload text NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','done','error')),
  result text, attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text
);
CREATE TABLE public.vis_settings (
  account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  key text NOT NULL, value text, PRIMARY KEY(account_id,key)
);
CREATE TABLE public.vis_credits_ledger (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  delta_usd numeric NOT NULL, reason text NOT NULL, created_at text NOT NULL DEFAULT now()::text
);
CREATE INDEX vis_credits_ledger_account_id_idx ON public.vis_credits_ledger(account_id);
CREATE TABLE public.vis_payments (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  stripe_session_id text NOT NULL UNIQUE, type text NOT NULL CHECK(type IN ('access','credits')),
  amount_cents integer NOT NULL CHECK(amount_cents >= 0), created_at text NOT NULL DEFAULT now()::text
);
CREATE TABLE public.vis_referrals (
  id serial PRIMARY KEY, referrer_account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  referred_account_id bigint NOT NULL UNIQUE REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','rewarded')),
  reward_usd numeric NOT NULL DEFAULT 10 CHECK(reward_usd >= 0),
  created_at text NOT NULL DEFAULT now()::text, rewarded_at timestamptz,
  -- Set when a referral will never be rewarded; its status stays 'pending'.
  ineligible_reason text,
  CHECK(referrer_account_id <> referred_account_id)
);
CREATE TABLE public.vis_audit_log (
  id serial PRIMARY KEY, account_id bigint NOT NULL REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  actor_email text, action text NOT NULL, description text NOT NULL, cost_usd numeric,
  created_at text NOT NULL DEFAULT now()::text
);
CREATE INDEX vis_audit_log_account_created_idx ON public.vis_audit_log(account_id,created_at DESC);
CREATE TABLE public.vis_calendly_connections (
  account_id bigint PRIMARY KEY REFERENCES public.vis_accounts(id) ON DELETE CASCADE,
  access_token text NOT NULL, refresh_token text NOT NULL, token_expires_at timestamptz NOT NULL,
  calendly_user_uri text NOT NULL, calendly_organization_uri text, calendly_name text,
  created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text
);
-- This helper avoids recursive membership RLS. It exposes only the current
-- caller's own membership and lives outside the API's public schema.
CREATE FUNCTION vis_private.is_member(aid bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT vis_private.current_user_id() IS NOT NULL AND EXISTS(SELECT 1 FROM public.vis_account_users WHERE account_id=aid AND user_id=vis_private.current_user_id())
$$;
REVOKE ALL ON FUNCTION vis_private.is_member(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION vis_private.is_member(bigint) TO authenticated;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='account_id' AND table_name LIKE 'vis\_%' ESCAPE '\' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY vis_tenant_isolation ON public.%I FOR ALL TO authenticated USING(vis_private.is_member(account_id)) WITH CHECK(vis_private.is_member(account_id))',t);
  END LOOP;
END $$;
ALTER TABLE public.vis_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_accounts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vis_accounts TO authenticated;
CREATE POLICY vis_tenant_isolation ON public.vis_accounts TO authenticated USING(vis_private.is_member(id)) WITH CHECK(vis_private.is_member(id));
ALTER TABLE public.vis_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_referrals FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vis_referrals TO authenticated;
CREATE POLICY vis_referrer_read ON public.vis_referrals FOR SELECT TO authenticated USING(vis_private.is_member(referrer_account_id));
REVOKE SELECT ON public.vis_calendly_connections FROM authenticated;
GRANT SELECT(account_id,calendly_user_uri,calendly_organization_uri,calendly_name,created_at,updated_at), DELETE ON public.vis_calendly_connections TO authenticated;
GRANT INSERT(audit_id,name),UPDATE(name,updated_at),DELETE ON public.vis_campaigns TO authenticated;
GRANT DELETE ON public.vis_audits,public.vis_businesses,public.vis_campaign_businesses TO authenticated;
GRANT INSERT(account_id,key,value),UPDATE(value) ON public.vis_settings TO authenticated;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
-- Derive child ownership from accessible parents; never trust a supplied account.
CREATE FUNCTION vis_private.derive_account() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE aid bigint; parent_audit bigint; business_audit bigint;
BEGIN
  IF TG_TABLE_NAME IN ('vis_businesses','vis_campaigns') THEN
    SELECT account_id INTO aid FROM public.vis_audits WHERE id=NEW.audit_id;
  ELSIF TG_TABLE_NAME='vis_campaign_businesses' THEN
    SELECT account_id,audit_id INTO aid,parent_audit FROM public.vis_campaigns WHERE id=NEW.campaign_id;
    SELECT audit_id INTO business_audit FROM public.vis_businesses WHERE id=NEW.business_id AND account_id=aid;
    IF business_audit IS NULL OR business_audit<>parent_audit THEN RAISE EXCEPTION 'business_does_not_belong_to_campaign_audit'; END IF;
  END IF;
  IF aid IS NULL THEN RAISE EXCEPTION 'parent_not_found'; END IF;
  NEW.account_id:=aid;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vis_private.derive_account() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER vis_businesses_derive_account BEFORE INSERT OR UPDATE ON public.vis_businesses FOR EACH ROW EXECUTE FUNCTION vis_private.derive_account();
CREATE TRIGGER vis_campaigns_derive_account BEFORE INSERT OR UPDATE ON public.vis_campaigns FOR EACH ROW EXECUTE FUNCTION vis_private.derive_account();
CREATE TRIGGER vis_campaign_businesses_derive_account BEFORE INSERT OR UPDATE ON public.vis_campaign_businesses FOR EACH ROW EXECUTE FUNCTION vis_private.derive_account();
CREATE FUNCTION public.vis_create_account_with_owner(account_name text,p_referral_code text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE aid bigint; referrer bigint;
BEGIN
  IF vis_private.current_user_id() IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  IF length(trim(account_name)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'invalid_account_name'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(vis_private.current_user_id()::text,0));
  IF EXISTS(SELECT 1 FROM public.vis_account_users WHERE user_id=vis_private.current_user_id() AND role='owner') THEN RAISE EXCEPTION 'you already own an account'; END IF;
  SELECT id INTO referrer FROM public.vis_accounts WHERE referral_code=p_referral_code;
  INSERT INTO public.vis_accounts(name,referred_by_account_id) VALUES(trim(account_name),referrer) RETURNING id INTO aid;
  INSERT INTO public.vis_account_users(account_id,user_id,role) VALUES(aid,vis_private.current_user_id(),'owner');
  IF referrer IS NOT NULL THEN INSERT INTO public.vis_referrals(referrer_account_id,referred_account_id) VALUES(referrer,aid); END IF;
  RETURN aid;
END $$;
REVOKE ALL ON FUNCTION public.vis_create_account_with_owner(text,text) FROM PUBLIC,anon,authenticated;
-- Revoked legacy signatures retained solely for the existing upgrade's contract.
-- Their bodies delegate to the hardened functions installed immediately after this baseline.
CREATE FUNCTION public.vis_enqueue_job(p_type text,p_target_id bigint) RETURNS bigint LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RETURN public.vis_enqueue_job_guarded(p_type,p_target_id); END $$;
CREATE FUNCTION public.vis_claim_job() RETURNS SETOF public.vis_jobs LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RETURN QUERY SELECT * FROM public.vis_claim_job_v2(); END $$;
CREATE FUNCTION public.vis_start_trial() RETURNS void LANGUAGE plpgsql SET search_path='' AS $$ DECLARE aid bigint; BEGIN SELECT account_id INTO aid FROM public.vis_account_users WHERE user_id=vis_private.current_user_id() AND role='owner' LIMIT 1; PERFORM public.vis_start_trial_for_account(aid); END $$;
REVOKE ALL ON FUNCTION public.vis_enqueue_job(text,bigint),public.vis_claim_job(),public.vis_start_trial() FROM PUBLIC,anon,authenticated;

-- Upgrade an existing Visibility Studio schema; do not apply to unrelated projects.
-- Existing vis_* definitions must be exported and reviewed before production rollout.
create table public.vis_platform_admins (
  user_id uuid primary key references public.vis_users(id) on delete cascade
);
alter table public.vis_platform_admins enable row level security;
revoke all on public.vis_platform_admins from public, anon, authenticated;
-- Preserve the existing operator owners, not their invited members.
insert into public.vis_platform_admins (user_id)
select distinct au.user_id from public.vis_account_users au
join public.vis_accounts a on a.id = au.account_id
where a.is_platform_admin and au.role = 'owner';
insert into public.vis_platform_admins (user_id)
select id from public.vis_users
where lower(email) = 'viraladmediacontent@gmail.com'
  and email_confirmed_at is not null
  and disabled_at is null
on conflict (user_id) do nothing;

create table public.vis_team_invites (
  account_id bigint not null references public.vis_accounts(id) on delete cascade,
  email text not null,
  invited_by uuid not null references public.vis_users(id),
  created_at timestamptz not null default now(),
  primary key (account_id, email)
);
alter table public.vis_team_invites enable row level security;
revoke all on public.vis_team_invites from public, anon, authenticated;
-- Application service routes alone create/accept invitations after authorization.
revoke insert, update, delete on public.vis_account_users from anon, authenticated;

alter table public.vis_jobs add column reserved_usd numeric not null default 0 check (reserved_usd >= 0);
create index vis_jobs_account_status_idx on public.vis_jobs (account_id, status);
create index vis_businesses_account_id_idx on public.vis_businesses (account_id, id desc);
create index vis_audits_account_id_idx on public.vis_audits (account_id, id desc);
create index vis_campaigns_account_id_idx on public.vis_campaigns (account_id, id desc);

-- Active account is a server-validated JWT claim. Direct PostgREST retains membership
-- isolation; this RESTRICTIVE policy can only narrow, never broaden existing policies.
do $$
declare t text;
begin
  for t in select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'account_id' and table_name like 'vis\_%' escape '\'
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy vis_active_account on public.%I as restrictive for all to authenticated using (
      nullif(vis_private.current_claims()->>''vis_account_id'', '''') is null or account_id = (vis_private.current_claims()->>''vis_account_id'')::bigint
    ) with check (nullif(vis_private.current_claims()->>''vis_account_id'', '''') is null or account_id = (vis_private.current_claims()->>''vis_account_id'')::bigint)', t);
  end loop;
end $$;
create policy vis_active_account on public.vis_accounts as restrictive for all to authenticated
  using (nullif(vis_private.current_claims()->>'vis_account_id', '') is null or id = (vis_private.current_claims()->>'vis_account_id')::bigint)
  with check (nullif(vis_private.current_claims()->>'vis_account_id', '') is null or id = (vis_private.current_claims()->>'vis_account_id')::bigint);

-- Build payloads from authorized targets, with access, credit reservations,
-- queue bounds and account-level serialization.
create function public.vis_enqueue_job_guarded(p_type text, p_target_id bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare aid bigint; reservation numeric; available numeric; jid bigint; target bigint; body text;
begin
  if vis_private.current_user_id() is null then raise exception 'unauthorized'; end if;
  if p_type = 'run_audit' then
    select account_id, target_count into aid, target from public.vis_audits where id = p_target_id;
    reservation := 1 + coalesce(target, 0);
  elsif p_type in ('build_redesign', 'create_booking_link') then
    select account_id into aid from public.vis_campaign_businesses where id = p_target_id;
    reservation := case when p_type = 'build_redesign' then 1 else 0.1 end;
  else raise exception 'invalid_job_type'; end if;
  if p_type='run_audit' and (target is null or target not between 1 and 50) then raise exception 'invalid_target_count'; end if;
  if aid is null or not exists (select 1 from public.vis_account_users where account_id=aid and user_id=vis_private.current_user_id()) then
    raise exception 'unauthorized';
  end if;
  if nullif(vis_private.current_claims()->>'vis_account_id','') is not null and aid <> (vis_private.current_claims()->>'vis_account_id')::bigint then raise exception 'unauthorized'; end if;
  perform id from public.vis_accounts where id=aid for update;
  if not exists (select 1 from public.vis_accounts where id=aid and (access_granted or trial_ends_at > now())) then
    raise exception 'access_required';
  end if;
  if exists (select 1 from public.vis_jobs where account_id=aid and type=p_type and status in ('pending','running')
    and coalesce((payload::json->>'campaign_business_id')::bigint, (payload::json->>'audit_id')::bigint)=p_target_id) then
    raise exception 'already_queued';
  end if;
  if (select count(*) from public.vis_jobs where account_id=aid and status in ('pending','running')) >= 150 then
    raise exception 'queue_limit';
  end if;
  select coalesce(sum(delta_usd),0) into available from public.vis_credits_ledger where account_id=aid;
  available := available - (select coalesce(sum(reserved_usd),0) from public.vis_jobs where account_id=aid and status in ('pending','running'));
  if available < reservation then raise exception 'insufficient_available_credits'; end if;
  if p_type = 'run_audit' then
    body := json_build_object('audit_id',p_target_id)::text;
    update public.vis_audits set status='queued', error=null, updated_at=now()::text where id=p_target_id;
  else
    select json_build_object('campaign_business_id',cb.id,'campaign_id',cb.campaign_id,'business_id',cb.business_id,'audit_id',c.audit_id)::text
    into body from public.vis_campaign_businesses cb join public.vis_campaigns c on c.id=cb.campaign_id where cb.id=p_target_id;
    if p_type = 'build_redesign' then
      update public.vis_campaign_businesses set redesign_status='pending', redesign_error=null, updated_at=now()::text where id=p_target_id;
    else
      update public.vis_campaign_businesses set booking_status='pending', booking_error=null, updated_at=now()::text where id=p_target_id;
    end if;
  end if;
  insert into public.vis_jobs (account_id,type,payload,reserved_usd) values (aid,p_type,body,reservation) returning id into jid;
  return jid;
end $$;
revoke all on function public.vis_enqueue_job_guarded(text,bigint) from public, anon;
grant execute on function public.vis_enqueue_job_guarded(text,bigint) to authenticated;
revoke all on function public.vis_enqueue_job(text,bigint) from public, anon, authenticated;

-- Claim tokens are the monotonically incrementing attempts column. Six-minute
-- reclaim is longer than the 300-second function limit; late writers are fenced.
create function public.vis_claim_job_v2() returns setof public.vis_jobs
language plpgsql security definer set search_path = '' as $$
begin
  with expired as (
    update public.vis_jobs set status='error', result='Worker exceeded retry limit', reserved_usd=0, updated_at=now()::text
    where status='running' and updated_at::timestamptz < now()-interval '6 minutes' and attempts>=5
    returning type, payload
  ), audits as (
    update public.vis_audits a set status='error', error='Worker exceeded retry limit', updated_at=now()::text
    where a.status in ('queued','running') and exists (select 1 from expired j where j.type='run_audit'
      and (j.payload::json->>'audit_id')::bigint=a.id) returning a.id
  ), redesigns as (
    update public.vis_campaign_businesses cb set redesign_status='error', redesign_error='Worker exceeded retry limit', updated_at=now()::text
    where cb.redesign_status in ('pending','running') and exists (select 1 from expired j where j.type='build_redesign'
      and (j.payload::json->>'campaign_business_id')::bigint=cb.id) returning cb.id
  )
  update public.vis_campaign_businesses cb set booking_status='error', booking_error='Worker exceeded retry limit', updated_at=now()::text
    where cb.booking_status in ('pending','running') and exists (select 1 from expired j where j.type='create_booking_link'
      and (j.payload::json->>'campaign_business_id')::bigint=cb.id);
  return query update public.vis_jobs set status='running', attempts=attempts+1, updated_at=now()::text
    where id=(select id from public.vis_jobs where attempts<5 and
      (status='pending' or (status='running' and updated_at::timestamptz < now()-interval '6 minutes'))
      order by id for update skip locked limit 1) returning *;
end $$;
revoke all on function public.vis_claim_job_v2() from public, anon, authenticated;
revoke all on function public.vis_claim_job() from public, anon, authenticated;
-- Postgres worker connection owns execution, not public API clients.
revoke insert, update, delete, truncate on public.vis_jobs from anon, authenticated;
drop policy if exists vis_tenant_isolation on public.vis_jobs;
create policy vis_jobs_member_read on public.vis_jobs for select to authenticated using (
  exists (select 1 from public.vis_account_users au where au.account_id=vis_jobs.account_id and au.user_id=vis_private.current_user_id())
);
revoke insert, update on public.vis_campaign_businesses from anon, authenticated;
grant insert (campaign_id, business_id) on public.vis_campaign_businesses to authenticated;
grant update (stage, updated_at) on public.vis_campaign_businesses to authenticated;

-- Billing and operator flags are never client writable, even through PostgREST.
revoke insert, update, delete on public.vis_accounts from anon, authenticated;
revoke insert, update, delete on public.vis_credits_ledger from anon, authenticated;
revoke insert, update, delete on public.vis_payments from anon, authenticated;
revoke insert, update, delete on public.vis_referrals from anon, authenticated;

-- Serialize legacy onboarding to keep the one-owned-account check atomic.
create function public.vis_create_account_guarded(account_name text, p_referral_code text default null)
returns bigint language plpgsql security definer set search_path='' as $$
begin
  if vis_private.current_user_id() is null then raise exception 'unauthorized'; end if;
  if length(trim(account_name)) not between 1 and 200 then raise exception 'invalid_account_name'; end if;
  perform pg_advisory_xact_lock(hashtextextended(vis_private.current_user_id()::text, 0));
  return public.vis_create_account_with_owner(account_name,p_referral_code);
end $$;
revoke all on function public.vis_create_account_with_owner(text,text) from public,anon,authenticated;
revoke all on function public.vis_create_account_guarded(text,text) from public,anon;
grant execute on function public.vis_create_account_guarded(text,text) to authenticated;

-- Keep trial history independent of deletable memberships/accounts, with the
-- signals each trial was granted on.
create table public.vis_trial_claims(
  user_id uuid primary key, account_id bigint unique not null, claimed_at timestamptz not null default now(),
  network_key text, mailbox_key text
);
create index vis_trial_claims_network_idx on public.vis_trial_claims (network_key, claimed_at);
create index vis_trial_claims_mailbox_idx on public.vis_trial_claims (mailbox_key);
alter table public.vis_trial_claims enable row level security;
revoke all on public.vis_trial_claims from public,anon,authenticated;
insert into public.vis_trial_claims(user_id,account_id)
select distinct on (au.user_id) au.user_id,a.id from public.vis_accounts a
join public.vis_account_users au on au.account_id=a.id and au.role='owner'
where a.trial_ends_at is not null order by au.user_id,a.id on conflict do nothing;

-- What the server saw when a user asked for a trial. The trial function reads
-- it, so the limits never depend on a value the caller passes in.
CREATE TABLE vis_private.trial_signals (
  user_id uuid PRIMARY KEY,
  network_key text,
  mailbox_key text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vis_private.trial_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.trial_signals FROM PUBLIC, anon, authenticated;

-- The limits themselves, in one row an operator can change without a deploy:
--   UPDATE vis_private.trial_limits SET daily_free_credit_usd = 500;
CREATE TABLE vis_private.trial_limits (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Trials one network may start inside the window below.
  trials_per_network integer NOT NULL DEFAULT 5 CHECK (trials_per_network >= 0),
  network_window_days integer NOT NULL DEFAULT 30 CHECK (network_window_days > 0),
  -- Starter and referral credit handed out across all accounts per 24 hours.
  daily_free_credit_usd numeric NOT NULL DEFAULT 200 CHECK (daily_free_credit_usd >= 0),
  referral_rewards_per_referrer integer NOT NULL DEFAULT 20 CHECK (referral_rewards_per_referrer >= 0),
  referral_rewards_per_day integer NOT NULL DEFAULT 5 CHECK (referral_rewards_per_day >= 0)
);
INSERT INTO vis_private.trial_limits DEFAULT VALUES;
ALTER TABLE vis_private.trial_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.trial_limits FROM PUBLIC, anon, authenticated;

-- One trial per mailbox, a cap per network, a platform-wide daily budget for
-- free credit, and caps on referral rewards. A refused trial changes nothing,
-- so it can be asked for again. Keep this body identical to the one in
-- 006_alerts_and_signup_guard.sql.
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
revoke all on function public.vis_start_trial() from public,anon,authenticated;
revoke all on function public.vis_start_trial_for_account(bigint) from public,anon;
grant execute on function public.vis_start_trial_for_account(bigint) to authenticated;

-- Research artifacts and audit execution status are worker-owned.
revoke insert, update on public.vis_businesses from anon,authenticated;
grant update (crm_status,updated_at) on public.vis_businesses to authenticated;
revoke insert, update on public.vis_audits from anon,authenticated;
grant insert (query,category,location,target_count,notes,account_id) on public.vis_audits to authenticated;
grant update (query,category,location,target_count,notes,updated_at) on public.vis_audits to authenticated;
alter table public.vis_audits add constraint vis_audits_target_bound check (target_count between 1 and 50);
create function public.vis_guard_queued_audit() returns trigger language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' and old.status in ('queued','running') and
    (new.query,new.category,new.location,new.target_count,new.notes) is distinct from
    (old.query,old.category,old.location,old.target_count,old.notes) then raise exception 'audit_is_active'; end if;
  return new;
end $$;
create trigger vis_guard_queued_audit before update on public.vis_audits for each row execute function public.vis_guard_queued_audit();

-- Worker discovery creates child jobs using payload.audit_id. Derive ownership
-- from the persisted audit, rather than trusting a payload account identifier.
CREATE FUNCTION vis_private.derive_job_account() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE aid bigint; body jsonb;
BEGIN
 body:=NEW.payload::jsonb;
 IF NEW.type IN ('run_audit','audit_business') THEN
  SELECT account_id INTO aid FROM public.vis_audits WHERE id=(body->>'audit_id')::bigint;
 ELSIF NEW.type IN ('build_redesign','create_booking_link') THEN
  SELECT account_id INTO aid FROM public.vis_campaign_businesses WHERE id=(body->>'campaign_business_id')::bigint;
 ELSE RAISE EXCEPTION 'invalid_job_type'; END IF;
 IF aid IS NULL THEN RAISE EXCEPTION 'job_target_not_found'; END IF;
 IF NEW.account_id IS NOT NULL AND NEW.account_id<>aid THEN RAISE EXCEPTION 'job_account_mismatch'; END IF;
 NEW.account_id:=aid;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vis_private.derive_job_account() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER vis_jobs_derive_account BEFORE INSERT ON public.vis_jobs
FOR EACH ROW EXECUTE FUNCTION vis_private.derive_job_account();

CREATE TABLE public.vis_push_vapid_keys (
  id integer PRIMARY KEY CHECK (id = 1),
  public_key text NOT NULL,
  private_jwk text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vis_push_vapid_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_push_vapid_keys FROM PUBLIC, anon, authenticated;

CREATE TABLE public.vis_push_subscriptions (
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
CREATE INDEX vis_push_subscriptions_account_idx ON public.vis_push_subscriptions (account_id);
ALTER TABLE public.vis_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vis_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vis_push_subscriptions TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.vis_push_subscriptions_id_seq TO authenticated;
CREATE POLICY vis_tenant_isolation ON public.vis_push_subscriptions
  FOR ALL TO authenticated
  USING (vis_private.is_member(account_id) AND user_id = vis_private.current_user_id())
  WITH CHECK (vis_private.is_member(account_id) AND user_id = vis_private.current_user_id());

-- Operator alerts. One row per kind of problem, not per event: a repeat raises
-- the count and reopens the row. Read and written only by the server's own
-- connection.
CREATE TABLE public.vis_operator_alerts (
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
CREATE TABLE vis_private.rate_limits (
  bucket text NOT NULL,
  subject text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket, subject, window_start)
);
CREATE INDEX rate_limits_window_idx ON vis_private.rate_limits (window_start);
ALTER TABLE vis_private.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vis_private.rate_limits FROM PUBLIC, anon, authenticated;

COMMIT;
