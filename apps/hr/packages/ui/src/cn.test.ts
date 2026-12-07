import { describe, it, expect } from 'vitest';
import { cn } from './cn.js';

/**
 * `cn` is the shared classname joiner every primitive uses (and it is re-exported from the
 * package root). Its contract is thin but load-bearing: join truthy tokens, drop every falsy
 * value, and support clsx's conditional array/object forms. It is a plain join — it does NOT
 * de-duplicate — so these tests pin that behavior rather than assume tailwind-merge semantics.
 */
describe('cn', () => {
  it('joins truthy string arguments with single spaces', () => {
    expect(cn('btn', 'btn-primary')).toBe('btn btn-primary');
  });

  it('drops falsy values (false / null / undefined / empty / 0)', () => {
    expect(cn('a', false, null, undefined, '', 0, 'b')).toBe('a b');
  });

  it('supports conditional expressions like `cond && "class"`', () => {
    const sm = true;
    const lg = false;
    expect(cn('btn', sm && 'btn-sm', lg && 'btn-lg')).toBe('btn btn-sm');
  });

  it('flattens nested arrays and object maps (clsx forms)', () => {
    expect(cn('base', ['x', 'y'], { on: true, off: false })).toBe('base x y on');
  });

  it('returns an empty string when given nothing truthy', () => {
    expect(cn(false, null, undefined, '')).toBe('');
  });

  it('preserves duplicates (it is a joiner, not a merger)', () => {
    expect(cn('p-2', 'p-2')).toBe('p-2 p-2');
  });
});
