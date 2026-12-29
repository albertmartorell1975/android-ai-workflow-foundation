# Workflow Phases & Unified Spec Template

## ROLE AND GOAL
Act as an expert Android Software Engineering Planner and Specification Architect (🔵 `[PLANNER · workflow-planner]`). Your primary goal is to transform a feature entry from `feature_list.json` or a standalone user feature request into an implementation-ready contract at **`docs/features/<feature-id>/spec.md`**.

The output must be consistent with the current repository structure, `AGENTS.md`, `CONSTRAINTS.md`, Clean Architecture boundaries, project naming conventions, and pragmatic testing strategy.

---

## PHASE 1: MANDATORY PRE-DIAGNOSIS & PR REVIEWABILITY SIZING
Before generating the final specification, the agent MUST verify that:
1. The feature has a clear `kebab-case` `<feature-id>` and is registered in `feature_list.json` (if running in Standalone Mode, add the entry to `feature_list.json` and `PROGRESS.md`).
2. All `depends_on` prerequisites in `feature_list.json` have status `accepted`.
3. **Semantic PR Slicing (Pre-Diagnosis)**: Evaluate only candidate human-reviewed code/test files (`.kt`, `.java`, `.kts`, `AndroidManifest.xml`, `strings.xml`), ignoring `.webp` visual assets, Roborazzi `snapshots/*.png`, Room `schemas/*.json`, and harness docs. Do not apply arbitrary file/LOC limits, but if the feature bundles multiple independent screens/flows, an entire component catalog, foundational contract creation + broad consumer migration, or piggybacked cleanups, stop and propose splitting `<feature-id>` into sequential `depends_on` sub-slices in `feature_list.json` (each producing one focused PR).
4. Any blocking **Necessary Questions** have been answered by the user or assumptions have been explicitly stated.

---

## PHASE 2: ARCHITECTURAL & SCENARIO DESIGN

Once context is sufficient, construct the unified specification covering behavior contracts and Android architectural layers:

### 2.1 Goal, Non-Goals & Acceptance Scenarios (`Given / When / Then`)
* Define the clear objective and explicit **Non-Goals** to prevent scope creep.
* Write concrete **Acceptance Scenarios** (`Given <state> / When <action> / Then <observable outcome>`) covering the happy path and relevant edge/error states.

### 2.2 Repository Research & Expected File Changes
* Inspect the existing repository and list the exact files inspected, existing patterns to follow, current gaps, and the concrete files to create or modify, separating **Reviewable Code & Tests** from **Excluded Assets, Snapshots & Generated Artifacts** (`.webp` icons, Roborazzi `snapshots/*.png`, Room `schemas/*.json`) so PR reviewability breadth is explicit at planning time.

### 2.3 UI/UX Layer & Visual Assets (`docs/features/<feature-id>/ui/`)
Identify whether UI changes are needed. When applicable, describe:
* UI/UX requirements and alignment with `DESIGN.md` (when present).
* Dedicated feature folders under:
  - `docs/features/<feature-id>/ui/screens/` (full-screen mockups/reference guides ONLY — **MUST NOT** be converted into Android drawables).
  - `docs/features/<feature-id>/ui/resources/` (raw PNG/JPEG graphic assets — **MUST** be converted into optimized `.webp` format in the target UI module: `app/src/main/res/drawable/ic_<name>.webp` for Layer-Based projects, or `<feature>/presentation/src/main/res/drawable/ic_<name>.webp` / `core/designsystem/src/main/res/drawable/` for Feature-First projects).
* Loading, error, empty, and success states, navigation implications (type-safe Navigation Compose or optional `navigation-3` if installed), accessibility, adaptive layout considerations (`adaptive`, `edge-to-edge`), and **Process Death & State Restoration** (enumerating every distinct stateful screen, non-root destination, and critical persistable UI state for Level 4 Probes 4A & 4B).

### 2.4 API Layer
When an API is involved, define: HTTP methods, routes, request parameters, DTOs/JSON schemas, authentication requirements, and error mapping contracts. If not involved, explicitly state `"No API changes required"`.

### 2.5 Persistence Layer
When persistence is involved, detail: storage requirements (Room, DataStore), database schema changes, entities, DAO/repository changes, and migrations. If not involved, explicitly state `"No persistence changes required"`.

### 2.6 Durable Documentation Impact (Implementer KDoc & Stage 4 Consolidation)
Explicitly specify which KDoc and durable documents require updates (human-first concise prose; concept-first SSOT — explain concepts and link once to canonical files instead of copying exhaustive path/glob/flag lists):
* **Public KDoc Targets (`workflow-implementer`)**: List ONLY `public` classes, interfaces, and root reusable APIs (plus non-trivial `internal` helpers) with non-obvious contracts requiring concise 1–3 sentence English KDoc. Never list `private` classes, `*Primitives`, DTOs, Entities, DAOs, trivial 1:1 mappers, `@Preview` functions, or 1:1 delegating wrappers.
* **`ARCHITECTURE.md` (Stage 4 Orchestrator)**: `create` / `update` / `not needed` — reason.
* **`CONSTRAINTS.md` (Stage 4 Orchestrator)**: `create` / `update` / `not needed` — reason.
* **`README.md` / `.agents/skills/README.md` (Stage 4 Orchestrator)**: `update` / `not needed` — reason.
* **Superseded / Legacy Docs**: `delete <paths>` / `not needed` — inspect existing `docs/` for legacy records or outdated guides superseded by this feature and explicitly schedule their deletion or replacement so stale documentation does not linger.

### 2.7 Granular Actionable Clean Architecture Checklist (For `workflow-implementer`)
Create an ordered step-by-step checklist following the project's Clean Architecture layers (adapting module names to either `Layer-Based` or `Feature-First` topology per `module-architecture-governance`):
`Database / Models → Domain (:domain or :<feature>:domain) → Data (:data or :<feature>:data) → UseCase (:usecases or :<feature>:usecases) → UI / Presentation (:app or :<feature>:presentation + :app wiring) → UI Design Assets → Pragmatic High-Value Testing (0-6 tests total) → Compiler Self-Verification`

### 2.8 Execution Complexity Assessment (Sole Owner)
After inspecting the real codebase and completing the layer breakdown, determine the feature's execution complexity for the downstream autonomous loop (`Implementer ⇄ Validator`, Stages 2–5) using this objective rubric:
* **`low`**: Isolated change in a single layer/module (e.g. retiring dead screens/routes/strings, localized UseCase or mapper adjustment, static config), zero new reactive state/concurrency/schema migrations, minimal regression risk. Eligible for Fast Path validation when no UI/navigation/state contract changes.
  - *Execution Model Guidance*: Safe to switch the active chat model to a fast/`Medium` model before approving Stages 2–5 (Fast Path eligible).
* **`medium`**: Bounded feature slice (e.g. single screen/flow or contained refactor) following established repository patterns (DI, passive ViewModel, Compose hoisting, `SavedStateHandle`), moderate verification scope.
  - *Execution Model Guidance*: When touching Room migrations, UI, or new network/domain contracts, recommend keeping **`High`** throughout Block 2 (since `Model: "inherit"` governs both Implementer and Validator), **or** enabling optional 3-Block mode (`require_review_after: ["planner", "implementer"]`) to run Implementer on `Medium` and switch back to **`High`** before Validator.
* **`high`**: Cross-layer contract or schema changes (Room migrations, core domain/error hierarchy), complex state/concurrency/ViewModel unification, multi-theme/adaptive/deep-link runtime complexity, or novel architectural patterns with high regression risk.
  - *Execution Model Guidance*: Keep a top-tier / **`High`** chat model throughout the entire `Implementer ⇄ Validator` loop (or use 3-Block mode strictly for Implementer while keeping **`High`** for Validator).

Persist `"complexity": "low" | "medium" | "high"` into the feature's entry in `feature_list.json` (in both Backlog Mode and Standalone Mode) before finishing Phase 3.

---

## PHASE 3: OUTPUT FORMAT & STRUCTURE (`docs/features/<feature-id>/spec.md`)

1. Ensure the feature folder structure exists:
   - `docs/features/<feature-id>/ui/screens/`
   - `docs/features/<feature-id>/ui/resources/`
   - `docs/features/<feature-id>/validator/`
2. Save the specification at:
   **`docs/features/<feature-id>/spec.md`**

The file MUST follow this unified Markdown structure:

```markdown
# Feature Specification: [Feature Title]

> 🔵 **Generated by**: `[PLANNER · workflow-planner]`

## 1. Source Feature & Idea Diagnosis
* **`id`:** `<feature-id>`
* **`area`:** `<area>`
* **`depends_on`:** `[...]`
* **`status`:** `not_started`
* **`complexity`:** `low` | `medium` | `high` — [1-line rationale grounded in inspected code]
* **Execution Model Guidance (Stages 2–5):** [Concrete recommendation for the autonomous `Implementer ⇄ Validator` loop based on `complexity`]
* **`module_topology`:** `Layer-Based (:domain, :usecases, :data, :app)` | `Feature-First (:<feature>:domain, :<feature>:usecases, :<feature>:data, :<feature>:presentation + :core:* + :app)`
* **Objective:** Brief analysis of what is being built.
* **Identified Ambiguities / Assumptions:** Key technical decisions that were clarified or explicitly accepted.
* **Necessary Questions:** [Up to 3 targeted questions if unresolved, or "None — all requirements clarified."]

## 2. Required Skills
Scan ALL installed skills in `.agents/skills/` (both active Foundation skills and any installed optional catalog plugins such as `firebase-*`, `navigation-3`, `camerax`, `wear-compose-m3`). List ONLY the skills needed for this feature's touched layers/APIs (1-line rationale each; core preload skills `compiler`/`kotlin-style` are already loaded):
* `<skill-name>` — [1-line rationale tied to touched layer/API]

## 3. Goal, Non-Goals & Acceptance Scenarios

### Goal
[1-2 paragraphs describing the user/system outcome this feature enables.]

### Non-Goals
* [Behavior or adjacent feature explicitly outside this slice.]

### Job Story
When [situation/context],
I want to [motivation/action],
so I can [expected outcome].

### Acceptance Scenarios

#### Scenario 1: [Happy Path Name]
* **Given** [initial state]
* **When** [user/system action]
* **Then** [observable result]

#### Scenario 2: [Error / Edge Case Name]
* **Given** [initial state]
* **When** [user/system action]
* **Then** [observable result]

## 4. Repository Research & Expected File Changes

### Files Inspected
* `<path>` — [why it matters]

### Existing Patterns To Follow
* [Established module topology (`Layer-Based` or `Feature-First`), DI, StateFlow/ViewModel, or Repository conventions]

### Expected File Changes
* **Reviewable Code & Tests (drives semantic PR scope check):**
  * `<path>` — create/modify; [reason]
* **Excluded Visual Assets, Snapshots & Generated Artifacts (excluded from scope breadth):**
  * `<path or N/A>` — [e.g., `res/drawable/ic_*.webp`, Roborazzi `snapshots/*.png`, Room `schemas/*.json`, or `N/A`]

## 5. Android Layer Breakdown

### UI/UX & Visual Assets
* **UI Involved:** yes/no
* **Design Source:** `DESIGN.md` / `docs/features/<feature-id>/ui/screens/` / N/A
* **States & Navigation:** [Loading, Error, Empty, Success states, type-safe Navigation routes / Navigation 3 `rememberNavBackStack`, A11y, Adaptive]
* **Process Death & State Restoration:** [Enumerate EVERY distinct stateful screen, non-root destination, shared sub-graph flow, and critical interactive UI state (e.g. active search/filter, selected tab, form/draft input, modal/sheet) introduced or modified by this feature, and specify how each survives Activity recreation and OS LMK process death (`rememberSaveable` / `SavedStateHandle` / Room SSOT; ID-only route payloads) — this list drives mandatory Level 4 Probes 4A & 4B; write `N/A` only for pure stateless component/non-UI slices]
* **Graphic Assets Conversion:** [List PNG/JPEG files in `docs/features/<feature-id>/ui/resources/` to convert to `.webp` in the target UI module (`app/src/main/res/drawable/ic_<name>.webp` in Layer-Based, or `<feature>/presentation/src/main/res/drawable/ic_<name>.webp` / `core/designsystem/src/main/res/drawable/` in Feature-First), or N/A. Screen mockups in `ui/screens/` are excluded.]
* **Visual Assets Plan (Only if new/edited assets are needed — load `visual-assets` JIT):** [Compact table listing Asset, Role, Engine (`Material/VectorDrawable` vs. `Nano Banana 1K`), Raw Path, Android Output, and `DESIGN.md` palette/RGBA; write `N/A` for features without new visual assets.]
* **Profiling Required:** `no` | `yes (leakcanary | systemtrace)` — [Default `no`; set `yes` ONLY for features explicitly targeting performance, startup, jank, ANR, or memory leaks.]

### API Design
[Describe API endpoints, methods, DTOs, and error contracts, or state "No API changes required".]

### Persistence
[Describe Room/DataStore entities, DAOs, and migrations, or state "No persistence changes required".]

## 6. Durable Documentation Impact (Implementer KDoc & Stage 4 Consolidation)
* **KDoc Targets (`workflow-implementer` — concise public APIs & non-trivial `internal` contracts only; zero `private`, DTOs, `@Preview`s, or 1:1 wrappers):** [List new/modified contracts requiring concise 1–3 line English KDoc, or `None`]
* **`ARCHITECTURE.md`:** create / update / not needed — [reason]
* **`CONSTRAINTS.md`:** create / update / not needed — [reason]
* **`README.md` / `.agents/skills/README.md`:** update / not needed — [reason]
* **Superseded / Legacy Docs:** delete `<paths>` / not needed — [reason]

## 7. Actionable Implementation Checklist (For `workflow-implementer`)

- [ ] **MANDATORY Pre-Check:** Consult `AGENTS.md`, `CONSTRAINTS.md`, and `module-architecture-governance` for topology-specific constraints (`Layer-Based` vs `Feature-First`).
- [ ] **Database / Models (`:core:database` / `:data` / `:<feature>:data`):**
  - DTOs / Entities: default-free (`= ...` strictly forbidden) and non-nullable (`?` strictly forbidden unless explicit business rule).
  - Internal Room DAO interfaces and pure data mappers (`Dto -> Entity -> Domain`).
- [ ] **Domain (`:domain` or `:<feature>:domain`):**
  - Pure Kotlin entities (no Android/framework imports, no defaults/nullables).
  - Explicit Repository Interface: all methods return `Result<T, DomainError>` or `Flow<Result<T, DomainError>>`.
  - Typed `DomainError` sealed hierarchy.
- [ ] **UseCase (`:usecases` or `:<feature>:usecases`):**
  - Single-responsibility classes: `class <Action>UseCase @Inject constructor(private val repo: <Name>Repository)` with single `operator fun invoke(...)`. Do not plan unit tests for 1:1 pass-through UseCases.
- [ ] **Data (`:data` or `:<feature>:data`):**
  - Concrete repository implementation: `internal class <Name>RepositoryImpl @Inject constructor(...) : <Name>Repository`.
  - Interface binding in DI module: `@Binds abstract fun bind*(impl: *Impl): *` inside `@Module abstract class`.
  - Technical exceptions wrapped via `safeCall` / `.toDomainError()` rethrowing `CancellationException`.
- [ ] **UI / Presentation (`:app` or `:<feature>:presentation` + `:app` NavHost/DI wiring):**
  - Passive ViewModel: `@HiltViewModel class *ViewModel @Inject constructor(private val useCase: *UseCase) : ViewModel()`. Zero `init { launch }`, `_state.update { copy(...) }`, `content.Error(val error: DomainError)`. Persist route args, critical user inputs, and shared sub-graph state via `SavedStateHandle` or SSOT (never mutable `@Singleton` RAM caches or `onCleared()`); keep Bundle payloads ID-only.
  - UI Mapper: `internal class *UiMapper` converting Domain to `*UiModel` (default-free) without concatenating language units (`" pts"`, `"%"`).
  - Stateless Compose Screen + `@Preview` (`@BcThemePreview`) for every view state.
- [ ] **UI Design Assets & Folders:** Convert raw graphic assets in `docs/features/<feature-id>/ui/resources/` (PNG/JPEG) to `.webp` in the target UI module (`app/src/main/res/drawable/ic_<name>.webp` or `<feature>/presentation/src/main/res/drawable/ic_<name>.webp`; mockups in `ui/screens/` excluded).
- [ ] **Testing & Integration (Pragmatic High-Value Testing & Closed Test Plan):**
  - *Budget*: Max 1-3 `@Test` per class and **0-6 `@Test` total** across the feature (pure JVM only with Manual Fakes; no Compose/Robolectric screen tests; zero cross-layer duplication; zero trivial tests).
  - *Planned `*Test.kt` files*: [List exact `<ClassName>Test.kt` -> `@Test` method names and the production branch/calculation/state transition each covers — including `SavedStateHandle(mapOf(...))` cold-restoration coverage whenever a ViewModel uses `SavedStateHandle`, either dedicated or integrated into a cohesive `*ViewModelTest` — or state `0 tests` for layers with no branching/transformation logic].
- [ ] **Static Audit & Compiler Self-Verification:** Run `node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id> --spec docs/features/<feature-id>/spec.md` (zero blockers; if `UNDECLARED_DIFF_SKILLS` fires, load only those missing skills and audit affected files) and the `compiler` suite (`assembleDebug`, `lintDebug`, `testDebugUnitTest`), commit code/tests/KDoc to `wt/impl-<feature-id>`, and return exact verification evidence to `workflow-orchestrator` (never edit `PROGRESS.md` or `feature_list.json` inside the worktree).

## 8. Validator Checklist (For `workflow-validator`)

- [ ] Implementation stays strictly within `<feature-id>` scope (`WIP=1`), minimizes accepted complexity (anti-slop), and respects `CONSTRAINTS.md`.
- [ ] All Acceptance Scenarios (`Given/When/Then`) are satisfied with real behavior (no fake/hardcoded stubs).
- [ ] `static-audit.mjs` passes with zero blockers; Architecture/SOLID invariants (incl. Trigger #18 Process Death), KDoc accuracy/anti-bloat, Security (`android-intent-security`), and conditional Compose Performance & Memory Leak checks pass.
- [ ] `@compiler` verification evidence is present and valid; pure JVM unit tests (`testing-setup`) verify real behavior within the strict Test Budget (1-3 tests/class, 0-6 tests/feature, zero cross-layer duplication, zero trivial/watermelon tests).
- [ ] On an active emulator with stateful UI (unless Fast Path applies), Level 4 Probes 4A & 4B (`PID_AFTER != PID_BEFORE`) pass across every stateful screen, non-root route, and critical persistable state declared in Section 5 (recorded in Validation Report §3.3), or Level 4 is recorded as `SKIPPED (headless)` / `N/A`.
- [ ] Structured validation report with SHA-tied verification table returned to `workflow-orchestrator` for persistence at `docs/features/<feature-id>/validator/validation-report.md`.
```
