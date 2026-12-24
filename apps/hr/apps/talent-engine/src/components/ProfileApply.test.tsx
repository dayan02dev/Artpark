import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CustomQuestion } from '@artpark/shared-types';
import { renderApp } from '../test-utils';
import { ProfileApply } from './ProfileApply';
import { server } from '../test-support/server';
import { seedCandidateProfile } from '../test-support/handlers';

/**
 * Application questions on Apply (contract 1.26.0): a role with questions opens them when the
 * candidate clicks "Apply with your profile"; required ones must be answered before anything is sent,
 * and the answers go out as `customAnswers` with the application.
 */

const QUESTIONS: CustomQuestion[] = [
  { id: 'q_why', label: 'Why ARTPARK?', type: 'long_text', required: true },
  {
    id: 'q_stack',
    label: 'Which stacks have you shipped?',
    type: 'multi_select',
    required: true,
    options: ['ROS 2', 'PyTorch', 'Embedded C'],
  },
  { id: 'q_move', label: 'Can you relocate?', type: 'yes_no', required: false },
];

function captureApply(): { bodies: unknown[] } {
  const seen = { bodies: [] as unknown[] };
  server.use(
    http.post('*/api/v1/applications', async ({ request }) => {
      seen.bodies.push(await request.json());
      return HttpResponse.json(
        {
          id: 'app_q_1',
          roleId: 'rol_product_designer',
          candidateId: 'can_q',
          status: 'new',
          stage: 'applied',
          scoringStatus: 'complete',
          fit: { score: 80, matched: true, version: 'fit-v1', breakdown: [], topReasons: [] },
          scoringVersion: 'fit-v1',
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
        { status: 201 },
      );
    }),
  );
  return seen;
}

describe('ProfileApply — application questions', () => {
  it('asks the questions on Apply and blocks submit until the required ones are answered', async () => {
    seedCandidateProfile({ id: 'can_q', status: 'live', consent: true, profileVersion: 1 });
    const seen = captureApply();
    const user = userEvent.setup();
    renderApp(
      <ProfileApply
        roleId="rol_product_designer"
        roleTitle="Product Designer"
        questions={QUESTIONS}
      />,
    );

    expect(screen.getByText(/also asks 3 questions/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Apply with your profile/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Product Designer' });
    expect(dialog).toBeInTheDocument();

    // Nothing answered → both required questions flag, nothing is sent.
    await user.click(screen.getByRole('button', { name: /Submit application/i }));
    expect(await screen.findAllByText('Please answer this question to apply.')).toHaveLength(2);
    expect(seen.bodies).toHaveLength(0);

    await user.type(screen.getByLabelText('Why ARTPARK?'), 'To build robots that ship.');
    await user.click(screen.getByLabelText('ROS 2'));
    await user.click(screen.getByLabelText('Embedded C'));
    await user.click(screen.getByRole('button', { name: /Submit application/i }));

    expect(await screen.findByText('Application submitted.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The optional, unanswered yes/no question is omitted.
    expect(seen.bodies).toEqual([
      {
        roleId: 'rol_product_designer',
        customAnswers: [
          { questionId: 'q_why', answer: 'To build robots that ship.' },
          { questionId: 'q_stack', answer: ['ROS 2', 'Embedded C'] },
        ],
      },
    ]);
  });

  it('shows the server’s reason inside the dialog when the application is rejected', async () => {
    seedCandidateProfile({ id: 'can_q', status: 'live', consent: true, profileVersion: 1 });
    server.use(
      http.post('*/api/v1/applications', () =>
        HttpResponse.json(
          { error: { code: 'REQUIRED_ANSWER_MISSING', message: 'Please answer: "Why ARTPARK?"' } },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(
      <ProfileApply
        roleId="rol_product_designer"
        roleTitle="Product Designer"
        questions={[QUESTIONS[0]!]}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Apply with your profile/i }));
    await user.type(await screen.findByLabelText('Why ARTPARK?'), 'x');
    await user.click(screen.getByRole('button', { name: /Submit application/i }));
    await waitFor(() =>
      expect(screen.getByRole('dialog')).toHaveTextContent('Please answer: "Why ARTPARK?"'),
    );
  });

  it('applies in one click when the role has no questions', async () => {
    seedCandidateProfile({ id: 'can_q', status: 'live', consent: true, profileVersion: 1 });
    const seen = captureApply();
    const user = userEvent.setup();
    renderApp(<ProfileApply roleId="rol_product_designer" roleTitle="Product Designer" />);
    await user.click(screen.getByRole('button', { name: /Apply with your profile/i }));
    expect(await screen.findByText('Application submitted.')).toBeInTheDocument();
    expect(seen.bodies).toEqual([{ roleId: 'rol_product_designer' }]);
  });
});
