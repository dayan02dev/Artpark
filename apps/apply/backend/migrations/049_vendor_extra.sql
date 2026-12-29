-- 049_vendor_extra.sql — vendors.extra: optional sign-up fields with no column of
-- their own (vendor_type, gst_registration, bank_branch, bank_account_type,
-- msme_registered, msme_category, decl_dpdp). Validated by the API (clean_vendor).
-- Idempotent: safe to run twice.

alter table public.vendors
  add column if not exists extra jsonb not null default '{}'::jsonb;

-- The sign-up wizard doesn't ask for the legal form; the API treats it as optional.
alter table public.vendors
  alter column entity_type drop not null;

notify pgrst, 'reload schema';
