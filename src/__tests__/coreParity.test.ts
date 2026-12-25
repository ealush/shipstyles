import { describe, expect, it } from 'vitest';
import * as core from '../core.js';
import { createSheet, cx } from '../index.js';

const styles = {
  box: {
    color: 'red',
    margin: '1px 2px',
    padding: 'var(--a) 2px',
    borderRadius: 'calc(1px + 2px) 3px',
    content: 'x',
    ':hover': { color: 'blue', gap: '1px !important' },
    '@media (max-width: 9px)': { overflow: 'auto', '.in': { width: 1 } },
    '.': ['direct', 'other'],
    '--': { '--v': '1', ':focus': { '--w': '2' } },
  },
  '.dark': { box: { color: 'white' } },
};

const plain = (scoped: Record<string, Set<string>>) =>
  Object.entries(scoped).map(([key, value]) => [key, [...value]]);

describe('core', () => {
  it.each(['ship', 'a/b', '1x'])('matches the full package: %s', (name) => {
    const full = createSheet(name, null);
    const small = core.createSheet(name);
    expect(plain(small.create(styles as never))).toEqual(
      plain(full.create(styles as never)),
    );
    expect(small.getStyle()).toBe(full.getStyle());
  });

  it('shares the class registry with the full package, both ways', () => {
    const full = createSheet('reg-full', null).create({
      a: { color: 'red', margin: '1px' },
    });
    const small = core.createSheet('reg-core').create({
      a: { color: 'blue', marginTop: '2px' },
    });
    const colour = (s: Set<string>) => [...s][0]!;
    expect(cx(colour(full.a!), colour(small.a!))).toBe(colour(small.a!));
    expect(core.cx(colour(small.a!), colour(full.a!))).toBe(colour(full.a!));
  });

  it('applies styles under a bare `&` to the element itself', () => {
    const full = createSheet('amp', null);
    const scoped = full.create({ a: { '&': { color: 'red' } } } as never);
    expect((scoped as Record<string, Set<string>>)['a']?.size).toBe(1);
    expect(full.getStyle()).toMatch(/^\.[\w-]+ \{color:red;\}$/);
  });

  it('leaves a shorthand with a top-level slash as written', () => {
    const sheet = core.createSheet('slash');
    sheet.create({ a: { margin: '10px / 20px' } });
    expect(sheet.getStyle()).toContain('{margin:10px / 20px;}');
  });

  it('keeps an elliptical radius as one class, unlike the full package', () => {
    const radius = { a: { borderRadius: '10px / 20px' } };
    expect(core.createSheet('r').create(radius).a.size).toBe(1);
    expect(createSheet('r', null).create(radius).a.size).toBe(4);
  });
});
