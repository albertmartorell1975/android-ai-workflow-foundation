# Intent Redirection, `onNewIntent`, Error Handling & Reporting

Reference code patterns and reporting template for [android-intent-security](../SKILL.md).

## 1. Safe intent redirection (manual verification)

Validate the target of a nested intent before launching it when AndroidX Core 1.9.0+ `IntentSanitizer` is unavailable.

- **Expected Inputs:** Incoming `Intent` with nested `Intent` extra `EXTRA_NESTED_INTENT`.
- **Expected Outputs:** Launches target component if safe; throws `SecurityException` on violation.

```kotlin
fun safeIntentRedirectionManual() {
    val nestedIntent = IntentCompat.getParcelableExtra(intent, "EXTRA_NESTED_INTENT", Intent::class.java)
    if (nestedIntent != null) {
        // 1. Check for URI permission grants to prevent URI permission bypass
        val hasUriPermissionGrants = (
            nestedIntent.flags and (
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                )
            ) != 0
        if (hasUriPermissionGrants) {
            throw SecurityException("Nested intent contains forbidden URI permission grant flags!")
        }

        val pm = packageManager
        val target = nestedIntent.resolveActivity(pm)
        if (target != null) {
            // 2. Verify target is within the same package
            if (target.packageName != packageName) {
                throw SecurityException("Cross-app intent redirection is forbidden!")
            }
            try {
                // 3. Verify target activity is exported
                val info = pm.getActivityInfo(target, 0)
                if (!info.exported) {
                    throw SecurityException("Target activity is private: ${target.className}")
                }
                // 4. Explicitly set the component to prevent intent interception
                nestedIntent.component = target
                // Safe to launch
                startActivity(nestedIntent)
            } catch (e: PackageManager.NameNotFoundException) {
                Log.e("Security", "Failed to resolve target activity", e)
            }
        }
    }
}
```

## 2. Safe intent redirection using `IntentSanitizer`

Filter or reject dynamic intents using AndroidX `IntentSanitizer` (AndroidX Core 1.9.0+).

- **Expected Inputs:** An untrusted incoming `Intent`.
- **Expected Outputs:** Sanitized copy containing only allowlisted components, categories, actions, data, types, and extras. Throws `SecurityException` when using `sanitizeByThrowing()`.

```kotlin
fun safeIntentRedirectionSanitizer() {
    val untrustedIntent = IntentCompat.getParcelableExtra(intent, "EXTRA_NESTED_INTENT", Intent::class.java)
    if (untrustedIntent != null) {
        // Define strict boundaries for allowed redirection target
        val sanitizer = IntentSanitizer.Builder()
            .allowComponent(ComponentName("com.example.app", "com.example.app.SafeTargetActivity"))
            .allowAction(Intent.ACTION_VIEW)
            .allowDataWithAuthority("com.example.app.provider")
            .allowType("text/plain")
            .allowExtra("user_display_name", String::class.java)
            // URI permission flags are NOT allowed, so the sanitizer strips or throws on them
            .build()

        try {
            // Option A: Throws SecurityException if the intent violates policies
            val safeIntent = sanitizer.sanitizeByThrowing(untrustedIntent)
            startActivity(safeIntent)
        } catch (e: SecurityException) {
            Log.e("SECURITY_ALERT", "Attempted launch of non-allowlisted intent blocked", e)
        }

        // Option B: Silently filter and launch only authorized parts (no exception thrown)
        // val filteredIntent = sanitizer.sanitizeByFiltering(untrustedIntent)
        // startActivity(filteredIntent)
    }
}
```

## 3. Safe `onNewIntent` lifecycle verification (warm boot protection)

Apply the same strict security filters inside `onNewIntent` as in `onCreate`. Always update `intent = newIntent` before processing.

- **Expected Inputs:** `newIntent` (`Intent`).
- **Expected Outputs:** Runs payload processing only if validation succeeds.

```kotlin
override fun onNewIntent(newIntent: Intent) {
    super.onNewIntent(newIntent)

    // Ensure getIntent() returns the new intent
    intent = newIntent

    if (validateIntent(newIntent)) {
        processIntentPayload(newIntent)
    } else {
        Log.w("SECURITY_ALERT", "Received invalid or insecure intent during warm boot")
    }
}

private fun validateIntent(intent: Intent): Boolean {
    return intent.hasExtra("VALID_PAYLOAD_MARKER")
}
```

## 4. Secure error handling

Handle component binding, database queries, and intent redirection failures without exposing internal details to the user.

```kotlin
fun safeErrorHandling(callingPackage: String?) {
    try {
        val payload = intent.getStringExtra("DATA_EXTRA")
            ?: throw IllegalArgumentException("Payload parameter missing.")
        val targetIntent = Intent(this, TargetActivity::class.java).apply {
            putExtra("SECURE_PAYLOAD", payload)
        }
        startActivity(targetIntent)
    } catch (e: SecurityException) {
        // Log for audit, NEVER expose exception details to the user
        Log.e(
            "SECURITY_ERROR",
            "Unauthorized component transition blocked. Calling Package: ${callingPackage ?: "Unknown"}",
            e
        )
        showFeedbackToUser("Process request failed: Access Denied.")
    } catch (e: IllegalArgumentException) {
        Log.w("INTEGRITY_WARNING", "Missing intent parameter", e)
    }
}
```

Client-side `ContentProvider` query error handling (do not leak raw query syntax to UI):

```kotlin
try {
    val cursor = contentResolver.query(providerUri, projection, selection, selectionArgs, null)
} catch (e: SQLiteException) {
    Log.e("PROVIDER_ERROR", "ContentProvider database query failed", e)
}
```

## 5. Best practices and security alignment update template

When applying hardening updates, write this report to the session artifact folder or final response:

````markdown
### Best practices and security alignment update: [Security Alignment Area]

*   **Improvement Description:** [Brief description of the hardening update and why it's recommended]
*   **Priority Level:** [High / Medium / Low]
*   **Alignment Action:** [Summary of updates, for example, converted to FLAG_IMMUTABLE]

#### Files modified
*   `[Relative path to File 1]`
*   `[Relative path to File 2]`

#### Implementation diff
```diff
// Insert Unified Diff here
```

#### Testing and verification
1. [Step 1 to verify the component behaves correctly, for example, run component unit test]
2. [Step 2 to verify regression safety]
````
