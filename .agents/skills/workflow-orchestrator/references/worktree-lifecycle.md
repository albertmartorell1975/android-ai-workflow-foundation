# Git Worktree Lifecycle & State Handoff (`workflow-orchestrator`)

Because Git does not allow two worktrees to check out the exact same branch name simultaneously, and because subagents must operate without interfering with each other's execution context, the orchestrator and subagents follow this exact handoff protocol for `<feature-id>`:

---

## 1. Step A: Prepare Feature Branch (Orchestrator)
Before spawning subagents, ensure `develop` is synchronized, explicit base branching is enforced, and `docs/features/<feature-id>/spec.md` is committed:

### 1. Sequential Mode (Root Workspace on Feature Branch)
```bash
# Sync base branch first
git fetch origin develop --prune
git checkout develop
git pull --ff-only origin develop

# Explicitly branch from develop (NEVER git checkout -B without start-point!)
git checkout -B feature/<feature-id> develop
git add docs/features/<feature-id>/ feature_list.json PROGRESS.md
git commit -m "docs(spec): [<feature-id>] add unified feature specification"
```

### 2. Parallel Wave Mode (Root Workspace Stays on `develop`)
When running parallel wave features, the root workspace stays on `develop` to prevent branch collisions. Each parallel feature is instantiated in its own isolated worktree directly from `origin/develop`:
```bash
git fetch origin develop --prune
git worktree add -B feature/<feature-id> .worktrees/<feature-id> origin/develop
```

---

## 2. Step B: Implementer Worktree (`workflow-implementer`) & Android Hydration
Create an isolated worktree on temporary branch `wt/impl-<feature-id>` branched from `feature/<feature-id>`:
```bash
git worktree add -B wt/impl-<feature-id> .worktrees/impl-<feature-id> feature/<feature-id>
```

### 🛡 Android Environment Hydration (Reusable for `impl` & `val` Worktrees)
Git worktrees only check out tracked files. Git-ignored files containing local SDK paths, build environment properties, or local credentials do not travel with the worktree. Immediately after creating `.worktrees/impl-<feature-id>` (or `.worktrees/val-<feature-id>` in Step C), hydrate it from the repository root (`<wt>` = `impl-<feature-id>` or `val-<feature-id>`):
```bash
# Bash / macOS / Linux
cp -n local.properties .worktrees/<wt>/ 2>/dev/null || true
cp -n .env .worktrees/<wt>/ 2>/dev/null || true
cp -n keystore.properties .worktrees/<wt>/ 2>/dev/null || true
if [ -f app/google-services.json ]; then
  mkdir -p .worktrees/<wt>/app
  cp -n app/google-services.json .worktrees/<wt>/app/ 2>/dev/null || true
fi

# PowerShell / Windows
if (Test-Path "local.properties") { Copy-Item "local.properties" ".worktrees/<wt>/" -Force }
if (Test-Path ".env") { Copy-Item ".env" ".worktrees/<wt>/" -Force }
if (Test-Path "keystore.properties") { Copy-Item "keystore.properties" ".worktrees/<wt>/" -Force }
if (Test-Path "app/google-services.json") {
  New-Item -ItemType Directory -Path ".worktrees/<wt>/app" -Force | Out-Null
  Copy-Item "app/google-services.json" ".worktrees/<wt>/app/" -Force
}
```
* Inside `.worktrees/impl-<feature-id>`, the Implementer writes code, runs `@compiler`, updates `feature_list.json` (`passing`) and `PROGRESS.md`, and stages + commits its work to `wt/impl-<feature-id>`.

---

## 3. Step C: Validator Evaluation (`workflow-validator`) & APK Artifact Hydration
Create an isolated worktree on temporary branch `wt/val-<feature-id>` starting from `wt/impl-<feature-id>`:
```bash
git worktree add -B wt/val-<feature-id> .worktrees/val-<feature-id> wt/impl-<feature-id>
```

### 🛡 APK Artifact Transfer, Compatible Emulator Auto-Start & Pre-Install
1. Run the **Android Environment Hydration** from Step B with `<wt> = val-<feature-id>`.
2. Transfer the compiled APK artifacts from `.worktrees/impl-<feature-id>`:
```bash
# Bash / macOS / Linux
if [ -d .worktrees/impl-<feature-id>/app/build/outputs/apk ]; then
  mkdir -p .worktrees/val-<feature-id>/app/build/outputs/apk
  cp -R .worktrees/impl-<feature-id>/app/build/outputs/apk/* .worktrees/val-<feature-id>/app/build/outputs/apk/ 2>/dev/null || true
fi

# PowerShell / Windows
if (Test-Path ".worktrees/impl-<feature-id>/app/build/outputs/apk") {
  New-Item -ItemType Directory -Path ".worktrees/val-<feature-id>/app/build/outputs/apk" -Force | Out-Null
  Copy-Item -Path ".worktrees/impl-<feature-id>/app/build/outputs/apk/*" -Destination ".worktrees/val-<feature-id>/app/build/outputs/apk/" -Recurse -Force
}
```
3. **Ensure a Compatible Emulator (`UI Involved: yes`) & Pre-Install APK (`BypassSandbox: true`)**:
   - Do **NOT** skip Level 4 just because no emulator is running yet. First resolve the running/compatible emulator (ignores physical USB devices, reads `minSdk`/`targetSdk` and GMS/Firebase needs, excludes Wear/TV/Auto/XR, and prefers a compatible phone AVD):
     ```bash
     node .agents/skills/workflow-orchestrator/scripts/ensure-emulator.mjs --resolve
     ```
   - If `STATUS=NEEDS_START`: launch the returned `<EMULATOR_BIN>` as a long-running daemon (`IsDaemon: true`, `BypassSandbox: true`, `WaitMsBeforeAsync: 2000`) so it stays alive across turns on Windows/macOS/Linux:
     ```bash
     "<EMULATOR_BIN>" -avd <AVD>
     ```
     Then wait for boot completion (`BypassSandbox: true`):
     ```bash
     node .agents/skills/workflow-orchestrator/scripts/ensure-emulator.mjs --wait-boot
     ```
   - If `STATUS=ALREADY_RUNNING` or `STATUS=STARTED`, pre-install the hydrated APK strictly onto that `EMULATOR_SERIAL` (`adb -s <EMULATOR_SERIAL> install -r "<APK_FILE>"`) and pass `EMULATOR_SERIAL` in the Validator prompt.
   - Only if `STATUS=SKIPPED_HEADLESS` (no compatible AVD available or emulator failed to boot) should Level 4 be recorded as `SKIPPED (headless)`.
* Inside `.worktrees/val-<feature-id>`, the Validator operates as a **strictly read-only evaluator for repository source code**:
  - Audits the spec contract, diff, test implementations, Clean Architecture/SOLID rules, and recorded compiler evidence.
  - Executes Level 4 journeys and Process Death probes on `<EMULATOR_SERIAL>` using `node .agents/skills/workflow-validator/scripts/run-probe.mjs` and `@android-cli`.
  - Returns its verdict (`accept`, `revise`, or `block`), findings, and `Implementation Repair Brief` directly in its output summary to `workflow-orchestrator`.
* **Emulator Hygiene & Lifecycle (Keep Open)**:
  - After Validator finishes (whether `accept`, `revise`, or `block`), always run the hygiene reset on `<EMULATOR_SERIAL>` (`BypassSandbox: true`) and **leave the emulator open** so subsequent repair rounds, `review-fix` passes, or manual developer inspection start in `0s` with zero leftover system settings:
    ```bash
    node .agents/skills/workflow-validator/scripts/run-probe.mjs --reset-only --device=<EMULATOR_SERIAL>
    ```
* **Handoff & Worktree State Transitions**:
  - Persist report: Orchestrator saves `docs/features/<feature-id>/validator/validation-report.md`.
  - Always clean up validator worktree:
    ```bash
    git worktree remove .worktrees/val-<feature-id> --force
    # Bash / macOS / Linux:
    rm -rf .worktrees/val-<feature-id> 2>/dev/null || true
    # PowerShell / Windows:
    Remove-Item -Path ".worktrees/val-<feature-id>" -Recurse -Force -ErrorAction SilentlyContinue
    ```
  - **Verdict `ACCEPT`**: Proceed directly to Step D (`workflow-documenter`).
  - **Verdict `REVISE` (Within limit: `repair_attempts < MAX_REPAIR_ATTEMPTS`)**:
    * Re-invoke `workflow-implementer` in existing worktree `.worktrees/impl-<feature-id>` with the repair brief.
  - **Verdict `REVISE` (Limit reached: `needs_human_review`)**:
    * Preserve `.worktrees/impl-<feature-id>` intact while awaiting user direction across the 4 decision pathways:
      1. **Override**: Commit any manual user edits inside `.worktrees/impl-<feature-id>` to `wt/impl-<feature-id>` and proceed directly to Step D (`workflow-documenter`).
      2. **Human Hint**: Reset `repair_attempts = 1` and re-invoke `workflow-implementer` inside `.worktrees/impl-<feature-id>` with the user's hint.
      3. **Re-plan**: Remove `.worktrees/impl-<feature-id>`, delete `wt/impl-<feature-id>`, and return to Stage 1 (`workflow-planner`) to revise `spec.md`.
      4. **Cancel**: Remove `.worktrees/impl-<feature-id>`, delete `wt/impl-<feature-id>`, and leave status as `needs_human_review`.
  - **Verdict `BLOCK`**: Clean up temporary worktrees and set status to `"blocked"`.

---

## 4. Step D: Documenter Worktree (`workflow-documenter`)
Once the Validator returns `ACCEPT`, create an isolated worktree on temporary branch `wt/doc-<feature-id>` starting from `wt/impl-<feature-id>`:
```bash
git worktree add -B wt/doc-<feature-id> .worktrees/doc-<feature-id> wt/impl-<feature-id>
```
* Inside `.worktrees/doc-<feature-id>`, the Documenter adds concise (1–3 sentence) English KDoc strictly to public project contracts (`.kt` files only; zero `internal`/`private`/`@Preview`/1:1 wrapper bloat; never modifying Markdown/JSON files) and commits to `wt/doc-<feature-id>`.
* Before consolidating, verify `git diff wt/impl-<feature-id>..wt/doc-<feature-id>` touches only KDoc comments (zero code or Markdown edits) and run a fast Kotlin compile check (`compileDebugKotlin` or flavor equivalent) whenever any `.kt` file was modified.

---

## 5. Step E: Consolidation & Worktree Cleanup (Orchestrator)
Once `workflow-documenter` finishes:
1. **Protected-Path Consolidation Diff Guard (MANDATORY BEFORE MERGE)**:
   Before running `git merge --squash wt/doc-<feature-id>` or removing worktrees, inspect every path modified by the subagent branches:
   ```bash
   git diff --name-only feature/<feature-id>..wt/doc-<feature-id>
   ```
   Normalize separators to `/` (case-insensitive) and verify **ZERO** modified, added, or deleted paths match the **Protected Path Set**:
   - `.agents/**`
   - `.claude/**`
   - `.cursor/**`
   - `.github/workflows/**`
   - `AGENTS.md`
   - `CONSTRAINTS.md`

   **Abort Behavior**: If any path matches the protected set, **abort consolidation immediately** (do NOT merge `wt/doc-<feature-id>`), keep `.worktrees/*-<feature-id>` and `wt/*-<feature-id>` intact for forensic inspection, and escalate to the human developer as a harness security violation.
2. Remove temporary worktrees and purge untracked build caches:
   ```bash
   git worktree remove .worktrees/impl-<feature-id> --force
   git worktree remove .worktrees/val-<feature-id> --force 2>/dev/null || true
   git worktree remove .worktrees/doc-<feature-id> --force

   # Physical cleanup
   # Bash / macOS / Linux:
   rm -rf .worktrees/impl-<feature-id> .worktrees/val-<feature-id> .worktrees/doc-<feature-id>
   rmdir .worktrees 2>/dev/null || true

   # PowerShell / Windows:
   Remove-Item -Path ".worktrees/impl-<feature-id>", ".worktrees/val-<feature-id>", ".worktrees/doc-<feature-id>" -Recurse -Force -ErrorAction SilentlyContinue
   if ((Test-Path ".worktrees") -and ((Get-ChildItem ".worktrees" -Force | Measure-Object).Count -eq 0)) { Remove-Item ".worktrees" -Force }
   ```
3. Bring changes onto `feature/<feature-id>` (`git merge --squash wt/doc-<feature-id>` + `git reset`), update `spec.md` (`[x]` + `accepted`), `PROGRESS.md`, `feature_list.json` (`accepted`), and durable Markdown docs (`ARCHITECTURE.md`, `CONSTRAINTS.md`, `README.md` if required by `spec.md`), and create atomic layer commits via `git-governance`.
4. If build files were modified, run `./gradlew prepareKotlinBuildScriptModel --build-cache`.
5. Delete temporary branches: `git branch -D wt/impl-<feature-id> wt/val-<feature-id> wt/doc-<feature-id>`.

---

## 6. Step F: Post-PR Review Worktree Lifecycle (`review-fix` Mode — Multi-Round)
When the developer conducts code review on an open PR (across 1 or $N$ review rounds) and requests revisions:
1. **Persist the Review Brief**:
   - **Never edit application code in the root workspace**.
   - Extract trusted GitHub feedback via `node .agents/skills/workflow-orchestrator/scripts/fetch-pr-review.mjs --pr <pr> --base-sha <headRefOid>` per [PR Review Loop](pr-review-loop.md) (honoring the `pr-review.md` Trust Boundary Rule), check out `feature/<feature-id>`, append `## PR Review Round #N` to `docs/features/<feature-id>/validator/pr-review.md`, set `feature_list.json` status to `"in_progress"` (`repair_attempts = 0`), and commit the brief to `feature/<feature-id>`.
2. **Re-spawn Implementer Worktree**:
   ```bash
   git fetch origin feature/<feature-id>
   git worktree add -B wt/impl-<feature-id> .worktrees/impl-<feature-id> feature/<feature-id>
   ```
   Hydrate local files (`local.properties`, `.env`, `keystore.properties`, `app/google-services.json`).
3. **Subagent Execution Chain**:
   - 🟡 **Implementer**: Applies fixes from `pr-review.md` (`PR Review Round #N`), verifies `@compiler`, and commits to `wt/impl-<feature-id>`.
   - 🟢 **Validator**: Evaluates changes in `.worktrees/val-<feature-id>` branched from `wt/impl-<feature-id>` (with environment and compiled APK hydration + emulator pre-install per Step C), auditing both the Round `#N` delta and cumulative feature state. Bounded repair loop applies (`MAX_REPAIR_ATTEMPTS = 2`).
   - 🔷 **Documenter**: Enriches English KDoc on modified/extracted `.kt` classes in `.worktrees/doc-<feature-id>` (Orchestrator synchronizes `spec.md` / `ARCHITECTURE.md` during Step 4 Consolidation).
4. **Incremental Consolidation & PR Update**:
   - Run the mandatory **Protected-Path Consolidation Diff Guard** from Step E (`git diff --name-only feature/<feature-id>..wt/doc-<feature-id>`) and abort immediately (preserving worktrees/branches and escalating to the developer) if any file under `.agents/**`, `.claude/**`, `.cursor/**`, `.github/workflows/**`, `AGENTS.md`, or `CONSTRAINTS.md` was touched.
   - Merge `wt/doc-<feature-id>` into `feature/<feature-id>` applying **only the Round `#N` delta** via atomic layer commits (`refactor(domain)`, `refactor(data)`, `fix(ui)`, `docs`).
   - Push delta to remote: `git push origin feature/<feature-id>` (outside sandbox, `BypassSandbox: true`).
   - Remove temporary worktrees and delete `wt/*` branches, **staying on `feature/<feature-id>`** in sequential mode (only Parallel Wave mode returns root to `<base_branch>`):
     ```bash
     git worktree remove .worktrees/impl-<feature-id> --force
     git worktree remove .worktrees/val-<feature-id> --force 2>/dev/null || true
     git worktree remove .worktrees/doc-<feature-id> --force
     git branch -D wt/impl-<feature-id> wt/val-<feature-id> wt/doc-<feature-id>
     ```
