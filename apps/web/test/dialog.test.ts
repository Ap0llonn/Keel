import { describe, expect, it } from 'vitest';
import { reopenIfPending, type ModalLike } from '../lib/dialog';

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
