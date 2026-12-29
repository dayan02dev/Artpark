-- 050_applications_2027.sql — cohort years, the RDI extension of VIP, re-apply gate.
--
--   1. application_cohorts: one row per cohort year; the open row drives intake
--      (with the TIR/SIP_SUBMISSIONS_CLOSED env vars as a kill switch on top).
--   2. cohort_year on tir_applications, sip_applications and batches, back-filled
--      from submitted_at (else created_at). All existing rows are 2026.
--   3. Display IDs carry the cohort year: submit allocates display_seq in
--      [YY001, YY999] per track (allocate_display_seq). Drafts move to their own
--      sequence (1000001+) so they never hold a year number. Already-submitted
--      rows keep their IDs unchanged.
--   4. RDI Scheme answers on sip_applications (an RDI application is a VIP
--      application with rdi_apply = 'Yes'; no new track).
--   5. AI extraction of the RDI project document lives on ai_screening, apart
--      from the applicant's own answers.
--   6. reapply_overrides: admin overrides of the 4-month gate, each with a reason.
--   7. admin_decisions.applicant_feedback: feedback the admin chose to share.
--   8. DPIIT answer values from the new wizard ('Yes — DPIIT recognised' / 'Not yet').
--
-- Additive only: no column is dropped and no existing answer is rewritten.
-- Reverse with 050_applications_2027_down.sql. Idempotent.

begin;

-- 1. Cohorts -------------------------------------------------------------------
create table if not exists public.application_cohorts (
  year           integer primary key check (year between 2020 and 2100),
  state          text not null default 'closed' check (state in ('open','in_review','closed')),
  tir_open       boolean not null default false,
  sip_open       boolean not null default false,
  opens_at       timestamptz,
  closes_at      timestamptz,
  next_opens_on  date,
  updated_at     timestamptz not null default now()
);
alter table public.application_cohorts enable row level security;
-- At most one open cohort.
create unique index if not exists application_cohorts_one_open
  on public.application_cohorts ((true)) where state = 'open';

insert into public.application_cohorts (year, state) values (2026, 'in_review')
  on conflict (year) do nothing;
-- 2027 starts closed; intake opens by setting state='open', tir_open/sip_open.
insert into public.application_cohorts (year, state) values (2027, 'closed')
  on conflict (year) do nothing;

-- 2. cohort_year -----------------------------------------------------------------
alter table public.tir_applications add column if not exists cohort_year integer;
alter table public.sip_applications add column if not exists cohort_year integer;
alter table public.batches          add column if not exists cohort_year integer;

update public.tir_applications
   set cohort_year = extract(year from coalesce(submitted_at, created_at) at time zone 'Asia/Kolkata')::int
 where cohort_year is null;
update public.sip_applications
   set cohort_year = extract(year from coalesce(submitted_at, created_at) at time zone 'Asia/Kolkata')::int
 where cohort_year is null;
update public.batches
   set cohort_year = extract(year from created_at at time zone 'Asia/Kolkata')::int
 where cohort_year is null;

create index if not exists tir_applications_cohort_status_idx
  on public.tir_applications (cohort_year, status) where status <> 'draft';
create index if not exists sip_applications_cohort_status_idx
  on public.sip_applications (cohort_year, status) where status <> 'draft';

-- 3. Display IDs -----------------------------------------------------------------
create sequence if not exists public.tir_draft_seq start with 1000001;
create sequence if not exists public.sip_draft_seq start with 1000001;
alter table public.tir_applications alter column display_seq set default nextval('public.tir_draft_seq');
alter table public.sip_applications alter column display_seq set default nextval('public.sip_draft_seq');
-- Drafts give up their year-looking numbers (never shown to staff).
update public.tir_applications set display_seq = nextval('public.tir_draft_seq')
 where status = 'draft' and display_seq < 1000000;
update public.sip_applications set display_seq = nextval('public.sip_draft_seq')
 where status = 'draft' and display_seq < 1000000;

-- Allocate the next YYNNN number for a track and cohort year. Numbering starts
-- at YY001 and continues after the highest number already used in that range
-- (TIR 2027 therefore continues after the legacy TIR-27xxx IDs of 2026).
create or replace function public.allocate_display_seq(p_track text, p_year integer)
returns integer language plpgsql as $$
declare
  lo integer := (p_year % 100) * 1000;
  hi integer := lo + 999;
  cur integer;
begin
  if p_track not in ('tir','sip') then raise exception 'bad track %', p_track; end if;
  perform pg_advisory_xact_lock(hashtext('display_seq:' || p_track || ':' || p_year));
  if p_track = 'tir' then
    select max(display_seq) into cur from public.tir_applications where display_seq between lo + 1 and hi;
  else
    select max(display_seq) into cur from public.sip_applications where display_seq between lo + 1 and hi;
  end if;
  cur := coalesce(cur, lo) + 1;
  if cur > hi then raise exception 'display id range for % % is full', p_track, p_year; end if;
  return cur;
end $$;

-- Stamp a just-submitted row with its cohort year and a year display number.
-- Keeps the row's number if it is already in that year's range (re-stamp safe).
create or replace function public.stamp_submission(p_track text, p_id uuid, p_year integer)
returns integer language plpgsql as $$
declare
  lo integer := (p_year % 100) * 1000;
  cur integer;
  nxt integer;
begin
  if p_track = 'tir' then
    select display_seq into cur from public.tir_applications where id = p_id for update;
  elsif p_track = 'sip' then
    select display_seq into cur from public.sip_applications where id = p_id for update;
  else
    raise exception 'bad track %', p_track;
  end if;
  if cur is null then raise exception 'application % not found', p_id; end if;
  if cur between lo + 1 and lo + 999 then
    nxt := cur;
  else
    nxt := public.allocate_display_seq(p_track, p_year);
  end if;
  if p_track = 'tir' then
    update public.tir_applications set cohort_year = p_year, display_seq = nxt where id = p_id;
  else
    update public.sip_applications set cohort_year = p_year, display_seq = nxt where id = p_id;
  end if;
  return nxt;
end $$;

-- 4. RDI Scheme answers ----------------------------------------------------------
alter table public.sip_applications
  add column if not exists rdi_apply            text,
  add column if not exists rdi_private_capital  text,
  add column if not exists rdi_investors        jsonb not null default '[]'::jsonb,
  add column if not exists rdi_total_raise      bigint,
  add column if not exists rdi_valuation        bigint,
  add column if not exists rdi_project_file     jsonb;

alter table public.sip_applications drop constraint if exists sip_rdi_apply_check;
alter table public.sip_applications add constraint sip_rdi_apply_check
  check (rdi_apply is null or rdi_apply in ('Yes','No'));
alter table public.sip_applications drop constraint if exists sip_rdi_private_capital_check;
alter table public.sip_applications add constraint sip_rdi_private_capital_check
  check (rdi_private_capital is null or rdi_private_capital in ('Yes','No'));
alter table public.sip_applications drop constraint if exists sip_rdi_investors_cap;
alter table public.sip_applications add constraint sip_rdi_investors_cap
  check (jsonb_typeof(rdi_investors) = 'array' and jsonb_array_length(rdi_investors) <= 20);
alter table public.sip_applications drop constraint if exists sip_rdi_money_positive;
alter table public.sip_applications add constraint sip_rdi_money_positive
  check ((rdi_total_raise is null or rdi_total_raise > 0) and (rdi_valuation is null or rdi_valuation > 0));

create index if not exists sip_applications_rdi_idx
  on public.sip_applications (cohort_year) where rdi_apply = 'Yes' and status <> 'draft';

-- 8. DPIIT values (the old 'Yes' literal had a stray line break, so no one could
--    store Yes; keep the legacy 'No — not yet' rows valid).
alter table public.sip_applications drop constraint if exists sip_basic_dpiit_registered_check;
alter table public.sip_applications add constraint sip_basic_dpiit_registered_check
  check (basic_dpiit_registered is null or basic_dpiit_registered in
         ('Yes — DPIIT recognised', 'Not yet', 'Yes — we''re DPIIT recognised', 'No — not yet'));

-- 5. AI extraction of the RDI project document -------------------------------------
alter table public.ai_screening
  add column if not exists rdi_extraction jsonb,
  add column if not exists rdi_flags      jsonb;

-- 6. Re-apply overrides -------------------------------------------------------------
create table if not exists public.reapply_overrides (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  track       text not null check (track in ('tir','sip')),
  reason      text not null check (length(btrim(reason)) >= 5),
  granted_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  used_at     timestamptz,
  used_application_id uuid
);
alter table public.reapply_overrides enable row level security;
create index if not exists reapply_overrides_open_idx
  on public.reapply_overrides (user_id, track) where used_at is null;

-- 7. Shared decision feedback ---------------------------------------------------------
alter table public.admin_decisions add column if not exists applicant_feedback text;

commit;

notify pgrst, 'reload schema';
