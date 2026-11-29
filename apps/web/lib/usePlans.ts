'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PlanEditError, sliceSlug, type Plan } from '@slice-planner/core';
import { deletePlanRequest, fetchPlans, savePlanRequest, type PlanFileError } from './plansApi';
import { createPollGuard, isForced, planReducer, renameClash, type PlanEntry, type PlanEvent } from './planSession';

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
  resolve(slug: string, choice: 'theirs' | 'mine'): void;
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
      if (stateRef.current[k]?.status === 'dirty') { key = k; break; }
    }
    if (key === undefined) return;
    busy.current = true;
    try {
      const entry = stateRef.current[key]!;
      const forced = isForced(entry);
      const previousSlug = entry.savedSlug !== null && entry.savedSlug !== key ? entry.savedSlug : undefined;
      dispatch({ type: 'saveStarted', slug: key });
      guard.current.saveStarted();
      const r = await savePlanRequest(key, { plan: entry.plan, baseHash: entry.hash, previousSlug }, forced);
      if (r.kind === 'ok') {
        setSaveError(null);
        dispatch({ type: 'saved', slug: key, stored: r.stored, previousSlug: previousSlug ?? entry.savedSlug });
      } else if (r.kind === 'conflict') {
        dispatch({ type: 'conflict', slug: key, current: r.current });
        if (forced) setSaveError(r.message); // reducer turned it into an error state
      } else {
        setSaveError(r.message);
        dispatch({ type: 'saveFailed', slug: key });
      }
    } finally {
      guard.current.saveSettled();
      busy.current = false;
    }
    // Edits made during the save were re-queued by their own timers; just continue.
    void pump();
  }, [dispatch]);

  const schedule = useCallback((key: string, immediate: boolean) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    timers.current.delete(key);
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
    
    return () => {
      stopped = true;
      alive.current = false;
      clearInterval(id);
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
    const entry = stateRef.current[slug];
    if (!entry) return;
    cancel(slug);
    guard.current.saveStarted();
    try {
      if (entry.savedSlug !== null) await deletePlanRequest(entry.savedSlug);
      setSaveError(null);
      dispatch({ type: 'deleted', slug });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not delete the plan');
    } finally {
      guard.current.saveSettled();
    }
  }, [dispatch, cancel]);

  const resolve = useCallback((slug: string, choice: 'theirs' | 'mine') => {
    dispatch({ type: 'resolve', slug, choice });
    if (choice === 'mine') schedule(slug, true);
    setSaveError(null);
  }, [dispatch, schedule]);

  return { entries, edit, create, remove, resolve, error: saveError ?? pollError, fileErrors };
}
