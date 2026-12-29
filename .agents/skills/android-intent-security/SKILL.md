---
name: android-intent-security
description: Best practices for Android Intent and component security. Use when auditing or editing AndroidManifest.xml (<activity>, <service>, <receiver>, <provider>), handling incoming Intents (getIntent, getParcelableExtra, onNewIntent), creating PendingIntent instances, configuring ContentProvider queries, or verifying bound service callers to prevent Intent Redirection and unauthorized access.
license: Complete terms in LICENSE.txt
metadata:
  author: Google LLC
  last-updated: '2026-06-25'
  keywords:
  - recipe
  - Android
  - Security
  - Intent
  - Redirection
  - PendingIntent
  - ContentProvider
  - Service
  - Signature
  - Verification
  - sanitizer
  - Vulnerability
  - Best Practices
---

Guidelines to secure Android components (Activities, Services, Broadcast Receivers, Content Providers) and handle Intents safely against privilege escalation and unauthorized access.

## Scope, Prerequisites & Setup

- **Scope:** Local inter-component and inter-app communication on Android. Does **not** cover network security, web integration, or host-to-server security.
- **Prerequisites:** Understand `onCreate`, `onNewIntent`, and `singleTop` launch mode; declare `android:exported` and `android:permission` on `<activity>`, `<service>`, `<receiver>`, and `<provider>` in `AndroidManifest.xml`; implement `PackageManager` signature verification.
- **Dependencies:** Resolve `minSdk` from the project's Gradle config (do not hardcode a skill-level `minSdk`); `androidx.core:core:1.9.0+` is **mandatory** for `IntentSanitizer`; standard `PackageManager` APIs.

## Key Terms

- **Exported component** (`android:exported="true"`): Launchable by other apps.
- **Sticky intent:** Cached broadcast intent retrievable by any app (deprecated/unsafe).
- **Signature permission:** `android:protectionLevel="signature"` — granted only to apps signed with the same developer key.
- **PendingIntent:** Token letting another app execute an `Intent` with creator permissions. Mutable allows modifying parameters.
- **IntentSanitizer:** AndroidX Core utility that filters/rejects unauthorized components, actions, data, or extras on incoming Intents.
- **Intent redirection (forwarding):** Vulnerability where an untrusted incoming `Intent` launches a private, non-exported component.

## Decision Tables

### Intent Routing

| Method | Scope | Recommended Use |
|---|---|---|
| Explicit Intent (internal) | App private | Launching internal activities/services |
| Implicit Intent | System wide | Camera, dialer, sharing |
| `LocalBroadcastManager` (DEPRECATED) | App private | Replace with Kotlin Flows/`SharedFlow`, LiveData, or reactive observers |
| System Broadcasts | System wide | Protected system events (NFC, Bluetooth) |

### PendingIntent Mutability

| Flag | Mutability | Recommended Use |
|---|---|---|
| `PendingIntent.FLAG_IMMUTABLE` | Immutable | Default for almost all `PendingIntent`s (alarms, notifications) |
| `PendingIntent.FLAG_MUTABLE` | Mutable | Inline notification replies, slice actions (requires explicit target component/package) |

## Security Rules & Decision Logic

1. **Nested Intent redirection:**
   - **With AndroidX Core 1.9.0+:** Build an `IntentSanitizer` allowlisting components, actions, data authorities, MIME types, and typed extras (URI permission flags are rejected/stripped by default). Call `sanitizeByThrowing()` or `sanitizeByFiltering()` before launching.
   - **Without `IntentSanitizer`:** Reject forbidden URI permission grant flags (`FLAG_GRANT_READ_URI_PERMISSION`, `FLAG_GRANT_WRITE_URI_PERMISSION`, `FLAG_GRANT_PERSISTABLE_URI_PERMISSION`, `FLAG_GRANT_PREFIX_URI_PERMISSION`), resolve target with `resolveActivity(pm)`, verify `target.packageName == packageName`, verify `pm.getActivityInfo(target, 0).exported == true`, and explicitly set `nestedIntent.component = target` before launching.
   - **NEVER** launch a nested `Intent` directly without validation.
2. **Broadcasts & receivers:**
   - Rely on Android **Protected Broadcasts** for system events (boot completed, package changes).
   - Protect custom broadcasts with `signature`-level permissions or register dynamic receivers with `RECEIVER_NOT_EXPORTED`.
   - **NEVER** use `Binder.getCallingUid()` inside `BroadcastReceiver.onReceive()` (it returns the receiver's own UID, not the sender's).
3. **`onNewIntent` warm-boot validation:**
   - Call `setIntent(newIntent)` (or `intent = newIntent`) before processing payloads.
   - Apply the exact same validation/sanitization controls as `onCreate`.
4. **`PendingIntent` creation:**
   - Use `PendingIntent.FLAG_IMMUTABLE` by default.
   - If mutability is required, set an explicit target `component` or package name on the base `Intent`. **NEVER** create an implicit mutable `PendingIntent`.
5. **`ContentProvider` exposure & queries:**
   - Internal only: set `android:exported="false"`.
   - Exported: protect with `android:readPermission` and `android:writePermission`, and set `android:grantUriPermissions="false"` unless temporary URI access is strictly required.
   - Use `SQLiteQueryBuilder` with a strict `projectionMap`, `setStrict(true)`, and parameterized `selection` / `selectionArgs` (`?`). Guard `setStrictColumns(true)` and `setStrictGrammar(true)` behind **API 30+** (`Build.VERSION.SDK_INT >= Build.VERSION_CODES.R`); on `< API 30`, construct `selection` and `sortOrder` strictly from an allowlist (`setStrict(true)` alone does not block balanced subqueries) alongside `projectionMap` and parameterized `selectionArgs`. **NEVER** concatenate SQL selection strings.
6. **Bound service caller verification:**
   - Retrieve `Binder.getCallingUid()` (allow `Process.myUid()`), resolve via `PackageManager.getPackagesForUid()`, and verify the caller's signing certificate SHA-256 fingerprint using `pm.hasSigningCertificate(..., CERT_INPUT_SHA256)` behind **API 28+** (`Build.VERSION.SDK_INT >= Build.VERSION_CODES.P`, handles rotated certificates). On `< API 28`, verify the complete signature set (`signatures.size == 1` for a single trusted certificate) via `PackageInfo.signatures` SHA-256 (noting key-rotation limitations) or fail closed.
   - Enforce verification on **every binder transaction method call**, **NOT** in `onBind()` (Android caches binder connections and may skip `onBind()` on subsequent binds).
7. **Error handling:**
   - Log `SecurityException` with `callingPackage` for audit, and `SQLiteException` for provider query failures.
   - **NEVER** expose raw exception details or SQL query syntax to the user; show generic feedback (e.g., `"Process request failed: Access Denied."`).
   - Validate all incoming extras and handle missing parameters gracefully.

## Best Practices Checklist

- [ ] `android:exported="false"` on every component not requiring external access.
- [ ] Exported family-app components protected with custom `android:protectionLevel="signature"` permissions.
- [ ] Incoming nested Intents sanitized via `IntentSanitizer` (or manual URI-flag + same-package + exported + explicit-component check).
- [ ] `onNewIntent()` sets `intent = newIntent` and runs the same validation as `onCreate()`.
- [ ] Custom broadcasts use signature permissions or `RECEIVER_NOT_EXPORTED`; system events rely on Protected Broadcasts.
- [ ] `PendingIntent.FLAG_IMMUTABLE` used by default; mutable ones have explicit targets.
- [ ] Exported `ContentProvider`s declare `readPermission`/`writePermission`, `grantUriPermissions="false"`, strict `projectionMap`, and parameterized queries.
- [ ] Exported bound services verify caller certificate fingerprint per transaction call.
- [ ] Security violations logged without leaking internals to the UI.

## Antipatterns

- Launching an unvalidated nested `Intent` from an untrusted source.
- Using sticky broadcasts (`sendStickyBroadcast`).
- Assuming an exported component is safe because it runs off the main thread or has internal checks.
- Exposing sensitive functionality (SSO, payments) without signature-level permissions.
- Processing `onNewIntent` without `onCreate`-equivalent validation.
- Creating a mutable `PendingIntent` without an explicit target component.
- Concatenating strings into `ContentProvider` SQL `selection` clauses.
- Calling `Binder.getCallingUid()` inside `BroadcastReceiver.onReceive()`.

## Reporting Hardening Changes

When applying security hardening updates, generate a structured **"Best Practices and Security Alignment Update"** report (artifact or final response) containing: (1) security alignment area, (2) impact and priority, (3) scope of modified classes/XML/dependencies, (4) implementation summary, (5) unified diff, and (6) testing/verification steps.

## References

- **When auditing or fixing nested Intent redirection, `onNewIntent`, error handling, or writing the security report:** read [references/intent-redirection-patterns.md](references/intent-redirection-patterns.md).
- **When configuring manifest signature permissions, `PendingIntent`, `ContentProvider`, or bound service caller verification:** read [references/manifest-and-pending-intent.md](references/manifest-and-pending-intent.md).
