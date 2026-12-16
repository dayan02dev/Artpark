import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/server.js';
import { HM_USER } from '../../auth/authContext.js';
import { API_BASE_URL, APPLY_BASE_URL } from '../../lib/apiClient.js';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { RoleSwitcher } from './RoleSwitcher.js';

function applyPortals(roles: string[]) {
  server.use(http.get(`${API_BASE_URL}/auth/apply-portals`, () => HttpResponse.json({ roles })));
}

afterEach(() => vi.unstubAllGlobals());

describe('RoleSwitcher', () => {
  it('a hiring manager who also holds apply roles can switch to those portals', async () => {
    applyPortals(['leadership', 'reviewer', 'admin', 'jury']);
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderWithProviders(<RoleSwitcher />, { user: HM_USER });

    fireEvent.click(await screen.findByRole('button', { name: /switch role/i }));
    const entries = screen.getAllByRole('menuitem').map((el) => el.textContent);
    // Jury stays hidden while the apply Jury Portal is closed; this portal is the current entry.
    expect(entries).toEqual(['Leadership', 'Reviewer', 'Admin', 'Hiring Manager✓']);

    fireEvent.click(screen.getByRole('menuitem', { name: 'Leadership' }));
    expect(assign).toHaveBeenCalledWith(`${APPLY_BASE_URL}/leadership`);
  });

  it('no apply roles → no switcher', async () => {
    applyPortals([]);
    const { container } = renderWithProviders(<RoleSwitcher />, { user: HM_USER });
    await waitFor(() => expect(container.innerHTML).toBe(''));
    expect(screen.queryByRole('button', { name: /switch role/i })).toBeNull();
  });
});
