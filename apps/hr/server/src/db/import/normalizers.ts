/**
 * Applicant-import normalizers (B2). Pure functions that turn the MESSY Google-Form CSV values into
 * the system's typed representations. Every function is total (never throws) and returns a result that
 * distinguishes "parsed" from "unknown" so the caller never silently treats bad data as a real value
 * (e.g. a blank CTC must be UNKNOWN, never 0 LPA). Table-driven tests pin the tricky cases.
 */
import type { ExperienceLevel, NoticePeriod } from '@artpark/shared-types';

// ---------------------------------------------------------------------------
// Header normalization — the CSV headers have trailing spaces + embedded newlines.
// ---------------------------------------------------------------------------

/** Collapse whitespace (incl. embedded newlines) and trim, so header lookups are stable. */
export function normalizeHeader(h: string): string {
  return h.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// CTC — mixed units: LPA, absolute rupees, ranges, free text; blank/0 → UNKNOWN.
// ---------------------------------------------------------------------------

export interface CtcResult {
  /** LPA value, or null when unknown/unparseable (NEVER 0 for a blank — that would be a fake salary). */
  lpa: number | null;
  /** True when the raw value was present but we couldn't confidently parse it (a data-quality flag). */
  unparseable: boolean;
  /** The original raw string (kept for provenance). */
  raw: string;
}

/**
 * Normalize a CTC cell to LPA. Rules:
 *   • blank / "0" / "NA" / "N/A" → unknown (lpa null, unparseable false — an intentional non-answer).
 *   • a plain number: ≥ 100000 → absolute rupees, divide by 100000 → LPA; else treat as already LPA.
 *   • "12 LPA" / "18LPA" / "13.71 lacs" / "15,00,000/-" → strip units/commas, then apply the rule above.
 *   • a range ("12-14 LPA", "1500000-1800000") → the MIDPOINT (then unit rule).
 *   • anything else with a number embedded (e.g. "12https://…") → take the first number, flag unparseable.
 *   • no number at all ("Open to discussion", "As per market") → unknown + unparseable.
 */
export function normalizeCtc(rawInput: string): CtcResult {
  const raw = (rawInput ?? '').trim();
  const lower = raw.toLowerCase();

  // Intentional non-answers → unknown, NOT unparseable (these are honest blanks, not bad data).
  if (raw === '' || raw === '0' || raw === '0.0' || lower === 'na' || lower === 'n/a') {
    return { lpa: null, unparseable: false, raw };
  }

  const isLacsUnit = /lac|lakh/.test(lower); // "lacs"/"lakhs" → the number is already in lakhs (= LPA)
  const isLpaUnit = /lpa/.test(lower);

  // Pull every number (handles "12-14", "1500000-1800000", "15,00,000", "8.4 LPA + variable").
  const nums = raw
    .replace(/[,]/g, '') // Indian comma grouping "15,00,000" → "1500000"
    .match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) {
    return { lpa: null, unparseable: true, raw }; // free text with no number
  }

  // A range → midpoint; otherwise the first number. (Two numbers where the 2nd is "variable"/"+X" also
  // resolves to the first if they're wildly different scales, handled by the unit normalization below.)
  const values = nums.map(Number).filter((n) => Number.isFinite(n));
  let value: number;
  if (values.length >= 2 && looksLikeRange(raw)) {
    value = (values[0]! + values[1]!) / 2;
  } else {
    value = values[0]!;
  }

  // Concatenated garbage like "12https://linkedin…" → the digits before the URL are the CTC, flag it.
  const garbage = /https?:\/\/|www\./i.test(raw);

  const lpa = toLpa(value, { isLacsUnit, isLpaUnit });
  // Sanity clamp: an HR CTC in LPA realistically sits < 500; anything above means our unit guess was
  // wrong (e.g. an absolute figure without enough digits) → keep it but flag unparseable.
  if (lpa === null || lpa <= 0 || lpa > 500) {
    return { lpa: null, unparseable: true, raw };
  }
  return { lpa: round1(lpa), unparseable: garbage, raw };
}

function looksLikeRange(raw: string): boolean {
  // A dash/"to" between two numbers, not a phone-style or date. "12-14", "1500000-1800000", "12 to 14".
  return /\d\s*(?:-|–|to)\s*\d/.test(raw);
}

/** Apply the unit rule to a bare number → LPA. */
function toLpa(value: number, units: { isLacsUnit: boolean; isLpaUnit: boolean }): number | null {
  if (!Number.isFinite(value)) return null;
  if (units.isLpaUnit || units.isLacsUnit) return value; // already LPA/lakhs
  if (value >= 100000) return value / 100000; // absolute rupees → LPA
  // A bare number ≤ ~200 is almost certainly already LPA for these HR roles.
  return value;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ---------------------------------------------------------------------------
// Notice period — "15 Days" / "60" / "Immediate" / "Negotiable" / free text.
// ---------------------------------------------------------------------------

/**
 * Map a notice cell to the profile `NoticePeriod` enum (immediate | 30 | 60 | 90). Buckets by the day
 * count where present (immediate ≤ 7, ≤ 30 → 30, ≤ 60 → 60, else 90). "Immediate"/"0"/"immediate
 * joiner" → immediate. "Negotiable" with no number → 30 (a reasonable neutral default). Returns the
 * enum + the raw string. NEVER throws.
 */
export function normalizeNotice(rawInput: string): { notice: NoticePeriod; raw: string } {
  const raw = (rawInput ?? '').trim();
  const lower = raw.toLowerCase();

  // "immediate" wording, or a literal zero-days notice (guard the \b so "30 days" doesn't match "0 day").
  if (/immediate|available|can join|\b0\s*days?\b|^0$/.test(lower)) {
    return { notice: 'immediate', raw };
  }
  const days = lower.match(/\d+/);
  if (days) {
    const n = Number(days[0]);
    if (n <= 7) return { notice: 'immediate', raw };
    if (n <= 30) return { notice: '30', raw };
    if (n <= 60) return { notice: '60', raw };
    return { notice: '90', raw };
  }
  // Free text with no number ("Negotiable") → a neutral 30-day default.
  return { notice: '30', raw };
}

// ---------------------------------------------------------------------------
// Experience band — ">10 Years" / "8-10 Years" / "6-8 Years" / "4-6 Years".
// ---------------------------------------------------------------------------

/**
 * Map the form's experience BAND to the profile `ExperienceLevel` enum (used by the scorer), while
 * keeping the original band label for display. The form bands and their nearest ExperienceLevel:
 *   "4-6 Years"  → 4-6
 *   "6-8 Years"  → 7-10  (the scorer maps 7-10 → 8 yrs; the PC Lead role band 5_9 [5,9] covers it)
 *   "8-10 Years" → 7-10
 *   ">10 Years"  → 10+
 * Anything unrecognised → 4-6 (a safe mid default) with `matchedBand: false`.
 */
export function normalizeExperience(rawInput: string): {
  level: ExperienceLevel;
  band: string;
  matchedBand: boolean;
} {
  const raw = (rawInput ?? '').trim();
  const lower = raw.toLowerCase();
  if (/>\s*10|10\s*\+|more than 10|above 10/.test(lower)) {
    return { level: '10+', band: raw || '>10 Years', matchedBand: true };
  }
  if (/8\s*-\s*10|8 to 10/.test(lower)) return { level: '7-10', band: raw, matchedBand: true };
  if (/6\s*-\s*8|6 to 8/.test(lower)) return { level: '7-10', band: raw, matchedBand: true };
  if (/4\s*-\s*6|4 to 6/.test(lower)) return { level: '4-6', band: raw, matchedBand: true };
  return { level: '4-6', band: raw || 'unspecified', matchedBand: false };
}

// ---------------------------------------------------------------------------
// Multi-selects — semicolon-separated with free-text "Other" values.
// ---------------------------------------------------------------------------

/**
 * Split a semicolon-separated multi-select cell into trimmed, de-duplicated values, preserving unknown
 * / free-text "Other" values rather than dropping them. Empty cell → []. Case + surrounding whitespace
 * are normalized for de-dup but the original casing of the FIRST occurrence is kept.
 */
export function splitMultiSelect(rawInput: string): string[] {
  const raw = (rawInput ?? '').trim();
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[;\n]+/)) {
    const v = part.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Qualification → the profile enum (best-effort; keeps the raw for display).
// ---------------------------------------------------------------------------

/**
 * Map the form's "Highest Qualifications" to the profile `Qualification` enum { ug, pg, phd, mba,
 * other }. The form has Bachelor's / Master's / PGDM HR / MBA HR / free-text Other (e.g. "HRMA(IIMK)").
 * MBA + PGDM (an HR post-grad management qual) map to `mba`; other masters → `pg`; bachelor → `ug`.
 */
export function normalizeQualification(rawInput: string): 'ug' | 'pg' | 'phd' | 'mba' | 'other' {
  const lower = (rawInput ?? '').trim().toLowerCase();
  if (/phd|doctora/.test(lower)) return 'phd';
  if (/mba|pgdm/.test(lower)) return 'mba';
  if (/master|\bm\.?tech\b|\bm\.?sc\b|\bm\.?a\b|\bmca\b|post ?grad/.test(lower)) return 'pg';
  if (/bachelor|\bb\.?tech\b|\bb\.?sc\b|\bb\.?a\b|\bbca\b|\bbe\b|\bbcom\b|under ?grad/.test(lower))
    return 'ug';
  return 'other';
}
