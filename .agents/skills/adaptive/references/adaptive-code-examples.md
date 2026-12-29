# Adaptive Compose Code Examples

Kotlin examples for [adaptive](../SKILL.md).

## Step 1: Form factor screenshot previews

```kotlin
@Preview(name = "Phone", device = Devices.PHONE, showBackground = true)
@Preview(name = "Foldable", device = Devices.FOLDABLE, showBackground = true)
@Preview(name = "Tablet", device = Devices.TABLET, showBackground = true)
@Preview(name = "Desktop", device = Devices.DESKTOP, showBackground = true)
annotation class FormFactorPreviews

@PreviewTest
@FormFactorPreviews
@Composable
fun FeedScreenPreview() {
    SnippetsTheme {
        Box {
            Text("My Screen")
        }
    }
}
```

## Step 2.1: Control `NavigationSuiteScaffold` visibility

```kotlin
// Pass this variable to any composable that controls navigation area visibility
var isNavBarVisible by remember { mutableStateOf(true) }
val scaffoldVisibilityState = rememberNavigationSuiteScaffoldState()

NavigationSuiteScaffold(
    navigationSuiteItems = navItems,
    state = scaffoldVisibilityState
) {
    // Main content
}

LaunchedEffect(isNavBarVisible) {
    if (isNavBarVisible) {
        scaffoldVisibilityState.show()
    } else {
        scaffoldVisibilityState.hide()
    }
}
```

## Step 4.2: Experimental `Grid` layout

Requires Compose `1.11.0-beta01+` and `@OptIn(ExperimentalGridApi::class)` (confirm experimental API use with the user first):

```kotlin
@OptIn(ExperimentalGridApi::class)
@Composable
fun AdaptiveCardGrid() {
    Grid(
        config = {
            val maxWidthDp = constraints.maxWidth.toDp()
            val (cols, rows) = if (maxWidthDp < 800.dp) {
                2 to 4
            } else {
                4 to 2
            }

            val gapSizeDp = 8.dp
            val cellSize = ((maxWidthDp - (gapSizeDp * (cols - 1))) / cols).coerceAtLeast(0.dp)
            repeat(cols) { column(cellSize) }
            repeat(rows) { row(cellSize) }
            gap(gapSizeDp)
        }
    ) { /** items **/ }
}
```
