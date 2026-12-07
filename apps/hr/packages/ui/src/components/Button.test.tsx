import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Button, type ButtonVariant } from './Button.js';

describe('Button', () => {
  it('renders the base .btn class and defaults to primary + type=button', () => {
    render(<Button>Apply</Button>);
    const btn = screen.getByRole('button', { name: 'Apply' });
    expect(btn).toHaveClass('btn', 'btn-primary');
    expect(btn).toHaveAttribute('type', 'button');
  });

  it.each<[ButtonVariant, string]>([
    ['primary', 'btn-primary'],
    ['dark', 'btn-dark'],
    ['ghost', 'btn-ghost'],
    ['destructive', 'btn-destructive'],
    ['green', 'btn-green'],
    ['violet', 'btn-violet'],
  ])('maps variant "%s" to the verbatim class %s', (variant, expected) => {
    render(<Button variant={variant}>Label</Button>);
    expect(screen.getByRole('button', { name: 'Label' })).toHaveClass('btn', expected);
  });

  it('adds .btn-sm only when size="sm"', () => {
    const { rerender } = render(<Button>Default</Button>);
    expect(screen.getByRole('button')).not.toHaveClass('btn-sm');
    rerender(<Button size="sm">Small</Button>);
    expect(screen.getByRole('button')).toHaveClass('btn-sm');
  });

  it('sets the disabled attribute and does not fire onClick when disabled', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Disabled
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Disabled' });
    expect(btn).toBeDisabled();
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('fires onClick when enabled and forwards extra props + className', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} className="extra" aria-label="submit">
        Go
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'submit' });
    expect(btn).toHaveClass('extra');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('honors an explicit type override', () => {
    render(<Button type="submit">Submit</Button>);
    expect(screen.getByRole('button', { name: 'Submit' })).toHaveAttribute('type', 'submit');
  });
});
