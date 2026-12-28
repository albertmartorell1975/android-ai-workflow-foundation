# 🚀 Android AI Workflow Foundation

A unified, provider-agnostic multi-agent engineering framework for Android. It combines **Clean Architecture & Compose guardrails**, a **compact project harness** (`AGENTS.md`, `PROGRESS.md`, `CONSTRAINTS.md`, `feature_list.json`), **deterministic zero-token static auditing** (`static-audit.mjs`), and **isolated `git worktree` subagents** (`workflow-orchestrator`, `workflow-planner`, `workflow-implementer`, `workflow-validator`).

> **Philosophy — Human as Supervisor:** The goal is not blind automation. The developer remains the architect and final decision-maker—approving technical contracts, setting checkpoints where risk is high, and reviewing/merging Pull Requests on GitHub.

---

## ⚡ Quick Start

### Prerequisites
* **Node.js** (required for `npx skills` CLI and automated safety hooks)
* **JDK 17 or 21** (for Gradle builds and unit tests)
* **Git 2.30+** (for `git worktree` isolation)

### 1. Install the Foundation Skills
Run from the root of your Android repository:
```bash
npx skills add albertmartorell1975/android-ai-workflow-foundation -y
```

### 2. Initialize Your Project (`workflow-initializer`)
Open your AI IDE and prompt:
```text
Activate workflow-initializer
```
The initializer inspects your module topology (*Layer-Based* vs. *Feature-First*), asks for your **target AI provider** and any **optional catalog plugins**, and generates `AGENTS.md`, provider-native subagents, safety hooks, and AI context exclusions. It also checks **GitHub CLI (`gh`)** status and prints platform-appropriate install instructions if missing (once installed, run `gh auth login`)—without an authenticated `gh` CLI, the orchestrator cannot automatically open Pull Requests, trigger the CI quality gate, or fetch comments for `review-fix`.

### 3. Set Up Discovery & Project Harness
* **New product / MVP:** Run `@build-brief` for guided discovery (`CONTEXT.md`, `docs/build-brief.md`, `docs/domain-model.md`, `DESIGN.md`), then run `@harness-starter`.
* **Existing Android codebase:** Run `@harness-starter` directly. In both cases, it generates `PROGRESS.md`, `CONSTRAINTS.md`, atomic PR-sized `feature_list.json` slices, `docs/features/<feature-id>/` folders, `.gitattributes` (collapsing snapshots/schemas/validator reports in PR diffs), and the least-privilege CI quality gate (`.github/workflows/gate.yml`, running Gradle verification alongside a parallel pinned Gitleaks CLI `secrets-scan` job) in your Android repository.
* **Start building:** Invoke `@workflow-orchestrator` with a specific feature request (Standalone Mode) or `"continue"` to process `feature_list.json` / pending PR reviews.

### Updating an Existing Project
When the Foundation releases new or updated skills, propagate them to a consuming Android project in two steps:
1. **Update `.agents/skills/`:** Run `npx skills update` (or `npx skills add albertmartorell1975/android-ai-workflow-foundation -y`) from your project root.
2. **Re-sync generated provider files (when needed):** Because `npx skills` only updates `.agents/skills/`, if the update also changed subagent definitions, safety hooks, or context exclusions, ask your AI IDE to refresh those generated files from the updated `workflow-initializer` / `agent-safety-hooks` / `ai-context-exclusion` templates while preserving your existing `AGENTS.md`, `PROGRESS.md`, `CONSTRAINTS.md`, and `feature_list.json`.
   * *Upgrading from `v2.x` to `v3.0.0`?* Follow the 5-step migration checklist in **[CHANGELOG.md](CHANGELOG.md#migrating-existing-projects-v2x--v300)** (retire `workflow-documenter.md`, compact `PROGRESS.md` before enabling `check-progress-size.js`, drop `evidence` from `feature_list.json`, and remove `isolation: worktree` on Claude Code).

---

## 🛠 Multi-Provider Support, Safety Hooks & Context Exclusion

`workflow-initializer` adapts the exact same Foundation workflow to your chosen AI environment:

| AI Provider | Subagents | Safety Hooks (`agent-safety-hooks`) | Context Exclusion (`ai-context-exclusion`) |
| :--- | :--- | :--- | :--- |
| **Gemini / Antigravity** | `.agents/agents/workflow-*.md` | `.agents/hooks.json` + `.agents/hooks/*.js` | `.aiexclude` |
| **Claude Code** | `.claude/agents/workflow-*.md` | `.claude/settings.json` + `.claude/hooks/*.js` | `.claude/settings.json` |
| **Cursor** | `.cursor/agents/workflow-*.md` | `.cursor/hooks.json` + `.cursor/hooks/*.js` | `.cursorignore` |

* **🛡 Automated Safety Hooks (installed out of the box, fail-closed on malformed JSON):**
  * `block-rm-rf.js`: Blocks destructive shell commands (`rm -rf`, `git reset --hard`, `git clean -f`, force pushes, and autonomous `gh pr merge`) as well as shell secret-read/exfiltration attempts (`local.properties`, `.env*`, `keystore.properties`, keystores, `service-account*.json`), while preserving safe non-piped worktree hydration (`cp`/`Copy-Item`, existence checks, `git check-ignore`).
  * `protect-harness-files.js`: Scoped strictly to subagent worktrees (`.worktrees/{impl,val,doc,wt}-*`) to block file-edit or shell mutations against protected governance, hook, and CI files (`.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, `CONSTRAINTS.md`), as well as deterministic Android CLI subagent boundaries (`android signals`, `android auth`, standalone `android profiler heapdump`, and `profiler`/`preview` outputs outside `build/outputs/` or OS temp), with zero interference on the root workspace or Parallel Wave worktrees.
  * `check-agents-size.js`: Fail-closed guard that blocks `git commit` if `AGENTS.md` exceeds **120 lines or 6 KB** to prevent context rot.
  * `check-progress-size.js`: Fail-closed guard that blocks `git commit` if `PROGRESS.md` exceeds **80 lines or 4 KB**, keeping it as a compact live handoff board rather than an unbounded session diary.
  * *Custom hooks:* Project-specific hooks can be authored on demand using `@hook-creator` from the optional catalog.
* **🔒 Context Exclusion:** Recursively keeps secrets (`local.properties`, `.env`/`.env.*`, `keystore.properties`, `**/*.{jks,keystore,p12,pfx}`, `**/service-account*.json`), binary profiler captures (`**/*.perfetto-trace`, `**/*.hprof`), `.gradle/`, and `build/` out of AI context without blinding `.worktrees/` subagents or `.env.example` (`.worktrees/` is ignored in `.gitignore`, not AI context; `google-services.json` stays commented opt-in), and translates rules if you switch providers later.

---

## 🏗 Feature Delivery Pipeline

Every feature flows from specification to validated code (with inline concise KDoc), atomic commits, and a GitHub Pull Request inside a **single hydrated `git worktree`** per feature:

```mermaid
flowchart TD
    O["🟣 Orchestrator: workflow-orchestrator — queue, single worktree, harness state & checkpoints"]
    P["🔵 1. Planner: workflow-planner — spec.md (*)"]
    I["🟡 2. Implementer: workflow-implementer — code + KDoc + JVM tests + static-audit + @compiler (*)"]
    V{"🟢/🔴 3. Validator: workflow-validator — read-only 4-level audit / Fast Path"}
    Gate(["🛑 Human Decision Gate: Override / Hint / Re-plan / Cancel"])
    C["🟣 4. Orchestrator: Protected-Path Guard, Consolidation, .md Sync & Layer Commits"]
    PR["🟣 5. Orchestrator: Push Branch, Open/Update PR and Run CI Gate"]
    Rev{"👀 6. Human PR Review on GitHub"}
    RF["🟣 Orchestrator (review-fix #1..#N): Extract comments to pr-review.md"]
    Merge(["🛑 Human Merge on GitHub"])

    O --> P
    P --> I
    I --> V
    V -->|"REVISE (attempts below 2): Repair Brief"| I
    V -->|"REVISE (attempts == 2)"| Gate
    V -->|"ACCEPT (*)"| C
    C --> PR
    PR --> Rev
    Rev -->|"Review comments submitted"| RF
    RF -->|"Re-enters Stage 2 (skips Planner; Fast Path when eligible)"| I
    Rev -->|"Approved and CI green"| Merge
```

*(Where `(*)` denotes an optional human checkpoint via `require_review_after` or user prompt.)*

### Specialized Agent Roles

| Role | Core Skill | Execution Scope | Responsibilities |
| :--- | :--- | :--- | :--- |
| 🟣 **Orchestrator** | `workflow-orchestrator` | Feature branch (`feature/<id>`) | Coordinates queue & `depends_on` PR gates, owns `PROGRESS.md` (≤ 80 lines) & `feature_list.json` exclusively, hydrates a single feature worktree (`.worktrees/impl-<id>`), captures the deterministic `static-audit.mjs` **Enforcement Manifest** (fail-closed) before validation, enforces pre/post-Validator `git status` + `HEAD SHA` read-only integrity and the **Mechanical `ACCEPT` Completeness Gate** (`MAX_COMPLETENESS_RETRIES = 1`), activates Fast Path when eligible, auto-starts a compatible emulator (`ensure-emulator.mjs`), enforces Zero-Silent-ANR surfacing of `§2.4` runtime anomalies in Output Reports, enforces repair loops (`MAX_REPAIR_ATTEMPTS = 2`) and Stage 4 protected-path diff guard before merging `wt/impl-<id>`, creates atomic commits (`@git-governance`), opens PRs while staying on `feature/<id>` in sequential mode, and syncs `<base_branch>` upon merge. |
| 🔵 **Planner** | `workflow-planner` | Clean context (`docs/features/<id>/`) | Evaluates semantic PR reviewability via `Expected File Changes` (excluding visual/snapshot/schema assets, proposing sequential `depends_on` sub-slices when needed), asks up to 3 blocking questions, writes `spec.md`, and is the sole owner of code-grounded `complexity` (`low` \| `medium` \| `high`) plus `Execution Model Guidance`. Never writes app code. |
| 🟡 **Implementer** | `workflow-implementer` | `.worktrees/impl-<id>` | Implements the smallest correct Clean Architecture solution (`Domain -> Data -> UseCase -> UI`), writes concise (1–3 line) English KDoc inline on public contracts, converts `ui/resources/` assets to `.webp`, writes JVM tests within the closed budget, and runs `static-audit.mjs` + `@compiler` checks without modifying harness state files. |
| 🟢/🔴 **Validator** | `workflow-validator` | `.worktrees/impl-<id>` *(read-only)* | Strictly read-only **Two-Phase Isolated** auditor reusing the shared hydrated worktree & Gradle cache across **2 clean-context phases**: **Phase 3A (`mode: bug-hunt`, zero `spec.md`, zero Gradle/emulator)** runs on every code/XML/Gradle diff (including `low` / Fast Path) using 3 mandatory mechanical traces (Untouched-Caller Ripple, SDK Callback & Failure-Path, State/Data Continuity & Preview) with fail-fast `REVISE` only on concrete failure chains; **Phase 3B (`mode: qa-verify`)** verifies `spec.md` / `pr-review.md` fidelity, mandatory scoped PITest (`PITEST_REQUIRED=true`), `read_file` visual inspection of changed Roborazzi PNGs (`SNAPSHOT_VISUAL_AUDIT_REQUIRED > 0`), Security & `WIP=1` Scope, Architecture/Process Death (#18), Compose Performance & Memory Leak lenses, and `@android-cli` runtime probes (`run-probe.mjs` with DropBox `data_app_anr` / logcat ANR detection and mandatory `§2.4` Zero-Silent-ANR surfacing) or Fast Path. Emits SHA-tied verification tables. |

---

## 🔄 Execution Modes & Human-in-the-Loop Governance

### Execution Modes
1. **Mode A — Standalone Feature:** Request any feature directly (*"Implement User Profile screen"*). The orchestrator audits open PRs first, registers/selects the feature in `feature_list.json`, enforces any `depends_on` PR gates, and runs the full pipeline through automatic PR creation.
2. **Mode B — Backlog Queue (`feature_list.json`):** Prioritizes pending PR reviews (`review-fix`), resumes `in_progress`/`passing` work, and picks the next `not_started` feature whose `depends_on` are all `accepted`, PR-clean, and merged into `develop`.
3. **Mode C — Post-PR Review Loop (`review-fix`):** Leave inline or general comments on an open PR on GitHub (`Comment` -> `Submit review`) and ask `@workflow-orchestrator` to inspect that PR. It extracts new unresolved comments for the selected PR through `fetch-pr-review.mjs` (enforcing an `OWNER`/`MEMBER`/`COLLABORATOR` allowlist, excluding bots unless opted in via `--allow-authors`, and wrapping trusted bodies in `<untrusted_pr_comment>` trust-boundary delimiters), logs `## PR Review Round #N` in `pr-review.md`, runs `Implementer -> Validator` (never the Planner, honoring `require_review_after` checkpoints and Fast Path for bounded non-UI/non-state deltas), and pushes only the round delta. If a PR is closed without merging (`CLOSED`), the orchestrator reports it and asks for explicit developer confirmation before deleting unmerged `feature/<id>` branches or rolling back to `not_started`.

*(Autonomous `gh pr merge` is strictly prohibited at all times—merging is 100% human-owned. See [PR Review Loop](.agents/skills/workflow-orchestrator/references/pr-review-loop.md) for full details.)*

### Human-in-the-Loop Checkpoints
* **Configurable Checkpoints (`require_review_after`):** Place pause gates in `feature_list.json` after `"planner"`, `"implementer"`, `"validator"`, or an array like `["planner", "validator"]`. When paused, choose **`[Approve & Proceed]`**, **`[Human Guidance / Hint]`**, **`[Manual Worktree Edits]`**, or **`[Abort / Defer]`**.
* **Recommended High-Leverage Pattern (Conservative Model Strategy):** Run Block 1 (**Planner**) on a top-tier / high-thinking model and pause after **Planner** (`"require_review_after": "planner"`) to validate `spec.md` and its `complexity` (`low` | `medium` | `high`) — switching to `Medium` only for `low` (Fast Path) slices and keeping `High` across Block 2 (`Implementer ⇄ Validator -> Consolidation & PR` with `Model: "inherit"`) for `medium` (Room/UI/new contracts) or `high` slices. Developers who still want `Medium` for Implementer and `High` for Validator can opt into a **3-Block split** (`require_review_after: ["planner", "implementer"]`). Review and merge on **GitHub Pull Request**.
* **Reactive Decision Gate (`needs_human_review`):** If Implementer and Validator do not reach `accept` within `MAX_REPAIR_ATTEMPTS = 2` (or if the **Mechanical `ACCEPT` Completeness Gate** exhausts `MAX_COMPLETENESS_RETRIES = 1`), looping stops, the worktree stays intact, and the developer resolves it via **Override**, **Hint**, **Re-plan**, or **Cancel**.

---

## 🧩 Android Stack, Guardrails & Pragmatic Testing

The Foundation ships **32 active skills** under `.agents/skills/` and **29 optional catalog plugins** under `.agents/catalog/` (see the [Canonical Skills Index](.agents/skills/README.md)):

* **Supported Module Topologies:**
  * **Layer-Based** (small/medium apps): `:domain`, `:usecases`, `:data`, `:app`.
  * **Feature-First** (scalable/multi-team): `:<feature>:{domain,usecases,data,presentation}`, `:core:*`, `:app`.
* **Opinionated Engineering Stack:** Kotlin, Clean Architecture & SOLID, MVVM with Hybrid UI State, Repository SSOT with typed `DomainError`, **Hilt**, **Room** (non-destructive & unapplied-PR migration discipline), and **Jetpack Compose** (adaptive layouts, edge-to-edge, state hoisting, side effects).
* **Pragmatic Testing & Zero-Token Auditing:**
  * **Deterministic zero-token static audit (`static-audit.mjs`):** Runs diff-scoped blockers (`exit 1`), full-file `@Test` budget enforcement on modified test classes, hunk-filtered Android Lint XML inspection, forbidden-zone KDoc detection, and non-blocking `[PRE-EXISTING INFO]` before LLM review begins.
  * **Closed, high-value test budget (0–6 `@Test` per feature):** Pure JVM unit tests (JUnit + Manual Fakes + `MainDispatcherRule` + Turbine) planned upfront in `spec.md` only for layers with real branching, calculations, error mapping, multi-source orchestration, ViewModel state transitions, or `SavedStateHandle(mapOf(...))` cold-restoration (**0 tests** by default on boilerplate or 1:1 pass-through layers).
  * **Opt-in scoped mutation testing (PITest):** Pure Kotlin/JVM modules (`:domain`, `:usecases`, `:data`) support opt-in targeted PITest runs on touched production classes to expose weak assertions without rigid numeric score thresholds.
  * **Zero bloat:** No Robolectric screen tests, no mocking frameworks (`MockK`/`Mockito`) over domain interfaces, and no trivial tests—every test is audited for falsifiability and non-trivial value.
  * **Black-box UI journeys & deterministic Process Death probes:** End-to-end Acceptance Scenarios (preferring semantic `android input` selectors over raw `adb` coordinates, with visual screenshots scoped strictly to feature-owned UI) plus single-command Activity recreation (`always_finish_activities 1 -> 0`) and LMK process-death (`am kill` + Recents restore with `PID_AFTER != PID_BEFORE`) probes via `run-probe.mjs` on an active or auto-started compatible emulator (`ensure-emulator.mjs`, ignoring physical USB devices, and skipped cleanly on Fast Path or when no compatible AVD exists).
* **Optional Catalog Plugins (on demand):** Navigation 3, Firebase (`firebase-basics`, `firebase-auth-basics`, `firebase-remote-config-basics`), CameraX, Wear Compose M3, AppFunctions, R8 Analyzer, Perfetto Trace/SQL, Compose stability/recomposition diagnostics, Play Billing/Policy tools, and custom skill/hook authoring.

### Android CLI Capabilities in the Harness (`@android-cli`)

The active [`android-cli`](.agents/skills/android-cli/SKILL.md) skill routes modern cross-platform (`macOS`, `Linux`, `Windows`) Android CLI tools across roles with deterministic hook and audit guardrails:

| Android CLI Tool | What It Brings to the Harness | Allowed Role(s) | Deterministic Guardrail |
| :--- | :--- | :--- | :--- |
| **`android preview`** (`list`, `render`, `release`) | Headless Jetpack Compose `@Preview` rendering to PNG + `--component-tree` JSON **without an emulator**, catching clipping/contrast issues early and covering headless or hard-to-force UI variants (Dark, RTL, Font `2.0x`). | `workflow-implementer` (optional UI self-check) & `workflow-validator` (Phase 3B) | `protect-harness-files.js`/`.ps1` blocks explicit `-o`/`--output` outside git-ignored `build/outputs/` or OS temp; requires `android preview release` and graceful fallback. |
| **`android input`** (`tap`, `text`, `swipe`, `scroll`, `key`) | Semantic UI interaction selectors replacing brittle pixel-coordinate `adb shell input` calls in Level 4 Acceptance Scenarios (fewer turns, less flakiness). | `workflow-validator` (Level 4) | Strict hierarchy: `android layout` → `android input` → `adb` fallback; `run-probe.mjs` remains sole owner of Probes 4A/4B. |
| **`android profiler`** (`leakcanary`, `systemtrace`, `session`) | Conditional on-demand runtime diagnostics: compact Shark leak-group summaries (`leakcanary stop`) and short 5–10 s Perfetto CPU/main-thread traces (`systemtrace`) only when `spec.md` declares `Profiling Required: yes`. | `workflow-validator` (Phase 3B, **conditional only**) | `protect-harness-files.js`/`.ps1` blocks standalone `heapdump` and requires git-ignored/temp `--output`; `static-audit.mjs` blocks committing `*.perfetto-trace`/`*.hprof`; `ai-context-exclusion` hides both binaries. |
| **`android signals`** + **`android auth`** | Read-only terminal access to Firebase Crashlytics crashes, ANRs, stack traces, and device/API facets without maintaining a persistent Firebase MCP server across IDEs. | **Main agent only** (root workspace) | `protect-harness-files.js`/`.ps1` deterministically blocks `signals`/`auth` inside `.worktrees/{impl,val,doc,wt}-*`; payloads treated strictly as untrusted data (anti-prompt-injection & zero PII). |

> *Not adopted:* `android build` is intentionally omitted (`@compiler` / `./gradlew` remains the canonical build/Lint/test gate), and standalone `android profiler heapdump` stays disabled in favor of compact `leakcanary` reports.

---

## 📁 Project Harness, Feature Directory & Lifecycle

The Foundation separates project-wide harness tracking at the repository root from per-feature contracts, visual references, and review history:

```text
your-android-project/
├── AGENTS.md                           # Routing map & project guardrails (max 120 lines / 6 KB)
├── PROGRESS.md                         # Compact live state board (max 80 lines / 4 KB)
├── CONSTRAINTS.md                      # Durable MUST / MUST NOT architectural rules
├── feature_list.json                   # Strict 8-field state-machine queue (id, title, depends_on, status, checkpoints, complexity, pr, sha)
├── .gitattributes                      # Collapses Roborazzi PNGs, Room schemas & validator reports in PR diffs
├── .github/workflows/gate.yml          # Least-privilege CI gate (Gradle verify + Gitleaks secrets-scan)
└── docs/features/<feature-id>/
    ├── brief.md                        # Optional on-demand pre-planner context (repro notes, review findings)
    ├── spec.md                         # Unified contract (Given/When/Then + layers + test plan)
    ├── ui/
    │   ├── screens/                    # Reference mockups (PNG/HTML — never converted to drawables)
    │   └── resources/                  # Raw assets (PNG/JPEG -> converted to res/drawable/ic_*.webp)
    └── validator/
        ├── validation-report.md        # 4-level report & SHA-tied verification table
        └── pr-review.md                # Human PR review feedback (Round #1..#N)
```

**Feature lifecycle in `feature_list.json`:**
* **Normal flow:** `not_started` → `in_progress` → `passing` *(Orchestrator after Implementer)* → `accepted` *(Orchestrator after Validator `accept`)*
* **Exceptions & PR transitions:** `needs_human_review` *(escalated after `MAX_REPAIR_ATTEMPTS = 2`)* · `blocked` *(explicit blocker or Validator `block` verdict)* · a `review-fix` round temporarily sets status back to `in_progress` until `accepted`, while a PR closed without merging rolls back to `not_started`.

---

## 📚 Detailed Documentation & Contributing

* **[Release Notes & v2 → v3 Migration Guide](CHANGELOG.md)** — Versioned history of features, structural changes, and upgrade steps.
* **[Architecture & Engine Overview](docs/overview.md)** — Modular layers, worktree pipeline internals, v3.0 engineering principles, and full testing matrix.
* **[Security Architecture & Threat Model](docs/security.md)** — Unified map of agentic harness defenses, provider capability matrix, Android AppSec guardrails, and explicit boundaries.
* **[Third-Party Skill Security Audits (`skills.sh`)](docs/security-audits.md)** — Transparent record of Socket, Gen Agent Trust Hub, and Snyk Agent Scan findings across all 23 custom Foundation skills, how each auditor works, exact hardening applied, and explicitly accepted operational warnings.
* **[Canonical Skills Index](.agents/skills/README.md)** — Complete catalog of active Foundation skills and optional catalog plugins.
* **[Git Worktree Lifecycle](.agents/skills/workflow-orchestrator/references/worktree-lifecycle.md)** — Shell workflows for hydration, APK transfer, and consolidation.
* **[Operational Modes](.agents/skills/workflow-orchestrator/references/operational-modes.md)** & **[PR Review Loop](.agents/skills/workflow-orchestrator/references/pr-review-loop.md)** — Preconditions, report schema, and `depends_on` PR gating rules.
* **Evolving & Maintaining the Foundation:** Use `@foundation-evolve` to promote refined skills from a consuming Android project back to this repository. Contributors modifying this repo directly must follow [AGENTS.md](AGENTS.md) and verify changes with `npm test` (zero-dependency `node:test` security & integrity suite).

---

## 📱 Reference Projects

Real Android applications all developed using this Foundation's agentic workflow across different stages of its evolution:

| Project | Overview |
| :--- | :--- |
| **[BasketCoach](https://github.com/albertmartorell1975/BasketCoach)** | Youth basketball app that **also integrates in-app AI as a product feature** to analyze game data and suggest coaching improvements. |
| **[MeteoMartoCompose](https://github.com/albertmartorell1975/MeteoMartoCompose)** | Weather Android application built with Jetpack Compose and multi-module Clean Architecture. |
| **[RickAndMorty2026](https://github.com/albertmartorell1975/RickAndMorty2026)** | Multi-module Clean Architecture (MVVM) showcase built with Jetpack Compose, Coroutines, Room, and Hilt. |

---

## 🙏 Acknowledgments & Credits

* **Foundation Methodology & Clean Architecture Guardrails:** Albert Martorell Garcia.
* **Harness & Multi-Agent Spec/Validator Methodology:** Originally created by **Antonio Leiva / Nino Ruano** for the AI Expert course and unified into this Foundation with permission.
* **External Expert Patterns:** Curated Kotlin and Compose skills by **Chris Banes** and official Android/Firebase guidelines.
