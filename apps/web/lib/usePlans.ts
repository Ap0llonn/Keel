'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PlanEditError, sliceSlug, type Plan } from '@slice-planner/core';
import { deletePlanRequest, fetchPlans, savePlanRequest, type PlanFileError } from './plansApi';
import {
  createPollGuard, deleteTargets, hasUnsavedWork, pendingFlushes, planReducer, renameClash, resavesAfterConflict, saveRequestFor,
  type PlanEntry, type PlanEvent, type ResolveChoice, type SettledSave,
} from './planSession';

const POLL_MS = 2000;
const DEBOUNCE_MS = 500;

export interface PlansSession {
  entries: Record<string, PlanEntry>;
  /**
   * Applies `fn` to the current plan of `slug`. A `PlanEditError` is returned as a message and leaves
   * state unchanged; otherwise returns null. Saves 500 ms later (debounced); pass `{ immediate: true }`
   * for structural edits (component add/remove) to save right away — the hook cannot tell which op ran.
   */
  edit(slug: string, fn: (p: Plan) => Plan, opts?: { immediate?: boolean }): string | null;
  create(p: Plan): void;
  remove(slug: string): Promise<void>;
  resolve(slug: string, choice: ResolveChoice): void;
  /** Latest save/poll/delete problem, or null. */
  error: string | null;
  /** Plan files the server could not parse (from GET /api/plans). */
  fileErrors: PlanFileError[];
}

/** Wires timers and fetch to planReducer events; every decision lives in the reducer. */
export function usePlans(): PlansSession {
  const stateRef = useRef<Record<string, PlanEntry>>({});
  const [entries, setEntries] = useState<Record<string, PlanEntry>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<PlanFileError[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const ready = useRef(new Set<string>());
  const busy = useRef(false);
  const alive = useRef(true);
  const guard = useRef(createPollGuard());
  /** The save on the wire, if any; a delete waits for it so the PUT cannot land after the DELETE. */
  const inflight = useRef<Promise<SettledSave> | null>(null);
  /** Plans being deleted: never saved again. */
  const deleting = useRef(new Set<string>());

  const dispatch = useCallback((e: PlanEvent) => {
    stateRef.current = planReducer(stateRef.current, e);
    if (alive.current) setEntries(stateRef.current);
  }, []);

  // One save at a time: a second in-flight save of the same plan would conflict with itself.
  const pump = useCallback(async (): Promise<void> => {
    if (busy.current) return;
    let key: string | undefined;
    for (const k of ready.current) {
      ready.current.delete(k);
      if (stateRef.current[k]?.status === 'dirty' && !deleting.current.has(k)) { key = k; break; }
    }
    if (key === undefined) return;
    busy.current = true;
    const entry = stateRef.current[key]!;
    const req = saveRequestFor(key, entry);
    let settle!: (s: SettledSave) => void;
    inflight.current = new Promise<SettledSave>((r) => (settle = r));
    let ok = false;
    try {
      dispatch({ type: 'saveStarted', slug: key });
      guard.current.saveStarted();
      const r = await savePlanRequest(key, req.body, req.force);
      if (r.kind === 'ok') {
        ok = true;
        setSaveError(null);
        dispatch({ type: 'saved', slug: key, stored: r.stored, previousSlug: req.body.previousSlug ?? entry.savedSlug });
      } else if (r.kind === 'conflict') {
        const before = stateRef.current;
        dispatch({ type: 'conflict', slug: key, current: r.current, reason: r.reason });
        // Status-only conflict merged into the edits: save them now (the trailing pump drains `ready`).
        if (resavesAfterConflict(before, stateRef.current, key)) ready.current.add(key);
        if (req.force) setSaveError(r.message); // reducer turned it into an error state
      } else {
        setSaveError(r.message);
        dispatch({ type: 'saveFailed', slug: key });
      }
    } finally {
      guard.current.saveSettled();
      busy.current = false;
      inflight.current = null;
      settle({ slug: key, from: entry.savedSlug, ok });
    }
    // Edits made during the save were re-queued by their own timers; just continue.
    void pump();
  }, [dispatch]);

  const schedule = useCallback((key: string, immediate: boolean) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    timers.current.delete(key);
    if (deleting.current.has(key)) return;
    const fire = () => {
      timers.current.delete(key);
      ready.current.add(key);
      void pump();
    };
    if (immediate) fire();
    else timers.current.set(key, setTimeout(fire, DEBOUNCE_MS));
  }, [pump]);

  const cancel = useCallback((key: string) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    timers.current.delete(key);
    ready.current.delete(key);
  }, []);

  useEffect(() => {
    alive.current = true;
    let stopped = false;
    const poll = async () => {
      const token = guard.current.begin();
      if (token === null) return; // a write is in flight; the next tick polls
      try {
        const listing = await fetchPlans();
        if (stopped || !guard.current.accept(token)) return; // stale: a save settled meanwhile
        setPollError(null);
        setFileErrors(listing.errors);
        dispatch({ type: 'loaded', stored: listing.plans });
      } catch (e) {
        if (!stopped) setPollError(e instanceof Error ? e.message : 'Cannot reach the server');
      }
    };
    void poll();
    const id = setInterval(poll, POLL_MS);
    const pending = timers.current;
    const readySet = ready.current;

    // Closing or reloading with edits not on disk: ask first (the browser shows its own wording).
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsavedWork(stateRef.current)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    // Leaving anyway: send the debounced saves now; keepalive lets them outlive the page.
    const onPageHide = () => {
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      if (busy.current) return; // the in-flight save's base hash is not known yet: a second PUT would conflict
      for (const r of pendingFlushes(stateRef.current)) {
        if (deleting.current.has(r.slug)) continue;
        void savePlanRequest(r.slug, r.body, r.force, { keepalive: true });
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      stopped = true;
      alive.current = false;
      clearInterval(id);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      // Flush: an edit made <500 ms before unmount must still be saved.
      for (const [k, t] of pending) { clearTimeout(t); readySet.add(k); }
      pending.clear();
      void pump();
    };
  }, [dispatch, pump]);

  const edit = useCallback((slug: string, fn: (p: Plan) => Plan, opts?: { immediate?: boolean }): string | null => {
    const entry = stateRef.current[slug];
    if (!entry) return `There is no plan "${slug}".`;
    let next: Plan;
    try {
      next = fn(entry.plan);
    } catch (e) {
      if (e instanceof PlanEditError) return e.message;
      throw e;
    }
    const clash = renameClash(stateRef.current, slug, next);
    if (clash) return clash;
    const key = sliceSlug(next.slice);
    dispatch({ type: 'edited', slug, plan: next });
    if (key !== slug) cancel(slug);
    if (stateRef.current[key]!.status === 'dirty') schedule(key, opts?.immediate === true);
    return null;
  }, [dispatch, schedule, cancel]);

  const create = useCallback((p: Plan) => {
    dispatch({ type: 'created', plan: p });
    schedule(sliceSlug(p.slice), true);
  }, [dispatch, schedule]);

  const remove = useCallback(async (slug: string): Promise<void> => {
    const before = stateRef.current[slug];
    if (!before) return;
    cancel(slug);
    deleting.current.add(slug);
    guard.current.saveStarted();
    try {
      // A PUT still on the wire would recreate the file after the DELETE: let it land first.
      const settled = inflight.current ? await inflight.current : null;
      const savedNow = stateRef.current[slug]?.savedSlug ?? before.savedSlug;
      for (const target of deleteTargets(slug, before.savedSlug, savedNow, settled)) await deletePlanRequest(target);
      setSaveError(null);
      dispatch({ type: 'deleted', slug });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not delete the plan');
    } finally {
      deleting.current.delete(slug);
      guard.current.saveSettled();
    }
  }, [dispatch, cancel]);

  const resolve = useCallback((slug: string, choice: ResolveChoice) => {
    dispatch({ type: 'resolve', slug, choice });
    if (choice === 'mine') schedule(slug, true);
    setSaveError(choice === 'later'
      ? 'The plan file on disk cannot be read (see warnings); your changes are kept here, not saved, until you save over it.'
      : null);
  }, [dispatch, schedule]);

  return { entries, edit, create, remove, resolve, error: saveError ?? pollError, fileErrors };
}
