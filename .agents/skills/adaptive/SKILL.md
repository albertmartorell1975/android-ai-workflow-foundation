---
name: adaptive
description: Adapt Jetpack Compose UI across Android phones, tablets, foldables, laptops, desktop, TV, Auto, and XR. Use when building responsive layouts with NavigationSuiteScaffold, Navigation 3 SceneStrategy multi-pane layouts (ListDetailSceneStrategy, SupportingPaneSceneStrategy), GridCells.Adaptive, scroll-hiding app bars, or experimental MediaQuery, Grid, and FlexBox APIs.
license: Complete terms in LICENSE.txt
metadata:
  author: Google LLC
  last-updated: '2026-07-02'
  keywords:
  - android
  - ui
  - adaptive
  - Grid
  - FlexBox
  - MediaQuery
  - navigation
---

Make Jetpack Compose UI adaptive across phones, tablets, foldables, laptops, desktop, TV, Auto, and XR.

## Prerequisites

- **Compose for all screens.** If screens still use Fragments or Views, suggest migrating them with an XML-to-Compose skill.
- **Jetpack Navigation 3.** If not adopted, suggest migrating with the Navigation 3 skill.

## Adaptive Workflow

### Step 1: Verify Current UI

- Ensure screenshot tests cover major form factors (Phone, Foldable, Tablet, Desktop).
- If missing, add the [Compose Preview Screenshot Testing tool](references/android/develop/ui/compose/tooling/debug.md) with a `@FormFactorPreviews` multipreview annotation and `@PreviewTest`.

### Step 2: Make Navigation Adaptive

- Use bottom navigation bars only on portrait phones; use a navigation rail on tablets and unfolded foldables.
- Hide the navigation area when scrolling down (consuming content) or when distracting (e.g., camera preview, full-screen photo); show it again when scrolling up.
- Deactivate full-screen detail mode on larger screens.
- **Migration:** Convert items to `NavigationSuiteItem`, check if visibility is toggled (e.g., `AnimatedContent`/`AnimatedVisibility`), replace the navigation bar container (often `Scaffold`) with Material 3 `NavigationSuiteScaffold`, and supply `navigationItems`.
- **Visibility control:** Name the visibility flag `isNavBarVisible` or `shouldShowNavBar`, create `rememberNavigationSuiteScaffoldState()`, pass it via `state`, and call `show()` / `hide()` inside `LaunchedEffect(isNavBarVisible)`.

### Step 3: Multi-Pane Layouts with Navigation 3 Scenes

**IMPORTANT:** Use Navigation 3 `SceneStrategy` — do **NOT** use `ListDetailPaneScaffold` or `SupportingPaneScaffold`.

Add dependency: `androidx.compose.material3.adaptive:adaptive-navigation3`.

- **List-detail** (e.g., email, notes, messaging; avoid when detail needs full-screen media unless requested):
  - Create `ListDetailSceneStrategy` via `rememberListDetailSceneStrategy` and pass it in `NavDisplay(sceneStrategies = ...)`.
  - Mark list entry via `entry(metadata = ListDetailSceneStrategy.listPane(detailPlaceholder = { ... }))` (or `NavEntry`).
  - Mark detail entry via `ListDetailSceneStrategy.detailPane()`.
  - Deactivate full-screen mode and **hide the back arrow** on detail screens inside a list-detail layout.
  - Reference recipe: [Nav3 Material List Detail](references/android/guide/navigation/navigation-3/recipes/material-listdetail.md).
- **Supporting pane** (main item + complementary supporting info):
  - Create `SupportingPaneSceneStrategy` via `rememberSupportingPaneSceneStrategy` and pass it in `NavDisplay(sceneStrategies = ...)`.
  - Mark entries with `SupportingPaneSceneStrategy.mainPane()` and `SupportingPaneSceneStrategy.supportingPane()`.
- After changes, record new screenshot references only after asking the user to visually verify the diffs.

### Step 4: Adaptive Vertical Lists & Grids

- **Lazy lists:** Pick a minimum column width in `dp` where items stay clearly legible:
  - `LazyColumn` → switch to `LazyVerticalGrid` with `GridCells.Adaptive(<width>.dp)`.
  - `LazyVerticalGrid` → set `columns = GridCells.Adaptive(<width>.dp)`.
  - `LazyVerticalStaggeredGrid` → set `columns = StaggeredGridCells.Adaptive(<width>.dp)`.
- **Non-lazy lists (`Grid` — EXPERIMENTAL, Compose `1.11.0-beta01+`):**
  - **Confirm with the user** before introducing experimental APIs.
  - Replace any `Column` of repeated same-type items directly with `Grid` (do **not** wrap `Grid` inside the `Column` or swap to `LazyVerticalGrid`).
  - Use `constraints.maxWidth.toDp()` inside `config = { ... }` (e.g., `< 800.dp` → 2×4, `>= 800.dp` → 4×2) with computed `cellSize` and `gap(...)`.
  - Annotate callers with `@OptIn(ExperimentalGridApi::class)`.

### Step 5: Hide App Bars on Scroll

With multiple top-level destinations, manage each screen's app bar state independently:
- `exitUntilCollapsedScrollBehavior`: hides on scroll down, stays hidden while scrolling up until offset 0.
- `enterAlwaysScrollBehavior`: hides on scroll down, shows immediately on scroll up.

### Final Step: Build & Test

Build and run local tests. Run screenshot tests **without** updating reference images — ask the user to inspect diffs first.

## References

- **For Kotlin code examples (form factor previews, `NavigationSuiteScaffold` visibility, experimental `Grid`):** read [references/adaptive-code-examples.md](references/adaptive-code-examples.md).
- **Screenshot testing:** [Compose Preview Screenshot Testing](references/android/develop/ui/compose/tooling/debug.md).
- **Nav3 List-Detail recipe:** [Material List-Detail](references/android/guide/navigation/navigation-3/recipes/material-listdetail.md).
- **Experimental FlexBox (Compose `1.11.0-beta01+`):** [Overview](references/android/develop/ui/compose/layouts/adaptive/flexbox/index.md), [Get started](references/android/develop/ui/compose/layouts/adaptive/flexbox/get-started.md), [Container behavior](references/android/develop/ui/compose/layouts/adaptive/flexbox/container-behavior.md), [Item behavior](references/android/develop/ui/compose/layouts/adaptive/flexbox/item-behavior.md).
- **Experimental MediaQuery (Compose `1.11.0-beta01+`):** [Overview](references/android/develop/ui/compose/layouts/adaptive/mediaquery/index.md) (screen size, pointer precision, keyboard type, cameras, microphones, device capabilities).
- **Experimental Grid (Compose `1.11.0-beta01+`):** [Overview](references/android/develop/ui/compose/layouts/adaptive/grid/index.md), [Get started](references/android/develop/ui/compose/layouts/adaptive/grid/get-started.md), [Container properties](references/android/develop/ui/compose/layouts/adaptive/grid/container-properties.md), [Item properties](references/android/develop/ui/compose/layouts/adaptive/grid/item-properties.md).
