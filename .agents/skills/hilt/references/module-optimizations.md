# Structural Module Guidelines & Optimizations

Combining interface bindings and dynamic provider declarations in the same Hilt module is a major anti-pattern that slows compiler performance and increases the compiled binary size.

## Rule 1: Strict Isolation of `@Binds` and `@Provides`
* **Interface Mappings (`@Binds`)**: Must be declared inside an `abstract class` (or Kotlin `interface`) annotated with `@Module` and `@InstallIn`. The methods must be abstract, take a single concrete parameter, and return the abstract interface.
* **Object Instantiation (`@Provides`)**: Must be declared inside a Kotlin `object` annotated with `@Module` and `@InstallIn`. This is used for third-party libraries, builder patterns, or instances requiring initialization arguments.

## Rule 2: Complete Prohibition of Companion Objects in `@Binds` Modules
Never embed a `companion object` containing `@Provides` methods inside an abstract class that declares `@Binds` methods. 

### Compilation Failure Analysis (Rule 2)
1. **Redundant Class Generation**: The Kotlin compiler compiles `companion object` blocks into a separate inner class file (e.g., `MyModule$Companion.class`). The annotation processors (Kapt/KSP) are forced to analyze multiple scopes and generate redundant factory boilerplate, bloating compiled method counts.
2. **Slower Incremental Build Times**: During incremental builds, Kapt or KSP must re-parse and compile the entire enclosing class structure if a single binding in either the parent abstract module or child companion object changes. Purely isolated abstract modules and static object modules allow optimal compiler caching.

## Rule 3: Kotlin 2.x Explicit Annotation Targets
When using Hilt qualifiers (like `@ApplicationContext`) or custom qualifiers in a **primary constructor**'s properties, use the `@param:` target prefix to avoid compilation warnings and ensure deterministic bytecode mapping. Do **not** use `@param:` on **secondary `@Inject` constructors** (rejected by Kotlin 2.2) and do **not** use `@field:` on `@Inject lateinit var` properties (flagged by Android Lint `FieldSiteTargetOnQualifierAnnotation`).

#### Example: Correct Target Specificity
```kotlin
// Primary constructor: use @param:
class RemoteConfigRepositoryImpl @Inject constructor(
    @param:ApplicationScope private val scope: CoroutineScope,
)

// Secondary @Inject constructor: omit @param:
class WorkScheduler internal constructor(
    private val scope: CoroutineScope,
    private val client: WorkClient,
) {
    @Inject
    constructor(
        @ApplicationContext context: Context,
        @ApplicationScope scope: CoroutineScope,
    ) : this(scope = scope, client = AndroidWorkClient(context))
}

// Field injection on Android entry point: omit @field:
@Inject @ApplicationScope internal lateinit var applicationScope: CoroutineScope
```

## Rule 4: Deferring Heavy Startup Dependencies (`dagger.Lazy` vs `Provider`)
Returning `Lazy<T>` from a `@Provides` method is not how Dagger defers instantiation — consumers must accept a deferred boundary (`() -> T`, `dagger.Lazy<T>`, or `Provider<T>`). To centralize DI wiring in Hilt modules and keep data/framework classes and pure-JVM tests free of Dagger imports:

* **Cached heavy singletons (`dagger.Lazy<T>`)**: Accept `dagger.Lazy<T>` in the `object` `*ProvideModule` `@Provides` function and pass `dep::get` as a Kotlin lambda `() -> T` to the consumer. Remove the corresponding `@Binds` entry from the abstract binding module to avoid duplicate bindings.
* **Dynamic per-call values (`javax.inject.Provider<T>`)**: Use `Provider<T>` when the dependency value can change during the app session and must be re-evaluated on every `.get()`.
* **Android entry points (`@HiltAndroidApp` / `@AndroidEntryPoint`)**: Field-inject `dagger.Lazy<T>` directly because entry points are not constructed through `@Provides`.
* **Failure boundary**: When invoking a deferred provider inside a reactive `callbackFlow` or repository boundary, wrap the first call in your error boundary (e.g., `safeSyncCall`) so synchronous initialization failures surface as typed errors instead of crashing long-lived collectors.

```kotlin
@Module
@InstallIn(SingletonComponent::class)
object AppProvideModule {

    @Provides
    @Singleton
    fun provideAuthLocalDataSource(
        db: dagger.Lazy<AppDatabase>,
    ): AuthLocalDataSource = AuthLocalDataSourceImpl(databaseProvider = db::get)
}

class AuthLocalDataSourceImpl(
    private val databaseProvider: () -> AppDatabase,
) : AuthLocalDataSource {
    override suspend fun saveUser(user: User) {
        databaseProvider().userDao().insertUser(user.toEntity())
    }
}
```

## Canonical Examples

### RIGHT (Pure `@Binds` Abstract Class)
```kotlin
@Module
@InstallIn(SingletonComponent::class)
abstract class RepositoryModule {

    @Binds
    @Singleton
    abstract fun bindWeatherRepository(
        impl: WeatherRepositoryImpl
    ): WeatherRepository
}
```

### RIGHT (Pure `@Provides` Kotlin Object)
```kotlin
@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    @Provides
    @Singleton
    fun provideRetrofit(): Retrofit {
        return Retrofit.Builder()
            .baseUrl("https://api.example.com/")
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }
}
```

### WRONG (Mixed Companion Object)
```kotlin
@Module
@InstallIn(SingletonComponent::class)
abstract class WeatherModule {

    @Binds
    abstract fun bindWeatherRepository(impl: WeatherRepositoryImpl): WeatherRepository

    // PROHIBITED: Do not mix Provides and Binds using companion objects!
    companion object {
        @Provides
        fun provideWeatherApi(): WeatherApi {
            return Retrofit.Builder().build().create(WeatherApi::class.java)
        }
    }
}
```