import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from './Badge.js';
import type { ToneName } from '../tokens.js';

describe('Badge', () => {
  it('renders the base .badge class and defaults to the slate tone', () => {
    render(<Badge>Live</Badge>);
    const badge = screen.getByText('Live');
    expect(badge).toHaveClass('badge', 'badge-slate');
  });

  it.each<[ToneName, string]>([
    ['slate', 'badge-slate'],
    ['amber', 'badge-amber'],
    ['purple', 'badge-purple'],
    ['green', 'badge-green'],
    ['blue', 'badge-blue'],
    ['red', 'badge-red'],
  ])('maps tone "%s" to the verbatim class %s', (tone, expected) => {
    render(<Badge tone={tone}>Chip</Badge>);
    expect(screen.getByText('Chip')).toHaveClass('badge', expected);
  });

  it('does not render a dot by default', () => {
    const { container } = render(<Badge>No dot</Badge>);
    expect(container.querySelector('.badge-dot')).toBeNull();
  });

  it('renders a decorative .badge-dot when dot is set', () => {
    const { container } = render(
      <Badge tone="green" dot>
        Matched
      </Badge>,
    );
    const dot = container.querySelector('.badge-dot');
    expect(dot).not.toBeNull();
    expect(dot).toHaveAttribute('aria-hidden', 'true');
  });

  it('paints the dot with currentColor so it inherits the tone text color', () => {
    // The v8 CSS gives .badge-dot no color of its own; the port makes the dot match the
    // tone by inheriting currentColor (the tone class sets `color`). This is the documented
    // contract, so pin the inline background rather than a hard-coded hex.
    const { container } = render(
      <Badge tone="red" dot>
        Rejected
      </Badge>,
    );
    const dot = container.querySelector('.badge-dot');
    expect(dot).toHaveStyle({ background: 'currentColor' });
  });

  it('renders the dot before the label text', () => {
    const badge = render(
      <Badge tone="green" dot>
        Matched
      </Badge>,
    ).container.querySelector('.badge');
    const dot = badge?.querySelector('.badge-dot');
    // The dot must be the first child so it reads as a leading indicator, matching v8.
    expect(badge?.firstElementChild).toBe(dot);
    expect(badge?.textContent).toBe('Matched');
  });

  it('forwards className', () => {
    render(<Badge className="ml-2">Tagged</Badge>);
    expect(screen.getByText('Tagged')).toHaveClass('ml-2');
  });
});
