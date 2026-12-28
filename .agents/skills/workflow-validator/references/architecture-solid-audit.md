# Architecture, Anti-Slop, Compose Perf & Memory Audit Checklist (`workflow-validator`)

Run deterministic static checks **first** (0 tokens), then evaluate the diff against the blocking architectural, anti-slop, performance, and memory lenses below. Respect **Severity Separation**: never trigger `REVISE` for minor style nitpicks or out-of-scope improvements.

---

## 1. Deterministic Static Audit (Run First — 0 Tokens)

Execute inside `.worktrees/impl-<feature-id>`:
```bash
node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id>
```
- **Exit code `1` (`[BLOCKERS]`)**: Strictly deterministic diff-scoped violations (domain purity, ViewModel `init`/resource/`.value =`, new `@Suppress*`, redundant `Dispatchers.IO`, `MockK`/Robolectric unit tests, `@Test` file/feature budget overflow, `System.getenv`/`fallbackToDestructiveMigration`, KDoc in `@Preview`/`*Test.kt`, Lint XML errors/warnings on new files or modified hunks) -> **`REVISE`**.
- **Exit code `0` (`[WARNINGS]`)**: Context-sensitive cues (public `*Impl`/`object`, model default params, plain `remember { mutableStateOf }`, `onCleared()`, broad `catch` in `suspend`, `Context`/`Activity` in VM/`@Singleton`, `android:exported="true"`, Design System cues) -> evaluate with engineering judgment below.
- **`[PRE-EXISTING INFO]`**: Legacy issues outside modified hunks -> **never blocking** (do not force piggybacked refactors).

---

## 2. Blocking Architecture, SOLID & Process Death Triggers

| # | Area | Pass Condition | Blocking `REVISE` Trigger |
| :-: | :--- | :--- | :--- |
| **1** | **Domain Purity** | `:domain` & `:usecases` are pure Kotlin/JVM. | Any `android.*`, `androidx.*`, Room, or Retrofit import added in `:domain`/`:usecases`. |
| **2** | **Single Responsibility (UseCases)** | One public `operator fun invoke(...)` per UseCase. | Multiple public methods, business logic leaked to ViewModel/RepoImpl, or trivial tests for 1:1 pass-through UseCases. |
| **3** | **Dependency Inversion (DIP)** | ViewModels/UseCases inject Domain interfaces. | Injecting concrete `*Impl` or DataSources into ViewModels or UseCases. |
| **4** | **DI Binding Hygiene (`hilt`)** | `@Inject constructor` classes bound via `@Binds`. | Using `@Provides` in an `object` module for an `@Inject constructor` class. |
| **5** | **Visibility Encapsulation** | `*Impl`, DAOs, Entities, DTOs are `internal`; single-file helpers are `private`. | Public `*Impl`/Entity/DAO/DTO in `:data`, or new public single-file-only helper leaking into API. |
| **6** | **Passive ViewModel** | ViewModel construction is completely passive. | `init { launch { ... } }` or side-effecting `init` block. Use declarative `stateIn` or explicit action. |
| **7** | **Atomic UI State (UDF)** | State updated via `_state.update { copy(...) }`. | `_state.value = _state.value.copy(...)` or exposing `MutableStateFlow`. |
| **8** | **Zero Resource Coupling in VM** | Errors exposed as typed `DomainError` / `UiText`. | ViewModel importing `R.string` or assembling localized UI strings. |
| **9** | **Typed Domain Errors** | Repositories return `Result<T, DomainError>` or `Flow`. | Leaking raw `Throwable`, `HttpException`, `IOException`, or `SQLiteException` across domain boundary. |
| **10** | **Model Hygiene** | DTOs, Entities, Domain models, `*UiModel` are default-free & non-nullable unless required. | Kotlin constructor defaults (`= null`, `= ""`, `= 0`) or unnecessary nullables *(top-level `*UiState` defaults and SQL `@ColumnInfo(defaultValue = ...)` permitted)*. |
| **11** | **UI Mapper Decoupling** | Display units resolved in Compose via `stringResource`. | UI Mapper concatenating hardcoded language units (`" pts"`, `"%"`) or returning dummy fallbacks. |
| **12** | **Compose State & Previews** | Stateful `*Screen` separated from Stateless `*Content`. | New stateless screen/component missing `@Preview` or reusable component hardcoding root `.fillMaxSize()`. |
| **13** | **Coroutine Cancellation Safety** | Broad `catch` in `suspend` rethrows `CancellationException`. | Swallowing `CancellationException` or using `GlobalScope`. *(Member ordering like `companion object` placement is Non-Blocking `Low`, not `REVISE`.)* |
| **14** | **Suppression & Lint Hygiene** | Warnings fixed at root cause. | Any new `@SuppressLint`/`@Suppress` without explicit justification in `spec.md` or `pr-review.md`, or Lint warnings on modified hunks. |
| **15** | **Dead Code, Anti-Slop & Proportionality** | Smallest correct solution; every added symbol/resource is used. | Unused helpers/imports/resources, speculative abstractions/wrappers/flags, stacked patches over unapplied PR migrations, or disproportionate diff bloat. |
| **16** | **KDoc Accuracy & Anti-Bloat** | Concise (1–3 line) accurate English KDoc on new/modified public contracts. | KDoc factually contradicting a changed signature/contract (*KDoc drift*), or KDoc added in forbidden zones (`@Preview`, `*Test.kt`, `private`, DTOs, 1:1 wrappers). |
| **17** | **Main-Safe Room & Retrofit** | `withContext(...)` reserved for blocking I/O or CPU work. | Wrapping main-safe Room (`suspend`/Flow/`withTransaction`) or Retrofit `suspend` calls in `withContext(Dispatchers.IO)`. |
| **18** | **Process Death & State Restoration** | Non-root destinations and ViewModels cold-restore via `SavedStateHandle`, `rememberSaveable`, and SSOT (ID-only routes; no secrets in Bundle). | (a) Mutable RAM state in `@Singleton`/`Application`/`companion object` (*Single Entry Point Illusion*); (b) User input/filters/tabs/drafts in plain `remember` or unbacked `MutableStateFlow`; (c) Persisting critical state in `onCleared()`/`onDestroy()`; (d) Large payloads in `SavedStateHandle`/Nav routes (`TransactionTooLargeException`); (e) Missing pure JVM `SavedStateHandle(mapOf(...))` restoration test; (f) Non-saveable Nav 3 stack; (g) Secrets or `isPasswordVisible` in Bundle (OWASP MASVS-STORAGE). |

---

## 3. Conditional High-Impact Android Lenses (Activate Only When Diff Touches Layer)

### Lens A: Compose UI & Performance *(when diff touches Compose UI / `*Screen.kt` / `*Content.kt`)*
- **Blocking (`REVISE`)**:
  - Heavy computation, sorting, filtering, or object allocation executed directly in composition without `remember` / `derivedStateOf`.
  - Unstable collections or missing stable `key = { ... }` in dynamic `LazyColumn` / `LazyRow` causing list jank or broken item state.
  - Reading rapidly changing scroll/animation state directly in a high-level composable scope instead of deferring to lambda-based modifiers (`Modifier.offset { ... }`, `drawBehind`, `graphicsLayer { ... }`).
- **Non-Blocking (`Low`)**: Minor micro-optimizations with negligible frame impact.

### Lens B: Memory Leaks & Lifecycle Safety *(when diff touches `Context`/`Activity`, `@Singleton`, ViewModels, callbacks, or flows)*
- **Blocking (`REVISE`)**:
  - Storing `Activity`, `View`, or non-Application `Context` inside a `ViewModel`, `@Singleton`, or long-lived object.
  - `callbackFlow` registering a listener/callback without unregistering it inside `awaitClose { ... }`.
  - Platform listener, broadcast receiver, or observer registered in Compose without `DisposableEffect` + `onDispose` cleanup.
  - Launching coroutines in an uncancelled custom `CoroutineScope` or `GlobalScope` tied to UI/framework lifecycle.

---

## 4. Non-Blocking Items (Record Under `Follow-ups & Non-Blocking Observations`, NEVER `REVISE`)

- Minor style or naming preferences (when code is already clear and passes Lint).
- Class member ordering (e.g., `companion object` position) unless explicitly violating a project `CONSTRAINTS.md` rule.
- Optional refactors, extra hardening, or future improvements outside `<feature-id>` / `pr-review.md` scope.

---

## 5. Pragmatic Testing & Triviality Audit (Blocking `REVISE` Triggers)

Whenever `*Test.kt` files are added or modified, verify mocks/fakes faithfully mirror production contracts and apply both filters:

### 1. Mechanical Red Flags (Automatic `REVISE` -> `DELETE`)
- **Unplanned test file**: `*Test.kt` outside `spec.md` (unless requested in Repair/`pr-review.md`) with no high-value logic.
- **1:1 Pass-Through UseCase**: Target `*UseCase.kt` has zero branches (`if`, `when`, `?:`, `try/catch`, collection ops, multi-repo orchestration) -> delete `*UseCaseTest`.
- **Model / Constant / 1:1 Mapper**: Testing a `data class` without custom methods, `*PreviewData`, or a 1:1 field-copying mapper.
- **Mirror / Tautology / Source-Regex Test**: Stubbing `Fake*` with `X` and asserting `X` without transformation/state transitions, or asserting regexes over source text instead of real behavior.
- **Cross-Layer Duplicate**: Re-testing a rule already tested in `:domain` or `:data` inside `:usecases` or `*ViewModelTest`.

### 2. Binary Keep Decision Tree (Every `@Test` Must Satisfy >= 1)
A `@Test` is `KEEP` **only** if it exercises at least one of:
1. **Branch or boundary**: `if`/`when`/`?:`, division by zero, empty list, HTTP/DB error path.
2. **Non-trivial transformation / math**: formula, JSON/text parsing, `Throwable -> DomainError` mapping, `*UiMapper` formatting/grouping.
3. **Orchestration / fallback**: >1 data source, cache-then-network, retry policy.
4. **ViewModel state-machine transitions or `SavedStateHandle` cold-restoration (Trigger #18)**: asserting intermediate transitions (`Loading -> Error -> Retry -> Loading -> Success`) or `SavedStateHandle(mapOf(...))` restoration.

If **none** apply -> **`DELETE` (`REVISE`)**. If multiple `@Test`s fragment inputs to the same pure function -> **`CONSOLIDATE` (`REVISE`)**.
