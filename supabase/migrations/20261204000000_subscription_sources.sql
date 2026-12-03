-- Milestone (f): Scribe from several sources (docs/mobile/PLAN.md §5).
--
-- One row per user per source. Each source only ever writes its own row:
-- the Stripe webhook 'stripe', the RevenueCat webhook/sync 'app_store' and
-- 'play_store', admin comps 'manual'. The one subscriptions row every gate
-- reads is recomputed from these by the server (src/lib/subscription-sources.ts),
-- so a lapse in one source never downgrades a plan another source pays for.

CREATE TABLE IF NOT EXISTS public.subscription_sources (
  user_id                  uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  source                   text NOT NULL CHECK (source IN ('stripe', 'manual', 'app_store', 'play_store')),
  tier                     text NOT NULL,          -- 'draft' | 'scribe'
  status                   text NOT NULL,          -- the source's own status
  period_end               timestamptz,
  will_renew               boolean,
  external_customer_id     text,                   -- Stripe customer / RevenueCat app user id
  external_subscription_id text,                   -- Stripe subscription id / store transaction id
  product_id               text,                   -- Stripe price id / store product id
  comp_until               timestamptz,            -- manual only
  updated_at               timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, source)
);

CREATE INDEX IF NOT EXISTS subscription_sources_external_sub_idx
  ON public.subscription_sources (source, external_subscription_id)
  WHERE external_subscription_id IS NOT NULL;

ALTER TABLE public.subscription_sources ENABLE ROW LEVEL SECURITY;

-- The owner can read their own rows; only the service role writes.
DROP POLICY IF EXISTS "Users can read own subscription sources" ON public.subscription_sources;
CREATE POLICY "Users can read own subscription sources" ON public.subscription_sources
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.subscription_sources FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.subscription_sources FROM authenticated;
GRANT SELECT ON public.subscription_sources TO authenticated;
GRANT ALL ON public.subscription_sources TO service_role;

-- The resolved row may now be owned by a store.
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_source_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_plan_source_check
  CHECK (plan_source IN ('stripe', 'manual', 'app_store', 'play_store'));

-- Backfill: one source row per existing subscriptions row, from its
-- plan_source (the same mapping as sourceFromLegacyRow in
-- src/lib/subscription-sources.ts). Recomputing from it gives back the
-- current row unchanged. Users whose auth row is gone are skipped.
INSERT INTO public.subscription_sources
  (user_id, source, tier, status, period_end, will_renew,
   external_customer_id, external_subscription_id, product_id, comp_until, updated_at)
SELECT
  s.user_id,
  CASE WHEN s.plan_source = 'manual' THEN 'manual' ELSE 'stripe' END,
  CASE WHEN s.tier = 'scribe' THEN 'scribe' ELSE 'draft' END,
  CASE
    WHEN s.plan_source = 'manual' THEN CASE WHEN s.tier = 'scribe' THEN 'active' ELSE 'revoked' END
    ELSE COALESCE(NULLIF(s.status, ''), 'canceled')
  END,
  CASE WHEN s.plan_source = 'manual' THEN NULL ELSE s.current_period_end END,
  CASE WHEN s.plan_source = 'manual' THEN NULL ELSE NOT COALESCE(s.cancel_at_period_end, false) END,
  CASE WHEN s.plan_source = 'manual' THEN NULL ELSE s.stripe_customer_id END,
  CASE WHEN s.plan_source = 'manual' THEN NULL ELSE s.stripe_subscription_id END,
  CASE WHEN s.plan_source = 'manual' THEN NULL ELSE s.stripe_price_id END,
  CASE WHEN s.plan_source = 'manual' THEN s.comp_until ELSE NULL END,
  now()
FROM public.subscriptions s
JOIN auth.users u ON u.id = s.user_id
ON CONFLICT (user_id, source) DO NOTHING;
