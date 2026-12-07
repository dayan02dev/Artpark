/**
 * Wizard field a11y tests (3.B.2). The custom radio/checkbox controls must expose their selected state
 * and a group name to assistive tech (they were previously plain buttons with visual-only selection).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LabelledRadioGroup, LabelledCheckboxGroup } from './fields';

const OPTIONS = [
  { value: 'a', label: 'Option A' },
  { value: 'b', label: 'Option B' },
] as const;

describe('LabelledRadioGroup a11y', () => {
  it('exposes role=radiogroup with a name and role=radio + aria-checked per option', () => {
    render(
      <LabelledRadioGroup label="Pick one" value="a" onChange={vi.fn()} options={[...OPTIONS]} />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Pick one' });
    expect(group).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(screen.getByRole('radio', { name: 'Option A' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Option B' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('selects via keyboard arrow keys (roving radio pattern)', async () => {
    const onChange = vi.fn();
    render(
      <LabelledRadioGroup label="Pick one" value="a" onChange={onChange} options={[...OPTIONS]} />,
    );
    const first = screen.getByRole('radio', { name: 'Option A' });
    first.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('LabelledCheckboxGroup a11y', () => {
  it('exposes role=group with a name and role=checkbox + aria-checked per option', () => {
    render(
      <LabelledCheckboxGroup
        label="Pick any"
        values={['a']}
        onToggle={vi.fn()}
        options={[...OPTIONS]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Pick any' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Option A' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: 'Option B' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });
});
