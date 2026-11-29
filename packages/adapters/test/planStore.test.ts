import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializePlan, type Plan } from '@slice-planner/core';
import { PlanConflictError, deletePlan, listPlans, readPlan, savePlan, updatePlan } from '../src/index.js';

const plan = (slice: string, updatedAt = '2026-11-29T00:00:00.000Z'): Plan => ({
  schemaVersion: 1, slice, createdAt: '2026-11-29T00:00:00.000Z', updatedAt, components: [], connections: [], activity: [],
});
const repo = () => mkdtemp(join(tmpdir(), 'sp-plan-'));
const file = (dir: string, slug: string) => join(dir, '.planner', 'plans', `${slug}.json`);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('planStore', () => {
  it('saves a new plan and hashes the file bytes', async () => {
    const dir = await repo();
    const stored = await savePlan(dir, plan('OrderItem'), { baseHash: null });
    const bytes = await readFile(file(dir, 'order-item'), 'utf8');
    expect(stored.hash).toBe(sha(bytes));
    expect(JSON.parse(bytes)).toEqual(stored.plan);
    expect(await readdir(join(dir, '.planner', 'plans'))).toEqual(['order-item.json']);
    const listed = await listPlans(dir);
    expect(listed).toEqual({ plans: [stored], errors: [] });
  });

  it('lists nothing when the folder is missing', async () => {
    expect(await listPlans(await repo())).toEqual({ plans: [], errors: [] });
  });

  it('conflicts on a stale baseHash, exposing the current plan', async () => {
    const dir = await repo();
    const first = await savePlan(dir, plan('Order'), { baseHash: null });
    const err = await savePlan(dir, plan('Order', 'x'), { baseHash: 'stale' }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect(err.current).toEqual(first);
    expect(err.reason).toBe('changed');
  });

  it('conflicts with reason invalid when the file exists but cannot be read', async () => {
    const dir = await repo();
    await savePlan(dir, plan('Order'), { baseHash: null });
    await writeFile(file(dir, 'order'), '{not json');
    const err = await savePlan(dir, plan('Order'), { baseHash: 'stale' }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect(err.current).toBeNull();
    expect(err.reason).toBe('invalid');
  });

  it('rejects a valid plan stored under another slice\'s file name', async () => {
    const dir = await repo();
    const stored = await savePlan(dir, plan('Invoice'), { baseHash: null });
    await writeFile(file(dir, 'order'), await readFile(file(dir, 'invoice'), 'utf8'));
    const { plans, errors } = await listPlans(dir);
    expect(plans).toEqual([stored]);
    expect(errors).toEqual([{ file: 'order.json', message: 'file name must be invoice.json' }]);
    // A save to order.json sees an unreadable file, not a plan it could overwrite as "Invoice".
    const err = await savePlan(dir, plan('Order'), { baseHash: null }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect(err).toMatchObject({ current: null, reason: 'invalid' });
  });

  it('conflicts when baseHash is null but the file exists', async () => {
    const dir = await repo();
    await savePlan(dir, plan('Order'), { baseHash: null });
    await expect(savePlan(dir, plan('Order'), { baseHash: null })).rejects.toBeInstanceOf(PlanConflictError);
  });

  it('saves over the current hash and with force', async () => {
    const dir = await repo();
    const a = await savePlan(dir, plan('Order'), { baseHash: null });
    const b = await savePlan(dir, plan('Order', '2026-12-01T00:00:00.000Z'), { baseHash: a.hash });
    expect(b.hash).not.toBe(a.hash);
    const c = await savePlan(dir, plan('Order', '2026-12-02T00:00:00.000Z'), { baseHash: 'stale', force: true });
    expect(c.plan.updatedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  it('reports invalid files in errors, not plans', async () => {
    const dir = await repo();
    await savePlan(dir, plan('Order'), { baseHash: null });
    await writeFile(file(dir, 'bad'), '{not json');
    await writeFile(file(dir, 'wrong'), '{"schemaVersion":1}');
    const { plans, errors } = await listPlans(dir);
    expect(plans.map((p) => p.plan.slice)).toEqual(['Order']);
    expect(errors.map((e) => e.file).sort()).toEqual(['bad.json', 'wrong.json']);
    expect(errors[0]!.message).toBeTruthy();
  });

  it('renames: writes the new slug and removes the old', async () => {
    const dir = await repo();
    const a = await savePlan(dir, plan('Order'), { baseHash: null });
    await savePlan(dir, plan('Invoice'), { baseHash: a.hash, previousSlug: 'order' });
    expect(await readdir(join(dir, '.planner', 'plans'))).toEqual(['invoice.json']);
  });

  it('rename onto an existing slug conflicts and keeps both', async () => {
    const dir = await repo();
    const a = await savePlan(dir, plan('Order'), { baseHash: null });
    const b = await savePlan(dir, plan('Invoice'), { baseHash: null });
    const err = await savePlan(dir, plan('Invoice'), { baseHash: a.hash, previousSlug: 'order' }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect(err.current).toEqual(b);
    expect((await readdir(join(dir, '.planner', 'plans'))).sort()).toEqual(['invoice.json', 'order.json']);
  });

  it('deletes a plan and tolerates a missing one', async () => {
    const dir = await repo();
    await savePlan(dir, plan('Order'), { baseHash: null });
    await deletePlan(dir, 'order');
    await deletePlan(dir, 'order');
    expect(await readdir(join(dir, '.planner', 'plans'))).toEqual([]);
  });

  it('rejects unsafe slugs', async () => {
    const dir = await repo();
    await expect(deletePlan(dir, '../x')).rejects.toThrow(/slug/);
    await expect(savePlan(dir, plan('___'), { baseHash: null })).rejects.toThrow(/slug/);
    await mkdir(join(dir, 'z'));
  });

  it('rename does not delete an unparseable old file', async () => {
    const dir = await repo();
    await mkdir(join(dir, '.planner', 'plans'), { recursive: true });
    await writeFile(file(dir, 'order'), '{broken');
    const err = await savePlan(dir, plan('Invoice'), { baseHash: 'whatever', previousSlug: 'order' }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect(await readFile(file(dir, 'order'), 'utf8')).toBe('{broken');
    expect(await readdir(join(dir, '.planner', 'plans'))).toEqual(['order.json']);
  });

  it('serializes concurrent saves: exactly one wins', async () => {
    const dir = await repo();
    const a = await savePlan(dir, plan('Order'), { baseHash: null });
    const results = await Promise.allSettled([
      savePlan(dir, plan('Order', 'one'), { baseHash: a.hash }),
      savePlan(dir, plan('Order', 'two'), { baseHash: a.hash }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(PlanConflictError);
  });

  it('force never overwrites another plan on rename', async () => {
    const dir = await repo();
    const a = await savePlan(dir, plan('Order'), { baseHash: null });
    const b = await savePlan(dir, plan('Invoice'), { baseHash: null });
    const err = await savePlan(dir, plan('Invoice', 'z'), { baseHash: a.hash, previousSlug: 'order', force: true }).catch((e) => e);
    expect(err).toBeInstanceOf(PlanConflictError);
    expect((await listPlans(dir)).plans.sort((x, y) => x.plan.slice.localeCompare(y.plan.slice)))
      .toEqual([b, a].sort((x, y) => x.plan.slice.localeCompare(y.plan.slice)));
  });

  it('does not gitignore plans', async () => {
    const dir = await repo();
    await savePlan(dir, plan('Order'), { baseHash: null });
    await expect(readFile(join(dir, '.planner', '.gitignore'), 'utf8')).rejects.toThrow();
  });
  describe('updatePlan', () => {
    it('applies fn, saves, and returns the new hash', async () => {
      const dir = await repo();
      await savePlan(dir, plan('Order'), { baseHash: null });
      const stored = await updatePlan(dir, 'order', (p) => ({ ...p, updatedAt: 'u1' }));
      expect(stored.plan.updatedAt).toBe('u1');
      expect(stored.hash).toBe(sha(await readFile(file(dir, 'order'), 'utf8')));
      expect(await readPlan(dir, 'order')).toEqual(stored);
    });

    it('retries after a concurrent write and keeps both changes', async () => {
      const dir = await repo();
      await savePlan(dir, plan('Order'), { baseHash: null });
      let calls = 0;
      const stored = await updatePlan(dir, 'order', (p) => {
        if (++calls === 1) {
          // Another writer lands between our read and our save.
          writeFileSync(file(dir, 'order'), serializePlan({ ...p, createdAt: '2020-01-01T00:00:00.000Z' }));
        }
        return { ...p, updatedAt: 'mine' };
      });
      expect(calls).toBe(2);
      expect(stored.plan.createdAt).toBe('2020-01-01T00:00:00.000Z');
      expect(stored.plan.updatedAt).toBe('mine');
      expect((await readPlan(dir, 'order'))?.plan).toEqual(stored.plan);
    });

    it('rejects with the conflict after 3 retries', async () => {
      const dir = await repo();
      await savePlan(dir, plan('Order'), { baseHash: null });
      let calls = 0;
      const err = await updatePlan(dir, 'order', (p) => {
        writeFileSync(file(dir, 'order'), serializePlan({ ...p, updatedAt: `other-${++calls}` }));
        return { ...p, updatedAt: 'mine' };
      }).catch((e) => e);
      expect(err).toBeInstanceOf(PlanConflictError);
      expect(calls).toBe(4);
    });

    it('rejects an unknown slug and an unsafe slug', async () => {
      const dir = await repo();
      await expect(updatePlan(dir, 'nope', (p) => p)).rejects.toThrow('No plan "nope".');
      await expect(updatePlan(dir, '../x', (p) => p)).rejects.toThrow('Invalid plan slug');
    });

    it('throws the parse error for an invalid file without retrying', async () => {
      const dir = await repo();
      await savePlan(dir, plan('Order'), { baseHash: null });
      await writeFile(file(dir, 'order'), '{not json');
      let calls = 0;
      await expect(updatePlan(dir, 'order', (p) => (calls++, p))).rejects.toThrow(SyntaxError);
      expect(calls).toBe(0);
    });
  });
});
