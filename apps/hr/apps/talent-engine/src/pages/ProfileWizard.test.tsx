/**
 * ProfileWizard flow tests (2.B.1 + 2.B.2). Drives the 6-step wizard end-to-end against the stateful
 * test MSW store: consent gate → steps 1–6 (each autosaving) → step-4 résumé confirm (never
 * auto-submitted) → preview → make-live → ProfileDone. Asserts the key invariants at the UI seam.
 */
import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test-utils';
import { App } from '../App';
import { saveSession } from '../auth/session';
import { seedCandidateProfile } from '../test-support/handlers';
import { server } from '../test-support/server';
import type { AuthSession } from '@artpark/shared-types';

const CANDIDATE_SESSION: AuthSession = {
  token: 'test.can_test_1.token',
  expiresAt: '2999-01-01T00:00:00.000Z',
  principal: {
    persona: 'candidate',
    candidateId: 'can_test_1',
    capabilities: ['apply', 'manage_own_profile'],
  },
};

function signedIn(): void {
  saveSession(CANDIDATE_SESSION);
}

describe('ProfileWizard', () => {
  it('starts at the consent gate for a signed-in candidate with no profile', async () => {
    signedIn();
    renderApp(<App />, { route: '/profile' });
    expect(await screen.findByText("Let's build your profile.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start my profile/i })).toBeDisabled();
  });

  // This full 6-step wizard walk fires dozens of userEvent interactions; it runs in ~1.3s alone but
  // can exceed the 5s default when the whole suite runs in parallel and starves the CPU. A generous
  // per-test timeout keeps `npm run verify` a reliable gate without masking a real hang.
  it('walks all six steps → preview → make live → profile done', async () => {
    const user = userEvent.setup();
    signedIn();
    renderApp(<App />, { route: '/profile' });

    // Consent gate.
    await screen.findByText("Let's build your profile.");
    await user.type(screen.getByPlaceholderText('Priya'), 'Asha');
    await user.click(screen.getByText(/I consent to ARTPARK processing/i));
    await user.click(screen.getByRole('button', { name: /start my profile/i }));

    // Step 1 — personal.
    expect(await screen.findByText('Tell us who you are.')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Email/), 'asha@example.com');
    await user.click(screen.getByText('No prior affiliation'));
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // Step 2 — location & work.
    expect(await screen.findByText('Where, and how, do you want to work?')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Current city/i), 'Bangalore');
    await user.click(screen.getByText('Open to relocating anywhere in India'));
    await user.click(screen.getByText('Hybrid'));
    await user.click(screen.getByText('30 days'));
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // Step 3 — role preferences.
    expect(await screen.findByText('What kind of work draws you in?')).toBeInTheDocument();
    await user.click(screen.getByText('Work at ARTPARK — roles on the ARTPARK team'));
    await user.click(screen.getByText('Engineering'));
    await user.click(screen.getByText('Full-time'));
    await user.selectOptions(screen.getByLabelText(/Years of relevant experience/i), '4-6');
    await user.selectOptions(screen.getByLabelText(/Highest qualification/i), 'ug');
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // Step 4 — experience: pick the upload path, upload a résumé, land on the parsed confirm screen.
    expect(await screen.findByText('Where have you worked?')).toBeInTheDocument();
    await user.click(screen.getByText('Upload your resume to auto-fill'));
    // Real file input → the (MSW-stubbed) parse endpoint returns structured data.
    const file = new File(['%PDF-1.4 resume'], 'cv.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText(/Upload your resume/i), file);
    // Confirm screen — parsed data shown (editable) but NOT saved until Continue (invariant #4).
    expect(
      await screen.findByText(/We pulled the following from your resume/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing here is saved yet/i)).toBeInTheDocument();
    // The parse pre-filled a role + skills into the editable sections.
    expect(screen.getByDisplayValue('ML Engineer')).toBeInTheDocument();
    expect(screen.getByText('Python')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // Step 5 — career preferences (CS2.4: no org matrix anymore; only Expected CTC is required).
    expect(await screen.findByRole('heading', { name: 'Career preferences' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Expected CTC/i), '30');
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // Step 6 — about you. (The "one short phrase" tagline field was removed; looking/proud are now
    // optional but we still fill them to exercise the save path.)
    expect(await screen.findByText('A little more, in your own words.')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/looking for/i), 'Early-stage robotics.');
    await user.type(screen.getByLabelText(/proud of/i), 'Built an AMR perception stack.');
    await user.click(screen.getByRole('button', { name: /Preview my profile/i }));

    // Preview → make live.
    expect(await screen.findByText('Looks good?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Make my profile live/i }));

    // ProfileDone.
    expect(await screen.findByText('Your profile is live.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Browse open roles/i })).toBeInTheDocument();
  }, 15000);

  it('bounces a candidate whose profile is already live to Browse (not the wizard)', async () => {
    signedIn();
    seedCandidateProfile({ id: 'can_test_1', status: 'live', consent: true, profileVersion: 1 });
    renderApp(<App />, { route: '/profile' });
    // Lands on the matched Browse — the wizard redirects a live profile to their FIT-sorted roles.
    expect(await screen.findByText('Roles for you.')).toBeInTheDocument();
  });

  // Point 3 — apply continuity: a candidate who reached the wizard from a specific role (clicked
  // "Create your profile" on a job) is returned to THAT role, not the generic Browse feed. Here the
  // profile is already live, so the wizard redirects straight back to the role they came for.
  it('returns a candidate to the role they came from (not Browse) after the wizard', async () => {
    signedIn();
    seedCandidateProfile({ id: 'can_test_1', status: 'live', consent: true, profileVersion: 1 });
    renderApp(<App />, {
      route: '/profile',
      state: { from: '/roles/rol_product_designer' },
    });
    // Lands on the role they clicked — the heading proves we didn't dump them on "Roles that fit you."
    expect(await screen.findByRole('heading', { name: 'Product Designer' })).toBeInTheDocument();
    expect(screen.queryByText('Roles for you.')).not.toBeInTheDocument();
  });

  // PRE.5 — free navigation: the sidebar sections are clickable, ticks are truthful, and a jump
  // autosaves the current step. go-live stays the only completeness gate (jumping never bypasses it).
  it('lets a candidate jump between sections via the sidebar, with truthful completeness ticks', async () => {
    const user = userEvent.setup();
    signedIn();
    // A draft with steps 1 & 2 already filled (so those ticks are TRUE), step 3+ empty (FALSE).
    seedCandidateProfile({
      id: 'can_test_1',
      status: 'draft',
      consent: true,
      firstName: 'Asha',
      email: 'asha@example.com',
      city: 'Bangalore',
      notice: '30',
      workModes: ['on_site'],
    });
    renderApp(<App />, { route: '/profile' });

    // Starts on step 1; the sidebar shows section buttons.
    const nav = await screen.findByRole('navigation', { name: /profile sections/i });
    // Truthful ticks: steps 1 & 2 complete, step 5 (needs Expected CTC) not.
    expect(
      within(nav).getByRole('button', { name: /Personal info.*complete/i }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole('button', { name: /Location & work.*complete/i }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole('button', { name: /Career preferences.*incomplete/i }),
    ).toBeInTheDocument();
    // CS2.2 fix: Experience (step 4, optional) must show INCOMPLETE until visited-and-saved — it must
    // NOT show a premature tick on first render (the bug this change fixes).
    expect(
      within(nav).getByRole('button', { name: /Experience.*incomplete/i }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /About you.*incomplete/i })).toBeInTheDocument();

    // Jump straight to step 5 (skipping 3 & 4) — free navigation, no gating.
    await user.click(within(nav).getByRole('button', { name: /Career preferences/i }));
    expect(await screen.findByRole('heading', { name: 'Career preferences' })).toBeInTheDocument();

    // Jump back to step 1 and confirm its saved data is present (nav preserved the working copy).
    await user.click(within(nav).getByRole('button', { name: /Personal info/i }));
    expect(await screen.findByText('Tell us who you are.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('asha@example.com')).toBeInTheDocument();
  });

  // HONESTY FIX — when the server couldn't read the résumé (`source: 'unparsed'`), the confirm screen
  // shows an honest notice + EMPTY sections (no fabricated skills), plus a "Try again" re-upload.
  it('step 4 shows an honest empty state (not fake data) when the résumé cannot be parsed', async () => {
    const user = userEvent.setup();
    signedIn();
    server.use(
      http.post('*/api/v1/candidates/me/resume/parse', () =>
        HttpResponse.json(
          {
            parsed: { experience: [], education: [], skills: [], summary: '', links: [] },
            source: 'unparsed',
            reason: 'timeout',
          },
          { status: 200 },
        ),
      ),
    );
    seedCandidateProfile({ id: 'can_test_1', status: 'draft', consent: true, firstName: 'Asha' });
    renderApp(<App />, { route: '/profile' });

    // Jump to step 4 via the sidebar, pick upload, and upload a file.
    const nav = await screen.findByRole('navigation', { name: /profile sections/i });
    await user.click(within(nav).getByRole('button', { name: /Experience/i }));
    await user.click(await screen.findByText('Upload your resume to auto-fill'));
    const file = new File(['%PDF scan'], 'scan.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText(/Upload your resume/i), file);

    // Honest notice, NOT the "we pulled the following" copy; and NO fabricated skills.
    expect(await screen.findByText(/couldn't automatically read your résumé/i)).toBeInTheDocument();
    expect(screen.queryByText(/We pulled the following/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Python')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try uploading again/i })).toBeInTheDocument();
  });

  // BUGFIX — the uploaded résumé's stored file ref MUST be persisted on the profile (step-4 PATCH),
  // or HR/TIR can never VIEW the résumé later ("No résumé on record").
  it('step 4 persists the stored resumeFile so HR/TIR can view the résumé', async () => {
    const user = userEvent.setup();
    signedIn();
    let step4Body: Record<string, unknown> | null = null;
    server.use(
      http.patch('*/api/v1/candidates/me/steps/:step', async ({ request, params }) => {
        const body = (await request.json()) as Record<string, unknown>;
        if (params['step'] === '4') step4Body = body;
        return HttpResponse.json(
          { id: 'can_test_1', status: 'draft', firstName: 'Asha', consent: true, ...body },
          { status: 200 },
        );
      }),
    );
    seedCandidateProfile({ id: 'can_test_1', status: 'draft', consent: true, firstName: 'Asha' });
    renderApp(<App />, { route: '/profile' });

    const nav = await screen.findByRole('navigation', { name: /profile sections/i });
    await user.click(within(nav).getByRole('button', { name: /Experience/i }));
    await user.click(await screen.findByText('Upload your resume to auto-fill'));
    const file = new File(['%PDF-1.4 resume'], 'cv.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText(/Upload your resume/i), file);
    // Confirm screen (the default mock parse returns source:'llm' + a resumeFile).
    expect(await screen.findByText(/We pulled the following/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    // The step-4 save carries the stored résumé file ref.
    await waitFor(() => expect(step4Body).not.toBeNull());
    expect(step4Body!['resumeFile']).toMatchObject({ id: 'rf_test.pdf', filename: 'priya.pdf' });
    expect(step4Body!['resumeUploaded']).toBe(true);
  });
});
