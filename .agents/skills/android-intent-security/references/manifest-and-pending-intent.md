# Manifest Permissions, `PendingIntent`, `ContentProvider` & Bound Services

Reference XML and Kotlin patterns for [android-intent-security](../SKILL.md).

## 1. Custom signature permission protection

Declare a custom `signature`-level permission in `AndroidManifest.xml` to restrict exported components to apps signed with the same developer certificate.

```xml
<permission
    android:name="com.example.snippets.permission.INTERNAL_COMMUNICATION"
    android:protectionLevel="signature" />
```

```xml
<activity
    android:name=".intents.InternalSharingActivity"
    android:exported="true"
    android:permission="com.example.snippets.permission.INTERNAL_COMMUNICATION">
    <intent-filter>
        <action android:name="com.example.snippets.ACTION_SHARE" />
        <category android:name="android.intent.category.DEFAULT" />
    </intent-filter>
</activity>
```

## 2. Secure `PendingIntent` creation

Use `FLAG_IMMUTABLE` by default. Only use `FLAG_MUTABLE` when required (such as inline notification replies) and always lock the base `Intent` to an explicit target component.

```kotlin
fun createPendingIntents(context: Context) {
    // 1. Secure Immutable PendingIntent (Default)
    val intent = Intent(context, TargetActivity::class.java)
    val pendingIntent = PendingIntent.getActivity(
        context,
        0,
        intent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    // 2. Secure Mutable PendingIntent (e.g., Notification Direct Reply)
    val mutableIntent = Intent().apply {
        // MUST set explicit target component to prevent redirection hijacking
        component = ComponentName(context, ReplyReceiver::class.java)
    }
    val mutablePendingIntent = PendingIntent.getBroadcast(
        context,
        0,
        mutableIntent,
        PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
}
```

## 3. Secure `ContentProvider` configuration and queries

- **Expected Inputs:** `uri`, `projection`, `selection`, `selectionArgs`.
- **Expected Outputs:** `Cursor` restricted by strict projection maps and parameterized selection criteria.

```xml
<provider
    android:name=".intents.SecureDataProvider"
    android:authorities="com.example.snippets.provider"
    android:exported="true"
    android:readPermission="com.example.snippets.permission.READ_DATA"
    android:writePermission="com.example.snippets.permission.WRITE_DATA"
    android:grantUriPermissions="false" />
```

```kotlin
override fun query(
    uri: Uri,
    projection: Array<String>?,
    selection: String?,
    selectionArgs: Array<String>?,
    sortOrder: String?
): Cursor? {
    val queryBuilder = SQLiteQueryBuilder()
    queryBuilder.tables = tableName
    // Strict projection map to prevent querying unauthorized columns
    queryBuilder.projectionMap = mapOf(
        "_id" to "_id",
        "display_name" to "display_name"
    )
    // setStrict(true) + projectionMap + selectionArgs work broadly;
    // setStrictColumns and setStrictGrammar require API 30+ (Build.VERSION_CODES.R).
    queryBuilder.setStrict(true)
    val safeSelection: String?
    val safeSortOrder: String?
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        queryBuilder.setStrictColumns(true)
        queryBuilder.setStrictGrammar(true)
        safeSelection = selection
        safeSortOrder = sortOrder
    } else {
        // Before API 30, setStrict(true) does not block balanced subqueries; allowlist clauses.
        val allowedSelections = setOf("_id = ?", "display_name = ?")
        val allowedSortOrders = setOf("display_name ASC", "display_name DESC")
        if (selection != null && selection !in allowedSelections) {
            throw IllegalArgumentException("Unsupported selection clause")
        }
        if (sortOrder != null && sortOrder !in allowedSortOrders) {
            throw IllegalArgumentException("Unsupported sort order")
        }
        safeSelection = selection
        safeSortOrder = sortOrder
    }

    // MUST parameterize selection criteria; NEVER concatenate selection strings
    val db = dbHelper.readableDatabase
    return queryBuilder.query(db, projection, safeSelection, selectionArgs, null, null, safeSortOrder)
}
```

## 4. Service caller signature verification

Verify the calling UID's signing certificate on every binder transaction method call — **not** inside `onBind()`, because Android caches binder connections and can bypass `onBind()` on subsequent binds.

- **Expected Inputs:** Binding request `Intent` and runtime binder transaction calls.
- **Expected Outputs:** `IBinder` instance; transaction throws `SecurityException` if the caller signature does not match the trusted SHA-256 certificate hash.

```kotlin
class SecureBoundService : Service() {
    companion object {
        // Expected SHA-256 hash of the trusted app's signing certificate (Base64 encoded)
        private const val TRUSTED_PARTNER_SHA256 = "A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8S9T0U1V="
    }

    override fun onBind(intent: Intent): IBinder {
        // Do NOT verify signature in onBind(); Android caches binder connections.
        return LocalBinder()
    }

    private fun enforceTrustedCaller() {
        val callingUid = Binder.getCallingUid()
        if (callingUid == Process.myUid()) {
            return
        }
        val pm = packageManager
        val packages = pm.getPackagesForUid(callingUid)

        if (packages.isNullOrEmpty() || !verifySignature(pm, packages[0])) {
            throw SecurityException("Access Denied: Caller signature is untrusted.")
        }
    }

    private fun verifySignature(pm: PackageManager, packageName: String): Boolean {
        try {
            val trustedSha256Raw = Base64.decode(TRUSTED_PARTNER_SHA256, Base64.DEFAULT)
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                // API 28+ handles rotated certificates and avoids manual hashing.
                pm.hasSigningCertificate(
                    packageName,
                    trustedSha256Raw,
                    PackageManager.CERT_INPUT_SHA256
                )
            } else {
                // Fallback for < API 28 (does not handle key rotation); require exact single-signer match.
                @Suppress("DEPRECATION")
                val signatures = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES).signatures
                    ?: return false
                if (signatures.size != 1) return false
                val digest = MessageDigest.getInstance("SHA-256")
                MessageDigest.isEqual(digest.digest(signatures[0].toByteArray()), trustedSha256Raw)
            }
        } catch (e: Exception) {
            Log.e("SECURITY_ERROR", "Verification failed for package: $packageName", e)
        }
        return false
    }

    inner class LocalBinder : Binder() {
        fun doSecureWork() {
            // Verify caller identity on every transaction method call
            enforceTrustedCaller()
            // Safe to proceed with sensitive operations
        }
    }
}
```
