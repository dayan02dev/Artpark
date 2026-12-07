import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderApp } from '../test-utils';
import { server } from '../test-support/server';
import { JobDetail } from './JobDetail';

const TERMS = /consulting contract role with an ARTPARK TIR entity/i;

/** JobDetail reads GET /public/roles/{id} (stubbed in src/test-support/). Covers happy render + 404. */
describe('JobDetail — read-only role', () => {
  function renderAt(roleId: string) {
    return renderApp(
      <Routes>
        <Route path="/roles/:roleId" element={<JobDetail />} />
      </Routes>,
      { route: `/roles/${roleId}` },
    );
  }

  it('renders the JD sections for a live role', async () => {
    renderAt('rol_robotics_swe');

    expect(
      await screen.findByRole('heading', { name: 'Robotics Software Engineer' }),
    ).toBeInTheDocument();
    expect(screen.getByText('About the role')).toBeInTheDocument();
    expect(screen.getByText("What you'll do")).toBeInTheDocument();
    expect(screen.getByText("What we're looking for")).toBeInTheDocument();
  });

  it('shows the not-open state when the role is missing (404)', async () => {
    renderAt('rol_does_not_exist');

    expect(await screen.findByText(/this role isn't open/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /back to open roles/i })).toBeInTheDocument();
  });

  // Engagement-terms disclaimer: shown under a TIR posting (a role with tirEntity), absent otherwise.
  it('shows the engagement-terms disclaimer for a TIR role (tirEntity set)', async () => {
    server.use(
      http.get('*/public/roles/:roleId', () =>
        HttpResponse.json({
          id: 'rol_tir_demo',
          title: 'Natheon Sensor Engineer',
          location: 'Bangalore',
          workMode: 'on_site',
          jobType: 'full_time',
          experience: '3_6',
          jobFamily: 'Systems, Hardware & Advanced Engineering',
          subFamily: 'Robotics Engineering',
          tirEntity: 'Natheon',
          postedAt: '2026-07-08T09:00:00.000Z',
          jd: { summary: 'Build the CSF point-of-care sensor.', about: 'Own the sensor stack.' },
        }),
      ),
    );
    renderAt('rol_tir_demo');
    expect(
      await screen.findByRole('heading', { name: 'Natheon Sensor Engineer' }),
    ).toBeInTheDocument();
    expect(screen.getByText(TERMS)).toBeInTheDocument();
  });

  it('does NOT show the engagement-terms disclaimer for a non-TIR role (no tirEntity)', async () => {
    renderAt('rol_robotics_swe'); // fixture role has no tirEntity
    await screen.findByRole('heading', { name: 'Robotics Software Engineer' });
    expect(screen.queryByText(TERMS)).not.toBeInTheDocument();
  });
});
