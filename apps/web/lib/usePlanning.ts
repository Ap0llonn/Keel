'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  focusMap, mergePlansIntoMap,
  type ArchitectureMap, type Conventions, type EditContext, type Plan, type PlanningMap,
} from '@slice-planner/core';
import { fetchConventions } from './api';
import { editContextFor } from './planning';
import type { PlansSession } from './usePlans';

const NO_CONVENTIONS: Conventions = {
  schemaVersion: 1, generatedAt: '', solutionPath: '', layers: [], components: [], sliceTemplate: null,
};

export type PlanOp = (plan: Plan, ctx: EditContext) => Plan;

export interface Planning {
  conventions: Conventions | null;
  conventionsError: string | null;
  plans: Plan[];
  /** The map with every plan merged in (not focused). */
  planningMap: PlanningMap | null;
  /** What the map shows: `planningMap`, or only the selected plan in focus mode. */
  shownMap: PlanningMap | null;
  planSlug: string | null;
  setPlanSlug: (slug: string | null) => void;
  focused: boolean;
  setFocused: (on: boolean) => void;
  /** Runs a core edit op on plan `slug`; returns the user-readable error, or null. */
  run: (slug: string, op: PlanOp, opts?: { immediate?: boolean }) => string | null;
}

/** Conventions, plan selection, focus mode and the merged map, on top of the plans session. */
export function usePlanning(map: ArchitectureMap | null, session: PlansSession): Planning {
  const [conventions, setConventions] = useState<Conventions | null>(null);
  const [conventionsError, setConventionsError] = useState<string | null>(null);
  const [planSlug, setPlanSlugState] = useState<string | null>(null);
  const [focusRequested, setFocused] = useState(false);

  // Conventions are rewritten by each analysis: reload them whenever a new map arrives.
  const generatedAt = map?.generatedAt ?? null;
  useEffect(() => {
    if (generatedAt === null) return;
    let stale = false;
    fetchConventions().then(
      (c) => { if (!stale) { setConventions(c); setConventionsError(null); } },
      (e: unknown) => { if (!stale) setConventionsError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { stale = true; };
  }, [generatedAt]);

  const plans = useMemo(() => Object.values(session.entries).map((e) => e.plan), [session.entries]);

  // The selected plan can vanish (deleted, renamed elsewhere, conflict resolved to a deletion).
  const selected = planSlug !== null && session.entries[planSlug] ? planSlug : null;
  const focused = focusRequested && selected !== null;

  const planningMap = useMemo(
    () => (map ? mergePlansIntoMap(map, plans, conventions ?? NO_CONVENTIONS) : null),
    [map, plans, conventions],
  );
  const shownMap = useMemo(
    () => (planningMap && focused && selected ? focusMap(planningMap, selected) : planningMap),
    [planningMap, focused, selected],
  );

  const setPlanSlug = useCallback((slug: string | null) => {
    setPlanSlugState(slug);
    if (slug === null) setFocused(false);
  }, []);

  const run = useCallback((slug: string, op: PlanOp, opts?: { immediate?: boolean }): string | null => {
    if (!map) return 'The map is not loaded yet.';
    if (!conventions) return 'This repo has no conventions yet; run an analysis first.';
    const ctx = editContextFor(map, conventions, plans, slug);
    return session.edit(slug, (p) => op(p, ctx), opts);
  }, [map, conventions, plans, session]);

  return {
    conventions, conventionsError, plans, planningMap, shownMap,
    planSlug: selected, setPlanSlug, focused, setFocused, run,
  };
}
