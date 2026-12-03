# Action Idempotency & Concurrency Guarding

To prevent redundant work, double network requests, or corrupted data from rapid user inputs (e.g., "double-clicking" a submit button), the ViewModel MUST ensure that its actions are idempotent.

There are two primary ways to guard actions: **UDF State / `Job` Guarding** (default for ViewModels) and **Mutex Guarding** (reserved for cross-thread concurrency or explicit FIFO queuing).

### The Rule of Thumb (KISS)
1. **Standard UI actions on `viewModelScope` (`Dispatchers.Main.immediate`)** — including actions that call `suspend` use cases, network fetches, or DB reads → Use a **UDF State Guard** (`if (_state.value.isLoading) return`) or a **tracked `Job?`** (`if (loadJob?.isActive == true) return` or `job?.cancel()`).
2. **Cross-thread shared state or explicit FIFO queuing** (e.g., concurrent callbacks from background threads, singleton caches/repositories accessed across dispatchers, or suspending mutations that must execute one-by-one without dropping) → Use a **`Mutex`**.

Do **NOT** add a `Mutex` to an ordinary Main-Thread ViewModel action just because it calls a `suspend` function: `viewModelScope` dispatches on `Dispatchers.Main.immediate`, so synchronous state/`Job` checks before launching are already race-free and avoid deadlock or unintended request queuing.

## 1. UDF State & `Job` Guarding (Primary Approach for ViewModels)

For standard UI interactions (button clicks, initial loads, pull-to-refresh, favorite toggles), checking the current UI state or a tracked `Job?` on the Main Thread is the preferred, most idiomatic Android approach.

### A. UDF State Guard (Visible Loading State)
Use this when the action already maps to a visual flag in the UI state (e.g., `isLoading`).

```kotlin
fun onSubmit() {
    // 1. Synchronous Main-Thread idempotency guard
    if (_state.value.isLoading) return

    viewModelScope.launch {
        _state.update { it.copy(isLoading = true) }
        try {
            repository.submitData()
        } finally {
            _state.update { it.copy(isLoading = false) }
        }
    }
}
```

### B. Tracked `Job` Guard (Invisible, Idempotent, or Single-Stream Operations)
Use a private `Job?` when an action has no dedicated loading boolean, when you want to ignore rapid duplicates without queuing, when you want latest-wins cancellation, or when starting a single-stream observer.

```kotlin
private var loadJob: Job? = null
private var monitoringJob: Job? = null

fun onStart() {
    if (loadJob?.isActive == true || _state.value.content !is UiContent.Initial) return
    loadJob = viewModelScope.launch {
        loadInitialData()
    }
}

fun startMonitoring() {
    // Single active stream; automatically recovers if ever cancelled
    if (monitoringJob?.isActive == true) return
    monitoringJob = viewModelScope.launch {
        repository.observeUpdates().collect { /* ... */ }
    }
}
```

> **Tip**: For reactive database or config streams that directly back UI state, prefer declarative `stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ...)` over manual `collect` loops.

## 2. Mutex Guarding (Complex / Cross-Thread Concurrency Only)

A `Mutex` provides thread-safe, coroutine-level mutual exclusion across suspension points.

**When a `Mutex` IS justified:**
- **Cross-thread invocations**: The function can be called concurrently from different threads (e.g., a `@Singleton` repository/cache, token refresher, Bluetooth/WorkManager callback, or system service).
- **Explicit FIFO queuing**: Subsequent calls *must not be dropped* and *must not overlap* — they must wait in line and execute sequentially (`withLock`).

> **Caution**: Avoid using `withLock` on user-triggered "Refresh" buttons unless queuing is genuinely desired; tapping Refresh three times while offline/slow would queue three consecutive network calls instead of ignoring duplicates while `isLoading == true`.

### Example: Sequential FIFO Queuing (`withLock`)
```kotlin
private val syncMutex = Mutex()

suspend fun enqueueMutation(payload: Payload) {
    syncMutex.withLock {
        repository.pushMutation(payload)
    }
}
```

### Example: Thread-Safe Fast-Entry (`tryLock` + `finally`)
Use only when concurrent background threads may trigger a silent operation and redundant invocations must exit immediately without waiting.

```kotlin
private val syncMutex = Mutex()

fun onCrossThreadSync() {
    if (!syncMutex.tryLock()) return

    scope.launch {
        try {
            repository.performHeavySync()
        } finally {
            syncMutex.unlock() // Mandatory manual release
        }
    }
}
```

### Rationale: The `try-finally` Mandate
Whenever using manual `tryLock()`, a `finally` block calling `unlock()` is **MANDATORY** to prevent deadlocks if the operation throws or is cancelled (`CancellationException`). Avoid `tryLock()` without `unlock()` — use a tracked `Job?` or `stateIn` for single-stream monitors instead.
