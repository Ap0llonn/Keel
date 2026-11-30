# Milestone 3 — deferred minors (from task and final reviews)

Task 1: minor (deferred): root-level validation issue message starts with ": "
Task 1: minor (deferred): no explicit test that existing components accept dotted names
Task 1: minor (deferred): "every problem" test asserts only >= 2
Task 1: minor (deferred): slice problem test asserts toContain('slice') only
Task 1: minor (deferred): sliceSlug('_') returns '' when called directly (parsePlan rejects such slices; server must still validate slug)
Task 2: minor (deferred): entity param name relies on patternOf('') collapsing to {Name} when no model kind (createSlicePlan.ts:125)
Task 2: minor (deferred): localeCompare used for tie-breaks (locale-dependent)
Task 2: minor (deferred): private/protected methods count as naming examples; OTHER_ROW skipped in inference but not in fallback/property source
Task 2: minor (deferred): fallback may pick a model kind absent from the slice template (signature names a class never created)
Task 2: minor (deferred): untested: sync fallback, zero-method kind, ties, default Id/Name props, role-based model choice, pluralize Day/ch/sh/s
Task 3: minor (deferred): updateMethod patch can overwrite id/status at runtime; params/properties arrays stored by reference
Task 3: minor (deferred): renameSlice doesn't rewrite connection payloads (user-authored, may go stale)
Task 3: minor (deferred): classPatternOf fallback inconsistent with addComponent; escapeRegExp duplicated in targets.ts
Task 3: minor (deferred): add/addMethod names not checked against map types; A→B and B→A both allowed (untested)
Task 3: minor (deferred): renameSlice duplicate check also fires for pre-existing duplicates (message blames the rename)
Task 3: minor (deferred): folderPattern containing {Name} uses component.stem, not the renamed class's recovered text
Task 4: minor (deferred): no two-plan tests (methodsFrom isolation, row order, shared missing node)
Task 4: minor (deferred): missing node lives in first referencing plan's row only
Task 4: minor (deferred): focus shows any edge between kept nodes, incl. other plans' planned edges (edges carry no slug)
Task 4: minor (deferred): dangling connection endpoint becomes a "missing" node named by raw id; dead plannedMethodCount fallback in focusMap
Task 5: minor (deferred): temp file left behind if write/rename fails
Task 5: minor (deferred): listPlans/readStored swallow non-ENOENT fs errors (EACCES shows as no plans)
Task 5: minor (deferred): test noise (stray mkdir, trivial gitignore test, literal a/b slug untested) and untested: save over invalid file, stale old-file hash on rename, re-create after external delete
Task 5: minor (deferred): invalid sliceSlug in body reported as "slug does not match"
Task 5: minor (deferred): lock map never pruned (one entry per slug); lock is per-process only; deletePlan has no baseHash check
Task 6: minor (deferred): rename match after save ambiguous for two never-saved plans (match by save id)
Task 6: minor (deferred): delete during in-flight save can resurrect the plan file
Task 6: minor (deferred): rename onto a disk-only file (unparseable/new) opens the generic conflict dialog instead of "name taken"
Task 6: minor (deferred): create on existing slug is a silent no-op; error is one global string; no hook tests; no-op edits still save
Task 6: minor (deferred): whitespace-only line in usePlans.ts; dropped poll doesn't clear pollError; guard/flush wiring has no hook-level test
Task 7: minor (deferred): focus mode doesn't re-fit the view (focused row stays small)
Task 7: minor (deferred): param/property rows keyed by index (refused draft can show on the wrong row after removal)
Task 7: minor (deferred): "+" slot in plan B doesn't switch the header plan from A
Task 7: minor (deferred): planMethodOnExisting not immediate; failed delete still clears selection; "None" clears unrelated selection
Task 7: minor (deferred): merged map rebuilt on every keystroke (TypeNode memo defeated)
Task 7: minor (deferred): slice draft commits on blur when conflict dialog steals focus; misleading comment NewSliceDialog; page.tsx grew to ~247 lines; no DOM interaction tests
Final: minor (deferred): renameSlice misses I-prefixed types and renames unrelated stem-sharing types (OrderStatus)
Final: minor (deferred): route-level tests for DELETE traversal/%2e%2e/empty dir after 400/save over invalid file
Final: minor (deferred): resolveEndpoint prefers component ids over map ids (theoretical shadowing)
Final: minor (deferred): analyze.e2e flakes under full parallel run (pre-existing, outside M3)
Final: minor (deferred): pagehide flush on bfcache (persisted) can later show a spurious "changed" conflict
Final: minor (deferred): rename onto an unreadable file's slug: dialog says "Keep my version overwrites" though force is refused (safe, ends in error)
Final: minor (deferred): failed delete leaves entry dirty without a timer (retried on next edit)
