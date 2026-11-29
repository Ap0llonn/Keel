# Slice Planner — Language Profiles — Design

*Date: 2026-11-29. Status: approved. Extends `2026-11-29-slice-planner-design.md` (non-goal "core must allow adding other languages later") and `2026-11-29-m3-slice-planning-design.md` (preset fallbacks, target derivation).*

## Intent

Core still hard-codes C# in a dozen places: the `I` interface prefix, `.cs` files, `Task<…>` / `Async`, `IReadOnlyList<…>`, `int id`, `void`, the `AddScoped<…>()` registration call, the `ApiController` attribute, and the `Scoped/Transient/Singleton` and `controller/minimal` enums. This change moves those conventions into **per-language JSON profiles**. Core picks a profile from the language the analyzer reports.

Why: the user wants conventions to be configurable rather than hard-coded. Users and teams must be able to **add or edit a profile without rebuilding the tool**: a team commits its tweaks or a new language to the repo. Profiles are **project config only**: nothing personal or machine-specific affects the result, so everyone on the repo gets the same conventions. The work also prepares a second language (TypeScript backends are the likely next one).

## Goals

1. Core ships a built-in `csharp` profile. With no override files, every output (conventions, plan presets, target names and files) is **byte-for-byte what it is today** on the existing test fixtures.
2. Profile override files are loaded from one place: `.planner/profiles/<language>.json`, the repo's own, committed with it. There is no personal or home-directory layer.
3. Override files are **partial** and deep-merged over the lower layers. A file for a language with no built-in profile (e.g. `kotlin.json`) adds that language, but it must then be complete.
4. Priority, lowest to highest: **built-in < repo < learned from the code < manual edits in `.planner/conventions.json`** (entries with `source: 'user-edited'` or `'ai-labeled'`, as today).
5. Core validates every file with Zod. An invalid file (bad JSON, unknown field, wrong type) shows a **header warning** naming the file and the problem, and is skipped. The other layers still apply.
6. The analyzer reports the language in the facts (`"language": "csharp"`), so detection never guesses from file extensions.
7. `slice-planner profile show [--language <id>]` prints the resolved profile and which files contributed to it, so users have a starting point to copy and edit.

**Non-goals:** a second analyzer or language; profile inheritance (`"extends"`); editing profiles in the web UI; per-kind templates in a profile (per-kind naming stays in `conventions.json`); localizing the CRUD verb lists or English pluralization; watching profile files for live reload.

**Anti-goals:**
- A personal or machine-specific setting changing the repo's conventions.
- Running code from a profile. Profiles are data only: a cloned repo must never be able to execute anything through its `.planner/profiles/`.
- Any change in today's C# output when no override files exist.
- An invalid profile that silently does nothing, or that blocks the map.

**Limit of what a profile can do:** a profile covers naming, type and file templates, plus two small detection hints (below). A new language still needs its **own analyzer** to produce facts. A profile alone does not make a language analyzable.

## Constraints

- `packages/core` stays pure: no file access. Core holds the built-in profile, the Zod schema, the merge logic and the resolution logic. `packages/adapters` reads the files.
- Plan edits run in the browser (M3), so the browser needs the **resolved** profile. It travels inside `conventions.json`, which the browser already fetches through `GET /api/conventions`.
- Existing plans store concrete strings (`Task<OrderDto>`, `IOrderSupervisor`), so changing a profile never rewrites existing plans; it only affects new presets and target derivation.
- `FactsDocument` keeps `schemaVersion: 1`. `language` is a new optional field (missing = `"csharp"`), so older facts and fixtures still parse.

## Approaches (chosen: A)

| | Approach | Trade-off |
|---|---|---|
| **A** | **Built-in `csharp.json` in core; partial override files in the repo's `.planner/profiles/`, deep-merged; the resolved profile is stored in `conventions.json`.** | Teams edit or add profiles without rebuilding; profiles are plain, committed project data. Costs a merge/validation step and one more place to look when debugging (eased by `profile show`). |
| B | Everything in each repo's `conventions.json`, no profile files | Simplest, but repeated in every repo and no file to copy between repos or to add a language. |
| C | Profiles as JS plugins | Most powerful, but runs code from cloned repos, and it isn't JSON. |

The user picked A, then removed its personal `~/.slice-planner/profiles/` layer: the config must be project config only.

## Design

### Profile model (`packages/core/src/profiles/`)

The built-in profile is `packages/core/src/profiles/csharp.json`, shown below in full; it is also the reference for users:

```json
{
  "language": "csharp",
  "displayName": "C#",
  "naming": {
    "wordStyle": "pascal",
    "identifier": "^[A-Za-z_][A-Za-z0-9_]*$"
  },
  "templates": {
    "file": "{Name}.cs",
    "interface": "I{Name}",
    "async": { "wrapper": "Task<{T}>", "voidWrapper": "Task", "suffix": "Async" },
    "list": "IReadOnlyList<{T}>",
    "optional": "{T}?",
    "void": "void",
    "idParam": { "name": "id", "type": "int" },
    "defaultProperties": [{ "name": "Id", "type": "int" }, { "name": "Name", "type": "string" }],
    "registration": { "withInterface": "Add{Lifetime}<{Interface}, {Class}>()", "classOnly": "Add{Lifetime}<{Class}>()" }
  },
  "detection": {
    "entryAttributes": ["ApiController"],
    "classEndpointKinds": ["controller"]
  }
}
```

Field meanings:
- `{Name}` is the type or class name being placed; `{T}` is a wrapped type; `{Lifetime}`, `{Interface}` and `{Class}` are registration parts.
- `naming.wordStyle`: `pascal | camel | snake`. It sets how type names split into words (`splitSuffix`, stem detection). The current regex is the `pascal` case.
- `naming.identifier`: a regex string for valid identifiers. It replaces `isIdentifier` in plan validation, so plans are checked against the repo's language.
- `templates.interface`: `null` for a language without an interface-naming convention. Core then strips no prefix and derives no interface name from a template; interfaces still pair through the facts.
- `templates.async`: `null` means the language has no async wrapping; the fallback signatures are then never wrapped and no suffix is used. `suffix` may be `""` (e.g. a TypeScript `Promise<{T}>` with no name suffix).
  - **Non-empty suffix:** a kind counts as async by the majority of its existing method names ending with the suffix. This is today's rule, so C# output is unchanged.
  - **Empty suffix:** the majority of the existing methods' `isAsync` flag from the facts decides.
  - **No methods at all:** `shape.asyncMethods` decides, as today.
- `detection`: the facts-reading hints core needs to find entry points. They replace `attributes.includes('ApiController')` and `e.kind === 'controller'` in `orderLayers.ts`.

`ProfileSchema` (strict Zod) validates a complete profile; `ProfileOverrideSchema` is its deep-partial form for override files. Unknown keys are errors in both, so typos show up as warnings instead of being ignored.

### Merge rules: `mergeProfile(base, override) → profile`

- Objects merge key by key, recursively.
- Arrays, strings, numbers and booleans **replace** the lower value (arrays never concatenate).
- An explicit `null` replaces too. That is how a team turns off `interface` or `async`.
- `language` in a file must equal the file name (`kotlin.json` → `"kotlin"`), or be omitted. A mismatch is a validation warning and the file is skipped.

### Resolution: `resolveProfile(language, layers) → { profile | null, sources, warnings }`

- `layers` = `[{ path, json }]` (today at most one: the repo file), passed in by the adapter. A list keeps the merge general without adding sources now.
- Start from the built-in profile for `language`, or from nothing if there is none. Validate each layer against `ProfileOverrideSchema` and merge it if valid; an invalid layer adds a warning (`<path>: <zod issue path>: <message>`) and is skipped.
- At the end, the merged result is validated against `ProfileSchema`. If it is still incomplete (a new language whose file leaves out a field), the warning lists the missing fields and `profile` is `null`.
- `sources` lists the repo-relative files that contributed (e.g. `.planner/profiles/csharp.json`), for `profile show` and for the header.

**No usable profile** (an unknown language and no complete file): the map still builds. Inference runs with the built-in C# profile, so core functions always receive a complete profile and never branch on `null`. The header warns, e.g. `No profile for "kotlin": add .planner/profiles/kotlin.json (see slice-planner profile show --language csharp for the format)`. The **New slice** button is disabled with that same reason. *(Claude's call: planning in a language the tool can't name would produce wrong code names, so it is refused rather than guessed.)*

### Where the profile is used

Every function below takes the resolved profile as a parameter instead of a literal:

| Today | Becomes |
|---|---|
| `naming.ts:8` strips `I` | strips the prefix/suffix of `templates.interface` (none when `null`); word split by `wordStyle` |
| `infer.ts:59` `I${token}${suffix}` | `templates.interface` with `{Name}` ← `${token}${suffix}` |
| `infer.ts:79-81` `Add${lifetime}<…>()` | `templates.registration` |
| `infer.ts:88` `${classPattern}.cs` | `templates.file` with `{Name}` ← class pattern |
| `targets.ts:38` `I${className}` | `templates.interface` (still used only when the class name doesn't match the kind's `classPattern`; otherwise the kind's `interfacePattern` from conventions wins, as today) |
| `targets.ts:55-56` `.cs` | `templates.file` with `{Name}` ← the class or interface name. The per-kind `filePattern` stays informational, as today, so a renamed class still gets a matching file name |
| `createSlicePlan.ts:62-83` | `async.suffix`, `async.wrapper` / `voidWrapper`, `list`, `optional`, `void`, `idParam`; `:116` default properties ← `defaultProperties` |
| `operations.ts:19` strips `Async` | strips `async.suffix` (nothing when `async` is `null`) |
| `orderLayers.ts:35-39` | `detection.classEndpointKinds`, `detection.entryAttributes` |
| `plan/schema.ts` `isIdentifier` | `naming.identifier` (see below) |

Plan validation: the plan schema checks only the shape. Identifier checks move to the edit operations and to `assertSliceNameAvailable`, which already receive the conventions, and so the profile. `parsePlan` keeps a loose check (non-empty, no whitespace) so plan files load for any language. `PUT /api/plans/:slug` also runs a core `checkPlanIdentifiers(plan, profile)` against the repo's profile after `parsePlan`, and answers `400` with the bad names, so clients other than the web UI (MCP in M5) can't save invalid names. *(Claude's call: Zod schemas are module constants and can't take a per-repo regex cleanly.)*

**How far non-Pascal naming goes in this change:** only `wordStyle`-driven word splitting (stems and suffixes during clustering and slice detection) and `naming.identifier`. These stay Pascal/English-only, and a later language change revisits them:
- pattern composition (`{Name}Service`, with no separator);
- `words.ts` (`applyPattern`, `substituteStem`, `pluralize`);
- `sliceSlug`;
- the CRUD verb lists.

A class-side template (Java's `OrderServiceImpl` next to the interface `OrderService`) is also out of scope.

**"Learned from the code" sits above the profile:** inference keeps overriding profile defaults wherever the repo shows its own style, exactly as today:
- the `Async` suffix is used only if the kind's existing methods use it;
- existing return types are reused;
- existing model properties are copied.

The profile only fills in what the code doesn't show.

### Facts

- `FactsDocumentSchema` gets `language: z.string().default('csharp')`.
- `LifetimeSchema` becomes `z.string().min(1)` and endpoint `kind` becomes `z.string().min(1)`; their TypeScript types become `string`.
- The .NET analyzer (`FactsModels.cs`, `FactsBuilder.cs`) emits `"language": "csharp"`. Its tests and the TS fixtures are updated to include it. One fixture keeps it missing, to cover the default.

### Conventions

- `Conventions` gains `language: string` and `profile: { value: Profile | null; sources: string[]; warnings: string[] }`.
- `inferConventions(facts, profile, now)` receives the resolved profile.
- `mergeConventions` always takes `language` and `profile` from the fresh result: the profile is recomputed on every analysis, and per-kind manual edits keep winning as today.
- An old `conventions.json` without these fields still loads; the browser then uses the built-in C# profile.

### Adapters (`packages/adapters/src/profileStore.ts`)

- `readProfileLayers(repoRoot, language) → layers`. It reads `<repo>/.planner/profiles/<language>.json` only.
  - A missing file is skipped silently.
  - Unreadable or invalid JSON becomes a layer carrying a parse error, which `resolveProfile` turns into a warning. The adapter never throws for a bad profile.
- `language` is validated as `^[a-z0-9-]+$` before it is used in a path.

### CLI

- `analyze`: read facts, then `readProfileLayers(root, facts.language)`, `resolveProfile`, `inferConventions(facts, profile, now)` and merge as today. `buildArchitectureMap(facts, conventions)` reads the profile from `conventions`.
- Profile warnings join `map.diagnostics` (prefixed `Profile:`), so the existing header warnings panel shows them with no new UI.
- `slice-planner profile show [--language <id>]` prints the resolved profile as JSON and then `Sources:` with each file. The language defaults to the one in `conventions.json`, else `csharp`. Exit code 1 if no complete profile results.
- Profile files are read on each analysis. Edits take effect on the next analysis (the existing **Re-analyze** button or `analyze`); no file watching.

### Web

- `planning.ts` / `usePlanning.ts` pass `conventions.profile.value ?? builtinProfile('csharp')` (when `language` is `csharp` or missing) into `createSlicePlan`, the edit operations and `deriveTargets`.
- **New slice** is disabled, with the header's reason as its tooltip, when `conventions.profile.value` is `null`.

## Calls made by Claude (correct if wrong)

- The resolved profile is stored in `conventions.json`. All its inputs are project files, so that is safe to commit, and the browser already fetches that file.

- Profile field names and shape as in the `csharp.json` above, including `optional`, `void`, `defaultProperties` and `registration`, which the handoff list didn't name.
- A small `detection` section (`entryAttributes`, `classEndpointKinds`) so `orderLayers.ts` loses its C#-only checks, even though "naming and templates" was the stated scope.
- Arrays replace and `null` replaces when merging; unknown keys are errors.
- The profile is recomputed on every analysis.
- With no usable profile the map still works but planning is disabled.
- Identifier validation moves out of the plan Zod schema into the edit operations.
- A `profile show` command; no `profile init` (users copy the output).
- CRUD verb lists and English pluralization stay in core (non-goal).
- An empty async suffix falls back to the facts' `isAsync` flag (reviewer question 3).
- `deriveTargets` keeps using `templates.file` with the class name and ignores the per-kind `filePattern`, as today (question 2).
- With no usable profile, inference runs on the built-in C# profile and planning is disabled (question 5).
- The server checks plan identifiers against the profile on save (question 6).
- Non-Pascal support is limited to word splitting and identifier checks (question 4).

## Left to the builder

- How the built-in JSON is bundled into core (JSON import or a generated TS module), as long as `csharp.json` exists as a readable file in the repo.
- The exact word-split regexes for `camel` and `snake`.
- Warning wording beyond the examples above.
- Order of the refactor across files, as long as the C# fixtures stay byte-for-byte identical at each step.
