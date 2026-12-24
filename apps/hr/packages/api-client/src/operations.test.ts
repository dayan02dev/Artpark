import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXCLUDED_V1_1_OPERATIONS, OPERATIONS } from './operations.js';

/**
 * THE DRIFT GUARD. Parses `docs/openapi.yaml` and asserts the client's OPERATIONS registry stays in
 * lockstep with the contract: every v1 operation is covered with the SAME method + path, there are
 * no phantom/renamed entries, and the v1.1 stubs remain intentionally excluded. If Session A changes
 * the contract without updating the client (or vice-versa), this fails loudly.
 *
 * Parses the YAML as text (no YAML dep), mirroring the approach in shared-types/taxonomy.test.ts.
 */
interface ContractOp {
  operationId: string;
  method: string;
  path: string;
}

function readContractOperations(): ContractOp[] {
  const contractPath = fileURLToPath(new URL('../../../docs/openapi.yaml', import.meta.url));
  const yaml = readFileSync(contractPath, 'utf8');
  const lines = yaml.split('\n');

  const ops: ContractOp[] = [];
  let currentPath: string | null = null;
  let currentMethod: string | null = null;

  for (const raw of lines) {
    // Stop at the components section — paths are above it.
    if (raw === 'components:') break;

    // A path template: 2-space indent, quoted or bare, ends with ':' e.g. `  /roles/{roleId}:`
    const pathMatch = /^ {2}(\/\S*):\s*$/.exec(raw);
    if (pathMatch?.[1]) {
      currentPath = pathMatch[1];
      currentMethod = null;
      continue;
    }
    // An HTTP method under a path: 4-space indent, e.g. `    get:`
    const methodMatch = /^ {4}(get|post|put|patch|delete):\s*$/.exec(raw);
    if (methodMatch?.[1] && currentPath) {
      currentMethod = methodMatch[1];
      continue;
    }
    // The operationId under a method: 6-space indent.
    const idMatch = /^ {6}operationId:\s*(\S+)\s*$/.exec(raw);
    if (idMatch?.[1] && currentPath && currentMethod) {
      ops.push({ operationId: idMatch[1], method: currentMethod, path: currentPath });
    }
  }
  return ops;
}

const V1_1_SUFFIX = /V1_1$/;

describe('operation registry drift guard (client ↔ contract)', () => {
  const contractOps = readContractOperations();

  it('extracted the exact expected set of contract operations (parser self-check)', () => {
    // Exact counts, not a floor: a partial under-read (e.g. 31 of 46) would make the "covers every
    // v1 op" assertion pass vacuously, so pin the total and the v1/stub split.
    // 48 = 47 through 1.4.0 + draftRoleSkills (1.5.0). 52 = 48 + the 4 FIN.2 approval-flow ops
    // (getApprovalQueue, submitRoleForApproval, decideRoleApproval, listRoleApprovals) in 1.7.0.
    // 53 = 52 + generateJd (FIN.3 AI JD generation). 55 = 53 + getRoleReview + editRoleReviewJd
    // (1.7.1 finance-scoped review endpoints). 54 = 55 − quickApply (CS3.5 removed the anonymous
    // name+email quick-apply; applying now always uses the caller's live profile). 53 = 54 −
    // editRoleReviewJd (CS3.6 removed finance's JD editor; the getRoleReview READ stays).
    // 54 = 53 + getCandidateSignals (1.9.0 candidate signals panel).
    // 55 = 54 + resumeCheck (1.11.0 AI résumé-contradiction flag).
    // 56 = 55 + googleSignIn (1.12.0 Google OAuth sign-in).
    // 57 = 56 + getCandidateResume (1.13.0 résumé view/download).
    // 60 = 57 + listCandidateComments + createCandidateComment + deleteCandidateComment (1.14.0 HR
    // candidate comments).
    // 63 = 60 + inviteToInterview + getInterviewSettings + updateInterviewSettings (1.16.0 interview
    // scheduling — the Calendly link + the shortlisted→interviewing stage move).
    // 66 = 63 + getRoleMarketing + generateMarketingCopy + saveMarketingPost (1.17.0 marketing
    // syndication — the per-channel AI copy + posted-status hub).
    // 63 = 66 − getApprovalQueue − decideRoleApproval − getRoleReview (1.18.0 removed the approver
    // flow; the HM now submits straight to HR — submit + the history read remain).
    // 64 = 63 + generateJdFromDocument (1.21.0 — the TIR uploads a JD doc instead of the prompt).
    // 65 = 64 + deleteRole (1.23.0 — permanent role delete alongside the reversible close).
    // 68 = 65 + getTirSummary (1.24.0) + getPipelineSummary + getApplicationsTimeline (1.25.0).
    // 66 = 68 − candidate OTP request/verify − googleSignIn − getLatestOtp + exchangeSession +
    //      requestStaffOtp (1.27.0 — single login).
    // 69 = 66 + createHandoff + createHandoffWithPassword + redeemHandoff (1.28.0).
    // 70 = 69 + getHiringAccess (1.29.0).
    // 71 = 70 + getApplyPortals (1.30.0).
    // 72 = 71 + exportRoleApplications (1.31.0).
    expect(contractOps.length).toBe(72);
    expect(new Set(contractOps.map((o) => o.operationId)).size).toBe(contractOps.length);
    const stubCount = contractOps.filter((o) => V1_1_SUFFIX.test(o.operationId)).length;
    expect(stubCount).toBe(5);
    expect(contractOps.length - stubCount).toBe(67); // role applicants export (1.31.0)
  });

  it('covers every v1 (non-stub) contract operation with the same method + path', () => {
    const v1ContractOps = contractOps.filter((o) => !V1_1_SUFFIX.test(o.operationId));
    for (const op of v1ContractOps) {
      const entry = OPERATIONS[op.operationId as keyof typeof OPERATIONS];
      expect(
        entry,
        `contract op '${op.operationId}' is missing from the client registry`,
      ).toBeDefined();
      expect(entry.method, `method mismatch for '${op.operationId}'`).toBe(op.method);
      expect(entry.path, `path mismatch for '${op.operationId}'`).toBe(op.path);
    }
    // Same count both ways → no missing v1 op.
    expect(Object.keys(OPERATIONS).length).toBe(v1ContractOps.length);
  });

  it('has no phantom/renamed registry entries (every OPERATIONS id exists in the contract)', () => {
    const contractIds = new Set(contractOps.map((o) => o.operationId));
    for (const id of Object.keys(OPERATIONS)) {
      expect(contractIds.has(id), `client registry op '${id}' does not exist in the contract`).toBe(
        true,
      );
    }
  });

  it('intentionally excludes exactly the v1.1 stub operations (re-adding one is a conscious change)', () => {
    const stubIds = contractOps
      .filter((o) => V1_1_SUFFIX.test(o.operationId))
      .map((o) => o.operationId);
    // The stubs the contract defines match the client's excluded list exactly…
    expect([...stubIds].sort()).toEqual([...EXCLUDED_V1_1_OPERATIONS].sort());
    // …and none of them leaked into the registry.
    for (const id of stubIds) {
      expect(Object.prototype.hasOwnProperty.call(OPERATIONS, id)).toBe(false);
    }
  });
});

/**
 * META-TEST: prove the drift-guard LOGIC actually flags a drifted registry — not just that today's
 * registry happens to match. We run the same three checks the guard performs against deliberately
 * broken registries built from the real one. The real OPERATIONS is never mutated (each variant is a
 * fresh object). If any of these "should fail" cases silently passed, the guard would be vacuous.
 */
type Registry = Record<string, { method: string; path: string }>;

/** Returns a reason string on drift, or null when the registry is in lockstep with the contract. */
function detectDrift(registry: Registry, contractOps: ContractOp[]): string | null {
  const v1 = contractOps.filter((o) => !V1_1_SUFFIX.test(o.operationId));
  // Every v1 contract op present with matching method+path.
  for (const op of v1) {
    const entry = registry[op.operationId];
    if (!entry) return `missing:${op.operationId}`;
    if (entry.method !== op.method) return `method:${op.operationId}`;
    if (entry.path !== op.path) return `path:${op.operationId}`;
  }
  // No phantom entries.
  const contractIds = new Set(contractOps.map((o) => o.operationId));
  for (const id of Object.keys(registry)) {
    if (!contractIds.has(id)) return `phantom:${id}`;
  }
  // Count equality → nothing missing either way.
  if (Object.keys(registry).length !== v1.length) return 'count';
  return null;
}

describe('drift-guard logic self-verification (the guard fails on drift, not just passes today)', () => {
  const contractOps = readContractOperations();

  it('reports no drift for the real registry (sanity: the checker agrees with the live guard)', () => {
    expect(detectDrift({ ...OPERATIONS }, contractOps)).toBeNull();
  });

  it('FLAGS a phantom registry entry (extra op not in the contract)', () => {
    const drifted: Registry = {
      ...OPERATIONS,
      notARealOperation: { method: 'get', path: '/roles' },
    };
    expect(detectDrift(drifted, contractOps)).toBe('phantom:notARealOperation');
  });

  it('FLAGS a missing registry entry (a v1 contract op dropped from the client)', () => {
    const drifted = { ...OPERATIONS } as Registry;
    delete drifted['getHealth'];
    // count check also would catch this, but the missing-check fires first with the op id.
    expect(detectDrift(drifted, contractOps)).toBe('missing:getHealth');
  });

  it('FLAGS a method mismatch on an existing entry', () => {
    const drifted: Registry = { ...OPERATIONS, getHealth: { method: 'post', path: '/health' } };
    expect(detectDrift(drifted, contractOps)).toBe('method:getHealth');
  });

  it('FLAGS a path mismatch on an existing entry', () => {
    const drifted: Registry = { ...OPERATIONS, getHealth: { method: 'get', path: '/wrong' } };
    expect(detectDrift(drifted, contractOps)).toBe('path:getHealth');
  });
});
