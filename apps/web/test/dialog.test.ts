import { describe, expect, it } from 'vitest';
import { modalOpen, reopenIfPending, type ModalLike } from '../lib/dialog';

const fake = (open: boolean) => {
  const d: ModalLike & { shown: number } = { open, shown: 0, showModal() { this.open = true; this.shown++; } };
  return d;
};

describe('reopenIfPending', () => {
  it('reopens a dialog closed without a choice while still mounted', () => {
    const d = fake(false); // closed by the close watcher (second Escape, no cancel event)
    expect(reopenIfPending(d, true)).toBe(true);
    expect(d).toMatchObject({ open: true, shown: 1 });
  });

  it('leaves it closed once unmounted (choice made) and ignores an open or missing dialog', () => {
    const closed = fake(false);
    expect(reopenIfPending(closed, false)).toBe(false);
    expect(closed.shown).toBe(0);
    const open = fake(true);
    expect(reopenIfPending(open, true)).toBe(false);
    expect(open.shown).toBe(0);
    expect(reopenIfPending(null, true)).toBe(false);
  });
});

/** A fake document answering querySelector for `tag[attr][attr="v"]` selector lists. */
type El = { tag: string; attrs: Record<string, string> };
const matches = (e: El, selector: string) => {
  const m = /^([a-z]*)((?:\[[^\]]+\])*)$/.exec(selector);
  if (!m) throw new Error(`unsupported selector ${selector}`);
  if (m[1] && m[1] !== e.tag) return false;
  return [...m[2]!.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, k, v]) => k! in e.attrs && (v === undefined || e.attrs[k!] === v));
};
const doc = (...els: El[]) => ({
  querySelector: (sel: string) => els.find((e) => sel.split(',').some((s) => matches(e, s.trim()))) ?? null,
});

describe('modalOpen', () => {
  it('ignores the non-modal warnings panel', () =>
    expect(modalOpen(doc({ tag: 'div', attrs: { role: 'dialog', 'aria-label': 'Warnings' } }))).toBe(false));
  it('sees an open <dialog> and an aria-modal dialog', () => {
    expect(modalOpen(doc({ tag: 'dialog', attrs: { open: '' } }))).toBe(true);
    expect(modalOpen(doc({ tag: 'div', attrs: { role: 'dialog', 'aria-modal': 'true' } }))).toBe(true);
  });
  it('ignores a closed <dialog>', () => expect(modalOpen(doc({ tag: 'dialog', attrs: {} }))).toBe(false));
});
