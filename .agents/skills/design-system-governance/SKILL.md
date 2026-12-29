---
name: design-system-governance
description: Enforce Design System A11y, RTL, adaptive scaling, motion, and Compose component API standards. Use when creating or reviewing reusable UI components (MM*), typography tokens, 12.sp/48dp minimums, multipreviews, Roborazzi snapshots, or UI resource conversion to WebP.
metadata:
  author: Albert Martorell Garcia
  version: 1.2.0
  keywords: [design-system, a11y, rtl, adaptive, stateless, compose, tokens, testing, roborazzi, boundary]
---
# Design System Governance Rules

This skill ensures that any AI agent or developer modifying the UI adheres to the professional standards defined for the project, following the [Official Compose Component API Guidelines](https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/docs/compose-component-api-guidelines.md).

## 1. Architectural Principles & Boundaries
- **Statelessness**: Every `MM*` component MUST be stateless. No internal `remember { mutableStateOf(...) }`.
- **API Parameter Order**: Following the official Android standards, parameters MUST follow this order:
    1. **Required parameters**: Those without default values (e.g., `onClick`, `text`).
    2. **Modifier**: `modifier: Modifier = Modifier` MUST be the first optional parameter.
    3. **Optional parameters**: Other parameters with default values.
    4. **Trailing Lambda**: If the component accepts content, the Composable lambda MUST be the last parameter.
- **Typographic Boundary**: Use `MMText` exclusively for typography in feature screens.

## 2. Accessibility (A11y), Adaptive & Scaling
- **Universal RTL**: Use `start/end` exclusively. No `left/right`. Directional icons MUST be mirrored.
- **Minimum Font Size**: The minimum allowed font size for any text, label, pill, badge, or caption is **`12.sp`**. Font sizes below 12sp (e.g., 10sp, 11sp) are strictly forbidden to ensure legibility and accessibility across tablet and high-density screens.
- **Scaling**: Support 200% font scaling via `sp`. Use `wrapContentHeight()` or `minHeight` in containers.
- **Touch Targets**: Minimum 48x48dp via `Modifier.minimumInteractiveComponentSize()`.
- **Adaptive Navigation**: Use `NavigationSuiteScaffold` to handle Bar/Rail transitions based on Window Size Classes.
- **Scaling SSOT**: User visual scale (DataStore) must be applied via `MMDensityProvider`, separating font scaling from structural density.

## 3. Visual Excellence & Motion
- **Typography**: Use variable font axes (weight) for interaction feedback via **Roboto Flex**.
- **Motion**: Use **Spring Physics** (`MMMotion.SpringExpressive`) for consistent, tactile transitions.
- **UI Design Assets & Resource Conversion**:
    - **Vector vs. Raster Gate**: Use **Material Symbols / `VectorDrawable` XML** for standard UI icons and simple 1–2 color geometric shapes; reserve raster generation (Nano Banana via JIT `visual-assets` skill) strictly for rich illustrations, logos, and transparent RGBA artwork (`1K` max, converted to `.webp < 150 KB`).
    - **Screen Reference Layouts**: Full-screen mockups and layout blueprints (Stitch or generated concepts) must be stored in `docs/features/<feature-id>/ui/screens/` (or root `docs/ui/screens/`) as visual reference layout guides only (PNG/HTML). They must NOT be converted to drawables.
    - **Graphic Assets**: Raw graphic assets, icons, and logos must be stored in `docs/features/<feature-id>/ui/resources/` (or root `docs/ui/resources/`) (PNG/JPEG) and converted to optimized `.webp` format in `app/src/main/res/drawable/ic_<name>.webp` (or `img_<name>.webp`).

## 4. Verification & Testing Protocol
- **JDK 21**: Mandatory for projects targeting SDK 36+ (Robolectric/Roborazzi simulation).
- **Multipreview Mandate**: Every `@Composable` preview MUST be annotated with both `@<Prefix>ThemePreview` (for theme/font variations) AND `@<Prefix>DevicePreview` (for screen size/orientation variations) to ensure full adaptive coverage.
- **Multipreview Infrastructure**: Establish reusable annotation-based Previews (e.g., `Previews.kt` in `ui/theme/`) for common configurations in every project.
  ```kotlin
  // Example Previews.kt
  @Preview(name = "Light Mode", group = "Themes", showBackground = true)
  @Preview(name = "Dark Mode", group = "Themes", showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
  @Preview(name = "RTL", group = "Layout", locale = "ar")
  @Preview(name = "Large Font", group = "Accessibility", fontScale = 2.0f)
  annotation class AppThemePreview

  @Preview(name = "Phone", device = "spec:width=411dp,height=891dp")
  @Preview(name = "Tablet", device = "spec:width=1280dp,height=800dp,dpi=240")
  annotation class AppDevicePreview
  ```
- **Pragmatic Snapshots**: Do not blindly follow a 16-permutation rule. Determine significant behavioral dimensions per component for Roborazzi verification to avoid snapshot bloat.
- **Snapshot Regeneration Trigger**: New snapshots MUST be generated (`recordRoborazzi*` tasks) whenever:
    - A Design Token (Color, Spacing, Typography, Dimension) is modified.
    - A Design System component (`Mm*`) layout or internal style is changed.
    - A new screen is migrated to the Design System.
    - The visual regression pipeline fails in CI due to intentional changes.
- **Stateless Previews**: `@Preview` functions MUST be stateless and must not instantiate infrastructure-dependent components.
- **AsyncImage in Previews**: To avoid network calls and potential crashes in Previews or visual regression tests, any preview containing an `AsyncImage` MUST be wrapped in a `CompositionLocalProvider` providing a fake image handler. This ensures consistent visual regression without external dependencies.
  ```kotlin
  @Preview
  @Composable
  fun MyComponentPreview() {
      DSTheme {
          CompositionLocalProvider(LocalAsyncImagePreviewHandler provides previewAsyncImageHandler) {
              MyComponentWithAsyncImage()
          }
      }
  }
  ```
- **Dialog Previews**: Because Roborazzi has issues capturing separate windows, Previews for Dialogs MUST NOT use the actual `AlertDialog` or `Dialog` components. Instead, they MUST use an internal layout (e.g., `DSDialogPreviewLayout`) that mimics the dialog's visual structure (Surface, shape, elevation) to ensure capture within the main test window.

## 5. Behavioral Matrix (Version Compliance)

| Feature | Android 12+ (API 31) | Android 11 & Lower |
| :--- | :--- | :--- |
| **Color Palette** | **Dynamic**: Material You (Wallpaper-based). | **Static**: Uses predefined Reference Tokens. |
| **Font Scaling** | **Non-linear (A14+)**: Adaptive scaling via `sp`. | **Linear**: Uniform scaling. |
| **Edge-to-Edge** | **Native (A15+)**: Mandatory bar transparency. | **Custom**: Handled via `WindowInsets` logic. |
| **Navigation** | **Adaptive**: Automatic Bar vs. Rail transition. | **Fixed**: Width-based transition logic. |
