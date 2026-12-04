-- Generic action locks used to deduplicate concurrent identical writes.
--
-- The previous try_lock relied on pg_try_advisory_xact_lock, which is
-- released as soon as the RPC transaction commits, leaving the caller
-- unprotected. A short-lived table row keeps the lock for the whole
-- server action and expires so a crashed request cannot block forever.

CREATE TABLE IF NOT EXISTS public.action_locks (
  key text PRIMARY KEY,
  acquired_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.action_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.action_locks FROM anon, authenticated;

DROP FUNCTION IF EXISTS public.try_lock(integer);

CREATE OR REPLACE FUNCTION public.try_lock(
  p_key text,
  p_ttl_seconds integer DEFAULT 60
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.action_locks
   WHERE acquired_at < now() - make_interval(secs => p_ttl_seconds);

  INSERT INTO public.action_locks (key)
  VALUES (p_key)
  ON CONFLICT (key) DO NOTHING;

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_lock(p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.action_locks WHERE key = p_key;
END;
$$;
