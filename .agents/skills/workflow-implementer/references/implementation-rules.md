# Workflow Implementer Rules, KDoc & Assets

## 1. Role Separation & Harness Ownership

- **`workflow-implementer` (🟡)** owns production code, concise English KDoc on new/modified public contracts, graphic asset conversion, pure JVM unit tests, and `static-audit.mjs` + `@compiler` self-verification inside `.worktrees/impl-<feature-id>`.
- **`workflow-orchestrator` (🟣)** exclusively owns `PROGRESS.md`, `feature_list.json`, `spec.md` `[x]` updates, and durable project docs (`ARCHITECTURE.md`, `README.md`, `CONSTRAINTS.md`).
- **Discovered Constraints & Spec Deviations**: Never edit `CONSTRAINTS.md`, `PROGRESS.md`, `feature_list.json`, or `spec.md` inside the implementer worktree (editing `CONSTRAINTS.md` is also blocked by `protect-harness-files.js`). Report any durable constraint or unavoidable spec deviation in your output summary so `workflow-orchestrator` records or escalates it cleanly.

---

## 2. Concise English KDoc Rules (Anti-Bloat Contract)

Author KDoc inline while writing or updating production Kotlin code, and keep it synchronized whenever a Repair Pass or `review-fix` round changes a signature:

- **WHERE TO WRITE KDOC (1–3 concise English sentences)**:
  - `public` Domain models/enums (invariants/units), repository interfaces (SSOT & `DomainError` contract), and `DomainError` sealed hierarchies.
  - `public` UseCase classes (1–2 lines on business orchestration; do not repeat `invoke` if identical to class summary).
  - `public` ViewModels (state/restoration contract), top-level `*UiState` sealed types, root reusable `public @Composable` components, and non-trivial `internal` helpers/stores/coordinators carrying meaningful state or invariants.
- **ZERO-KDOC ZONES (strictly skip)**:
  - `private` declarations, constant/primitive bags (`*Primitives`, `KEY_*`), plain DTOs, Room `@Entity` / `@Dao`, trivial 1:1 mappers, `@Binds`-only Hilt modules, `@Preview` functions, `*Test.kt` files, 1:1 delegating wrappers, and obvious `@param` / `@property` noise (`modifier`, `text`, `color`, `style`, `shape`, `enabled`, `onClick`, `content`, `icon`, `title`, `message`, `id`, `name`).
- **Plain Text & Link Discipline**: Prefer plain English prose over excessive `[Symbol]` links; use `[Symbol]` references only when the symbol is imported in the same file. If the project configures Dokka, keep KDoc warning-free.

---

## 3. Self-Verification & Evidence Rules (Shared Worktree Reuse)

Because `workflow-validator` audits read-only inside the **same** hydrated `.worktrees/impl-<feature-id>` worktree (reusing the compiled APK and Gradle cache), leave the worktree clean and verified:

1. Run deterministic static audit on the diff:
   ```bash
   node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id>
   ```
2. Run the project's `@compiler` verification suite (adapting to active product flavors):
   - `./gradlew assembleDebug` (populates the APK reused by Level 4 emulator checks)
   - `./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache`
3. Commit all code/test/asset changes to `wt/impl-<feature-id>` (`git status --porcelain` empty) and return exact commands, commit SHA, test counts, and pass/fail status in your summary to `workflow-orchestrator` (never fake or fabricate results).

---

## 4. Scope, Convergence & Graphic Assets Rules

- **Smallest Correct Fix First**: Delete, simplify, or reuse existing code before introducing new helpers, wrappers, or abstractions. Never add speculative hooks or flags for hypothetical future features.
- **One Feature Per Worktree (`WIP=1`)**: Do not implement opportunistic adjacent features or piggybacked cleanups.
- **Review Convergence**: In Repair / `review-fix` passes, address only material findings with minimal localized edits; fix unapplied PR migrations in place instead of stacking patches.
- **Graphic Assets Rule (`docs/features/<feature-id>/ui/`)**:
  - Consume pre-approved raw PNG/JPEG graphic assets in `docs/features/<feature-id>/ui/resources/` (or `docs/ui/resources/`) and convert them into optimized `.webp` format (`< 150 KB`) in the target UI module (prefer `Material Symbols` / `VectorDrawable` XML for simple icons; never generate unsolicited art — load `visual-assets` JIT only if `spec.md` explicitly authorizes it):
    * **Layer-Based topology**: `app/src/main/res/drawable/ic_<name>.webp` (or `img_<name>.webp`)
    * **Feature-First topology**: `<feature>/presentation/src/main/res/drawable/ic_<name>.webp` (or `core/designsystem/src/main/res/drawable/ic_<name>.webp` if shared across features).
  - **NEVER** convert full-screen mockups or screenshots in `docs/features/<feature-id>/ui/screens/` (or `docs/ui/screens/`) into drawables.
