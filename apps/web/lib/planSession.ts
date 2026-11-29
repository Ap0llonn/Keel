import { mergeStatusChanges, sliceSlug, type Plan, type StoredPlan } from '@slice-planner/core';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
/** Why a save was refused: the file holds another version (`changed`) or exists but cannot be read (`invalid`). */
export type ConflictReason = 'changed' | 'invalid';

export interface PlanEntry {
  plan: Plan;
  /** Hash of the file version this plan is based on; null when never saved. */
  hash: string | null;
  /** The plan of the file version `hash` points at; null when unknown (never saved, or an unreadable file). */
  base: Plan | null;
  /** Slug of the file on disk (differs from the entry key after a rename); null when never saved. */
  savedSlug: string | null;
  status: SaveStatus;
  /** The server's version when a save conflicted with reason `changed`; null otherwise. */
  conflict: StoredPlan | null;
  /**
   * Set when a save conflicted. After `resolve mine` it stays set as the marker that the next save is
   * forced (`?force=1`); cleared by a successful save or by `resolve later`.
   */
  conflictReason: ConflictReason | null;
}

export type PlanEvent =
  | { type: 'loaded'; stored: StoredPlan[] }
  | { type: 'edited'; slug: string; plan: Plan }
  | { type: 'created'; plan: Plan }
  | { type: 'saveStarted'; slug: string }
  /** `previousSlug` = the previousSlug sent with the save; lets a rename made while saving find its entry. */
  | { type: 'saved'; slug: string; stored: StoredPlan; previousSlug?: string | null }
  | { type: 'saveFailed'; slug: string }
  | { type: 'conflict'; slug: string; current: StoredPlan | null; reason: ConflictReason }
  /** `later` (unreadable file only): keep the edits unsaved, leave the file alone. */
  | { type: 'resolve'; slug: string; choice: ResolveChoice }
  | { type: 'deleted'; slug: string };

export type ResolveChoice = 'theirs' | 'mine' | 'later';

type State = Record<string, PlanEntry>;

/** True when the next save of this entry must be sent with force=1. */
export function isForced(e: PlanEntry): boolean {
  return e.conflictReason !== null;
}

function without(s: State, key: string): State {
  const { [key]: _gone, ...rest } = s;
  return rest;
}

function savedEntry(st: StoredPlan): PlanEntry {
  return {
    plan: st.plan, hash: st.hash, base: st.plan, savedSlug: sliceSlug(st.plan.slice), status: 'saved', conflict: null, conflictReason: null,
  };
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
      return { ...s, [key]: { plan: e.plan, hash: null, base: null, savedSlug: null, status: 'dirty', conflict: null, conflictReason: null } };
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
      return { ...s, [key]: { ...cur, hash: e.stored.hash, base: e.stored.plan, savedSlug, conflict: null, conflictReason: null } };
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
      if (e.reason === 'changed' && e.current && cur.base) {
        // Only statuses changed on disk (the agent reporting progress): keep the edits, adopt the new base.
        const merged = mergeStatusChanges(cur.plan, cur.base, e.current.plan);
        if (merged) {
          return { ...s, [e.slug]: { ...cur, status: 'dirty', plan: merged, hash: e.current.hash, base: e.current.plan, conflict: null, conflictReason: null } };
        }
      }
      return { ...s, [e.slug]: { ...cur, status: 'conflict', conflict: e.current, conflictReason: e.reason } };
    }
    case 'resolve': {
      const cur = s[e.slug];
      if (!cur || cur.status !== 'conflict') return s;
      if (e.choice === 'mine') {
        return { ...s, [e.slug]: { ...cur, status: 'dirty', hash: cur.conflict?.hash ?? null, base: cur.conflict?.plan ?? null } };
      }
      if (e.choice === 'later') {
        return { ...s, [e.slug]: { ...cur, status: 'error', conflict: null, conflictReason: null } };
      }
      // An unreadable file has no version to load: never drop the plan for it.
      if (!cur.conflict) return s;
      return { ...without(s, e.slug), [sliceSlug(cur.conflict.plan.slice)]: savedEntry(cur.conflict) };
    }
    case 'deleted':
      return s[e.slug] ? without(s, e.slug) : s;
  }
}

/** True when a conflict event merged into the entry (saving -> dirty): it must be saved again right away. */
export function resavesAfterConflict(before: State, after: State, slug: string): boolean {
  return before[slug]?.status === 'saving' && after[slug]?.status === 'dirty';
}

/** True while some edit is not on disk yet; closing the page now would lose it. */
export function hasUnsavedWork(s: State): boolean {
  return Object.values(s).some((e) => e.status !== 'saved');
}

export interface SaveRequest {
  slug: string;
  body: { plan: Plan; baseHash: string | null; previousSlug?: string };
  force: boolean;
}

/** The save that `dirty` entry `key` sends now. */
export function saveRequestFor(key: string, e: PlanEntry): SaveRequest {
  const previousSlug = e.savedSlug !== null && e.savedSlug !== key ? e.savedSlug : undefined;
  return {
    slug: key,
    body: { plan: e.plan, baseHash: e.hash, ...(previousSlug !== undefined ? { previousSlug } : {}) },
    force: isForced(e),
  };
}

/** Saves a closing page sends best-effort: every dirty entry (saving/failed/conflicting ones need the user). */
export function pendingFlushes(s: State): SaveRequest[] {
  return Object.entries(s).filter(([, e]) => e.status === 'dirty').map(([k, e]) => saveRequestFor(k, e));
}

/** A save that settled while a delete waited for it: the slug it wrote to, the slug it started from. */
export interface SettledSave { slug: string; from: string | null; ok: boolean }

/**
 * Files to delete for plan `slug` once any in-flight save settled: the slug it is now saved under, plus
 * the slug that save just wrote when it was this plan's save (its key, or started from the same file).
 * A failed save never wrote: its target may be another plan's file and is left alone.
 */
export function deleteTargets(
  slug: string, savedBefore: string | null, savedNow: string | null, save: SettledSave | null,
): string[] {
  const out = new Set<string>();
  if (savedNow !== null) out.add(savedNow);
  const ours = save !== null && (save.slug === slug || (save.from !== null && save.from === savedBefore));
  if (save && save.ok && ours) out.add(save.slug);
  return [...out];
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
