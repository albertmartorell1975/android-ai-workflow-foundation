# Focused Stress Audits (`workflow-validator`)

Apply every check relevant to the layers modified in `git diff`, and record concise outcomes (`Executed` / `Inspected` / `Inferred` / `Pending`) in the **Verification & Edge-Case Audit (SHA `<short-sha>`)** table (§3.2 of [Validation Rubric](validation-rubric.md)).

---

## 1. Anti-Slop & Proportionality Audit
- Question every new abstraction, helper, wrapper, or dependency: *What real problem does it solve? Can we delete, simplify, or reuse existing code instead?*
- Check diff proportionality against the requested task (flag bloated changes, speculative capability flags, or stacked patches/migrations over unapplied PR changes).
- Verify inline KDoc matches actual modified signatures/contracts (zero KDoc drift; zero KDoc bloat on forbidden zones).

## 2. State Machine & Dead-State Audit (`ViewModel` / `UiState`)
- Trace state transitions (`Loading -> Success`, `Loading -> Error -> Retry -> Loading -> Success`, screen re-entry, rotation/recreation).
- Every `UiState` field must be both written and read by the UI (unused flag = dead state -> `REVISE`).
- Retry/refresh must show visible feedback; re-entering a screen with valid loaded data must not trigger redundant network loads.

## 3. Lifecycle, Process Death, Compose Perf & Memory Audit
- **Process Death (Trigger #18)**: Non-root destinations and shared sub-graph ViewModels cold-restore via `SavedStateHandle`, `rememberSaveable`, and SSOT (ID-only payloads, zero critical writes in `onCleared()`/`onDestroy()`, zero secrets in Bundle, pure JVM `SavedStateHandle(mapOf(...))` test coverage).
- **Concurrency**: `collectAsStateWithLifecycle`, idempotent `LaunchedEffect` keys, `CancellationException` rethrown, zero `GlobalScope`.
- **Compose Performance *(conditional — UI diffs only)***: No un-memoized heavy work in composition, stable keys in `LazyColumn`/`LazyRow`, deferred state reads in scroll/animation modifiers.
- **Memory Leaks *(conditional — `Context`/Singleton/listener/flow diffs only)***: Zero `Activity`/`View`/non-App `Context` retention in ViewModels or `@Singleton`, `callbackFlow` paired with `awaitClose`, UI listeners paired with `DisposableEffect`.

## 4. Phase 3A Mandatory Mechanical Traces (`mode: bug-hunt` — Clean-Context Blast-Radius Audit)
Run these 3 traces incisively within the diff's real blast radius (before opening `spec.md`, without running Gradle/emulator, and without inventing artificial out-of-scope scenarios):
- **Trace 1 — Untouched-Caller Ripple Trace**: For every modified `UiState` field, `AndroidManifest.xml` flag (e.g., `localeConfig`, launchMode, permissions), navigation route/argument, or Room column/DAO contract, search (`git grep` or native codebase search) and read **all untouched callers/observers** (`LaunchedEffect`, retained ViewModels across Activity recreation, WorkManager workers, Repositories, DAOs). Flag any branch left inconsistent (e.g., missing boolean update causing a `LaunchedEffect` refresh loop, or retained ViewModel skipping locale re-formatting on `onStart()`).
- **Trace 2 — SDK Callback & Failure-Path Trace**: Audit every `catch`, `else`, early `return`, and Android platform callback (`ConnectivityManager.NetworkCallback`, `FusedLocationProviderClient`, `Lifecycle`, `SavedStateHandle`, `callbackFlow`) touched by the diff for transient nulls (e.g., `getNetworkCapabilities` inside `onAvailable`), sticky error/offline states when registration fails without `close()`, missing `awaitClose`, or swallowed `CancellationException`. Also check missing optional JSON keys against non-nullable Gson DTO fields and blank/empty/boundary inputs.
- **Trace 3 — State/Data Continuity & Preview Trace**:
  - *Room Migration Data-Semantic Compatibility*: Whenever `ROOM_MIGRATION_CHANGED=true`, verify whether legacy pre-migration rows carry stale units/scales/defaults that corrupt UI or background workers until refreshed.
  - *Concurrent Writer / Partial-Row Overwrite Races*: When columns are added or updated on a shared Room entity, verify user actions use targeted `UPDATE` statements rather than full-row `@Insert(REPLACE)` that can clobber fresh telemetry written by background workers.
  - *`@Preview` & Theme Wrapper Fidelity*: Verify modified/new `@Preview` composables do not wrap components in hardcoded light layouts that break Dark/RTL/Font-2.0x Roborazzi snapshots.
  - *Concrete Failure Filter*: Only raise `PHASE_3A_VERDICT: REVISE` when backed by exact `file:line`, concrete trigger, and observable broken outcome.

## 5. Phase 3B Spec Fidelity, Manifest Gates & Deterministic Static Audit (`mode: qa-verify`)
- Compare `Expected File Changes`, signatures, contracts, and named tests in `spec.md` (or `pr-review.md` in `review-fix` mode) against the real `git diff`.
- Verify `node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id>` output (`0` blockers, clean hunk-filtered Lint XML), execute mandatory scoped PITest across every target in `PITEST_TARGETS` when `PITEST_REQUIRED=true`, and visually inspect every PNG in `SNAPSHOT_VISUAL_AUDIT_REQUIRED` via `read_file` when `> 0`.
- Confirm mocks/fakes in tests faithfully represent production contracts (no tautological mirror tests or source-regex tests).
