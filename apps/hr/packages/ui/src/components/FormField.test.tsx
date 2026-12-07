import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { TextInput, SelectField, TextAreaField, FieldLabel } from './FormField.js';

describe('FormField primitives', () => {
  it('associates a TextInput label with its input for a11y', async () => {
    render(<TextInput label="Email" placeholder="you@example.com" />);
    const input = screen.getByLabelText('Email');
    expect(input.tagName).toBe('INPUT');
    await userEvent.type(input, 'a@b.com');
    expect(input).toHaveValue('a@b.com');
  });

  it('renders a TextInput with no label when omitted', () => {
    render(<TextInput placeholder="search" />);
    expect(screen.getByPlaceholderText('search')).toBeInTheDocument();
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('associates a SelectField label and renders its options', () => {
    render(
      <SelectField label="Work mode">
        <option value="on_site">On-site</option>
        <option value="hybrid">Hybrid</option>
      </SelectField>,
    );
    const select = screen.getByLabelText('Work mode');
    expect(select.tagName).toBe('SELECT');
    expect(screen.getByRole('option', { name: 'Hybrid' })).toBeInTheDocument();
  });

  it('associates a TextAreaField label with its textarea', () => {
    render(<TextAreaField label="About" />);
    const area = screen.getByLabelText('About');
    expect(area.tagName).toBe('TEXTAREA');
  });

  it('honors a caller-supplied id (does not override it) and keeps the label wired', () => {
    render(<TextInput id="email-field" label="Email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('id', 'email-field');
  });

  it('generates distinct ids for two unlabeled instances so labels never collide', () => {
    render(
      <>
        <TextInput label="First" />
        <TextInput label="Second" />
      </>,
    );
    const first = screen.getByLabelText('First');
    const second = screen.getByLabelText('Second');
    const firstId = first.getAttribute('id');
    const secondId = second.getAttribute('id');
    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();
    expect(firstId).not.toBe(secondId);
  });

  it('round-trips a controlled value/onChange on TextInput', async () => {
    function Controlled() {
      const [value, setValue] = useState('');
      return <TextInput label="Name" value={value} onChange={(e) => setValue(e.target.value)} />;
    }
    render(<Controlled />);
    const input = screen.getByLabelText('Name');
    await userEvent.type(input, 'Ada');
    expect(input).toHaveValue('Ada');
  });

  it('fires onChange when a SelectField selection changes', async () => {
    const onChange = vi.fn();
    render(
      <SelectField label="Work mode" defaultValue="on_site" onChange={onChange}>
        <option value="on_site">On-site</option>
        <option value="hybrid">Hybrid</option>
      </SelectField>,
    );
    await userEvent.selectOptions(screen.getByLabelText('Work mode'), 'hybrid');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Work mode')).toHaveValue('hybrid');
  });

  it('forwards passthrough attributes (disabled) onto the underlying input', () => {
    render(<TextInput label="Locked" disabled />);
    expect(screen.getByLabelText('Locked')).toBeDisabled();
  });

  it('renders a standalone FieldLabel with the canonical typography classes', () => {
    render(<FieldLabel htmlFor="x">Salary</FieldLabel>);
    const label = screen.getByText('Salary');
    expect(label.tagName).toBe('LABEL');
    expect(label).toHaveAttribute('for', 'x');
    expect(label).toHaveClass('font-semibold');
  });
});
