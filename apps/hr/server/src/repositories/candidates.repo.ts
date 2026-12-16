/**
 * candidates repository. Parameterized SQL only (invariant #10). Covers sign-in resolution plus the
 * per-step draft / go-live CRUD (1.A.3). SQL for hide-from lives here too so invariant #6 (hide_from
 * enforced on EVERY candidate read) is a single reusable clause every pool/search query composes.
 */
import type { Db } from '../db/index.js';
import { newId, nowIso } from '../db/ids.js';

export interface CandidateRow {
  id: string;
  email: string | null;
  status: 'draft' | 'live';
  consent: number;
  search_status: string | null;
  profile_version: number | null;
  profile_json: string;
  job_families_json: string;
  hide_from_json: string;
  auth_user_id: string | null; // the linked ARTPARK identity (migration 020); null until first sign-in
  created_at: string;
  updated_at: string;
}

/**
 * The invariant #6 hide-from clause. Any HR-facing candidate read (pool, search, single-get,
 * suggested matches — tasks 2.C.x) MUST AND this against the candidate row so a candidate hidden
 * from the reader's org is structurally excluded (a JOIN/NOT EXISTS, never a fragile JSON LIKE).
 * Bind the reader's org as `@org`. Exposed now so 1.A.3's writes and the later reads share ONE
 * definition and can never drift. `alias` is the `candidates` table alias in the caller's query.
 */
export function hideFromClause(alias = 'c'): string {
  return `NOT EXISTS (
    SELECT 1 FROM candidate_hidden_orgs h
    WHERE h.candidate_id = ${alias}.id AND h.org = @org
  )`;
}

/** Find a candidate by email, or undefined. */
export function findCandidateByEmail(db: Db, email: string): CandidateRow | undefined {
  return db.prepare(`SELECT * FROM candidates WHERE email = ?`).get(email) as
    CandidateRow | undefined;
}

/** Find the candidate linked to an ARTPARK identity (Supabase `auth.users.id`), or undefined. */
export function findCandidateByAuthUserId(db: Db, authUserId: string): CandidateRow | undefined {
  return db.prepare(`SELECT * FROM candidates WHERE auth_user_id = ?`).get(authUserId) as
    CandidateRow | undefined;
}

/** Link a candidate to an ARTPARK identity (replacing any previous link). */
export function setCandidateAuthUserId(db: Db, id: string, authUserId: string): void {
  db.prepare(`UPDATE candidates SET auth_user_id = ?, updated_at = ? WHERE id = ?`).run(
    authUserId,
    nowIso(),
    id,
  );
}

/** Find a candidate by id, or undefined. Used for the self-scoped `/candidates/me` reads/writes. */
export function findCandidateById(db: Db, id: string): CandidateRow | undefined {
  return db.prepare(`SELECT * FROM candidates WHERE id = ?`).get(id) as CandidateRow | undefined;
}

/**
 * Emails of OTHER candidates that look like the SAME person as `candidateId` — matched on a normalized
 * (firstName+lastName) AND a normalized phone (both must match, to avoid flagging two different people who
 * share a common name). Used by the duplicate-application context flag. Parameterized SQL only.
 */
export function findDuplicateCandidateEmails(db: Db, candidateId: string): string[] {
  const me = findCandidateById(db, candidateId);
  if (!me) return [];
  const p = JSON.parse(me.profile_json) as {
    firstName?: string;
    lastName?: string;
    phone?: string;
  };
  const name = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim().toLowerCase().replace(/\s+/g, ' ');
  const phone = (p.phone ?? '').replace(/\D/g, '');
  if (!name || phone.length < 7) return []; // need both a name and a real phone to claim a duplicate
  const rows = db
    .prepare(`SELECT id, email, profile_json FROM candidates WHERE id <> @id AND email IS NOT NULL`)
    .all({ id: candidateId }) as { id: string; email: string; profile_json: string }[];
  const out: string[] = [];
  for (const r of rows) {
    const rp = JSON.parse(r.profile_json) as {
      firstName?: string;
      lastName?: string;
      phone?: string;
    };
    const rn = `${rp.firstName ?? ''} ${rp.lastName ?? ''}`
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const rphone = (rp.phone ?? '').replace(/\D/g, '');
    if (rn === name && rphone.length >= 7 && rphone === phone) out.push(r.email);
  }
  return out;
}

/**
 * True when a candidate row is an import-SCOPED candidate (a Google-Form import that hasn't converted to
 * a platform sign-up). Such a candidate is in-scope ONLY for the role they applied to: they must NOT
 * appear in the general HR pool/search or in suggested-matches for OTHER roles (their processing scope is
 * `provenance.importRole`). Their application to that one role still shows in its Applications tab. This
 * reads `provenance.source` from the stored profile — cheap, no schema change. Optionally scope-check a
 * given `roleId` (returns false — "not scoped away" — when the row's importRole matches it).
 */
export function isImportScoped(candidateRow: CandidateRow, roleId?: string): boolean {
  try {
    const prof = JSON.parse(candidateRow.profile_json) as {
      provenance?: { source?: string; importRole?: string };
    };
    if (prof.provenance?.source !== 'google_form_import') return false;
    // In-scope for their own role → not "scoped away" for that role.
    if (roleId && prof.provenance.importRole === roleId) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Find a candidate by id ONLY if they are visible to the reader's `org` — i.e. NOT hidden from it
 * (invariant #6, structural). Used by HR reads that must respect hide-from (e.g. the signals panel),
 * so a candidate who hid themselves from this org can never be pulled by id either. Returns undefined
 * when the candidate doesn't exist OR is hidden from `org` (the caller maps both to a 404).
 */
export function findVisibleCandidateForOrg(
  db: Db,
  id: string,
  org: string,
): CandidateRow | undefined {
  return db
    .prepare(`SELECT c.* FROM candidates c WHERE c.id = @id AND ${hideFromClause('c')}`)
    .get({ id, org }) as CandidateRow | undefined;
}

/** Fields a draft/go-live write may set. Every write also bumps `updated_at`. */
export interface CandidateWriteFields {
  consent?: number;
  status?: 'draft' | 'live';
  search_status?: string | null;
  profile_version?: number | null;
  profile_json?: string;
  job_families_json?: string;
}

/**
 * Partially update a candidate row by id, always stamping `updated_at`. Returns the fresh row, or
 * undefined if the id is unknown. Only the whitelisted columns above are writable here — the
 * canonical profile lives in `profile_json`; the other columns are denormalized lookup mirrors the
 * service keeps in sync (search_status for the pool filter, job_families_json for `?jobFamily=`).
 */
export function updateCandidate(
  db: Db,
  id: string,
  fields: CandidateWriteFields,
): CandidateRow | undefined {
  const sets: string[] = [];
  const params: Record<string, unknown> = { id, now: nowIso() };
  const set = (col: string, key: string, val: unknown) => {
    sets.push(`${col} = @${key}`);
    params[key] = val;
  };
  if (fields.consent !== undefined) set('consent', 'consent', fields.consent);
  if (fields.status !== undefined) set('status', 'status', fields.status);
  if (fields.search_status !== undefined)
    set('search_status', 'search_status', fields.search_status);
  if (fields.profile_version !== undefined)
    set('profile_version', 'profile_version', fields.profile_version);
  if (fields.profile_json !== undefined) set('profile_json', 'profile_json', fields.profile_json);
  if (fields.job_families_json !== undefined)
    set('job_families_json', 'job_families_json', fields.job_families_json);

  // No writable columns → nothing to do (avoids emitting malformed `SET , updated_at = …` SQL).
  // A pure timestamp bump is never the intent here, so return the row unchanged.
  if (sets.length === 0) return findCandidateById(db, id);

  db.prepare(`UPDATE candidates SET ${sets.join(', ')}, updated_at = @now WHERE id = @id`).run(
    params,
  );
  return findCandidateById(db, id);
}

/**
 * All LIVE candidates NOT hidden from `org` — the pool the FIT suggested-matches (2.A.3) scores. The
 * invariant #6 hide-from clause is applied here structurally (`@org` bound), so a candidate who hid
 * themselves from this org is never scored/returned. Draft candidates (incl. quick-apply shells) are
 * excluded — only a live profile is scorable. Ordered by id for a stable scan.
 */
export function listLiveCandidatesNotHiddenFrom(db: Db, org: string): CandidateRow[] {
  return db
    .prepare(
      `SELECT c.* FROM candidates c
       WHERE c.status = 'live' AND ${hideFromClause('c')}
       ORDER BY c.id`,
    )
    .all({ org }) as CandidateRow[];
}

/** Structured (SQL-expressible) pool filters. Free-text `q` is applied in the service layer because
 * it spans fields that live inside `profile_json` (name/tagline/skills), not indexed columns. */
export interface PoolFilters {
  /** Reader's org — binds the hide-from clause (invariant #6). */
  org: string;
  /** JobFamily code; matched against the denormalized `job_families_json` array. */
  jobFamily?: string;
  /** SearchStatus code; matched against the `search_status` column. */
  searchStatus?: string;
}

/**
 * The HR candidate pool (invariant #6): LIVE candidates NOT hidden from the reader's org, optionally
 * narrowed by job family and/or search status. Both structured filters are expressed in SQL; the
 * job-family match uses `json_each` over the denormalized `job_families_json` array (populated at
 * go-live) so a candidate in ANY of the given family appears. Ordered by id for a stable, paginable
 * scan. Free-text `q` is NOT applied here — the caller filters the mapped summaries (name/tagline/
 * skills live in `profile_json`), so pagination for a `q` search happens in the service after the map.
 */
export function listPoolCandidates(db: Db, filters: PoolFilters): CandidateRow[] {
  const where: string[] = [`c.status = 'live'`, hideFromClause('c')];
  const params: Record<string, unknown> = { org: filters.org };

  if (filters.jobFamily !== undefined) {
    where.push(
      `EXISTS (SELECT 1 FROM json_each(c.job_families_json) jf WHERE jf.value = @jobFamily)`,
    );
    params['jobFamily'] = filters.jobFamily;
  }
  if (filters.searchStatus !== undefined) {
    where.push(`c.search_status = @searchStatus`);
    params['searchStatus'] = filters.searchStatus;
  }

  return db
    .prepare(`SELECT c.* FROM candidates c WHERE ${where.join(' AND ')} ORDER BY c.id`)
    .all(params) as CandidateRow[];
}

/**
 * Single pool candidate read for HR (`GET /candidates/{id}`), with the hide-from clause AND-ed in so a
 * candidate hidden from the reader's org returns `undefined` (the route maps that to 404, not 403, to
 * avoid confirming existence — see the contract). Only LIVE candidates are poolable; a draft/quick-apply
 * shell is never a pool card, so it too resolves to `undefined` here.
 */
export function findPoolCandidateById(db: Db, id: string, org: string): CandidateRow | undefined {
  return db
    .prepare(
      `SELECT c.* FROM candidates c
       WHERE c.id = @id AND c.status = 'live' AND ${hideFromClause('c')}`,
    )
    .get({ id, org }) as CandidateRow | undefined;
}

/**
 * TIR pool isolation: the set of candidate ids who applied to any role owned by `ownerUserId`. A TIR's
 * pool is restricted to this set (they must not browse the whole org's talent). Returns a Set for O(1)
 * membership checks in the service.
 */
export function candidateIdsAppliedToOwnerRoles(db: Db, ownerUserId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT DISTINCT a.candidate_id AS id
         FROM applications a
         JOIN roles r ON r.id = a.role_id
        WHERE r.created_by = @ownerUserId`,
    )
    .all({ ownerUserId }) as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

/**
 * Create a minimal draft candidate keyed by email (established at first sign-in, linked to the
 * signing-in identity when `authUserId` is given). The `profile_json` is a valid-but-empty
 * `CandidateProfile` skeleton the wizard (1.A.3) fills in. Returns the new row.
 */
export function createCandidateShell(
  db: Db,
  params: { email: string; authUserId?: string },
): CandidateRow {
  const id = newId('c');
  const now = nowIso();
  const profileJson = JSON.stringify({ id, status: 'draft', email: params.email });
  db.prepare(
    `INSERT INTO candidates
       (id, email, status, consent, profile_json, job_families_json, hide_from_json, auth_user_id,
        created_at, updated_at)
     VALUES (@id, @email, 'draft', 0, @profile_json, '[]', '[]', @auth_user_id, @now, @now)`,
  ).run({
    id,
    email: params.email,
    profile_json: profileJson,
    auth_user_id: params.authUserId ?? null,
    now,
  });
  return db.prepare(`SELECT * FROM candidates WHERE id = ?`).get(id) as CandidateRow;
}
