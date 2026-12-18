-- 048_tenders.sql — Tender portal: vendors register on www.artpark.in/tenders, a
-- tender admin approves them and issues tenders, approved vendors submit bids.
-- All new tables: RLS on with no policies (service-role only, like 029/033).
-- Idempotent: safe to run twice.

begin;

-- 1. New roles: tender_admin (staff) and vendor (external supplier).
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
     where conrelid = 'public.user_roles'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format('alter table public.user_roles drop constraint %I', r.conname);
  end loop;
  alter table public.user_roles add constraint user_roles_role_check
    check (role in ('applicant','founder','reviewer','mentor','leadership','admin','jury','tender_admin','vendor'));
end $$;

-- 2. Vendors: one row per vendor account (auth user).
create table if not exists public.vendors (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null unique references auth.users(id) on delete cascade,
  status                text not null default 'pending'
                          check (status in ('pending','approved','rejected','suspended')),
  -- company
  legal_name            text not null,
  trade_name            text,
  entity_type           text not null,
  year_incorporated     int,
  cin                   text,
  website               text,
  -- tax + address
  gstin                 text,
  pan                   text not null,
  address_line          text not null,
  city                  text not null,
  state                 text not null,
  pincode               text not null,
  country               text not null default 'India',
  -- domains
  categories            text[] not null default '{}',
  capabilities          text,
  -- size
  turnover              jsonb not null default '[]'::jsonb,   -- [{fy:'2023-24', amount_inr: 1234567}]
  employees             int,
  -- status claims
  msme_udyam            text,
  dpiit_number          text,
  mii_class             text check (mii_class is null or mii_class in ('class1','class2','non_local')),
  -- contacts
  contact_name          text not null,
  contact_designation   text,
  contact_email         text not null,
  contact_phone         text not null,
  alt_contact_name      text,
  alt_contact_email     text,
  alt_contact_phone     text,
  -- bank
  bank_account_name     text,
  bank_account_number   text,
  bank_ifsc             text,
  bank_name             text,
  -- documents: {gst_certificate: {path,name,mime,size,uploaded_at}, pan_card: …,
  --             incorporation_certificate, udyam_certificate, dpiit_certificate, cancelled_cheque}
  documents             jsonb not null default '{}'::jsonb,
  -- declarations
  decl_not_debarred     boolean not null default false,
  decl_no_conflict      boolean not null default false,
  decl_truthful         boolean not null default false,
  -- review
  review_note           text,
  reviewed_by           uuid references auth.users(id),
  reviewed_at           timestamptz,
  submitted_at          timestamptz not null default now(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists idx_vendors_status on public.vendors(status);
create unique index if not exists uq_vendors_gstin on public.vendors(upper(gstin)) where gstin is not null and gstin <> '';

-- 3. Tenders.
create table if not exists public.tenders (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique,
  tender_no         text,
  kind              text not null default 'tender' check (kind in ('tender','rfp','eoi')),
  title             text not null,
  category          text not null default 'Equipment',
  summary           text,
  eligibility       text,
  submission_mode   text,
  note              text,
  status            text not null default 'draft'
                      check (status in ('draft','published','closed','awarded','cancelled')),
  phase             int not null default 0 check (phase between 0 and 4),
  no_prebid         boolean not null default false,
  published_on      date,
  prebid_at         timestamptz,
  prebid_venue      text,
  bid_due_at        timestamptz,
  tech_open_at      timestamptz,
  fin_open_at       timestamptz,
  emd_amount        numeric,
  emd_note          text,
  tender_fee        numeric,
  estimated_value   numeric,
  contact_name      text,
  contact_email     text,
  contact_phone     text,
  award_note        text,
  extracted         jsonb,          -- raw AI extraction from the tender PDF
  created_by        uuid references auth.users(id),
  published_by      uuid references auth.users(id),
  published_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_tenders_status on public.tenders(status);

-- 4. Tender documents (tender doc, corrigenda, minutes, results).
create table if not exists public.tender_documents (
  id            uuid primary key default gen_random_uuid(),
  tender_id     uuid not null references public.tenders(id) on delete cascade,
  label         text not null,
  role          text not null check (role in ('tender','result','other')),
  kind          text not null default 'PDF',          -- PDF | DOCX | Drive | Doc | Link
  storage_path  text,                                  -- in bucket tender-documents
  href          text,                                  -- external link when not stored
  size          bigint,
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  check (storage_path is not null or href is not null)
);
create index if not exists idx_tender_documents_tender on public.tender_documents(tender_id);

-- 5. Bids: one per (tender, vendor).
create table if not exists public.tender_bids (
  id              uuid primary key default gen_random_uuid(),
  tender_id       uuid not null references public.tenders(id) on delete cascade,
  vendor_id       uuid not null references public.vendors(id) on delete cascade,
  status          text not null default 'submitted' check (status in ('submitted','withdrawn')),
  quoted_amount   numeric,
  note            text,
  files           jsonb not null default '[]'::jsonb,  -- [{kind:'technical'|'financial'|'other', path,name,mime,size,uploaded_at}]
  submitted_at    timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tender_id, vendor_id)
);
create index if not exists idx_tender_bids_tender on public.tender_bids(tender_id);

alter table public.vendors          enable row level security;
alter table public.tenders          enable row level security;
alter table public.tender_documents enable row level security;
alter table public.tender_bids      enable row level security;

-- 6. Private storage buckets. Browsers upload straight to them through
--    signed upload URLs (the 6 MB API Gateway/Lambda body cap rules out
--    proxying files), so the bucket-level size limit is the hard ceiling:
--    20 MB = the largest per-file cap the API enforces (bid PDFs, tender
--    documents; KYC files are held to 10 MB by the API).
insert into storage.buckets (id, name, public, file_size_limit) values
  ('tender-documents', 'tender-documents', false, 20971520),
  ('vendor-files', 'vendor-files', false, 20971520)
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit;

-- 7. Tender Admin: nirav@artpark.in only.
insert into public.user_roles (user_id, role, granted_by)
select p.id, 'tender_admin', p.id from public.profiles p where lower(p.email) = 'nirav@artpark.in'
on conflict (user_id, role) do nothing;

commit;
