# Edge-to-Edge Insets, IME, System Bars & Dialog Recipes

Reference Kotlin code patterns for [edge-to-edge](../SKILL.md).

## 1. `Scaffold` and `LazyColumn` `contentPadding`

```kotlin
Scaffold { innerPadding ->
    // innerPadding accounts for system bars and any Scaffold components
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .consumeWindowInsets(innerPadding),
        contentPadding = innerPadding
    ) { /* Content */ }
}
```

Outside a `Scaffold`:

```kotlin
Box(
    modifier = Modifier
        .fillMaxSize()
        .safeDrawingPadding()
) {
    Button(
        onClick = {},
        modifier = Modifier.align(Alignment.BottomCenter)
    ) {
        Text("Login")
    }
}
```

## 2. IMEs with `Scaffold`

### RIGHT

`contentWindowInsets` contains IME insets, passed as `innerPadding`:

```kotlin
Scaffold(contentWindowInsets = WindowInsets.safeDrawing) { innerPadding ->
    Column(
        modifier = Modifier
            .padding(innerPadding)
            .consumeWindowInsets(innerPadding)
            .verticalScroll(rememberScrollState())
    ) { /* Content */ }
}
```

`fitInside` aligns content to IME insets regardless of `contentWindowInsets`:

```kotlin
Scaffold { innerPadding ->
    Column(
        modifier = Modifier
            .padding(innerPadding)
            .consumeWindowInsets(innerPadding)
            .fitInside(WindowInsetsRulers.Ime.current)
            .verticalScroll(rememberScrollState())
    ) { /* Content */ }
}
```

Default `contentWindowInsets` excludes IME insets, so `imePadding()` applies them once:

```kotlin
Scaffold { innerPadding ->
    Column(
        modifier = Modifier
            .padding(innerPadding)
            .consumeWindowInsets(innerPadding)
            .imePadding()
            .verticalScroll(rememberScrollState())
    ) { /* Content */ }
}
```

### WRONG

Double padding (`WindowInsets.safeDrawing` + `imePadding()`):

```kotlin
Scaffold(contentWindowInsets = WindowInsets.safeDrawing) { innerPadding ->
    Column(
        modifier = Modifier
            .padding(innerPadding)
            .imePadding()
            .verticalScroll(rememberScrollState())
    ) { /* Content */ }
}
```

IME covers input (default `contentWindowInsets` has no IME insets):

```kotlin
Scaffold { innerPadding ->
    Column(
        modifier = Modifier
            .padding(innerPadding)
            .verticalScroll(rememberScrollState())
    ) { /* Content */ }
}
```

## 3. IMEs without `Scaffold`

### RIGHT

```kotlin
Box(
    // Insets consumed
    modifier = Modifier.safeDrawingPadding() // or imePadding(), safeContentPadding(), safeGesturesPadding()
) {
    Column(modifier = Modifier.imePadding()) { /* Content */ }
}
```

```kotlin
Box(
    // Insets consumed
    modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing) // or WindowInsets.ime, safeContent, safeGestures
) {
    Column(modifier = Modifier.imePadding()) { /* Content */ }
}
```

```kotlin
Box(
    // Insets not consumed, but safe due to fitInside
    modifier = Modifier.padding(WindowInsets.safeDrawing.asPaddingValues())
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .fitInside(WindowInsetsRulers.Ime.current)
    ) { /* Content */ }
}
```

### WRONG

Double padding (unconsumed `asPaddingValues()` + `imePadding()`):

```kotlin
Box(
    modifier = Modifier.padding(WindowInsets.safeDrawing.asPaddingValues())
) {
    Column(modifier = Modifier.imePadding()) { /* Content */ }
}
```

## 4. `WindowCompat` system bar icon colors

Use **only** when calling `enableEdgeToEdge` from `WindowCompat` (not `ComponentActivity.enableEdgeToEdge()`, which handles icon colors automatically):

```kotlin
@Composable
fun MyTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            // Dark icons for Light Mode (!darkTheme), Light icons for Dark Mode
            controller.isAppearanceLightStatusBars = !darkTheme
            controller.isAppearanceLightNavigationBars = !darkTheme
        }
    }

    MaterialTheme(content = content)
}
```

## 5. Translucent status bar protection for scrolling lists

```kotlin
class SystemBarProtectionSnippets : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MyTheme {
                MyContent()
                StatusBarProtection()
            }
        }
    }
}

@Composable
private fun StatusBarProtection(
    color: Color = MaterialTheme.colorScheme.surfaceContainer,
) {
    Spacer(
        modifier = Modifier
            .fillMaxWidth()
            .height(
                with(LocalDensity.current) {
                    (WindowInsets.statusBars.getTop(this) * 1.2f).toDp()
                }
            )
            .background(
                brush = Brush.verticalGradient(
                    colors = listOf(
                        color.copy(alpha = 1f),
                        color.copy(alpha = 0.8f),
                        Color.Transparent
                    )
                )
            )
    )
}
```

## 6. Full-screen edge-to-edge `Dialog`

```kotlin
Dialog(
    onDismissRequest = { /* Handle dismiss */ },
    properties = DialogProperties(
        usePlatformDefaultWidth = false,
        decorFitsSystemWindows = false
    )
) { /* Content */ }
```
