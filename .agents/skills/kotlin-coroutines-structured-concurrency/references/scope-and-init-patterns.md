# Stored Scopes, `init` Launches & DI Initializers

Before/after Kotlin examples for sections 1–5 of [kotlin-coroutines-structured-concurrency](../SKILL.md).

## 1. `CoroutineScope` stored as a property

```kotlin
// ❌ BAD
@Inject
class UserRepository(
    private val scope: CoroutineScope,
    private val api: UserApi,
) {
    fun refresh() {
        scope.launch { _state.value = api.fetchUser() }
    }
}

// ✅ GOOD
@Inject
class UserRepository(
    private val api: UserApi,
) {
    suspend fun refresh(): User = api.fetchUser()
}
```

## 2. `init`-block launches

```kotlin
// ❌ BAD: construction-time side effect, unbounded work
class UserSession(private val scope: CoroutineScope, private val api: Api) {
    init { scope.launch { _user.value = api.load() } }
}

// ✅ GOOD: explicit bootstrap, caller owns the suspension
class UserSession(private val api: Api) {
    private var _user: User? = null
    val user: User get() = checkNotNull(_user) { "Call init() first" }

    suspend fun init() { _user = api.load() }
}
```

## 3. Fire-and-forget from non-UI classes (and UI state-holder carve-out)

```kotlin
// ❌ BAD — repository with stored scope and fire-and-forget public API
class AnalyticsClient(private val scope: CoroutineScope, private val api: Api) {
    fun track(event: Event) {
        scope.launch { api.send(event) }
    }
    fun signOut() {
        scope.launch { api.signOut() }
    }
}

// ✅ GOOD
class AnalyticsClient(private val api: Api) {
    suspend fun track(event: Event) = api.send(event)
    suspend fun signOut() = api.signOut()
}
```

### UI ↔ state-holder boundary carve-out

```kotlin
// ✅ GOOD — state holder absorbs a non-suspending UI event onto its lifecycle-bound scope
class FavouritesViewModel(private val repo: FavouritesRepository) : ViewModel() {
    fun onToggleFavourite(item: Item) {
        viewModelScope.launch { repo.toggleFavourite(item) }
    }
}

// in Compose:
ListItem(onClick = { viewModel.onToggleFavourite(item) })
```

## 4. Stored scopes that aren't injected

```kotlin
// ❌ BAD — scope constructed in-class instead of injected
class FooManager {
    private val scope = MainScope()
    private val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
}
```

Instantiating a scope inside a function body (`fun foo() { CoroutineScope(...).launch { … } }`) or `by lazy` leaks the same unowned lifecycle. Replace with `suspend` APIs.

## 5. DI-bound singletons and `Initializer.initialize()`

```kotlin
// ❌ BAD — singleton boots work as a side effect of construction
@SingleIn(AppScope::class)
@Inject
class TokenRefresher(
    @ForScope(AppScope::class) private val scope: CoroutineScope,
    private val auth: AuthService,
) {
    init {
        scope.launch {
            while (isActive) {
                delay(5.minutes)
                auth.refreshIfNeeded()
            }
        }
    }
}

// ❌ ALSO BAD — Initializer.initialize() that launches instead of registering
class TokenInvalidatorInitializer @Inject constructor(
    @ForScope(AppScope::class) private val scope: CoroutineScope,
    private val store: AuthStore,
    private val invalidator: TokenInvalidator,
) : Initializer {
    override fun initialize() {
        scope.launch { store.tokenChanges.collect { invalidator.invalidate() } }
    }
}
```

### Pattern 1 — Invert into the consumer (preferred)

```kotlin
// ✅ GOOD — no background loop, no scope; the mutation site runs the reaction inline
class Authenticator(
    private val authStore: AuthStore,
    private val tokenInvalidator: TokenInvalidator,
) {
    suspend fun signOut() {
        authStore.clearTokens()
        tokenInvalidator.invalidate()
    }
}
```

### Pattern 2 — Scheduled work

For periodic or deferred work, use `WorkManager` / `BGTaskScheduler`. Make the enqueue suspending and call it once from a startup orchestrator.

### Pattern 3 — Explicit named launch site

For synchronous consumers with no observable lifecycle (e.g., OpenTelemetry `Sampler`, AIDL stub, broadcast bridge):

```kotlin
// ✅ GOOD — work is named; an explicit call site owns the launch
@SingleIn(AppScope::class)
class OtelConfigurableSampler(...) : Sampler {
    @Volatile private var delegate: Sampler = ...

    suspend fun observeRate(featureFlags: FeatureFlags) {
        featureFlags.observe(OTEL_SAMPLING_RATE).collect { rate ->
            delegate = Sampler.traceIdRatioBased(rate.coerceIn(0.0, 1.0))
        }
    }

    override fun shouldSample(...) = delegate.shouldSample(...)
}

// Wired explicitly at the OTel SDK init module:
applicationScope.launch { otelSampler.observeRate(featureFlags) }
```

### Good `Initializer` (registration only)

```kotlin
// ✅ GOOD — registers a contributor, does not launch
class FavouritesContributorInitializer @Inject constructor(
    private val registry: ContributorRegistry,
    private val favouritesContributor: FavouritesContributor,
) : Initializer {
    override fun initialize() {
        registry.register(favouritesContributor)
    }
}
```
