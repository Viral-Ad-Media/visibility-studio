-- Idempotently grant platform superadmin to viraladmediacontent@gmail.com
-- on an existing Neon branch.
INSERT INTO public.vis_platform_admins (user_id)
SELECT id FROM public.vis_users
WHERE lower(email) = 'viraladmediacontent@gmail.com'
  AND email_confirmed_at IS NOT NULL
  AND disabled_at IS NULL
ON CONFLICT (user_id) DO NOTHING;
