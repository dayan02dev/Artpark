/**
 * RoleDetail + ApplicationsReceived tests (2.C.1). Exercises the FIT-ranked list via the MSW test
 * server: highest-FIT first, the ≥70 "Matched" chip, honest profile-incomplete rows sorting last,
 * and the tab/empty states. All values are rendered from the API (invariant #3).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { Role, SuggestedMatch } from '@artpark/shared-types';
import { RoleDetail } from './RoleDetail.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';
import { HR_USER, HM_USER } from '../auth/authContext.js';

const BASE = 'http://localhost:4000/api/v1';

/** An APPROVED role with a full JD + band + a decided approval round — the HR "ready to publish, edit
 *  the JD" state this screen is built for. */
const APPROVED_ROLE: Role = {
  id: 'r_edit',
  title: 'Perception Engineer',
  team: 'Advanced Robotics',
  location: 'Bangalore',
  workMode: 'on_site',
  jobType: 'full_time',
  experience: '3_6',
  jobFamily: 'Systems, Hardware & Advanced Engineering',
  subFamily: 'Robotics Engineering',
  status: 'approved',
  website: false,
  jd: {
    summary: 'Build the perception stack for our robots.',
    about: 'You will own SLAM, depth, and sensor fusion end to end.',
    doing: ['Design the perception pipeline', 'Ship SLAM to real robots'],
    looking: ['3+ years in robotics perception', 'Strong C++'],
    nice: ['ROS2 experience'],
  },
  requiredSkills: ['C++', 'SLAM'],
  niceToHaveSkills: ['ROS2'],
  salaryBand: { min: 24, max: 36, label: 'INR 24–36 LPA' },
  latestApproval: {
    roundNumber: 1,
    status: 'decided',
    decision: 'approved',
    decidedAt: '2026-07-20T09:00:00.000Z',
    financeComments: 'Approved at a slightly tighter band.',
  },
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-20T09:00:00.000Z',
};

/** Serve the approved role at GET /roles/:id and capture the PATCH body; returns the captured-body ref. */
function mockApprovedRole() {
  const patched: { body: unknown } = { body: null };
  server.use(
    http.get(`${BASE}/roles/:roleId`, () => HttpResponse.json(APPROVED_ROLE)),
    http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])),
    http.get(`${BASE}/roles/:roleId/suggested-matches`, () => HttpResponse.json([])),
    http.patch(`${BASE}/roles/:roleId`, async ({ request }) => {
      patched.body = await request.json();
      // The narrowed guard: a JD-only edit keeps it approved (no salaryBand in the body).
      const body = patched.body as Partial<Role>;
      return HttpResponse.json({ ...APPROVED_ROLE, ...body, status: 'approved' });
    }),
  );
  return patched;
}

describe('RoleDetail — full JD view + in-place HR editor (JD gap fix)', () => {
  const props = {
    roleId: 'r_edit',
    onNav: vi.fn(),
    onOpenCandidate: vi.fn(),
    onOpenSuggested: vi.fn(),
  };

  it('renders the COMPLETE JD readably (about, all three bullet sections, skills, band + approval context)', async () => {
    mockApprovedRole();
    renderWithProviders(<RoleDetail {...props} />);

    // The full posting — not just the one-line summary. (RoleJdView uppercases the section headers.)
    expect(await screen.findByText(/about the role/i)).toBeInTheDocument();
    expect(
      screen.getByText('You will own SLAM, depth, and sensor fusion end to end.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/what you'll do/i)).toBeInTheDocument();
    expect(screen.getByText('Ship SLAM to real robots')).toBeInTheDocument();
    expect(screen.getByText(/what we're looking for/i)).toBeInTheDocument();
    expect(screen.getByText(/nice to have/i)).toBeInTheDocument();
    expect(screen.getByText('SLAM')).toBeInTheDocument(); // a skill chip
    // Approval context so HR doesn't hunt for why the band is what it is.
    expect(screen.getByText(/INR 24–36 LPA/)).toBeInTheDocument();
    expect(screen.getByText(/Approved on/)).toBeInTheDocument();
    expect(screen.getByText(/Approved at a slightly tighter band/)).toBeInTheDocument();
  });

  it('edits a bullet in place and saves via PATCH with a JD-ONLY body — the role STAYS approved (no re-approval)', async () => {
    const patched = mockApprovedRole();
    const user = userEvent.setup();
    renderWithProviders(<RoleDetail {...props} />);

    await screen.findByText(/about the role/i);
    await user.click(screen.getByRole('button', { name: /Edit JD/i }));

    // The shared editor is now shown (same fields HM authors with). Edit a "what you'll do" bullet.
    const responsibility = await screen.findByDisplayValue('Ship SLAM to real robots');
    await user.clear(responsibility);
    await user.type(responsibility, 'Ship SLAM to production robots');

    await user.click(screen.getByRole('button', { name: /Save changes/i }));

    // Saved: the PATCH body carries the JD/requirements but NOT the salary band (band is finance-owned).
    await waitFor(() => expect(patched.body).not.toBeNull());
    const body = patched.body as { jd?: { doing?: string[] }; salaryBand?: unknown };
    expect(body.jd?.doing).toContain('Ship SLAM to production robots');
    expect(body.salaryBand).toBeUndefined();

    // The confirmation states it stays approved (no re-approval — CS3.3).
    expect(await screen.findByText(/still approved/i)).toBeInTheDocument();
  });

  it('shows the band as READ-ONLY in the JD editor with a "set by the hiring manager" note (no band input)', async () => {
    mockApprovedRole();
    const user = userEvent.setup();
    renderWithProviders(<RoleDetail {...props} />);

    await screen.findByText(/about the role/i);
    await user.click(screen.getByRole('button', { name: /Edit JD/i }));

    // The band note explains it's set by the hiring manager and read-only in the JD editor…
    expect(await screen.findByText(/set by the hiring manager on submit/i)).toBeInTheDocument();
    expect(screen.getByText(/changing the band\s+is a separate action/i)).toBeInTheDocument();
    // …and there is NO editable band input in the JD editor.
    expect(screen.queryByLabelText(/salary|band|compensation/i)).not.toBeInTheDocument();
  });

  it('cancel discards edits and returns to the read view', async () => {
    mockApprovedRole();
    const user = userEvent.setup();
    renderWithProviders(<RoleDetail {...props} />);

    await screen.findByText(/about the role/i);
    await user.click(screen.getByRole('button', { name: /Edit JD/i }));
    const summary = await screen.findByDisplayValue('Build the perception stack for our robots.');
    await user.clear(summary);
    await user.type(summary, 'CHANGED — should be discarded');
    await user.click(screen.getByRole('button', { name: /Cancel/i }));

    // Back to the read view: the edit was discarded (no input holds the changed text) and the editor
    // is closed (Save/Cancel gone, Edit JD offered again).
    await waitFor(() =>
      expect(screen.queryByDisplayValue('CHANGED — should be discarded')).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /Save changes/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit JD/i })).toBeInTheDocument();
  });

  it('does NOT offer Edit JD for a draft role (that is the hiring manager’s to author)', async () => {
    server.use(
      http.get(`${BASE}/roles/:roleId`, () =>
        HttpResponse.json({ ...APPROVED_ROLE, status: 'draft' }),
      ),
      http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])),
    );
    renderWithProviders(<RoleDetail {...props} />);
    await screen.findByText(/about the role/i);
    expect(screen.queryByRole('button', { name: /Edit JD/i })).not.toBeInTheDocument();
  });
});

describe('RoleDetail + ApplicationsReceived', () => {
  it('renders the role summary and the FIT-ranked applications, matched first', async () => {
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );

    // Role summary (r09 = Perception Engineer). The family + sub-family share one node, so match loosely.
    await waitFor(() =>
      expect(screen.getByText(/Systems, Hardware & Advanced Engineering/)).toBeInTheDocument(),
    );

    // The applications list renders all three seeded apps.
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    expect(screen.getByText('Rohit Verma')).toBeInTheDocument();
    expect(screen.getByText('Quick Applicant')).toBeInTheDocument();

    // Order: the matched (highest FIT) candidate is above the mid one, incomplete is last.
    const cards = screen.getAllByText(/Priya Sharma|Rohit Verma|Quick Applicant/);
    const order = cards.map((c) => c.textContent);
    expect(order.indexOf('Priya Sharma')).toBeLessThan(order.indexOf('Rohit Verma'));
    expect(order.indexOf('Rohit Verma')).toBeLessThan(order.indexOf('Quick Applicant'));
  });

  it('shows the Matched chip only for a FIT ≥ 70 and flags the profile-incomplete row honestly', async () => {
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());

    // The high scorer shows a Matched chip; the incomplete row shows the honest flag, not a 0 score.
    expect(screen.getAllByText('Matched').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('PROFILE INCOMPLETE')).toBeInTheDocument();
    expect(screen.getByText('Applied with name + email only.')).toBeInTheDocument();
  });

  it('reviews an application inline: the card exposes the 3 review actions (no modal)', async () => {
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: /view scores/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /review résumé/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /view full profile/i }).length).toBeGreaterThan(0);
  });

  it('wires the Suggested matches tab to the real endpoint (ranked ≥70 non-applicants)', async () => {
    const onOpenSuggested = vi.fn<(m: SuggestedMatch) => void>();
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={onOpenSuggested}
      />,
    );
    await waitFor(() => expect(screen.getByText('Priya Sharma')).toBeInTheDocument());
    await userEvent.click(screen.getByText('Suggested matches'));

    // The real suggested-match candidates render, ranked highest-first, with Matched + not-applied chips.
    expect(await screen.findByText('Meera Iyer')).toBeInTheDocument();
    expect(screen.getByText('Karan Malhotra')).toBeInTheDocument();
    const names = screen.getAllByText(/Meera Iyer|Karan Malhotra/).map((n) => n.textContent);
    expect(names.indexOf('Meera Iyer')).toBeLessThan(names.indexOf('Karan Malhotra'));
    expect(screen.getAllByText('Not yet applied').length).toBeGreaterThan(0);

    // Clicking a suggested card opens it via onOpenSuggested (not onOpenCandidate).
    await userEvent.click(screen.getByText('Meera Iyer'));
    expect(onOpenSuggested).toHaveBeenCalledTimes(1);
    expect(onOpenSuggested.mock.calls[0]?.[0]?.candidate?.id).toBe('c_sug_hi');
  });

  it('renders an empty state when a role has no applications', async () => {
    server.use(http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])));
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('No applications yet.')).toBeInTheDocument());
  });

  it('surfaces an error state when the applications endpoint fails (does not swallow it)', async () => {
    server.use(
      http.get(`${BASE}/roles/:roleId/applications`, () =>
        HttpResponse.json({ error: { code: 'BOOM', message: 'nope' } }, { status: 500 }),
      ),
    );
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText('Couldn’t load applications.')).toBeInTheDocument(),
    );
  });

  it('shows the matched count summary from the API', async () => {
    renderWithProviders(
      <RoleDetail
        roleId="r09"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
    );
    // One of the three seeded apps is ≥70.
    await waitFor(() => expect(screen.getByText('1 matched (≥70)')).toBeInTheDocument());
  });
});

describe('RoleDetail — "Market this role" is HR-only (hidden from TIRs)', () => {
  const LIVE_ROLE: Role = { ...APPROVED_ROLE, status: 'live', website: true };
  function mockLive() {
    server.use(
      http.get(`${BASE}/roles/:roleId`, () => HttpResponse.json(LIVE_ROLE)),
      http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])),
      http.get(`${BASE}/roles/:roleId/suggested-matches`, () => HttpResponse.json([])),
    );
  }
  const props = {
    roleId: 'r_edit',
    onNav: vi.fn(),
    onOpenCandidate: vi.fn(),
    onOpenSuggested: vi.fn(),
    onMarketRole: vi.fn(),
  };

  it('HR sees "Market this role" on a live role', async () => {
    mockLive();
    renderWithProviders(<RoleDetail {...props} />, { user: HR_USER });
    expect(await screen.findByText('Live on website')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Market this role/i })).toBeInTheDocument();
  });

  it('"Live on website" is a link to the role on the careers site (new tab)', async () => {
    mockLive();
    renderWithProviders(<RoleDetail {...props} />, { user: HR_USER });
    const link = await screen.findByRole('link', { name: /Live on website/i });
    expect(link).toHaveAttribute('href', 'https://www.artpark.in/careers/roles/r_edit');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('a TIR (hiring_manager) does NOT see "Market this role"', async () => {
    mockLive();
    renderWithProviders(<RoleDetail {...props} />, { user: HM_USER });
    expect(await screen.findByText('Live on website')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Market this role/i })).not.toBeInTheDocument();
  });
});

describe('RoleDetail — a publish-capable author can publish their own saved DRAFT', () => {
  const DRAFT_ROLE: Role = { ...APPROVED_ROLE, status: 'draft', website: false };
  function mockDraft() {
    server.use(
      http.get(`${BASE}/roles/:roleId`, () => HttpResponse.json(DRAFT_ROLE)),
      http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])),
      http.get(`${BASE}/roles/:roleId/suggested-matches`, () => HttpResponse.json([])),
    );
  }
  const props = {
    roleId: 'r_edit',
    onNav: vi.fn(),
    onOpenCandidate: vi.fn(),
    onOpenSuggested: vi.fn(),
  };

  it('a TIR sees "Publish role" + a draft hint on their own draft', async () => {
    mockDraft();
    renderWithProviders(<RoleDetail {...props} />, { user: HM_USER });
    expect(await screen.findByRole('button', { name: /Publish role/i })).toBeInTheDocument();
    // The banner reads for the author (not the HR "it'll come to you" copy).
    expect(screen.getByText(/use .Publish role. to make it live/i)).toBeInTheDocument();
  });

  it('does NOT show the "Suggested matches" tab for a draft role', async () => {
    mockDraft();
    renderWithProviders(<RoleDetail {...props} />, { user: HM_USER });
    // Applications tab is there; suggested-matches (pool) is not, since the role isn't live yet.
    expect(await screen.findByRole('button', { name: /Applications/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Suggested matches/i })).not.toBeInTheDocument();
  });
});

describe('RoleDetail — Suggested matches tab shows only for a LIVE role', () => {
  const LIVE_ROLE: Role = { ...APPROVED_ROLE, status: 'live', website: true };
  it('shows the "Suggested matches" tab for a live role', async () => {
    server.use(
      http.get(`${BASE}/roles/:roleId`, () => HttpResponse.json(LIVE_ROLE)),
      http.get(`${BASE}/roles/:roleId/applications`, () => HttpResponse.json([])),
      http.get(`${BASE}/roles/:roleId/suggested-matches`, () => HttpResponse.json([])),
    );
    renderWithProviders(
      <RoleDetail
        roleId="r_edit"
        onNav={vi.fn()}
        onOpenCandidate={vi.fn()}
        onOpenSuggested={vi.fn()}
      />,
      { user: HM_USER },
    );
    expect(await screen.findByRole('button', { name: /Suggested matches/i })).toBeInTheDocument();
  });
});
