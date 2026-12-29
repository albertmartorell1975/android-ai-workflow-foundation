# Architecture Overview

The **Android AI Workflow Foundation** is a unified, provider-agnostic multi-agent framework for Android development. It combines Clean Architecture engineering guardrails, persistent project harness state (`feature_list.json`, `PROGRESS.md`, `CONSTRAINTS.md`), and isolated **`git worktree`** subagents under human supervision.

The Foundation structures development across three modular layers:

1. **Project Initialization & Harness Setup** (`workflow-initializer`, `build-brief`, `harness-starter`)
2. **Unified Multi-Agent Feature Pipeline** (`workflow-orchestrator`, `workflow-planner`, `workflow-implementer`, `workflow-validator`)
3. **Shared Engineering Guardrails & Android Expertise** (`compiler`, `git-governance`, Clean Architecture, Hilt, Room, Kotlin, and Jetpack Compose skills; `navigation-3` and `firebase-*` available on demand in `.agents/catalog/`)

### Core Design Principles (v3.0)
* **Unhobble the Harness:** Keep hard deterministic boundaries (hooks, CI, human approvals, `static-audit.mjs`) while eliminating procedural bloat (retired 4th `workflow-documenter` worktree, single hydrated worktree per feature, compact live-board `PROGRESS.md` ≤ 80 lines, strict 8-field prose-free `feature_list.json` with optional on-demand `docs/features/<id>/brief.md`, Fast Path for `complexity: low` and bounded `review-fix` deltas).
* **Minimize Accepted Complexity (Anti-Slop):** Prefer deleting, simplifying, or reusing existing code before adding wrappers, abstractions, or speculative flags; fix unapplied PR migrations in place rather than stacking patches.
* **High-Impact Android Auditing & Review Convergence:** Focus Validator `REVISE` verdicts strictly on blocking defects (functional bugs, security, Process Death, Clean Architecture, Compose Performance, Memory Leaks, material over-engineering, false tests) — never on style nitpicks or out-of-scope improvements — backed by honest SHA-tied evidence (`Executed` / `Inspected` / `Inferred` / `Pending`).

---

### High-Level Architecture

```mermaid
flowchart TD
    subgraph P1["Phase 1: Initialization, Discovery and Harness Setup"]
        Install["Foundation Installation (npx skills add)"]
        Init["workflow-initializer (Subagents, Hooks and Exclusions)"]
        Brief["@build-brief (New Product / MVP)"]
        Harness["@harness-starter (AGENTS.md, PROGRESS.md, CONSTRAINTS.md, feature_list.json, gate.yml)"]

        Install --> Init
        Init -->|"New Product / MVP"| Brief
        Brief --> Harness
        Init -->|"Existing Codebase"| Harness
    end

    subgraph P2["Phase 2: Feature Execution Modes and Worktree Pipeline"]
        ModeA["Mode A: Standalone Feature (Ad-hoc)"]
        ModeB["Mode B: Backlog Queue (feature_list.json)"]
        Orch["🟣 workflow-orchestrator (Queue, single worktree, harness state, checkpoints & @git-governance)"]
        Planner["🔵 1. workflow-planner — spec.md (*)"]
        Impl["🟡 2. workflow-implementer — code + KDoc + JVM tests + static-audit + @compiler (*)"]
        Val{"🟢/🔴 3. workflow-validator — read-only 4-level audit / Fast Path"}
        Gate(["🛑 Human Decision Gate: 1. Override / 2. Hint / 3. Re-plan / 4. Cancel"])
        Cons["🟣 4. Protected-Path Guard, Consolidation, .md Sync & Layer Commits (Domain → Data → UseCases → UI → Docs)"]
        PR["🟣 5. Push Branch, Open/Update PR and Run CI Gate (feature/feature-id → develop)"]
        Rev{"👀 6. Human PR Review on GitHub"}
        RF["🟣 Orchestrator (review-fix #1..#N): Triage Gate -> pr-review.md"]
        Merge(["🛑 Human Merge on GitHub"])

        ModeA --> Orch
        ModeB --> Orch
        Orch --> Planner
        Planner --> Impl
        Impl --> Val
        Val -->|"REVISE (attempts below 2): Repair Brief"| Impl
        Val -->|"REVISE (attempts == 2)"| Gate
        Val -->|"ACCEPT (*)"| Cons
        Cons --> PR
        PR --> Rev
        Rev -->|"Review comments submitted"| RF
        RF -->|"Re-enters Stage 2 (skips Planner; Fast Path when eligible)"| Impl
        Rev -->|"Approved and CI green"| Merge
    end

    Harness --> ModeA
    Harness --> ModeB
```

*(Where `(*)` denotes an optional human checkpoint via `require_review_after` or user prompt.)*

---

## Layer 1: Initialization, Discovery & Harness

### 1. `workflow-initializer`
Bootstraps the project environment and adapts customizations to the selected AI Provider (**Gemini / Antigravity**, **Claude Code**, or **Cursor**):
* Performs Stack Auto-Inspection (Project Name, Module Topology) and checks **GitHub CLI (`gh`)** availability (offering to install it if missing so automated PRs and `review-fix` work), then executes a **Hard Stopping Gate** to prompt the developer for their target AI Provider and Optional Catalog Plugins (`navigation-3`, `firebase-*`, etc.) before generating any project files. Core standards (MVVM, Hilt, Room) are active by default.
* Materializes `AGENTS.md` and adds `.worktrees/` to `.gitignore`.
* Configures provider-native **AI Context Exclusion** (`ai-context-exclusion`: `.aiexclude`, `.claude/settings.json` `permissions.deny`, or `.cursorignore`), recursively excluding secrets (`local.properties`, `.env`/`.env.*`, `keystore.properties`, `**/*.{jks,keystore,p12,pfx}`, `**/service-account*.json`), binary profiler artifacts (`**/*.perfetto-trace`, `**/*.hprof`), `.gradle/`, and build outputs from AI context without blinding `.worktrees/` subagents or `.env.example` (keeping `google-services.json` commented opt-in).
* Materializes provider-specific **Subagent Definitions** (`workflow-planner`, `workflow-implementer`, `workflow-validator` under `.agents/agents/`, `.claude/agents/`, or `.cursor/agents/`) using **`SUBAGENT_SKILLS.json`**, **Role-Tuned Model Selection** (`inherit`/`opus` for Planner and Validator; `inherit`/`sonnet`/`fast` for Implementer), no duplicate Claude `isolation: worktree` frontmatter (worktrees are hydrated by `workflow-orchestrator`), and tightened Claude Code `disallowedTools` boundaries (`[Write, Edit, WebFetch, WebSearch]` on `workflow-validator`; `workflow-planner` unchanged).
  * *Scope note:* Claude Code `disallowedTools` (`WebFetch`/`WebSearch`) applies strictly to `workflow-validator`—the main agent, `workflow-orchestrator`, `workflow-planner`, and `workflow-implementer` retain full web access, and Cursor/Antigravity do not use `disallowedTools` frontmatter.

#### 🛡 Automated AI Safety Hooks (`agent-safety-hooks`)
During project initialization, the Foundation installs four fail-closed provider-native lifecycle safety hooks (`.agents/hooks.json`, `.claude/settings.json`, or `.cursor/hooks.json` with `failClosed: true` on Cursor and no narrow shell `if` bypass on Claude Code); all four hooks fail closed on malformed JSON payloads (`exit 2` + `stderr` + deny JSON on Claude/Cursor; `exit 0` + `stderr` + deny JSON on Antigravity):
* **`block-rm-rf.js` (Destructive Command, Token Extraction, `$HOME` Credential & Secret-Read Guard)**: Intercepts shell commands before execution and blocks catastrophic operations (`rm -rf`, `rmdir /s /q`, Windows `Remove-Item -Recurse -Force`, `git clean -f`, `git reset --hard`, autonomous `gh pr merge`, CLI token extraction like `gh auth token`/`gcloud auth print-*`, dangerous `git config` persistence overrides, destructive pushes including `--force`/`--force-with-lease`/`--mirror`/`+refspec`/deleting `main` or `develop`), developer-machine `$HOME` credentials & shell profiles with zero copy exemption (`~/.gradle/gradle.properties`, `~/.gradle/init.gradle*`, `~/.gradle/init.d/*`, `~/.android` keystores/`adbkey`, `~/.config/configstore/firebase-tools.json`, `~/.ssh/*`, `~/.aws/*`, `~/.config/{gh,gcloud}/*`, `~/.git-credentials`, `~/.netrc`, `~/.npmrc`, `~/.bashrc`/`~/.zshrc`/`$PROFILE`), and shell secret-read/exfiltration attempts against `local.properties`, `.env*`, `keystore.properties`, keystores, and `service-account*.json` (while preserving non-piped local worktree hydration via `cp`/`Copy-Item`, project-root `gradle.properties`, existence checks, `git check-ignore`, and `.env.{example,sample,template}`).
* **`protect-harness-files.js` (Host Profile & Subagent Worktree Protection Guard)**: Unconditionally blocks AI file-edit tools from mutating developer-machine `$HOME` credentials or shell startup profiles, and inside subagent worktrees (`.worktrees/{impl,val,doc,wt}-*`) blocks file edits and shell mutations (including `../../` escapes) against `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, and `CONSTRAINTS.md`, enforces deterministic Android CLI worktree boundaries (`signals`, `auth`, `skills`, `update`, mutating `sdk`, `emulator remove`, standalone `profiler heapdump`, and `profiler`/`preview`/`screen capture` outputs outside `build/outputs/` or OS temp), and blocks raw outbound network/transfer tools (`curl`, `wget`, `iwr`/`irm`, `certutil`, `bitsadmin`, `nc`, `scp`, `rsync`, `ssh`), external cloud/secret/installer CLIs (`gh`, `git push`, `git config --global`, `firebase deploy/delete`, `gcloud`, `aws`, `op`, `npx`, mutating `npm`), and full environment dumps (bare `env`/`printenv`/`Get-ChildItem Env:`), while allowing read-only Foundation helper scripts (`node .agents/skills/<skill>/scripts/<name>.mjs`), root workspace edits, and Parallel Wave orchestrator worktrees (`.worktrees/<feature-id>`).
* **`check-agents-size.js` (`AGENTS.md` Size Guard)**: Blocks `git commit` (resolving `git -C` and payload `cwd`) if `AGENTS.md` exceeds 120 lines or 6 KB to prevent context window degradation.
* **`check-progress-size.js` (`PROGRESS.md` Compact Live-Board Guard)**: Blocks `git commit` (resolving `git -C` and payload `cwd`) if `PROGRESS.md` exceeds 80 lines or 4 KB, preventing verbose session diaries from bloating agent context.
* **Custom Hooks (`@hook-creator`)**: Additional project-specific hooks can be authored on demand for any of the three providers.

> For the complete threat model, provider security matrix, Android AppSec guardrails, and explicit security boundaries, see **[Security Architecture & Threat Model](security.md)**.

### 2. `build-brief` & `harness-starter`
* **`build-brief`**: Conducts a structured one-question-at-a-time discovery interview for new products or major modules, producing `CONTEXT.md`, `docs/build-brief.md`, `docs/domain-model.md`, and `DESIGN.md`.
* **`harness-starter`**: Derives `AGENTS.md`, `PROGRESS.md`, `CONSTRAINTS.md`, atomic human-reviewable `feature_list.json` PR slices (`depends_on`, zero piggybacking), `.gitattributes` (`linguist-generated=true` for Roborazzi PNGs, Room schemas, and validator reports), and the least-privilege `.github/workflows/gate.yml` (`permissions: contents: read`, running Gradle `verify` alongside a parallel pinned Gitleaks CLI `secrets-scan` job) plus `docs/features/<feature-id>/` directories, either from `build-brief` discovery docs or directly from an existing Android codebase.

---

## Supported Modular Topologies (`module-architecture-governance`)

The Foundation supports two Clean Architecture module topologies depending on app scale:

1. **Layer-Based Modular Topology (Small to Medium Apps)**:
   * `:domain` — Pure Kotlin business entities, Repository interfaces & `DomainError` models.
   * `:usecases` — Pure Kotlin single-responsibility interactors.
   * `:data` — Repository implementations, Room DAOs, DataSources, Network DTO mappers.
   * `:app` — Jetpack Compose UI, ViewModels, Navigation, and Dependency Injection graph.

2. **Feature-First Modular Topology (Scalable & Multi-Team Apps)**:
   * `:<feature>:domain` — Feature-scoped business entities, repository interfaces & `DomainError` models.
   * `:<feature>:usecases` — Feature-specific interactors.
   * `:<feature>:data` — Feature local/remote data sources & repository implementations.
   * `:<feature>:presentation` — Feature Jetpack Compose UI screens & ViewModels.
   * `:core:database`, `:core:network`, `:core:designsystem`, `:core:common` — Shared foundations.
   * `:app` — Thin application shell, global NavHost & root DI container.

---

## Layer 2: Unified Multi-Agent Feature Pipeline

Whether a developer requests a **Standalone Feature (Mode A)** or processes a **Backlog Queue from `feature_list.json` (Mode B)**, every feature executes through four specialized roles:

### 1. 🟣 Orchestrator (`workflow-orchestrator`)
* Exclusively owns `feature_list.json` (strict 8-field uniform state-machine index without prose or `evidence` arrays; pre-planner context lives on-demand in `docs/features/<feature-id>/brief.md`) and `PROGRESS.md` (compact live state board ≤ 80 lines / 4 KB).
* **Shared Pre-flight PR Audit (Mode A & Mode B)**: Before any work, synchronizes `develop`, prunes merged branches, rolls back cancelled PRs (`CLOSED` without merge -> deletes local and remote `feature/<id>` branches so the repo returns to the exact pre-feature `not_started` state and asks whether to defer `<id>` to a future session or retry with new guidance), and inspects open PRs via `gh pr list` and `scripts/fetch-pr-review.mjs` to detect trusted unresolved review comments (prioritizing `review-fix`) and to enforce the **`depends_on` PR-clean & merged gate** (a feature never starts on top of a dependency whose PR is still under review or unmerged).
* Coordinates a **single hydrated worktree per feature** (`.worktrees/impl-<feature-id>`), captures the deterministic `static-audit.mjs` **Enforcement Manifest** (fail-closed) before spawning `workflow-validator`, enforces a deterministic pre/post-Validator `git status --porcelain` + `HEAD SHA` read-only check and the **Mechanical `ACCEPT` Completeness Gate** (rejecting `ACCEPT` and re-invoking Validator up to `MAX_COMPLETENESS_RETRIES = 1` if any required PITest target, Roborazzi PNG visual audit, or Pass-1 adversarial hypothesis lacks verified evidence), activates **Fast Path** when `complexity == "low"` (no UI/navigation/state/migration changes) or for bounded non-UI/non-state `review-fix` deltas, auto-starts a compatible `emulator-*` via `scripts/ensure-emulator.mjs` when full Level 4 runs (pre-installing directly from `.worktrees/impl-<feature-id>/app/build/outputs/apk/`), and persists `docs/features/<feature-id>/validator/validation-report.md`.
* Manages bounded repair cycles (`MAX_REPAIR_ATTEMPTS = 2`) and completeness retries (`MAX_COMPLETENESS_RETRIES = 1`) with an actionable Human Decision Gate (`needs_human_review`).
* **Human-in-the-Loop Supervision**:
  - **Flexibility Across Any Stage**: Checkpoints can be configured at any stage in `feature_list.json` (`require_review_after: "planner" | "implementer" | "validator" | ["planner", "implementer"]`) or requested dynamically via prompt.
  - **Recommended High-Leverage Pattern (Conservative Model Strategy)**: Run Block 1 (**Planner**) on a top-tier / high-thinking model and pause after **Planner** (`"require_review_after": "planner"`) to validate `spec.md` and inspect its code-verified `complexity` (`low` | `medium` | `high`) plus `Execution Model Guidance` — switching to `Medium` only for `low` (Fast Path) slices and keeping `High` across Block 2 (`Implementer ⇄ Validator -> Consolidation & PR` with `Model: "inherit"`) for `medium` (Room/UI/new contracts) or `high` slices (or opting into a **3-Block split** via `require_review_after: ["planner", "implementer"]` to run Implementer on `Medium` and switch back to `High` before Validator), then perform thorough code review on the resulting **GitHub Pull Request**.
* Handles Phase 1 sub-slicing proposals from the Planner, enforces the **Stage 4 protected-path consolidation diff guard** (`git diff --name-only feature/<feature-id>..wt/impl-<feature-id>` aborts immediately before `git merge --squash` and escalates to the developer if any protected path—`.agents/**`, `.claude/**`, `.cursor/**`, `.github/workflows/**`, `AGENTS.md`, `CONSTRAINTS.md`—was touched), consolidates the worktree, runs `./gradlew prepareKotlinBuildScriptModel --build-cache` if build scripts changed, updates harness and durable Markdown files (`spec.md`, compact `PROGRESS.md`, `feature_list.json` with `last_verified_sha`, and when needed `ARCHITECTURE.md`, `CONSTRAINTS.md`, `README.md`), creates atomic Conventional Commits (`Domain -> Data -> UseCases -> UI -> Docs`) via `@git-governance`, pushes the branch and opens the Pull Request, and **stays on `feature/<feature-id>`** in sequential mode.

### 2. 🔵 Planner (`workflow-planner`)
* Spawns in a clean subagent context restricted to specification files, never modifying executable application code.
* Diagnoses semantic PR reviewability via `Expected File Changes` (counting only human-reviewed code/tests while excluding `.webp` visual assets, Roborazzi `snapshots/*.png`, Room `schemas/*.json`, and harness docs); if a feature bundles multiple independent concerns, stops and proposes splitting `<feature-id>` into sequential `depends_on` sub-slices in `feature_list.json`.
* Inspects the repository and clarifies up to 3 blocking technical questions with the user.
* Authors the unified feature contract at **`docs/features/<feature-id>/spec.md`** (`Given / When / Then` acceptance scenarios, Android layer breakdown, KDoc targets, Clean Architecture checklist, and a closed 0–6 pure JVM test plan).
* Acts as the **sole owner of execution `complexity`** (`low` | `medium` | `high`), persisting `"complexity"` into `feature_list.json` and recording `Execution Model Guidance (Stages 2–5)` in `spec.md` Section 1.

### 3. 🟡 Implementer (`workflow-implementer`)
* Runs in `.worktrees/impl-<feature-id>` hydrated with local Android properties.
* Implements the smallest correct Clean Architecture solution (`Domain -> Data -> UseCase -> UI`) strictly enforcing [Clean Architecture & SOLID Implementation Rules](../.agents/skills/workflow-implementer/references/clean-architecture-solid-rules.md), writes concise (1–3 sentence) plain-English KDoc inline on new/modified `public` contracts and non-trivial `internal` helpers (zero forbidden-zone KDoc), converts graphic assets in `ui/resources/` to `.webp`, writes only the pure JVM tests in `spec.md`'s closed 0–6 budget, runs `static-audit.mjs` + `@compiler`, commits strictly code/tests/assets to `wt/impl-<feature-id>` (never modifying `PROGRESS.md` or `feature_list.json`), and returns exact evidence to the Orchestrator.

### 4. 🟢/🔴 Validator (`workflow-validator`)
* Runs **strictly read-only** directly inside `.worktrees/impl-<feature-id>` (reusing compiled APKs and warm Gradle cache; verified deterministically via pre/post `git status` and `HEAD SHA`) using the **Two-Pass Blind-First Audit Protocol**:
  - **Pass 1 (Blind to `spec.md`)**: Inspects `git diff` + the deterministic `static-audit.mjs` **Enforcement Manifest**, runs mandatory scoped PITest for every module/target in `PITEST_TARGETS`, visually inspects every modified Roborazzi PNG listed in `SNAPSHOT_VISUAL_AUDIT_REQUIRED` via `read_file`, audits Room migration semantics when `ROOM_MIGRATION_CHANGED=true`, and formulates & verifies `>= 3` concrete **Adversarial Failure Hypotheses** (`Executed`/`Inspected`) *before* opening `spec.md`.
  - **Pass 2 (Spec Fidelity & Advisories)**: Opens `spec.md` (and `pr-review.md` on `review-fix`) to audit acceptance scenarios and record non-blocking `Spec-Smell Advisories` in `§2.3` if a spec-compliant implementation hides a design smell.
* Evaluates **4 validation levels**:
  1. **Spec Contract, Behavior & Anti-Slop**: Verifies all `Given/When/Then` scenarios, diff proportionality, removable code/abstractions, and inline KDoc accuracy/anti-bloat.
  2. **Security & Scope Discipline Audit**: Audits `android-intent-security` and strict `WIP=1` scope adherence (`CONSTRAINTS.md`).
  3. **Deterministic `static-audit.mjs`, Compiler/Tests, PITest, Architecture, Perf & Memory**: Runs zero-token `static-audit.mjs` (Enforcement Manifest + diff-scoped blockers + PR-leak warning cues + full-file `@Test` cap + hunk-filtered Lint XML + non-blocking `[PRE-EXISTING INFO]`), executes mandatory PITest when `PITEST_REQUIRED=true`, audits pure JVM tests, and enforces [Architecture, Anti-Slop, Compose Perf & Memory Audit Checklist](../.agents/skills/workflow-validator/references/architecture-solid-audit.md) (incl. Trigger #18 Process Death and conditional Compose Performance & Memory Leak lenses) with strict severity separation, reviewer scope convergence, and a SHA-tied `Verification & Edge-Case Audit` table.
  4. **Runtime, Activity Recreation & Process Death (`@android-cli`) — or Fast Path**: On stateful UI slices (when Fast Path does not apply and a compatible emulator is active), executes Acceptance Scenarios plus Probes 4A & 4B (`PID_AFTER != PID_BEFORE`) via `scripts/run-probe.mjs`; on Fast Path (`complexity: low` or bounded non-UI/non-state `review-fix`), carries forward prior verified Level 4 / Roborazzi checks cleanly.
* Emits Verdict (`accept`, `revise`, or `block`) and a surgical `Implementation Repair Brief` directly to the Orchestrator without modifying repository files.

---

### 5. 🚀 Automatic GitHub PR Delivery & CI Gate (Stage 5)
* Immediately after Stage 4 consolidates atomic layer-specific commits via `@git-governance` and marks the feature `accepted`, the Orchestrator **automatically**:
  1. Pushes `feature/<feature-id>` to `origin` (`BypassSandbox: true`).
  2. Opens a structured Pull Request targeting `develop` via GitHub CLI (`gh pr create`) with pre-filled validation evidence (or via standalone `publish` mode if deferred).
  3. Triggers **`.github/workflows/gate.yml`** on GitHub Actions under least-privilege `permissions: contents: read`, running two parallel jobs: `verify` (shallow checkout, non-interactive `./gradlew testDebugUnitTest lintDebug`) and `secrets-scan` (`fetch-depth: 0`, downloading the pinned open-source Gitleaks CLI `v8.24.2` to scan the PR commit range with `--redact`).
* **Never Merge**: Autonomous merging (`gh pr merge`) is strictly prohibited—merging remains 100% human-owned.

---

### 6. 🔄 Post-PR Code Review & Feedback Loop (`review-fix` Multi-Round)
When the developer conducts code review on an open Pull Request (across 1 or N review rounds) and requests code quality, Clean Architecture, or SOLID improvements:
1. The developer reviews the PR in the GitHub UI (inline diff comments + **`Comment` -> `Submit review`**; *Request changes* is disabled on self-authored PRs). On the next invocation (*"continue"*, *"review-fix"*, or a new feature request), `@workflow-orchestrator` inspects open PRs via `gh pr list` and runs the deterministic zero-dependency `scripts/fetch-pr-review.mjs --quarantine-suspicious` (using `execFileSync('gh', ...)` with zero shell interpolation) to fetch reviews, inline comments, issue comments, and GraphQL `reviewThreads` (skipping threads marked `isResolved: true` and comments `<=` the base commit timestamp). To defend against indirect prompt injection, it enforces an `OWNER`/`MEMBER`/`COLLABORATOR` allowlist, excludes Bot accounts unless explicitly opted in via `--allow-authors=<login>`, suppresses untrusted comment bodies behind metadata-only `SKIPPED_UNTRUSTED` warnings, deterministically quarantines bodies matching prompt-override, protected-path-tampering, secret-exfiltration, hidden-HTML, or autonomous-merge directives (`SUSPICIOUS_INJECTION`), and wraps remaining trusted feedback in sanitized, length-capped `<untrusted_pr_comment>` delimiters. No GitHub Action or background watcher is required.
2. **Mandatory Pre-Implementation Triage Gate & Brief Audit**: Before creating a worktree or invoking `workflow-implementer`, the orchestrator evaluates every comment read-only against the actual code, `spec.md`, `CONSTRAINTS.md`, and Foundation skills (especially skeptical of automated reviewers like CodeRabbit), classifying each as `ACCEPT`, `TRADE-OFF / DISCUSS`, or `REJECT` and surfacing a Triage Table for developer confirmation (short-circuiting with zero worktree/subagent work when 0 items qualify as `ACCEPT`). For approved items, it logs `## PR Review Round #N` in `docs/features/<feature-id>/validator/pr-review.md` on `feature/<feature-id>` separating Orchestrator-synthesized `### Approved Action Items (ACCEPT)` from metadata-only `### Rejected / Deferred Items (DO NOT IMPLEMENT)` under the **Trust Boundary Rule**, and runs the deterministic fail-closed `scripts/fetch-pr-review.mjs --audit-brief` check (`BRIEF_AUDIT=PASS`) before proceeding.
3. Rehydrates `.worktrees/impl-<feature-id>` starting from the tip of `feature/<feature-id>`, and runs `Implementer -> Validator` (read-only inside the same worktree, with Fast Path enabled for bounded non-UI/non-state deltas and unapplied PR migrations fixed in place). The Planner is never re-run during code review: comments must fit the existing `spec.md`, and any contract change is escalated to the developer as a new feature or explicit re-plan.
4. Consolidates only the verified Round `#N` delta via atomic layer commits (enforcing the Stage 4 Protected-Path Diff Guard), pushes cleanly to `origin feature/<feature-id>` (`BypassSandbox: true`), and automatically updates the existing PR and re-triggers `.github/workflows/gate.yml` without touching the root workspace.
5. **Transitive `depends_on` PR Gate**: Any subsequent feature in `feature_list.json` that depends (directly or transitively via `depends_on`) on a feature with pending PR review comments or an unmerged open PR is strictly blocked/skipped during queue selection; only independent features with clean, merged dependencies may run in the meantime.

---

## Pragmatic Testing Strategy & Tooling Governance

The Foundation enforces a **pragmatic, high-value testing strategy** (`@testing-setup`) designed to prevent test bloat, brittle suites, and "Watermelon tests".

### Tooling Matrix by Testing Layer

| Testing Scope | Approved Tooling | Excluded / Forbidden Tooling | Core Rationale & Decisive Advantages |
| :--- | :--- | :--- | :--- |
| **Domain & Math Logic** (`:domain`) | **JUnit 4/5** + Kotlin assertions | Instrumented tests, Mocking libraries | Pure JVM execution in milliseconds without Android framework dependencies. |
| **Data & Serialization** (`:data`) | **JUnit 4/5** + **Manual Fakes** | MockK, Mockito, Real network/DB calls | Zero reflection overhead. Deterministic in-memory Fakes (`Fake*Repository`, `Fake*DataSource`). |
| **UseCase Orchestration** (`:usecases`) | **JUnit 4/5** + **Manual Fakes** | MockK, Mockito | Evaluates multi-source fallback and error translation. 1:1 pass-through UseCases have no tests. |
| **Presentation & ViewModels** (`:presentation` / `:app`) | **JUnit** + `MainDispatcherRule` + **Turbine** + `SavedStateHandle(mapOf(...))` | **Robolectric**, `composeTestRule`, Espresso | Pure JVM reactive & cold-restoration testing. Forbidding Robolectric screen tests eliminates slow shadow-class loading and brittle text matching. |
| **Visual Screen Correctness** | **Stateless `@Preview`** + `@compiler` + optional **`android preview`** (headless PNG + `--component-tree`) | Paparazzi, Committed golden PNGs | Lightweight visual inspection via `@Preview` (and headless `android preview` into git-ignored `app/build/outputs/previews/`) without bloating git storage. |
| **Design System Components** (`:design-system`) | **Roborazzi** (on JVM) + isolated widget `composeTestRule` | Paparazzi, `com.android.compose.screenshot` | Captures existing `@Preview` composables on the JVM; `composeTestRule` is allowed exclusively for isolated widget interaction states (`hover`/`focus`/`press`) inside `:design-system`. |
| **Static Diff & Hygiene Audit** (All modules) | **`static-audit.mjs`** (`0` tokens, diff-scoped + Lint XML hunks + `PROFILER_ARTIFACT_COMMIT` blocker) | Manual repetitive `git grep` sweeps | Deterministic blockers on new/modified lines, full-file `@Test` cap when adding tests, forbidden-zone KDoc detection, binary trace/hprof commit blocking, and non-blocking `[PRE-EXISTING INFO]` for legacy files. |
| **Mandatory Scoped Mutation Testing** (Pure JVM modules) | **PITest** (declarative convention plugin, `-PpitestTargetClasses`, driven by `PITEST_REQUIRED` / `PITEST_TARGETS`) | PITest on `:app`/Android modules, arbitrary `%` score gates | Strengthens weak assertions in `:domain`, `:usecases`, and `:data` whenever pure-JVM production code changes (unless `pitest.enabled=false`); prefers sharper existing tests over test bloat. |
| **Real Flows, E2E & Process Death** | **`@android-cli`** (`layout`, `input`, `run`) + **`run-probe.mjs`** Probes 4A & 4B + conditional **`android profiler`** (`leakcanary` / short `systemtrace`) | Espresso, `createAndroidComposeRule`, Maestro in repo, standalone `heapdump` | Semantic Acceptance Scenarios plus Activity recreation (`always_finish_activities`) and LMK process-death (`am kill` with `PID_AFTER != PID_BEFORE`) verified on active devices; conditional profiling only when `spec.md` declares `Profiling Required: yes`. Skips cleanly on Fast Path or `SKIPPED (headless)` when no emulator is present. |

> For the complete Android CLI capability, role, and deterministic guardrail matrix (`emulator`/`run`, `layout`/`screen`, `docs`/`sdk`, `input`, `preview`, conditional `profiler`, and main-agent-only `signals`), see **[Android CLI in the Harness](android-cli.md)**.

### Core Testing Invariants
1. **Pure JVM Presentation Testing**: Presentation tests are strictly limited to ViewModels and complex UI mappers. No functional Robolectric tests of screens or navigation are permitted (only `:design-system` isolated widgets allow `composeTestRule` and Roborazzi).
2. **Manual Fakes First**: Hand-crafted in-memory fakes are used for all domain interfaces.
3. **Closed Test Plan & Strict Budget**: Implement only the `*Test.kt` files planned in `spec.md` (1 to 3 cohesive `@Test` methods per class, 0 to 6 tests total per feature slice; 0 tests on boilerplate/pass-through layers).
4. **Single-Layer Assertion Rule**: Every business rule is tested once at the lowest owning layer.
5. **Zero Trivial Tests & Falsifiability**: Strictly forbids tests for `data class` constructors/getters, static preview data, 1:1 pass-through UseCases, 1:1 mappers without transformation logic, or simple in-memory collection wrappers; every `@Test` must pass the Validator's 3-filter non-trivial audit and falsifiability check.
6. **Zero Test-Induced Design Damage**: Production Composables never accept test-only lambdas or test tags solely for automated harnesses.

---

## Layer 3: Shared Engineering Guardrails

All agents share the technical guardrails in `.agents/skills/`:
* **Architecture & Modules**: `module-architecture-governance`, `repository-pattern-governance`, `viewmodel-architecture-governance`, `design-system-governance`, `dependency-manager`.
* **Stack Essentials**: `hilt`, `room-schema-governance`. *(Optional catalog: `navigation-3`, `firebase-basics`, `firebase-auth-basics`, `firebase-remote-config-basics`.)*
* **Kotlin & Concurrency**: `kotlin-style`, `kotlin-coroutines-structured-concurrency`, `kotlin-flow-state-event-modeling`.
* **Jetpack Compose & Navigation**: `compose-navigation-architecture`, `compose-state-authoring`, `compose-state-hoisting`, `compose-side-effects`, `compose-modifier-and-layout-style`, `adaptive`, `edge-to-edge`.
* **Security, Tooling & Quality**: `compiler`, `testing-setup`, `android-intent-security`, `android-cli`, `git-governance`, `agent-safety-hooks`, `ai-context-exclusion`, `foundation-evolve`.

> Consult [`.agents/skills/README.md`](../.agents/skills/README.md) for the complete index of all **32 active skills** and the **29 optional catalog plugins** under `.agents/catalog/` (activated on demand).
