/**
 * RolesList (MyRoles) tests (3.C.2). Exercises the status filter pills + the pause/close lifecycle
 * actions against the MSW test server. Filtering is client-side over the fetched list; a pause/close
 * POSTs to `/roles/:id/transition` and invalidates the list so it refetches (the server is the source
 * of truth — a paused/closed role's disappearance from Browse is enforced server-side, not here).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { Role } from '@artpark/shared-types';
import { RolesList } from './RolesList.js';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { server } from '../mocks/server.js';

const BASE = 'http://localhost:4000/api/v1';

function role(id: string, title: string, status: Role['status']): Role {
  return {
    id,
    title,
    status,
    workMode: 'on_site',
    jobType: 'full_time',
    experience: '3_6',
    jobFamily: 'Systems, Hardware & Advanced Engineering',
    website: status === 'live',
    createdAt: '2026-07-01T00:00:00.000Z',
    applicationsCount: 0,
    matchesCount: 0,
  };
}

const ROLES = [
  role('r1', 'Perception Engineer', 'live'),
  role('r2', 'Firmware Lead', 'draft'),
  role('r3', 'Old Role', 'closed'),
];

function rolesHandler(list: Role[]) {
  return http.get(`${BASE}/roles`, () => HttpResponse.json({ items: list, total: list.length }));
}

describe('RolesList (MyRoles)', () => {
  it('renders all roles and status filter pills with counts', async () => {
    server.use(rolesHandler(ROLES));
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    // Pills with counts.
    expect(screen.getByRole('tab', { name: /All · 3/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Live · 1/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Draft · 1/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Closed · 1/ })).toBeInTheDocument();
  });

  it('exports a role’s applicants as a download, and disables export with no applications', async () => {
    const withApps = { ...role('r1', 'Perception Engineer', 'live'), applicationsCount: 2 };
    let exportedRole: string | undefined;
    let auth: string | null = null;
    server.use(
      rolesHandler([withApps, role('r2', 'Firmware Lead', 'draft')]),
      http.get(`${BASE}/roles/:roleId/applications/export`, ({ params, request }) => {
        exportedRole = params['roleId'] as string;
        auth = request.headers.get('authorization');
        return new HttpResponse(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
          headers: { 'Content-Type': 'application/zip' },
        });
      }),
    );
    // jsdom has no object URLs; stub them for this test only.
    const urlStatics = URL as unknown as Record<string, unknown>;
    const original = {
      createObjectURL: urlStatics['createObjectURL'],
      revokeObjectURL: urlStatics['revokeObjectURL'],
    };
    const createObjectURL = vi.fn(() => 'blob:export');
    Object.assign(urlStatics, { createObjectURL, revokeObjectURL: vi.fn() });
    const clicked: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });

    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());

    const buttons = screen.getAllByRole('button', { name: /Export to Excel/i });
    expect(buttons[1]).toBeDisabled(); // Firmware Lead has no applications
    await user.click(buttons[0]!);

    await waitFor(() => expect(clicked).toEqual(['Perception Engineer - applicants.zip']));
    expect(exportedRole).toBe('r1');
    expect(auth).toMatch(/^Bearer /);
    expect(createObjectURL).toHaveBeenCalledOnce();
    clickSpy.mockRestore();
    Object.assign(urlStatics, original);
  });

  it('filters the list by status when a pill is clicked', async () => {
    server.use(rolesHandler(ROLES));
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /Draft · 1/ }));

    expect(screen.queryByText('Perception Engineer')).not.toBeInTheDocument();
    expect(screen.getByText('Firmware Lead')).toBeInTheDocument();
  });

  it('pauses a live role via the transition endpoint and refetches', async () => {
    let transitioned: { roleId?: string; to?: string } = {};
    let list = [role('r1', 'Perception Engineer', 'live')];
    server.use(
      http.get(`${BASE}/roles`, () => HttpResponse.json({ items: list, total: list.length })),
      http.post(`${BASE}/roles/:roleId/transition`, async ({ params, request }) => {
        const bodyJson = (await request.json()) as { to: string };
        transitioned = { roleId: params['roleId'] as string, to: bodyJson.to };
        list = [role('r1', 'Perception Engineer', 'paused')]; // server now reports it paused
        return HttpResponse.json(list[0]);
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Pause' }));

    await waitFor(() => expect(transitioned.to).toBe('paused'));
    expect(transitioned.roleId).toBe('r1');
    // After refetch, the role is paused → a Resume action appears (and Pause is gone).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument());
  });

  it('closes a role via the Close menu → "Close for now" (after confirm)', async () => {
    let transitioned: { to?: string } = {};
    server.use(
      rolesHandler([role('r1', 'Perception Engineer', 'live')]),
      http.post(`${BASE}/roles/:roleId/transition`, async ({ request }) => {
        transitioned = (await request.json()) as { to?: string };
        return HttpResponse.json(role('r1', 'Perception Engineer', 'closed'));
      }),
    );
    // Closing a live role prompts a confirm (it leaves the live site) — accept it.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    // Close now opens a two-option menu; pick "Close for now".
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('menuitem', { name: /Close for now/ }));
    await waitFor(() => expect(transitioned.to).toBe('closed'));
    expect(confirmSpy).toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('permanently deletes a role via the Close menu → "Delete permanently" (after confirm)', async () => {
    let deletedId: string | undefined;
    server.use(
      rolesHandler([role('r1', 'Perception Engineer', 'live')]),
      http.delete(`${BASE}/roles/:roleId`, ({ params }) => {
        deletedId = params['roleId'] as string;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('menuitem', { name: /Delete permanently/ }));
    await waitFor(() => expect(deletedId).toBe('r1'));
    expect(confirmSpy).toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('does not delete when the confirm is cancelled', async () => {
    let deleteCalled = false;
    server.use(
      rolesHandler([role('r1', 'Perception Engineer', 'live')]),
      http.delete(`${BASE}/roles/:roleId`, () => {
        deleteCalled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false); // user cancels
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('menuitem', { name: /Delete permanently/ }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(deleteCalled).toBe(false);
    confirmSpy.mockRestore();
  });

  it('opens a role on title click', async () => {
    server.use(rolesHandler([role('r1', 'Perception Engineer', 'live')]));
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={onOpen} />);
    await waitFor(() => expect(screen.getByText('Perception Engineer')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /Open Perception Engineer/ }));
    expect(onOpen).toHaveBeenCalledWith('r1');
  });

  it('a DRAFT role has a "Review & publish" action that opens the role', async () => {
    server.use(rolesHandler([role('r2', 'Firmware Lead', 'draft')]));
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<RolesList onNav={vi.fn()} onOpenRole={onOpen} />);
    await waitFor(() => expect(screen.getByText('Firmware Lead')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /Review & publish/i }));
    expect(onOpen).toHaveBeenCalledWith('r2');
  });
});
