---
name: edge-to-edge
description: Migrate Jetpack Compose apps to adaptive edge-to-edge layout and troubleshoot inset overlap. Use when adding enableEdgeToEdge(), handling WindowInsets/safeDrawingPadding/imePadding/WindowInsetsRulers, setting adjustResize, fixing obscured buttons, FABs, lists (contentPadding), TextFields, full-screen Dialogs, or fixing system bar icon legibility and navigation bar contrast.
license: Complete terms in LICENSE.txt
metadata:
  author: Google LLC
  last-updated: '2026-04-01'
  keywords:
  - android
  - compose
  - system bars
  - edge-to-edge
  - status bar
  - navigation bar
---

## Prerequisites

- Project **MUST** use Android Jetpack Compose.
- Project **MUST** target SDK 35 or later (raise `targetSdk` to 35 if lower).

## Step 1: Plan

1. Find all `Activity` classes without edge-to-edge support and plan to migrate each.
2. Find all lists and FABs in each `Activity` without edge-to-edge support.
3. Scan each `Activity` for `TextField`, `OutlinedTextField`, or `BasicTextField`; if found, verify the IME never hides the input field.

## Step 2: Enable Edge-to-Edge

1. Call `enableEdgeToEdge()` before `setContent` in `onCreate` of every `Activity` missing it.
2. Set `android:windowSoftInputMode="adjustResize"` in `AndroidManifest.xml` for every `Activity` using a soft keyboard. **Do NOT** use deprecated `SOFT_INPUT_ADJUST_RESIZE`.

## Step 3: Apply Insets (Pick ONE Method to Avoid Double Padding)

1. **PREFERRED — `Scaffold` `PaddingValues`:** Pass `innerPadding` to content and call `.consumeWindowInsets(innerPadding)`.
2. **PREFERRED — Material automatic inset handling:**
   - **Material 3** manages safe areas automatically for: `TopAppBar`, `SmallTopAppBar`, `CenterAlignedTopAppBar`, `MediumTopAppBar`, `LargeTopAppBar`, `BottomAppBar`, `ModalDrawerSheet`, `DismissibleDrawerSheet`, `PermanentDrawerSheet`, `ModalBottomSheet`, `NavigationBar`, `NavigationRail`.
   - **Material 2:** Pass `windowInsets` directly to `TopAppBar`, `BottomAppBar`, and `BottomNavigation`. **Do NOT** pad the parent container (that stops the bar background from drawing behind system bars). For `TopAppBar`, pick one:
     - Preferred: `AppBarDefaults.topAppBarWindowInsets`
     - `WindowInsets.systemBars.exclude(WindowInsets.navigationBars)`
     - `WindowInsets.systemBars.add(WindowInsets.captionBar)`
3. **Outside a `Scaffold`:** Use `Modifier.safeDrawingPadding()` or `Modifier.windowInsetsPadding(WindowInsets.safeDrawing)`.
4. **Deeply nested components with excess padding:** Use `WindowInsetsRulers` (e.g., `Modifier.fitInside(WindowInsetsRulers.SafeDrawing.current)`).
5. **Custom bars / scrims matching system bar size:** Use inset size modifiers (e.g., `Modifier.windowInsetsTopHeight(WindowInsets.systemBars)`).

## Adaptive Scaffolds

- `NavigationSuiteScaffold` handles insets for its own `NavigationBar`/`NavigationRail`, but adaptive scaffolds (`NavigationSuiteScaffold`, `ListDetailPaneScaffold`) do **NOT** propagate `PaddingValues` to inner content.
- Apply insets to **individual** screens/components (list `contentPadding`, FAB padding). **Do NOT** put `safeDrawingPadding` on the `NavigationSuiteScaffold` parent (it clips edge-to-edge drawing).

## IME Handling

Ensure `android:windowSoftInputMode="adjustResize"` is set in `AndroidManifest.xml`, then choose ONE:

1. **PREFERRED:** `Modifier.fitInside(WindowInsetsRulers.Ime.current)` on the content container (avoids jank and double-padding when upstream insets are not consumed).
2. `Modifier.imePadding()` placed **before** `Modifier.verticalScroll()`. **Do NOT** add `imePadding()` if a parent already provides IME insets via `contentWindowInsets = WindowInsets.safeDrawing` or unconsumed `asPaddingValues()` padding.

## Navigation Bar Contrast & System Bar Icons

- **`WindowCompat.enableEdgeToEdge`:** In your theme (via `SideEffect`), set `isAppearanceLightStatusBars = !darkTheme` and `isAppearanceLightNavigationBars = !darkTheme`. **Do NOT** do this when using `ComponentActivity.enableEdgeToEdge()` (it manages icon colors automatically).
- **Bottom bars on SDK 29+:** If a screen uses `Scaffold` or `NavigationSuiteScaffold` with a bottom bar (`BottomAppBar`, `NavigationBar`), set `window.isNavigationBarContrastEnforced = false` in that `Activity` so the bottom bar color extends to the screen edge without a translucent system scrim.

## Lists

- Pass inset padding (e.g., `Scaffold`'s `innerPadding`) to `contentPadding` on scrollable containers (`LazyColumn`, `LazyRow`), **NOT** as `Modifier.padding()` on the parent (which clips scrolling behind system bars).
- Add a translucent protection scrim behind system bar icons so icons stay legible over scrolled content.

## Dialogs

If a `Dialog` has **both** `DialogProperties(usePlatformDefaultWidth = false)` and `Modifier.fillMaxSize()`, it is full-screen and **MUST** set `decorFitsSystemWindows = false` in `DialogProperties`.

## Verification Checklist

- [ ] Every `Activity` calls `enableEdgeToEdge()` before `setContent`.
- [ ] `android:windowSoftInputMode="adjustResize"` is set in `AndroidManifest.xml`.
- [ ] Every `TextField`, `OutlinedTextField`, or `BasicTextField` has a parent with `imePadding()`, `fitInside`, `safeDrawingPadding()`, `safeContentPadding()`, `safeGesturesPadding()`, or `contentWindowInsets` (`WindowInsets.safeDrawing` / `WindowInsets.ime`).
- [ ] First and last list items clear system bars via `contentPadding`.
- [ ] FABs sit above navigation bars (inside `Scaffold` or with `safeDrawingPadding()`).
- [ ] Project builds cleanly (`./gradlew build`).

## References

- **For right/wrong code snippets (`Scaffold`, IMEs, `WindowCompat` theme `SideEffect`, `StatusBarProtection`, full-screen `Dialog`):** read [references/insets-and-ime-recipes.md](references/insets-and-ime-recipes.md).
