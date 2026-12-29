---
name: viewmodel-architecture-governance
description: Enforce Android ViewModel architecture rules. Use when creating or reviewing ViewModels, viewModelScope actions, MutableStateFlow.update, sealed UI state models, DomainError/UiText mapping, concurrency guards (Job/Mutex), or SavedStateHandle process-death restoration.
---

# ViewModel Architecture Governance

This skill centralizes all architectural mandates for ViewModels to ensure consistency, testability, and resource efficiency.

## 1. Passive Initialization Mandate

The `ViewModel` constructor and `init` block MUST remain **passive**. It is strictly forbidden to launch coroutines or start data collection during construction.

- **Imperative Actions (One-shot loads, manual triggers)**: Expose a dedicated function (e.g., `onStart()`) and trigger it from the UI.
- **Reactive Data Streams (Database observers, Config flows)**: Avoid manual collection in `init`. Use the **Declarative State Pattern** with the `stateIn` operator.

> **See [Passive Initialization Mandate](references/passive-initialization.md)** for code examples and testing benefits.

## 2. UI State Modeling (The Hybrid Pattern)

To ensure a robust interface, use the **Hybrid Model**: a `data class` for global coordination and a `sealed interface` for mutually exclusive content.

- **Mutually Exclusive Phases** (Initial, Success, Error, NeedsPermission): Use a `sealed interface` for the `content` property.
- **Additive/Overlay States** (isLoading, Dialogs, FAB visibility): Use `Boolean` flags in the parent `data class`.
- **Atomic State Updates (UDF)**: You MUST use `MutableStateFlow.update { ... }` to modify the state. NEVER use `_state.value = _state.value.copy(...)` to prevent state race conditions.
- **Strict Default-Free & Non-Nullable UI Models (Mappers as Sole Authority)**: UI data models (`*UiModel`) nested inside `Success` states MUST NOT declare default parameter values (`= ...`) or nullable fields (`?`). UI Mappers/Factories are the sole authority for formatting and fallback resolution, guaranteeing compile-time fail-fast safety when UI models evolve.
- **Zero Hardcoded Strings & Resource Isolation in ViewModels (`DomainError` + `UiText` Mandate)**:
  - ViewModels MUST NOT contain hardcoded error message strings nor import `R.string` to handle domain failures.
  - The `Error` branch inside the mutually exclusive `content` sealed interface MUST expose the typed `DomainError` (`data class Error(val error: DomainError)`) for primary content load failures, or use `UiText` for transient/overlay UI feedback (e.g., Snackbars/Toasts).
  - Translating `DomainError` into human-readable localized or dynamic text is the **exclusive responsibility of the UI layer** via `UiText` (`DynamicString` and `StringResource`) and a UI extension function `fun DomainError.toUiText(): UiText`.

> **See [Hybrid UI State](references/hybrid-ui-state.md)** for detailed implementation examples and the Flexibility Clause.
> **See [UiText & DomainError Mapping](references/ui-text-error-mapping.md)** for the canonical `UiText` contract and UI-layer error translation.

## 3. UI Actions & Coroutine Management

To ensure a clean separation of concerns and a passive UI, the **ViewModel MUST manage its own coroutines** for any UI-triggered actions.

- **Non-suspending UI Actions**: Functions exposed by the ViewModel for UI events (clicks, form submissions) MUST NOT be `suspend` functions. They should launch work internally using `viewModelScope`.
- **Passive UI**: Screen composables should only notify the ViewModel and not handle `rememberCoroutineScope`.

> **See [UI Actions & Coroutine Management](references/ui-actions-coroutines.md)** for implementation patterns and rationale.

## 4. Action Idempotency & Concurrency Guarding

To prevent redundant work or double side-effects, the ViewModel MUST ensure that its actions are idempotent.

Choose the appropriate guard pattern (KISS — prefer the simplest Main-Thread-safe guard):
- **UDF State or `Job` Guarding (Primary & Preferred for ViewModels)**: Since `viewModelScope` runs on `Dispatchers.Main.immediate`, guard UI actions synchronously with `if (_state.value.isLoading) return` or a tracked `Job?` (`if (loadJob?.isActive == true) return` to ignore duplicates, or `job?.cancel()` for latest-wins).
- **Mutex Guarding (Rare — Reserved for Complex Concurrency)**: Use `Mutex` ONLY when concurrent calls can arrive from multiple background threads (e.g., system/service callbacks) or when you explicitly require FIFO sequential queuing (`withLock`) across suspension points. Do NOT add `Mutex` to ordinary Main-Thread UI actions simply because they call a `suspend` function.

> **See [Concurrency Guarding Patterns](references/mutex-guarding.md)** for exact code implementations and when to use Mutex vs UDF.

## 5. Process Death & Single-Activity State Restoration

In a Single-Activity Jetpack Compose architecture, the OS Low Memory Killer (`lmkd`) silently terminates cached background processes without invoking `Activity.onDestroy()` or `ViewModel.onCleared()`. When the user returns from Recents, `NavHost` restores the backstack directly onto the top destination without executing previous screens.

- **Persist Critical Flow & Input State**: Store route arguments (`savedStateHandle.toRoute<T>()`), user search queries, active filters, selected tabs, and multi-step sub-graph draft state in `SavedStateHandle` or a disk-backed SSOT (Room / DataStore) — never solely in volatile `MutableStateFlow` properties. *(Purely ephemeral visual flags such as animations or loading overlays do not need Bundle persistence.)*
- **SRP & Hilt `ViewModelComponent` Encapsulation**: For single reactive read keys, prefer `savedStateHandle.getStateFlow(key, initialValue)` *(note: avoid wrapping interactive Compose `TextField` inputs in async `combine(...).stateIn(...)` chains that can cause cursor jumps; keep synchronous `MutableStateFlow.update` for live text input)*. When persisting multiple keys or reusing draft persistence across sibling screens (e.g., Login and SignUp), extract a pure Kotlin contract (`*DraftStore`) + separate Android implementation (`SavedState*DraftStore`) bound via `@Binds` in Hilt `ViewModelComponent` (`@InstallIn(ViewModelComponent::class)`) instead of scattering `savedStateHandle[KEY] = ...` across ViewModels.
- **Clean Bundle Teardown (`remove`)**: When clearing consumed state (e.g., after submission success or one-shot navigation results), call `savedStateHandle.remove<T>(key)` rather than overwriting with empty strings or `false`, keeping the serialized `Bundle` clean.
- **Never Persist Secrets (OWASP MASVS-STORAGE)**: NEVER store plaintext passwords, auth tokens, or password visibility flags (`isPasswordVisible`) in `SavedStateHandle` or `rememberSaveable` (which marshal across Binder IPC to `system_server`). Keep secrets strictly in ViewModel RAM (so configuration changes like rotation preserve UX, while OS Process Death wipes them cleanly).
- **Zero Single-Entry-Point Coupling**: Never assume an earlier screen in the backstack populated a mutable `@Singleton`, `Application`, or `companion object` cache in RAM. Every non-root destination `ViewModel` MUST be self-sufficient from its route arguments (`SavedStateHandle`) + SSOT.
- **Prevent `TransactionTooLargeException`**: Keep `SavedStateHandle` payloads lightweight (primitive IDs, enums, short query strings). Never serialize full domain lists, bitmaps, or large DTOs into `SavedStateHandle`; re-derive data reactively from Room/Repository.
- **No Late Persistence in `onCleared()`**: Persist drafts or critical mutations eagerly (or at latest on user action / `onStop`), never inside `ViewModel.onCleared()`.
- **Black-Box Pure JVM Restoration Testing**: Whenever a `ViewModel` (or its injected `SavedState*Store`) reads/writes `SavedStateHandle`, verify cold restoration in a pure JVM unit test by reusing the same `SavedStateHandle` across fresh `ViewModel` instances (keeping `KEY_*` constants `private` instead of coupling tests to internal keys) and asserting `savedStateHandle.keys().isEmpty()` after `clear()` and zero persisted secrets.
