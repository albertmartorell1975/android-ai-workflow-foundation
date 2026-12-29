---
name: compose-side-effects
description: Use when writing or reviewing Jetpack Compose code with LaunchedEffect, DisposableEffect, SideEffect, rememberCoroutineScope, rememberUpdatedState, snapshotFlow, snackbar, navigation, focus requests, analytics, or event Flow collection.
---

# Compose: side effects

## Core Principle

Composable bodies describe UI and may be recomposed, skipped, or abandoned. External side work belongs in an effect API matching its lifecycle.

## Pick the Smallest Effect

| Need | API |
|---|---|
| Publish Compose state to non-Compose code after every successful recomposition | `SideEffect` |
| Register/unregister a listener, callback, observer, or resource | `DisposableEffect(keys...)` |
| Run suspending, deferred, or keyed one-shot work | `LaunchedEffect(keys...)` |
| Launch suspending work from a user event callback | `rememberCoroutineScope()` |
| Convert Compose snapshot reads into a Flow inside a coroutine | `snapshotFlow { ... }` inside `LaunchedEffect` |

## Rules & Invariants

1. **Effect keys define restart identity:** When a key changes, the previous effect cancels/disposes and restarts. Use stable, semantic keys (`userId`, `screenId`, `lifecycleOwner`, `focusRequester`). Avoid broad objects (`state`, `viewModel`) when one property matters, and avoid changing lambdas as keys unless restarts are intended.
2. **Avoid stale captures (`rememberUpdatedState`):** Use `rememberUpdatedState` only for long-running effects/callbacks that must **not** restart when a lambda or value changes (timeout callback, lifecycle observer callbacks, long-lived event handler). Never use it to dodge choosing proper keys.
3. **Never read `rememberUpdatedState` eagerly:** Reading its delegate inside `remember {}`, `DisposableEffect` setup, or object construction snapshots the initial value forever. Key `remember(value)` instead, or defer the read inside a lambda. It also does not make render state "non-recomposing" (use normal `State` or [`compose-state-deferred-reads`](../../catalog/compose-state-deferred-reads/SKILL.md)).
4. **Collecting Flow:**
   - Use `LaunchedEffect(events)` for side-effect/event flows (snackbars, navigation, analytics, focus commands).
   - Do not collect render state imperatively to mutate local state. Prefer lifecycle-aware `collectAsStateWithLifecycle()` on Android (`collectAsState()` elsewhere) near the state holder per [`compose-state-hoisting`](../compose-state-hoisting/SKILL.md).
   - `snapshotFlow { ... }` inside `LaunchedEffect` requires a terminal `collect`; chains without `collect` do nothing.
5. **User events:** Use `rememberCoroutineScope()` directly in click/gesture callbacks. Avoid "event flag" state that just triggers a `LaunchedEffect`.
6. **Paired registration & cleanup:** Every registration path in `DisposableEffect` needs a matching `onDispose` teardown.
7. **Focus side work:** Never trigger side work (preloading, analytics, toasts) from `if (isFocused)` in the composable body or `SideEffect`. Use `LaunchedEffect(focused)` or `snapshotFlow`. For TV/D-pad focus navigation, see [`compose-focus-navigation`](../../catalog/compose-focus-navigation/SKILL.md).
8. **Measurement back-writes:** `onSizeChanged` / `onGloballyPositioned` run in the layout phase. Writing snapshot state there is unsafe if a sibling reads it in composition. Apply captured sizes in `Modifier.layout` (see [`compose-modifier-and-layout-style`](../compose-modifier-and-layout-style/SKILL.md) §7 and [`compose-state-deferred-reads`](../../catalog/compose-state-deferred-reads/SKILL.md)).

## Common Mistakes

| Mistake | Fix |
|---|---|
| Network request directly in composable body | Move to ViewModel/state holder; `LaunchedEffect` only for UI-owned keyed work |
| Analytics property written in composable body | `SideEffect` after every successful recomposition |
| Impression/event logged in composable body | `LaunchedEffect(key)` once per key |
| `LaunchedEffect(Unit)` capturing changing `id` | Key by `id` (or `rememberUpdatedState` if restart must not happen) |
| `rememberUpdatedState(id)` to keep `LaunchedEffect(Unit)` alive | Key the effect by `id` |
| Long-lived effect calls old callback | Wrap with `rememberUpdatedState` |
| `rememberUpdatedState` read eagerly in `remember {}` | Key `remember(id) { ... }` or wrap in a lambda |
| `LaunchedEffect(state)` restarts too often | Key by the specific property |
| `LaunchedEffect(...) { nonSuspendSetter() }` | Use `SideEffect` |
| Listener registered in `LaunchedEffect` with no cleanup | Use `DisposableEffect` with `onDispose` |
| `shouldShowSnackbar = true` from click handler | Use `rememberCoroutineScope()` directly in `onClick` |
| `if (isFocused) preload()` in composable body | `LaunchedEffect(focused)` or `snapshotFlow` |
| `onSizeChanged { heightState = it.height }` read in composition | Consume height in `Modifier.layout` |

## Red Flags During Review

- "This only runs once" about code in a composable body.
- `LaunchedEffect(Unit)` in a composable with changing parameters.
- Flow chain inside an effect with no terminal `collect`.
- Effect keys picked to silence lint rather than model lifecycle.
- Callback lambdas used inside long-lived effects without a key or `rememberUpdatedState`.
- `rememberUpdatedState` read eagerly inside `remember {}` or an object constructor.

## References

- **For Kotlin code examples (keys, `rememberUpdatedState`, `snapshotFlow`, `rememberCoroutineScope`, `DisposableEffect`, focus):** read [references/effect-examples.md](references/effect-examples.md).
