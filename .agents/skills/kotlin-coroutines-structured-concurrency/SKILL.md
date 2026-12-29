---
name: kotlin-coroutines-structured-concurrency
description: Use when writing or reviewing Kotlin code that stores CoroutineScope, launches from init/non-suspending APIs, calls runBlocking, or catches broad exceptions around suspend calls.
---

# Kotlin coroutines: structured concurrency

## Core Principle

Tie coroutine scopes to the **caller's lifecycle**, not as a property on the callee. Repositories, managers, use cases, and data sources should expose `suspend` APIs and let the caller own cancellation, errors, and lifecycle.

**Silent-cancellation bug:** Once a stored `CoroutineScope` is cancelled, every future `launch` on it silently completes as cancelled — no exception, no log, no work run.

## When to Use

- A class stores `private val scope: CoroutineScope` or constructs `MainScope()` / `CoroutineScope(...)` internally (or inside a function / `by lazy`).
- An `init { scope.launch { ... } }` block or `Initializer.initialize()` launching coroutines.
- Non-suspending public functions on non-UI classes that call `scope.launch { ... }`.
- `runBlocking { ... }` in suspend-capable app code or tests (where `runTest` applies).
- `runCatching { suspendCall() }` or `catch (e: Exception / Throwable / CancellationException)` around a `suspend` call without rethrowing `CancellationException`.

## Rules & Invariants

1. **No stored `CoroutineScope` on callees (§1, §4):** Remove injected or internally-constructed scopes (`MainScope()`, `CoroutineScope(Dispatchers.Default + SupervisorJob())`, per-call or `by lazy` scopes). Expose `suspend` APIs instead.
2. **No `init`-block launches (§2):** Do not launch work in constructors or `init` blocks. Expose explicit `suspend fun init()` / `login()` so callers can `await`, observe errors, and cancel.
3. **No fire-and-forget from non-UI classes (§3):** Repositories, managers, use cases, and data sources must not expose non-suspending `scope.launch` methods.
   - **UI ↔ state-holder carve-out (ALL 3 must hold):** (a) class is a UI state holder (`ViewModel`, Decompose Component, feature model — directly bound by UI); (b) uses a lifecycle-bound scope (`viewModelScope`, component `coroutineScope`, `rememberCoroutineScope()` — never `AppScope` or ad-hoc scope); (c) caller is a real UI event (click, key handler, lifecycle hook).
4. **No opaque DI-bound singleton or `Initializer` launches (§5):** `Initializer.initialize()` may only register listeners/contributors, never `launch`. For background loops, ask "is the consumer's lifecycle observable?":
   - **Pattern 1 (preferred):** Observable and already in a coroutine context → invert reaction directly into the mutation site (e.g., `signOut()`). Delete the loop class.
   - **Pattern 2:** Periodic or deferred → `WorkManager` / `BGTaskScheduler` with a one-shot `suspend` enqueue at startup.
   - **Pattern 3:** Synchronous consumer with no observable lifecycle (e.g., OTel `Sampler`, AIDL stub, broadcast bridge) → expose a named `suspend` function and launch at an explicit named call site (never `init`, never a `Bootable` auto-discovery interface).
   - **Review check:** Can a reader grep the launch site, know when it starts, observe if it's running/crashed, and stop/restart it? If not, refactor.
5. **Never swallow `CancellationException` (§6):** Around any `suspend` call (in `suspend fun`, `launch`, Flow `collect`, etc.), broad `catch (e: Exception/Throwable)` and `runCatching` must explicitly rethrow `CancellationException`. Acceptable shapes:
   - Separate `catch (e: CancellationException) { throw e }` before `catch (e: Exception)`.
   - `if (e is CancellationException) throw e` inside the catch.
   - `runCatching { ... }.onFailure { if (it is CancellationException) throw it; ... }`.
   - `runCatching { ... }.getOrThrow()`.
   - Do **not** rely on `currentCoroutineContext().ensureActive()` as a general substitute for rethrowing `CancellationException`: if a child call throws `CancellationException` while the current `Job` is still active, `ensureActive()` returns without throwing and swallows cancellation. Use `ensureActive()` only to check the *current* job's cancellation state (e.g., cooperative loops).
   - Narrow carve-out: catching `TimeoutCancellationException` from your own `withTimeout`. Catching non-cancellation subtypes (`IOException`, domain errors) is fine.
6. **Avoid `runBlocking` (§7):**
   - **App code:** Make the function `suspend`, or launch on a lifecycle scope at a non-suspending boundary. Legitimate blocking boundaries only: CLI `main`, synchronous Java interop, framework callbacks without suspending alternatives, migration shims (minimal body).
   - **Tests:** Use `runTest` (virtual time, `TestDispatcher`, cleanup) instead of real-time `runBlocking`.
   - **`ContentProvider` carve-out:** Allowed only inside member functions (`query`, `insert`, `update`, `delete`, `onCreate`, `call`) of direct/indirect `android.content.ContentProvider` subclasses — never in companion objects or "Provider-like" classes.

## Quick Reference

| Symptom | Anti-pattern | Fix |
|---|---|---|
| `private val scope: CoroutineScope` | Stored callee scope | Remove; make APIs `suspend` |
| `init { scope.launch { ... } }` | Construction-time launch | Explicit `suspend fun init()` |
| `fun foo() { scope.launch { ... } }` on repo/manager/use case | Fire-and-forget | `suspend fun foo()`; UI state holder picks scope |
| `fun onClick() { viewModelScope.launch { ... } }` | UI ↔ state-holder boundary | Keep (verify 3 carve-out conditions) |
| `private val scope = MainScope()` | Internal stored scope | Remove; make APIs `suspend` |
| `@SingleIn(AppScope)` launching in `init` | Opaque DI launch (§5) | Pattern 1/2/3; explicit launch site |
| `Initializer.initialize()` calls `launch` | Launching initializer (§5) | Register only; orchestrator owns launch |
| `catch (e: Exception/Throwable/CancellationException)` with no rethrow | Swallowed cancellation (§6) | Explicitly rethrow `CancellationException` (`if (e is CancellationException) throw e`) |
| `runCatching { suspendCall() }.onFailure { ... }` unguarded | Swallowed cancellation (§6) | Guard `if (it is CancellationException) throw it` or `.getOrThrow()` |
| `runBlocking` in suspend-capable app code | Blocking bridge (§7) | Make `suspend` or launch at boundary |
| `runBlocking` in tests | Real-time test (§7) | Use `runTest` |
| `runBlocking` in `ContentProvider` member | Carve-out (§7) | Allowed; keep body minimal |

## Refactoring Guidance

1. Start at the leaf (repository or data source farthest from UI).
2. Convert public functions to `suspend` one at a time; let the compiler surface callers.
3. At each caller, pick the scope deliberately (`viewModelScope`, `lifecycleScope`, `coroutineScope { }`, or explicit `Job`).
4. Delete the `CoroutineScope` constructor parameter and DI binding once unused. Do this incrementally.

## When NOT to Apply

- UI state holders absorbing non-suspending UI events (§3 carve-out).
- Lifecycle owners with explicit `close`/`cancel`/restart policy or app-scoped singletons with injected `Application.applicationScope` (still **cannot** launch from `init`/`initialize()` per §5).
- Already-suspending APIs.
- Tests deliberately using `TestScope` as an ambient virtual-time scope.

## Red Flags During Review

| Thought | Reality |
|---|---|
| "I'll add a `CoroutineExceptionHandler`" | The scope shouldn't exist. |
| "Launch in `init` so data is ready" | Unready state is the bug; use explicit phasing. |
| "The caller doesn't want `suspend`" | Let the caller choose fire-and-forget at their scope. |
| "Just a small fire-and-forget" | Silent cancellation turns it into silent failure. |
| "We caught and logged it" | Unrethrown `CancellationException` silently un-cancels the coroutine (§6). |
| "Just one `runBlocking` on a minor path" | If the caller can be async, `runBlocking` is wrong (§7). |
| "Tests are simpler with `runBlocking`" | Slow, real-time, loses `TestDispatcher`. Use `runTest` (§7). |

## References

- **For before/after Kotlin examples of stored scopes, `init` launches, UI carve-out, and DI initializers (§1–§5):** read [references/scope-and-init-patterns.md](references/scope-and-init-patterns.md).
- **For `CancellationException` guard shapes, `runBlocking`, `runTest`, and `ContentProvider` examples (§6–§7):** read [references/cancellation-and-runblocking.md](references/cancellation-and-runblocking.md).

## Related

- [`kotlin-flow-state-event-modeling`](../kotlin-flow-state-event-modeling/SKILL.md) — `StateFlow`, `SharedFlow`, `Channel`, `stateIn`, and one-shot events.
