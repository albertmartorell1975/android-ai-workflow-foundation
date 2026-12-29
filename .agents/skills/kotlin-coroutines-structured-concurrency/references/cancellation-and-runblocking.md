# Cancellation Propagation & `runBlocking`

Before/after Kotlin examples for sections 6–7 of [kotlin-coroutines-structured-concurrency](../SKILL.md).

## 6. Swallowing `CancellationException`

```kotlin
// ❌ BAD — catches CancellationException, never rethrows
suspend fun fetch() {
    try {
        api.load()
    } catch (e: Exception) {
        logger.warn("load failed", e)
    }
}

// ❌ ALSO BAD — runCatching swallows CancellationException too
suspend fun fetch() {
    runCatching { api.load() }
        .onFailure { logger.warn("load failed", it) }
}
```

### Acceptable shapes

```kotlin
// ✅ Separate catch first
try { api.load() }
catch (e: CancellationException) { throw e }
catch (e: Exception) { logger.warn("load failed", e) }

// ✅ Conditional rethrow inside broad catch
try { api.load() }
catch (e: Exception) {
    if (e is CancellationException) throw e
    logger.warn("load failed", e)
}

// ✅ Cooperative loop check only (NOT a substitute for rethrowing a caught CancellationException)
for (item in items) {
    currentCoroutineContext().ensureActive()
    process(item)
}

// ✅ runCatching with explicit guard
runCatching { api.load() }
    .onFailure {
        if (it is CancellationException) throw it
        logger.warn("load failed", it)
    }

// ✅ runCatching terminated with getOrThrow (cancellation propagates)
runCatching { api.load() }.getOrThrow()
```

Notes:
- Applies inside any suspending body (`suspend fun`, `launch { }`, Flow `collect { }`, etc.) whenever a `suspend` call is inside the `try`.
- Do **not** replace `if (e is CancellationException) throw e` with `currentCoroutineContext().ensureActive()` inside a broad `catch`: if a child coroutine throws `CancellationException` while the caller's `Job` is still active, `ensureActive()` will not throw and silently swallows the cancellation.
- Catching `TimeoutCancellationException` narrowly around your own `withTimeout` to map to a domain result is fine. Do not swallow arbitrary cancellation.
- Catching non-cancellation subtypes (`IOException`, domain exceptions) is always safe.

## 7. `runBlocking`

```kotlin
// ❌ BAD — bridging to suspend by blocking the calling thread
fun saveUser(user: User) {
    runBlocking { repository.save(user) }
}

// ✅ GOOD — make the function suspend
suspend fun saveUser(user: User) = repository.save(user)
```

If the immediate caller cannot suspend (UI callback, `BroadcastReceiver` hook), launch onto the boundary's lifecycle-bound scope instead of blocking inside `saveUser`.

Legitimate blocking boundaries: CLI `main`, synchronous Java interop APIs, framework callbacks without suspending alternatives, and migration shims — keep `runBlocking` at that outer boundary with a minimal body.

### Tests: use `runTest`

```kotlin
// ❌ BAD — real time, slow, no virtual delay
@Test fun loadsUser() = runBlocking {
    assertThat(repository.load().name).isEqualTo("Alice")
}

// ✅ GOOD — virtual time, TestDispatcher, proper cleanup
@Test fun loadsUser() = runTest {
    assertThat(repository.load().name).isEqualTo("Alice")
}
```

### `ContentProvider` carve-out

Android's `ContentProvider` methods (`query`, `insert`, `update`, `delete`, `onCreate`, `call`) are synchronous across processes. Inside **member functions** of an `android.content.ContentProvider` subclass only (not companion objects, not "Provider-like" classes), a minimal `runBlocking` bridge is allowed:

```kotlin
// ✅ Acceptable in ContentProvider member functions only
class MyProvider : ContentProvider() {
    override fun query(...): Cursor? = runBlocking { dao.query(...) }
}
```
