import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { PostRole } from './PostRole.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { mockRoles } from '../mocks/handlers.js';
import { server } from '../mocks/server.js';

// The test setup (src/test/setup.ts) already resets the mock DB before each test and MSW handlers
// after each, so per-file reset isn't needed here.
const BASE = '*/api/v1';

/** Fill every required field (title, summary, job family, sub-family) with valid values. */
async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Role title/), 'Perception Engineer');
  await user.type(screen.getByLabelText(/One-line summary/), 'Build the perception stack.');
  await user.selectOptions(
    screen.getByLabelText(/Job Family/),
    'Systems, Hardware & Advanced Engineering',
  );
  await user.selectOptions(await screen.findByLabelText(/Sub-Family/), 'Robotics Engineering');
}

describe('PostRole', () => {
  it('populates the sub-family dropdown from the selected job family (WTW taxonomy)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    // No sub-family select until a family is chosen.
    expect(screen.queryByLabelText(/Sub-Family/)).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText(/Job Family/),
      'Design, Human Factors & User Experience',
    );

    const subFamily = await screen.findByLabelText(/Sub-Family/);
    // The only sub for that family in the taxonomy:
    expect(
      within(subFamily).getByRole('option', { name: 'Product & Visual Design' }),
    ).toBeInTheDocument();
    // A sub from a DIFFERENT family must not be present.
    expect(within(subFamily).queryByRole('option', { name: 'Robotics Engineering' })).toBeNull();
  });

  it('shows inline errors (and does not submit) when required fields are missing', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    // The button is NOT disabled — clicking it must give feedback, not silently do nothing.
    const continueBtn = screen.getByRole('button', { name: /Publish role/i });
    expect(continueBtn).toBeEnabled();
    await user.click(continueBtn);

    // Inline errors appear for the missing required fields, and the submit modal did NOT open.
    expect(await screen.findByText(/A role title is required/i)).toBeInTheDocument();
    expect(screen.getByText(/A one-line summary is required/i)).toBeInTheDocument();
    const alerts = screen.getAllByRole('alert');
    expect(alerts.some((a) => /Select a Job Family/i.test(a.textContent ?? ''))).toBe(true);
    expect(screen.queryByRole('dialog', { name: /Publish role/i })).toBeNull();

    // The first missing field (title) receives focus so the user is taken to the fix.
    expect(screen.getByLabelText(/Role title/)).toHaveFocus();
  });

  it('requires a Sub-Family once a Job Family is chosen', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    await user.type(screen.getByLabelText(/Role title/), 'Perception Engineer');
    await user.type(screen.getByLabelText(/One-line summary/), 'Build the perception stack.');
    await user.selectOptions(
      screen.getByLabelText(/Job Family/),
      'Systems, Hardware & Advanced Engineering',
    );
    // Family chosen but no sub-family → submit blocked with an inline error. Scope to the alert
    // paragraph (the sub-family dropdown placeholder shares the "Select a Sub-Family" text).
    await user.click(screen.getByRole('button', { name: /Publish role/i }));

    await waitFor(() =>
      expect(
        screen.getAllByRole('alert').some((a) => /Select a Sub-Family/i.test(a.textContent ?? '')),
      ).toBe(true),
    );
    expect(screen.queryByRole('dialog', { name: /Publish role/i })).toBeNull();
  });

  it('clears a field error as soon as the user fixes it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Publish role/i }));
    expect(await screen.findByText(/A role title is required/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Role title/), 'X');
    await waitFor(() =>
      expect(screen.queryByText(/A role title is required/i)).not.toBeInTheDocument(),
    );
  });

  it('creates a draft via POST /roles then opens the publish modal and publishes directly', async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    renderWithProviders(<PostRole onNav={onNav} />);

    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: /Publish role/i }));

    // The draft is created and the publish modal opens (band + notes captured before going live).
    const dialog = await screen.findByRole('dialog', { name: /Publish role/i });
    expect(dialog).toBeInTheDocument();
    expect(mockRoles().some((r) => r.title === 'Perception Engineer' && r.status === 'draft')).toBe(
      true,
    );

    // Setting the band + publishing takes the role LIVE directly (TIR workflow point 1 — no HR gate)
    // and returns to the roles list.
    await user.type(within(dialog).getByLabelText(/Proposed band minimum/i), '20');
    await user.type(within(dialog).getByLabelText(/Proposed band maximum/i), '32');
    await user.click(within(dialog).getByRole('button', { name: /Publish role/i }));
    await waitFor(() => expect(onNav).toHaveBeenCalledWith('roles'));
    expect(mockRoles().some((r) => r.title === 'Perception Engineer' && r.status === 'live')).toBe(
      true,
    );
  });

  it('saves application questions (descriptive + options) with the role', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);
    await fillRequired(user);
    const before = mockRoles().length;

    await user.click(screen.getByRole('button', { name: /Add a question/i }));
    await user.type(screen.getByLabelText('Question 1 text'), 'Why ARTPARK?');
    await user.click(screen.getByRole('button', { name: /Add a question/i }));
    await user.type(screen.getByLabelText('Question 2 text'), 'Which stacks have you shipped?');
    await user.selectOptions(screen.getByLabelText('Question 2 answer type'), 'multi_select');
    // An options question needs two options before it can be saved.
    await user.type(screen.getByLabelText('Question 2 option 1'), 'ROS 2');
    await user.click(screen.getByRole('button', { name: /Save draft/i }));
    expect(await screen.findByText('Question 2 needs at least two options.')).toBeInTheDocument();
    expect(mockRoles()).toHaveLength(before); // nothing saved

    await user.type(screen.getByLabelText('Question 2 option 2'), 'PyTorch');
    // Question 2 is optional; question 1 keeps the "must answer" default.
    const optional = within(screen.getAllByTestId('question-draft')[1]!).getByLabelText(
      /Must answer to apply/i,
    );
    await user.click(optional);
    // The live preview lists what candidates will be asked.
    expect(screen.getByText('ASKED WHEN APPLYING')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save draft/i }));
    await waitFor(() => expect(mockRoles()).toHaveLength(before + 1));
    // The newest role (the handler prepends) carries the questions.
    await waitFor(() =>
      expect(mockRoles()[0]?.customQuestions).toEqual([
        { id: 'q_1', label: 'Why ARTPARK?', type: 'long_text', required: true },
        {
          id: 'q_2',
          label: 'Which stacks have you shipped?',
          type: 'multi_select',
          required: false,
          options: ['ROS 2', 'PyTorch'],
        },
      ]),
    );
  });

  it('blocks saving a question with no text', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);
    await fillRequired(user);
    const before = mockRoles().length;
    await user.click(screen.getByRole('button', { name: /Add a question/i }));
    await user.click(screen.getByRole('button', { name: /Save draft/i }));
    expect(await screen.findByText('Question 1 needs the question text.')).toBeInTheDocument();
    expect(mockRoles()).toHaveLength(before);
  });

  it('surfaces the server error envelope when POST /roles fails (does not swallow the 4xx)', async () => {
    // Force the create to 422 (e.g. a taxonomy/JD rejection) for this test.
    server.use(
      http.post(`${BASE}/roles`, () =>
        HttpResponse.json(
          {
            error: { code: 'INVALID_TAXONOMY', message: 'subFamily does not belong to jobFamily' },
          },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: /Publish role/i }));

    expect(await screen.findByText(/subFamily does not belong to jobFamily/i)).toBeInTheDocument();
    // The create failed, so the submit modal never opened.
    expect(screen.queryByRole('dialog', { name: /Publish role/i })).toBeNull();
  });

  it('reflects typed input in the live candidate-view preview', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);
    await user.type(screen.getByLabelText(/Role title/), 'Product Designer');
    expect(screen.getByRole('heading', { name: 'Product Designer' })).toBeInTheDocument();
  });

  // V3.1 — auto-draft skills from the JD pre-fills the required/nice-to-have editors.
  it('drafts skills from the JD and lets HR add/remove them', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Draft skills from JD/i }));
    // The stubbed draft returns Python + Machine Learning (required) and PyTorch (nice).
    await waitFor(() => expect(screen.getByText('Python')).toBeInTheDocument());
    expect(screen.getByText('Machine Learning')).toBeInTheDocument();
    expect(screen.getByText('PyTorch')).toBeInTheDocument();

    // HR can add a required skill manually…
    await user.type(screen.getByLabelText(/Add required skills/i), 'ROS2{Enter}');
    expect(screen.getByText('ROS2')).toBeInTheDocument();
    // …and remove one.
    await user.click(screen.getByRole('button', { name: 'Remove Python' }));
    expect(screen.queryByText('Python')).not.toBeInTheDocument();
  });

  // FIN.3 — AI JD generation pre-fills the editable form; salary is a labelled SUGGESTION.
  it('generates a JD from a prompt and pre-fills the form (with a suggested band, not a budget)', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${BASE}/roles/generate-jd`, () =>
        HttpResponse.json({
          source: 'llm',
          model: 'stub-model',
          title: 'Senior Robotics Engineer',
          team: 'Advanced Robotics',
          workMode: 'hybrid',
          jobType: 'full_time',
          experience: '5_9',
          jobFamily: 'Systems, Hardware & Advanced Engineering',
          subFamily: 'Robotics Engineering',
          jd: {
            summary: 'Lead the autonomy stack.',
            about: 'ARTPARK builds field robots.',
            doing: ['Design autonomy', 'Ship to hardware'],
            looking: ['5+ years robotics'],
            nice: ['Sensor fusion'],
          },
          requiredSkills: ['C++', 'ROS2'],
          niceToHaveSkills: ['Sensor Fusion'],
          suggestedSalaryBand: { min: 24, max: 38 },
        }),
      ),
    );
    renderWithProviders(<PostRole onNav={vi.fn()} />);

    await user.type(
      screen.getByLabelText(/Describe the role to generate a JD/i),
      'senior robotics engineer, 5-9 yrs, hybrid Bangalore',
    );
    await user.click(screen.getByRole('button', { name: /Generate JD/i }));

    // The form is pre-filled from the generated JD.
    await waitFor(() =>
      expect(screen.getByLabelText(/Role title/)).toHaveValue('Senior Robotics Engineer'),
    );
    expect(screen.getByLabelText(/One-line summary/)).toHaveValue('Lead the autonomy stack.');
    expect(screen.getByLabelText(/Job Family/)).toHaveValue(
      'Systems, Hardware & Advanced Engineering',
    );
    // The salary band is presented as an AI SUGGESTION; the HM sets the final number on submit.
    expect(screen.getByText(/AI-suggested market band/i)).toBeInTheDocument();
    expect(screen.getByText(/you set the final number when you submit/i)).toBeInTheDocument();
  });

  it('leaves the job family BLANK with a note when the model produced an invalid taxonomy', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${BASE}/roles/generate-jd`, () =>
        HttpResponse.json({
          source: 'llm',
          model: 'stub-model',
          title: 'Robot Wrangler',
          jd: { summary: 'Wrangle robots.' },
          taxonomyNote: 'Please select a job family and sub-family for this role.',
        }),
      ),
    );
    renderWithProviders(<PostRole onNav={vi.fn()} />);
    await user.type(
      screen.getByLabelText(/Describe the role to generate a JD/i),
      'a weird role prompt',
    );
    await user.click(screen.getByRole('button', { name: /Generate JD/i }));

    await waitFor(() => expect(screen.getByLabelText(/Role title/)).toHaveValue('Robot Wrangler'));
    // Family/sub are NOT guessed — left blank with the note surfaced.
    expect(screen.getByLabelText(/Job Family/)).toHaveValue('');
    expect(screen.getByText(/Please select a job family and sub-family/i)).toBeInTheDocument();
  });

  it('shows an honest "not available" message when AI drafting is unavailable (no key)', async () => {
    const user = userEvent.setup();
    // The default handler already returns source 'unavailable'.
    renderWithProviders(<PostRole onNav={vi.fn()} />);
    await user.type(
      screen.getByLabelText(/Describe the role to generate a JD/i),
      'some role prompt here',
    );
    await user.click(screen.getByRole('button', { name: /Generate JD/i }));
    await waitFor(() =>
      expect(screen.getByText(/AI drafting isn’t available right now/i)).toBeInTheDocument(),
    );
    // The form stays empty for manual entry.
    expect(screen.getByLabelText(/Role title/)).toHaveValue('');
  });
});

describe('PostRole — edit a saved draft', () => {
  const DRAFT = {
    id: 'r_draft_1',
    title: 'Draft Robotics Lead',
    location: 'Bangalore',
    workMode: 'hybrid' as const,
    jobType: 'full_time' as const,
    experience: '3_6' as const,
    jobFamily: 'Systems, Hardware & Advanced Engineering' as const,
    subFamily: 'Robotics Engineering' as const,
    status: 'draft' as const,
    jd: { summary: 'A saved draft to continue.' },
    website: false,
    applicationsCount: 0,
    matchesCount: 0,
    createdAt: 't',
    updatedAt: 't',
  };

  it('loads the draft into the form, shows the edit banner, and SAVES via PATCH (not POST)', async () => {
    let patched = false;
    let posted = false;
    server.use(
      http.get(`${BASE}/roles/r_draft_1`, () => HttpResponse.json(DRAFT)),
      http.patch(`${BASE}/roles/r_draft_1`, () => {
        patched = true;
        return HttpResponse.json({ ...DRAFT, status: 'draft' });
      }),
      http.post(`${BASE}/roles`, () => {
        posted = true;
        return HttpResponse.json(DRAFT, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} editDraftId="r_draft_1" onEditDraft={vi.fn()} />);

    // Pre-filled from the draft.
    await waitFor(() =>
      expect(screen.getByLabelText(/Role title/)).toHaveValue('Draft Robotics Lead'),
    );
    expect(screen.getByText(/Editing a saved draft/i)).toBeInTheDocument();

    // "Save changes" (not "Save draft") → PATCH, never POST.
    await user.click(screen.getByRole('button', { name: /Save changes/i }));
    await waitFor(() => expect(patched).toBe(true));
    expect(posted).toBe(false);
  });

  it('lists the caller’s saved drafts and loads one on click (fresh post mode)', async () => {
    server.use(
      http.get(`${BASE}/roles`, ({ request }) => {
        const status = new URL(request.url).searchParams.get('status');
        return HttpResponse.json({
          items: status === 'draft' ? [DRAFT] : [],
          total: status === 'draft' ? 1 : 0,
        });
      }),
    );
    const onEditDraft = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<PostRole onNav={vi.fn()} onEditDraft={onEditDraft} />);

    expect(await screen.findByText('YOUR SAVED DRAFTS')).toBeInTheDocument();
    await user.click(screen.getByText('Draft Robotics Lead'));
    expect(onEditDraft).toHaveBeenCalledWith('r_draft_1');
  });
});
