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

## 4. Edge-Case & Contract Probing
- Probe empty/huge lists, blank inputs, offline/timeout/401/5xx errors, malformed JSON, duplicate IDs, division by zero, and locale (`ca`/`es`) text overflow where relevant to the diff.
- Confirm mocks/fakes in tests faithfully represent production contracts (no tautological mirror tests or source-regex tests).

## 5. Spec Fidelity & Deterministic Static Audit
- Compare `Expected File Changes`, signatures, contracts, and named tests in `spec.md` (or `pr-review.md` in `review-fix` mode) against the real `git diff`.
- Run `node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id>` first to deterministically cover domain purity, ViewModel invariants, `@Suppress*`, redundant `Dispatchers.IO`, `BuildConfig` vs `System.getenv`, `fallbackToDestructiveMigration`, test budgets, forbidden-zone KDoc, and hunk-filtered Lint XML.
