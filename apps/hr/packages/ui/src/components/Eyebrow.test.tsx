import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Eyebrow } from './Eyebrow.js';

describe('Eyebrow', () => {
  it('renders the .eyebrow class with its children', () => {
    render(<Eyebrow>Open roles</Eyebrow>);
    const el = screen.getByText('Open roles');
    expect(el).toHaveClass('eyebrow');
  });

  it('forwards className', () => {
    render(<Eyebrow className="mb-3">Careers</Eyebrow>);
    expect(screen.getByText('Careers')).toHaveClass('eyebrow', 'mb-3');
  });
});
