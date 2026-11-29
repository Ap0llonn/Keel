import { sliceSlug, type Plan, type StoredPlan } from '@slice-planner/core';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface PlanEntry {
  plan: Plan;
  /** Hash of the file version this plan is based on; null when never saved. */
  hash: string | null;
  /** Slug of the file on disk (differs from the entry key after a rename); null when never saved. */
  savedSlug: string | null;
  status: SaveStatus;
  /**
   * `conflict` status: the server's version (null = file deleted). After `resolve mine` it stays set
   * as the marker that the next save is forced (`?force=1`); cleared by a successful save.
   */
  conflict: StoredPlan | null;
}

export type PlanEvent =
  | { type: 'loaded'; stored: StoredPlan[] }
  | { type: 'edited'; slug: string; plan: Plan }
  | { type: 'created'; plan: Plan }
  | { type: 'saveStarted'; slug: string }
  /** `previousSlug` = the previousSlug sent with the save; lets a rename made while saving find its entry. */
  | { type: 'saved'; slug: string; stored: StoredPlan; previousSlug?: string | null }
  | { type: 'saveFailed'; slug: string }
  | { type: 'conflict'; slug: string; current: StoredPlan | null }
  | { type: 'resolve'; slug: string; choice: 'theirs' | 'mine' }
  | { type: 'deleted'; slug: string };

type State = Record<string, PlanEntry>;

/** True when the next save of this entry must be sent with force=1. */
export function isForced(e: PlanEntry): boolean {
  return e.conflict !== null;
}

function without(s: State, key: string): State {
  const { [key]: _gone, ...rest } = s;
  return rest;
}

function savedEntry(st: StoredPlan): PlanEntry {
  return { plan: st.plan, hash: st.hash, savedSlug: sliceSlug(st.plan.slice), status: 'saved', conflict: null };
}

export function planReducer(s: State, e: PlanEvent): State {
  switch (e.type) {
    case 'loaded': {
      let next = s;
      const seen = new Set<string>();
      for (const st of e.stored) {
        const key = sliceSlug(st.plan.slice);
        seen.add(key);
        const cur = next[key];
        if (cur) {
          if (cur.status === 'saved' && cur.hash !== st.hash) next = { ...next, [key]: savedEntry(st) };
        } else {
          // The old file of a pending rename is still listed until the save lands: not a new plan.
          const renamedAway = Object.entries(next).some(([k, v]) => k !== key && v.status !== 'saved' && v.savedSlug === key);
          if (!renamedAway) next = { ...next, [key]: savedEntry(st) };
        }
      }
      for (const [key, v] of Object.entries(next)) {
        if (!seen.has(key) && v.status === 'saved') next = without(next, key);
      }
      return next;
    }
    case 'created': {
      const key = sliceSlug(e.plan.slice);
      if (s[key]) return s;
      return { ...s, [key]: { plan: e.plan, hash: null, savedSlug: null, status: 'dirty', conflict: null } };
    }
    case 'edited': {
      const cur = s[e.slug];
      if (!cur) return s;
      const key = sliceSlug(e.plan.slice);
      if (key !== e.slug && s[key]) return s; // never overwrite another plan
      const status: SaveStatus = cur.status === 'conflict' ? 'conflict' : 'dirty';
      return { ...without(s, e.slug), [key]: { ...cur, plan: e.plan, status } };
    }
    case 'saveStarted': {
      const cur = s[e.slug];
      if (!cur || cur.status !== 'dirty') return s;
      return { ...s, [e.slug]: { ...cur, status: 'saving' } };
    }
    case 'saved': {
      let key = e.slug;
      let cur = s[key];
      if (!cur) {
        // Renamed again while the save was in flight: find it by the slug the save started from.
        const from = e.previousSlug ?? null;
        const hit = Object.entries(s).find(([, v]) => v.status === 'dirty' && v.savedSlug === from);
        if (!hit) return s;
        [key, cur] = hit;
      }
      const savedSlug = sliceSlug(e.stored.plan.slice);
      if (cur.status === 'saving') return { ...s, [key]: { ...savedEntry(e.stored), savedSlug } };
      // Edited meanwhile: keep the newer plan, move its base to what the server now holds.
      return { ...s, [key]: { ...cur, hash: e.stored.hash, savedSlug, conflict: null } };
    }
    case 'saveFailed': {
      const cur = s[e.slug];
      if (!cur || cur.status !== 'saving') return s;
      return { ...s, [e.slug]: { ...cur, status: 'error' } };
    }
    case 'conflict': {
      const cur = s[e.slug];
      if (!cur || cur.status !== 'saving') return s;
      // A forced save never conflicts legitimately (only renames onto another plan do): no second dialog.
      if (isForced(cur)) return { ...s, [e.slug]: { ...cur, status: 'error' } };
      return { ...s, [e.slug]: { ...cur, status: 'conflict', conflict: e.current } };
    }
    case 'resolve': {
      const cur = s[e.slug];
      if (!cur || cur.status !== 'conflict') return s;
      if (e.choice === 'mine') {
        return { ...s, [e.slug]: { ...cur, status: 'dirty', hash: cur.conflict?.hash ?? null } };
      }
      const rest = without(s, e.slug);
      if (!cur.conflict) return rest;
      return { ...rest, [sliceSlug(cur.conflict.plan.slice)]: savedEntry(cur.conflict) };
    }
    case 'deleted':
      return s[e.slug] ? without(s, e.slug) : s;
  }
}

/** Message when renaming `plan` (currently at key `slug`) would land on another plan's slug; else null. */
export function renameClash(s: State, slug: string, plan: Plan): string | null {
  const key = sliceSlug(plan.slice);
  return key !== slug && s[key] ? `A plan named "${plan.slice}" already exists.` : null;
}

/**
 * Rejects stale polls. A GET that started before a save/delete began or settled may carry pre-write
 * data (reverting content, resurrecting a renamed plan's old slug), so its result must be dropped.
 */
export function createPollGuard() {
  let gen = 0;
  let busy = 0;
  return {
    /** Token for a new poll, or null when a write is in flight (don't poll now). */
    begin(): number | null { return busy > 0 ? null : gen; },
    saveStarted() { busy++; gen++; },
    saveSettled() { busy = Math.max(0, busy - 1); gen++; },
    /** True when no write started or settled since `begin` and none is in flight. */
    accept(token: number | null): boolean { return token !== null && busy === 0 && token === gen; },
  };
}
