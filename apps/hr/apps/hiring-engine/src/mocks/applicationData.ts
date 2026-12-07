/**
 * Mock application dataset for MSW — TEST-ONLY. The applications endpoints ARE live on the server, so
 * dev talks to :4000 directly; this fixture exists only so the Vitest node server can answer
 * `GET /roles/:id/applications` and `PATCH /applications/:id` for RoleDetail/CandidateModal tests.
 *
 * FLAG: delete this file + its handlers once component tests point at a seeded test server. The FIT
 * breakdowns here are shaped exactly like the contract's `FitBreakdown` (the UI renders them
 * verbatim) — a Matched (≥70) row, a mid row, and a profile-incomplete quick-apply row.
 */
import type {
  ApplicationWithCandidate,
  SuggestedMatch,
  FitBreakdown,
  FitDimension,
  CandidateSummary,
} from '@artpark/shared-types';

const NOW = '2026-07-14T00:00:00.000Z';

/** These mocks build v1-shaped (9-dimension) breakdowns; the type is the v1 subset of the wider enum. */
type V1Dimension =
  | 'job_family'
  | 'sub_family'
  | 'track'
  | 'work_mode'
  | 'experience'
  | 'salary'
  | 'culture'
  | 'notice'
  | 'location';

/** Build a full 9-dimension breakdown from a per-dimension earned map (max values are the FIT config). */
const MAX: Record<V1Dimension, number> = {
  job_family: 20,
  sub_family: 10,
  track: 10,
  work_mode: 10,
  experience: 10,
  salary: 15,
  culture: 15,
  notice: 5,
  location: 5,
};

function breakdown(earned: Record<V1Dimension, number>): FitDimension[] {
  return (Object.keys(MAX) as V1Dimension[]).map((dimension) => ({
    dimension,
    earned: earned[dimension],
    max: MAX[dimension],
    reason: `${dimension} scored ${earned[dimension]}/${MAX[dimension]}.`,
  }));
}

function fit(earned: Record<V1Dimension, number>): FitBreakdown {
  const b = breakdown(earned);
  const score = b.reduce((s, d) => s + d.earned, 0);
  return {
    score,
    matched: score >= 70,
    version: 'fit-v1',
    breakdown: b,
    topReasons: b
      .filter((d) => d.earned > 0)
      .sort((a, z) => z.earned - a.earned)
      .slice(0, 4)
      .map((d) => d.reason),
  };
}

const incompleteFit: FitBreakdown = {
  score: 0,
  matched: false,
  version: 'fit-v1',
  breakdown: [],
  topReasons: ['Profile incomplete — applied with name + email only.'],
  profileIncomplete: true,
};

function candidate(over: Partial<CandidateSummary> & { id: string }): CandidateSummary {
  return {
    status: 'live',
    name: 'Candidate',
    initials: 'CC',
    location: 'Bangalore',
    experience: '4-6',
    notice: 'immediate',
    searchStatus: 'active',
    skills: [],
    ...over,
  };
}

/** A fresh set of applications for role `r09`: a Matched row, a mid row, and an incomplete quick-apply. */
export function initialApplications(): ApplicationWithCandidate[] {
  return [
    {
      id: 'app_hi',
      roleId: 'r09',
      candidateId: 'c01',
      status: 'new',
      scoringStatus: 'complete',
      stage: 'applied',
      fit: fit({
        job_family: 20,
        sub_family: 10,
        track: 10,
        work_mode: 10,
        experience: 10,
        salary: 15,
        culture: 12,
        notice: 4,
        location: 5,
      }),
      scoringVersion: 'fit-v1',
      createdAt: NOW,
      updatedAt: NOW,
      candidate: candidate({
        id: 'c01',
        name: 'Priya Sharma',
        initials: 'PS',
        tagline: 'Robotics engineer who likes shipping hardware',
        skills: ['ROS2', 'C++', 'SLAM'],
      }),
    },
    {
      id: 'app_mid',
      roleId: 'r09',
      candidateId: 'c05',
      status: 'reviewed',
      scoringStatus: 'complete',
      stage: 'applied',
      fit: fit({
        job_family: 20,
        sub_family: 0,
        track: 0,
        work_mode: 10,
        experience: 5,
        salary: 8,
        culture: 8,
        notice: 3,
        location: 2,
      }),
      scoringVersion: 'fit-v1',
      createdAt: NOW,
      updatedAt: NOW,
      candidate: candidate({
        id: 'c05',
        name: 'Rohit Verma',
        initials: 'RV',
        tagline: 'Backend engineer exploring robotics',
        location: 'Pune',
        skills: ['Python', 'Go'],
      }),
    },
    {
      id: 'app_incomplete',
      roleId: 'r09',
      candidateId: 'c99',
      status: 'new',
      scoringStatus: 'complete',
      stage: 'applied',
      fit: incompleteFit,
      scoringVersion: 'fit-v1',
      createdAt: NOW,
      updatedAt: NOW,
      candidate: candidate({
        id: 'c99',
        name: 'Quick Applicant',
        initials: 'QA',
        status: 'draft',
        skills: [],
      }),
    },
  ];
}

/**
 * Suggested pool matches for role `r09` (TEST-ONLY): pool candidates ≥70 who have NOT applied, ranked
 * highest-first. Mirrors what the real /roles/:id/suggested-matches returns.
 */
export function initialSuggestedMatches(): SuggestedMatch[] {
  return [
    {
      candidate: candidate({
        id: 'c_sug_hi',
        name: 'Meera Iyer',
        initials: 'MI',
        tagline: 'Perception researcher, ex-DRDO',
        skills: ['SLAM', 'C++'],
      }),
      fit: fit({
        job_family: 20,
        sub_family: 10,
        track: 10,
        work_mode: 10,
        experience: 10,
        salary: 15,
        culture: 11,
        notice: 4,
        location: 5,
      }),
    },
    {
      candidate: candidate({
        id: 'c_sug_mid',
        name: 'Karan Malhotra',
        initials: 'KM',
        tagline: 'Robotics generalist',
      }),
      fit: fit({
        job_family: 20,
        sub_family: 0,
        track: 10,
        work_mode: 10,
        experience: 10,
        salary: 8,
        culture: 8,
        notice: 4,
        location: 5,
      }),
    },
  ];
}
