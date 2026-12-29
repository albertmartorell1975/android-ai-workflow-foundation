---
name: compose-state-hoisting
description: "Use when adding or refactoring interactive Jetpack Compose UI that introduces or moves remember state or coordinated UI logic, or when a screen mixes app dependencies or state holders with state or effect collection and layout."
---

# Compose state hoisting

## Core Principle

Hoist state only as far as the logic needs it: simple UI element state stays local; shared UI element state moves to the lowest common composable; coordinated UI-only behavior becomes a plain state holder; business logic or app data belongs in a screen state holder (`ViewModel` / component). At the screen boundary, keep wiring separate from state-driven rendering.

## Review Procedure

1. List the state, operations, app dependencies, event streams, and imperative effects.
2. Assign each item to the lowest owner using the decision guide below.
3. Extract a plain state holder only when coordinated UI-only behavior forms a clear concept.
4. When a screen mixes app wiring with layout, keep a small wiring composable and move rendering to a plain UI composable.
5. Pass immutable UI state and explicit event callbacks across the boundary; keep UI mechanics in composition unless business logic needs their values.
6. Load focused effect, testing, focus, or deferred-read skills when needed.
7. Finish when the UI can be previewed and tested without app dependencies, business work stays in the screen state holder, and nothing is hoisted farther than needed.

## Decision Guide

| Situation | Owner |
|---|---|
| One composable reads/writes simple state | Local `remember` / `rememberSaveable` |
| Siblings or parent need to read/write it | Hoist state and events to lowest common composable ancestor |
| Related UI element state + UI logic obscures readability/previews/tests | Plain state holder class remembered in composition |
| Repository calls, persistence, business rules, or screen UI state | Screen state holder (`ViewModel` / component) |
| Screen collects app state/effects and owns most layout | Small wiring composable + plain UI composable taking immutable state and callbacks |

UI element state: expansion, sheet visibility, scroll position, focus, text field editing, selection, animation/interaction state. Screen UI state: app data prepared for display. If UI element state drives business logic (e.g., query powering repository suggestions), keep it in the screen state holder.

## Plain State Holder Rules

Extract a plain state holder (with a `remember...State` factory) when several apply:
- Multiple related `remember` values are coordinated by the same callbacks.
- Scroll, focus, text, selection, or sheet state needs named operations (`clear`, `submit`, `jumpToTop`, `openFilters`).
- Derived UI flags are scattered in the composable, or helpers take many state parameters.
- Child composables receive mechanics they don't own, or previews/tests must drive long UI sequences.

Do **not** extract for one boolean, one text field, or trivial show/hide logic.

## Composition Ownership & Saving State

- Plain state holders created with `remember` match the composable lifecycle — ideal for `LazyListState`, `FocusRequester`, `PagerState`, `DrawerState`, `TextFieldState`.
- Keep suspend UI operations needing a frame clock (scroll/drawer animations) in a composition-scoped coroutine (`rememberCoroutineScope`, `LaunchedEffect`), **not** `viewModelScope`.
- Use `rememberSaveable` / custom `Saver` only for minimal serializable values surviving Activity/process recreation (query, filter IDs, tab key) — never save runtime objects (`LazyListState`, `FocusRequester`, scopes, callbacks).

## Screen Wiring vs Plain UI Boundary

| Concern | State-holder composable | Plain UI composable |
|---|---|---|
| Collect app/business state & one-shot effects | Yes | No |
| Hold DI objects | Yes | No |
| Accept immutable UI state & event callbacks | Passes through | Yes |
| Own layout, modifiers, semantics, test tags | No or minimal | Yes |
| Own `LazyListState` / `FocusRequester` | No | Yes (direct or plain holder) |
| Receive business-relevant values/intents from UI | Yes | Supplies without leaking runtime objects |

Contract rules:
- Prefer a dedicated immutable `UiState` and explicit event callbacks over passing the state holder down the tree.
- Keep navigation as intent-describing callbacks; map domain models to UI models when needed.
- Pass provider lambdas for frame-rate values read in layout/draw ([`compose-state-deferred-reads`](../../catalog/compose-state-deferred-reads/SKILL.md)).
- Handle navigation, snackbars, analytics, and event flows near the state holder (extract a small sibling effect handler if it grows; see [`compose-side-effects`](../compose-side-effects/SKILL.md)).
- Do **not** split tiny one-off composables, design-system primitives taking plain values/slots/modifiers, or trivial wrappers without an app dependency.

## RED/GREEN Agent Scenarios

1. Screen takes a component, collects `StateFlow`, handles navigation, and owns layout → GREEN splits into small wiring composable + plain UI composable.
2. Search query drives repository suggestions while `LazyListState` and `FocusRequester` coordinate UI → GREEN moves query/suggestions to screen state holder; keeps runtime objects in UI/plain holder.
3. Stateless design-system badge taking values, slots, and modifier → GREEN does **not** add a state-holder overload or `ViewModel`.

## Common Mistakes

| Mistake | Fix |
|---|---|
| Hoisting local state "just in case" | Hoist to the lowest owner that reads/writes it |
| Plain state holder for one boolean | Keep simple private UI state local |
| Repository calls or product rules in a Compose state holder | Move to screen state holder (`ViewModel` / component) |
| Keeping query/selection local when it drives repo state | Move input to the screen state holder |
| Passing state holder deep into unrelated children | Pass plain values and callbacks |
| Dumping an entire screen into one plain holder | Split by cohesive UI behavior |
| Calling animation `suspend` functions from `viewModelScope` | Use a composition-scoped coroutine |
| Screen takes component and renders all layout | Extract plain UI overload taking state and callbacks |
| Child composables take a `ViewModel` or component | Pass only needed values and callbacks |
| UI rendering performs navigation or collects app event flows | Handle effects beside the screen state holder |
| Giving every small composable a state-holder overload | Split only at screen or cohesive section boundaries |

## References

- **For `ProductSearchState` and `ProfileScreen` Kotlin examples:** read [references/hoisting-examples.md](references/hoisting-examples.md).

## Related

- [`compose-state-authoring`](../compose-state-authoring/SKILL.md) — local `remember` and mutable state authoring.
- [`compose-side-effects`](../compose-side-effects/SKILL.md) — effect APIs and composition-scoped coroutines.
- [`compose-focus-navigation`](../../catalog/compose-focus-navigation/SKILL.md) — focus state, requesters, D-pad/keyboard.
- [`testing-setup`](../testing-setup/SKILL.md) — pure JVM tests, `@Preview`s, black-box validation.
- [`kotlin-multiplatform-expect-actual`](../../catalog/kotlin-multiplatform-expect-actual/SKILL.md) — shared plain UI over platform services.
