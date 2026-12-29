-- 051_vip_memo_rdi.sql — RDI Scheme sections in generated VIP memos.
--
-- A memo of an RDI application (a VIP application with rdi_apply = 'Yes',
-- migration 050) carries four more sections after the ten of migration 047:
-- rdi_ask (round split), rdi_project (status findings, target, amount asked),
-- rdi_funds (use of funds per the RDI project document) and rdi_questions
-- (founder questions). The RDI project document is recorded as a memo input of
-- kind 'rdi_project'. Memos of other applications are unchanged.
--
-- Additive only (constraints widened). Idempotent.

begin;

alter table public.vip_memo_sections drop constraint if exists vip_memo_sections_section_key_check;
alter table public.vip_memo_sections add constraint vip_memo_sections_section_key_check
  check (section_key in
         ('what', 'why', 'product', 'tech', 'competitors',
          'market', 'team', 'milestones', 'funds', 'risks',
          'rdi_ask', 'rdi_project', 'rdi_funds', 'rdi_questions'));

alter table public.vip_memo_inputs drop constraint if exists vip_memo_inputs_kind_check;
alter table public.vip_memo_inputs add constraint vip_memo_inputs_kind_check
  check (kind in ('field', 'file', 'deck', 'template', 'traction',
                  'milestones', 'cap_table', 'patents', 'cv', 'rdi_project'));

commit;

notify pgrst, 'reload schema';
