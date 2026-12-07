/**
 * StatusBadge + STATUS_META — the Hiring-Engine status vocabulary layered on @artpark/ui's `Badge`.
 *
 * @artpark/ui ships the generic `Badge` (tone + dot); it does NOT ship a status→label→tone mapping,
 * so this ATS-specific vocabulary stays local (a candidate for promotion if other apps need it).
 * Extra note: the contract adds `paused` (a v1 lifecycle state not in v8) — the contract itself
 * specifies a "Paused" amber badge, so it's included here.
 */
import { Badge } from '@artpark/ui';
import type { ToneName } from '@artpark/ui';

export const STATUS_META: Record<string, { label: string; tone: ToneName }> = {
  // role / job posting
  live: { label: 'Live', tone: 'green' },
  draft: { label: 'Draft', tone: 'slate' },
  paused: { label: 'Paused', tone: 'amber' }, // v1 addition (contract), amber per the contract note
  closed: { label: 'Closed', tone: 'slate' },
  active: { label: 'Active', tone: 'green' },
  // requisition approvals (FIN.2 finance workstream). Tones per the task spec: submitted=amber
  // (awaiting finance), approved=green, changes_requested=red. `live` stays green in this shared map
  // (its long-standing HR meaning "published & healthy"); the finance workstream's "live = blue"
  // convention is applied where the finance UI renders a live role (see LIVE_TONE below).
  submitted: { label: 'Awaiting approval', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  changes_requested: { label: 'Changes requested', tone: 'red' },
  declined: { label: 'Declined', tone: 'red' },
  // applications
  new: { label: 'New', tone: 'slate' },
  reviewed: { label: 'Reviewed', tone: 'amber' },
  shortlisted: { label: 'Shortlisted', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  // candidate pipeline
  applied: { label: 'Applied', tone: 'slate' },
  interviewing: { label: 'Interviewing', tone: 'blue' },
  hired: { label: 'Hired', tone: 'green' },
  // misc
  pending: { label: 'Pending', tone: 'amber' },
  open: { label: 'Open', tone: 'amber' },
};

export function StatusBadge({
  status,
  tone: toneOverride,
  label: labelOverride,
}: {
  status: string;
  tone?: ToneName;
  label?: string;
}) {
  const m = STATUS_META[status];
  return (
    <Badge tone={toneOverride ?? m?.tone ?? 'slate'}>{labelOverride ?? m?.label ?? status}</Badge>
  );
}
