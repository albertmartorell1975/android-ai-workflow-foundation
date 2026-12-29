# Compose Side Effect Examples

Kotlin examples for [compose-side-effects](../SKILL.md).

## 1. Effect keys

```kotlin
// ✅ Restart collection when userId changes
LaunchedEffect(userId) {
    repository.events(userId).collect { event -> handle(event) }
}

// ❌ Unit hides a changing input; collection keeps using the first userId
LaunchedEffect(Unit) {
    repository.events(userId).collect { event -> handle(event) }
}
```

## 2. Avoid stale captures with `rememberUpdatedState`

```kotlin
@Composable
fun Timeout(onTimeout: () -> Unit) {
    val latestOnTimeout by rememberUpdatedState(onTimeout)

    LaunchedEffect(Unit) {
        delay(1_000)
        latestOnTimeout()
    }
}
```

Do not use `rememberUpdatedState` to avoid proper keys:

```kotlin
// ❌ BAD: userId changes should restart the collection
val latestUserId by rememberUpdatedState(userId)
LaunchedEffect(Unit) {
    repository.events(latestUserId).collect { event -> handle(event) }
}

// ✅ GOOD: collection lifecycle follows userId
LaunchedEffect(userId) {
    repository.events(userId).collect { event -> handle(event) }
}
```

### Eager read trap inside `remember {}`

```kotlin
val latestChannelId by rememberUpdatedState(channelId)

// ❌ BAD — captured once when remember's lambda runs; never updates
val destination = remember {
    Destination(channelId = latestChannelId)
}

// ✅ GOOD — key remember on the changing value
val destination = remember(channelId) {
    Destination(channelId = channelId)
}

// ✅ ALSO GOOD — lambda defers the read to each invocation
val destination = remember {
    Destination(channelId = { latestChannelId })
}
```

## 3. Collecting event Flows and `snapshotFlow`

```kotlin
LaunchedEffect(events) {
    events.collect { event ->
        snackbarHostState.showSnackbar(event.message)
    }
}

LaunchedEffect(listState) {
    snapshotFlow { listState.firstVisibleItemIndex }
        .distinctUntilChanged()
        .collect { index -> analytics.visibleIndex(index) }
}
```

## 4. User events with `rememberCoroutineScope()`

```kotlin
@Composable
fun SaveButton(snackbarHostState: SnackbarHostState) {
    val scope = rememberCoroutineScope()

    Button(
        onClick = {
            scope.launch {
                snackbarHostState.showSnackbar("Saved")
            }
        },
    ) {
        Text("Save")
    }
}
```

## 5. Registration and cleanup with `DisposableEffect`

```kotlin
@Composable
fun ObserveLifecycle(owner: LifecycleOwner, observer: LifecycleObserver) {
    DisposableEffect(owner, observer) {
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
        }
    }
}
```

## 6. Focus-driven side work

```kotlin
// ❌ BAD — side work runs during composition whenever focused is true
@Composable
fun Preloader(interactionSource: MutableInteractionSource) {
    val focused by interactionSource.collectIsFocusedAsState()
    if (focused) {
        preloadImages()
    }
}

// ✅ GOOD — side work runs in a keyed effect
@Composable
fun Preloader(interactionSource: MutableInteractionSource) {
    val focused by interactionSource.collectIsFocusedAsState()
    LaunchedEffect(focused) {
        if (focused) preloadImages()
    }
}
```
