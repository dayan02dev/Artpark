-- 050_applications_2027_down.sql — reverses 050_applications_2027.sql.
-- Drops only what 050 added. Rows submitted after 050 keep their YYNNN
-- display_seq (still unique); drafts keep their 1000001+ numbers.
-- WARNING: drops RDI answers, cohort years, AI RDI extraction, overrides and
-- shared feedback written since 050. Export them first if needed.

begin;

alter table public.admin_decisions drop column if exists applicant_feedback;
drop table if exists public.reapply_overrides;
alter table public.ai_screening drop column if exists rdi_extraction, drop column if exists rdi_flags;

alter table public.sip_applications drop constraint if exists sip_basic_dpiit_registered_check;
alter table public.sip_applications add constraint sip_basic_dpiit_registered_check
  check (basic_dpiit_registered is null or basic_dpiit_registered in ('Yes — we''re DPIIT recognised', 'No — not yet', 'Yes — DPIIT recognised', 'Not yet'));

drop index if exists public.sip_applications_rdi_idx;
alter table public.sip_applications
  drop constraint if exists sip_rdi_apply_check,
  drop constraint if exists sip_rdi_private_capital_check,
  drop constraint if exists sip_rdi_investors_cap,
  drop constraint if exists sip_rdi_money_positive,
  drop column if exists rdi_apply,
  drop column if exists rdi_private_capital,
  drop column if exists rdi_investors,
  drop column if exists rdi_total_raise,
  drop column if exists rdi_valuation,
  drop column if exists rdi_project_file;

drop function if exists public.stamp_submission(text, uuid, integer);
drop function if exists public.allocate_display_seq(text, integer);
alter table public.tir_applications alter column display_seq set default nextval('public.tir_display_seq');
alter table public.sip_applications alter column display_seq set default nextval('public.sip_display_seq');
-- Sequences stay: drafts still hold numbers from them.

drop index if exists public.tir_applications_cohort_status_idx;
drop index if exists public.sip_applications_cohort_status_idx;
alter table public.tir_applications drop column if exists cohort_year;
alter table public.sip_applications drop column if exists cohort_year;
alter table public.batches          drop column if exists cohort_year;

drop table if exists public.application_cohorts;

commit;

notify pgrst, 'reload schema';
