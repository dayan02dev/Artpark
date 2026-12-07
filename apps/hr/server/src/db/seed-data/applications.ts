/**
 * Demo application fixtures — the (candidate, role) pairs the seed turns into REAL applications so the
 * HR ranked view looks alive out of the box. These are SEED work (a demo needs populated data), not a
 * throwaway hack: each pair is created through the real scoring path (the seed snapshots the
 * candidate's live profile and computes the FIT breakdown with the frozen 2.A.1 scorer), so the
 * ApplicationsReceived list shows genuine scores, breakdowns, and reasons — nothing hand-faked.
 *
 * The pairs were chosen from the actual scorer output (see PHASE2_STATE.md) to give a spread across
 * three roles: several ≥70 "Matched" rows, some mid, some low. The hand-verified anchors are included:
 *   • c01 (Priya Sharma) → r09 (Perception Engineer) = 96  ✓
 *   • c02 → r01 (CV Intern) = 74  ✓ (the demo brief's "74 vs r01"; there is no "Arjun" in the v8 set)
 * `whyMessage` is a short candidate note so the card + modal render a "why this role" line.
 */

/** One seeded application: a (candidate, role) pair plus an optional candidate note. */
export interface DemoApplication {
  candidateId: string;
  roleId: string;
  whyMessage?: string;
}

/**
 * The demo applications. Expected scores (from the frozen scorer) are noted per row for the reader;
 * the seed computes them for real, so these comments are documentation, not data.
 */
export const DEMO_APPLICATIONS: readonly DemoApplication[] = [
  // ── r09 Perception Engineer — a strong Matched cluster down to a clear low ──
  {
    candidateId: 'c01',
    roleId: 'r09',
    whyMessage: 'Robotics + SLAM is exactly the work I want to do.',
  }, // 96 ✓
  {
    candidateId: 'c11',
    roleId: 'r09',
    whyMessage: 'I have shipped perception stacks on real robots.',
  }, // 91 ✓
  {
    candidateId: 'c04',
    roleId: 'r09',
    whyMessage: 'Keen to move deeper into robotics perception.',
  }, // 86 ✓
  {
    candidateId: 'c08',
    roleId: 'r09',
    whyMessage: 'Strong fundamentals, looking to pivot into robotics.',
  }, // 67 mid
  {
    candidateId: 'c05',
    roleId: 'r09',
    whyMessage: 'Exploring robotics from a software background.',
  }, // 55 mid
  { candidateId: 'c03', roleId: 'r09' }, // 29 low

  // ── r12 Full Stack Developer — several Matched, one mid, one low ──
  {
    candidateId: 'c07',
    roleId: 'r12',
    whyMessage: 'Full-stack is my home turf — excited about the talent engine.',
  }, // 92 ✓
  { candidateId: 'c10', roleId: 'r12', whyMessage: 'I love building internal tools end to end.' }, // 88 ✓
  { candidateId: 'c13', roleId: 'r12' }, // 76 ✓
  { candidateId: 'c16', roleId: 'r12' }, // 69 mid
  { candidateId: 'c06', roleId: 'r12' }, // 45 low

  // ── r01 Computer Vision Intern — includes the hand-verified c02:74 ──
  {
    candidateId: 'c02',
    roleId: 'r01',
    whyMessage: 'Deep-learning CV on clinical data is my dream internship.',
  }, // 74 ✓
  { candidateId: 'c15', roleId: 'r01' }, // 71 ✓
  { candidateId: 'c10', roleId: 'r01' }, // 63 mid
  { candidateId: 'c07', roleId: 'r01' }, // 52 low
];

/**
 * One LEGACY name+email application against a live role — a candidate who applied before CS3.5 made
 * a live profile mandatory to apply, so the seed stores a profile-incomplete FIT placeholder (score
 * 0, `profileIncomplete: true`). CS3.5 FROZE this shape: no new such application can be created (the
 * public quick-apply endpoint is gone), but the demo keeps ONE so the honest "Profile incomplete"
 * state still renders in ApplicationsReceived. Purely a historical fixture.
 */
export const DEMO_LEGACY_INCOMPLETE_APPLY = {
  name: 'Aditya Nair',
  email: 'aditya.nair@example.com',
  roleId: 'r09',
} as const;
