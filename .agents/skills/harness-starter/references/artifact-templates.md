# Minimal Harness Artifact Templates

Use these templates as starting points. Adapt content to the repository's discovery docs or existing Android project structure. Keep the generated files concise.

## `AGENTS.md`

Purpose: concise, provider-agnostic harness map and landing page for agents (aligned with `.agents/skills/workflow-initializer/references/AGENTS_TEMPLATE.md`; strictly < 120 lines / < 6 KB).

```md
# Instructions for Agents - [PROJECT_NAME]

## Project Overview & Architecture Map

[Describe the project purpose, target platform, domain, and main goals.]

* **UI Architecture**: `MVVM (Hybrid UI State & Passive Initialization)` (`.agents/skills/viewmodel-architecture-governance/SKILL.md`)
* **Module Topology**: `[MODULE_TOPOLOGY]` (`.agents/skills/module-architecture-governance/SKILL.md`)
* **Dependency Injection**: `Hilt` (`.agents/skills/hilt/SKILL.md`)
* **Persistence**: `Room` (`.agents/skills/room-schema-governance/SKILL.md`)

## Deterministic Quality & Safety Gates (The Harness)

* **Fast Compile Check (Iterative Coding)**: `./gradlew compileDebugKotlin` (fast Kotlin & KSP syntax check).
* **Full APK & Hilt DI Graph Check**: `./gradlew assembleDebug` (verifies full Hilt graph, resources, Manifest, and builds the APK).
* **Static Audit (`0` tokens)**: `node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<id>`
* **Canonical Verification Gate (`@compiler`)**: `./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache`
* **CI Gate**: `.github/workflows/gate.yml` runs automatically on every Pull Request targeting `develop` or `main`.
* **Active Pre-Execution Hooks**: Destructive commands (`rm -rf`, `git reset --hard`, autonomous `gh pr merge`), subagent harness edits, and commits exceeding `AGENTS.md` (120 lines / 6 KB) or `PROGRESS.md` (80 lines / 4 KB) budgets are blocked deterministically.

## Core Guardrails & Engineering Discipline

* **NEVER** push directly to `main`/`develop`, force-push, or merge Pull Requests autonomously (`@git-governance`).
* **NEVER** import `android.*` in `:domain`/`:usecases` or hardcode secrets/API keys.
* **Minimize accepted complexity**: Delete, simplify, or reuse existing code before adding helpers, wrappers, layers, or speculative code.
* **Review convergence**: Fix material findings with the smallest correct change; never expand scope or reopen resolved findings without new evidence.
* **Compact handoffs & honest evidence**: Keep `PROGRESS.md` as a concise live board (< 80 lines: state, active handoff, last 5 milestones) and tie verification claims (`Executed`/`Inspected`/`Inferred`/`Pending`) to the reviewed commit SHA.
* **ALWAYS** execute feature work in an isolated `git worktree` (`WIP=1`), preserve the `AGENTS.md` budget (< 120 lines / 6 KB), and codify recurring lessons in `CONSTRAINTS.md`.

## Context Routing (Read First)

1. `PROGRESS.md` — Compact live state board (current state, active handoff, last 5 milestones).
2. `feature_list.json` — Feature queue, `depends_on`, `complexity`, checkpoints (`require_review_after`), and status.
3. `CONSTRAINTS.md` — Durable `MUST` / `MUST NOT` rules discovered via harness feedback loops.
4. `CONTEXT.md` & `docs/build-brief.md` — Domain glossary and product scope (when present).
5. `.agents/skills/README.md` — On-demand (*Just-In-Time*) modular skills and technical guardrails.

Read on demand: `ARCHITECTURE.md`, `DESIGN.md`, `docs/features/<feature-id>/spec.md`, `docs/features/<feature-id>/validator/validation-report.md`, and `docs/features/<feature-id>/validator/pr-review.md` (`Round #1..#N`).

---

## Unified Multi-Agent Workflow (`foundation`)

Every agent prefixes responses with its badge:
* 🟣 **`[ORCHESTRATOR · workflow-orchestrator]`** — Queue, single hydrated feature worktree, exclusive owner of `PROGRESS.md` & `feature_list.json`, durable `.md` updates, atomic `@git-governance` commits, and PR delivery.
* 🔵 **`[PLANNER · workflow-planner]`** — Feature diagnosis, semantic PR slicing, `complexity`, and unified contract (`docs/features/<feature-id>/spec.md`).
* 🟡 **`[IMPLEMENTER · workflow-implementer]`** — Clean Architecture code, concise English KDoc on public contracts, pure JVM tests, `static-audit.mjs`, and `@compiler` in `.worktrees/impl-<feature-id>`.
* 🟢 **`[VALIDATOR · workflow-validator]`** *(or 🔴 on `revise` / `block`)* — Read-only 4-level auditor inside `.worktrees/impl-<feature-id>` (Spec & Anti-Slop, Security/Scope, `static-audit.mjs` + Architecture/Perf/Memory, Runtime Probes; `MAX_REPAIR_ATTEMPTS = 2`).

### Human Checkpoints & Execution Modes
* **Checkpoints (`require_review_after`)**: Configurable per feature (`"planner"`, `"implementer"`, `"validator"`, or array). Recommended high-leverage pattern: supervise after `"planner"` (`spec.md`) and via GitHub Pull Request review.
* **Execution Modes**:
  1. **Backlog Mode**: `@build-brief` -> `@harness-starter` -> `@workflow-orchestrator` (auto-detects open PR reviews first, then runs ready features whose `depends_on` are accepted, PR-clean, and merged into `<base_branch>` — `develop` by default).
  2. **Standalone Mode**: Pass an ad-hoc feature to `@workflow-orchestrator` -> runs pre-flight PR audit & `depends_on` gate, plans, implements (with KDoc), validates in the shared feature worktree, consolidates, opens the PR, and supports `review-fix`.
  3. **Post-PR Review (`review-fix`)**: Extracts trusted GitHub PR comments via `fetch-pr-review.mjs` into `pr-review.md` (`## PR Review Round #N`), repairs, re-validates (with Fast Path for bounded deltas), and pushes the delta while blocking dependent features until merged.
```

## `.github/workflows/gate.yml`

- **Purpose**: Deterministic GitHub Actions Quality Gate for Pull Requests. Executes two parallel headless jobs under least-privilege `permissions` (`contents: read`): `verify` (shallow checkout -> verify `AGENTS.md` referenced paths exist -> JDK setup -> Gradle cache -> `testDebugUnitTest` and `lintDebug`) and `secrets-scan` (full-history checkout -> pinned open-source Gitleaks CLI `v8.24.2` scanning the PR commit range). Unlike the AI-driven `@compiler` skill (which runs in the local IDE with code analysis, Compose previews, and optional asset generation), `gate.yml` is a pure CI script running on GitHub infrastructure with zero AI intervention.
- **JDK Configuration**: Defaults to JDK 17 (the mandatory baseline for AGP 8.x+ and Kotlin 2.0). If the project specifies `jvmToolchain(21)` or targets Android SDK 36+, configure `java-version: '21'`.
- **Product Flavors**: Defaults to `testDebugUnitTest` and `lintDebug`. If the repository defines `productFlavors` (e.g., `pre` / `pro`), inspect Gradle build files and adapt the verification commands in `AGENTS.md`, `PROGRESS.md`, `feature_list.json`, and `gate.yml` to the target debug flavor (e.g., `./gradlew testPreDebugUnitTest lintPreDebug --parallel --build-cache --configuration-cache`).
- **Secret-Scan False Positives**: In unit tests, use synthetic placeholder strings (never real provider key prefixes), or append `// gitleaks:allow` on an intentional dummy fixture line.
- **Lifecycle**: Inspected and materialized **once** during repository harness initialization by `@harness-starter`. Standard feature commits in `@workflow-orchestrator` and `@git-governance` never create or alter CI workflows.

```yaml
name: Quality Gate

on:
  pull_request:
    branches:
      - develop
      - main

permissions:
  contents: read

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  verify:
    name: Verify Gradle Quality Gate
    runs-on: ubuntu-latest
    timeout-minutes: 20

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Verify AGENTS.md referenced paths exist
        run: |
          python3 -c '
          import os, re, sys
          with open("AGENTS.md", encoding="utf-8") as f:
              text = f.read()
          # Optional/on-demand docs may be absent before discovery or first feature
          optional = {"CONTEXT.md", "docs/build-brief.md", "DESIGN.md", "ARCHITECTURE.md"}
          tokens = re.findall(r"`([^`]+)`", text)
          missing = []
          for t in tokens:
              if any(c in t for c in (" ", "<", ">", "*")) or t.startswith(("./", "http")) or t in optional:
                  continue
              if "/" in t or re.fullmatch(r"[A-Z]+\.md", t) or t == "feature_list.json":
                  if not os.path.exists(t):
                      missing.append(t)
          if missing:
              print("Missing paths referenced in AGENTS.md:", missing, file=sys.stderr)
              sys.exit(1)
          print("All AGENTS.md referenced paths exist.")
          '

      - name: Set up JDK
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17' # AGP 8.x baseline. Update to '21' if project uses jvmToolchain(21) or SDK 36+

      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          cache-read-only: ${{ github.ref != 'refs/heads/develop' && github.ref != 'refs/heads/main' }}

      - name: Make gradlew executable
        run: chmod +x gradlew

      - name: Run Canonical Gate Command
        run: ./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache

  secrets-scan:
    name: Scan PR Commits for Secrets (Gitleaks)
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
      pull-requests: read
    env:
      GITLEAKS_VERSION: "8.24.2"

    steps:
      - name: Checkout repository with full commit history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Download pinned Gitleaks CLI
        run: |
          curl -sSfL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" -o gitleaks.tar.gz
          tar -xzf gitleaks.tar.gz gitleaks
          chmod +x gitleaks

      - name: Scan PR commit range for secrets
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
        run: ./gitleaks git . --redact --verbose --log-opts="${BASE_SHA}..${HEAD_SHA}"
```

## `PROGRESS.md`

Purpose: compact live status board (strictly **≤ 80 lines / 4 KB**, enforced by `check-progress-size.js`). Owned exclusively by `workflow-orchestrator` (and `workflow-planner` on Stage 1 init). Never turn this file into a verbose append-only session diary — historical detail belongs in `git log` and `docs/features/<feature-id>/validator/validation-report.md`.

```md
# Progress Board

## Current State

- Repository root: `[absolute or relative path]` (base branch: `develop`)
- Canonical verification gate: `./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache`
- Active / next ready feature: `[feature-id]`
- Open PRs / blockers: `none`
- Last verified: `[date] @ <short-sha>`

## Active Handoff

- Goal: Initialize project harness and plan first ready feature.
- In-flight notes / pending decisions: `none`
- Next step: Run `@workflow-orchestrator` for `[feature-id]`.

## Recent Milestones (Last 5 — Rolling FIFO)

| Date | Feature | Status / PR | SHA | Key Summary |
| :--- | :--- | :--- | :--- | :--- |
| `[date]` | `harness-init` | `done` | `<sha>` | Initialized `AGENTS.md`, `PROGRESS.md`, `CONSTRAINTS.md`, `feature_list.json`, and CI gate. |
```

## `CONSTRAINTS.md`

Purpose: durable operational `MUST` / `MUST NOT` rules discovered during implementation or architecture setup.

```md
# Operational Constraints

Record only durable `MUST` and `MUST NOT` rules that future sessions and subagents must obey. Do not duplicate general rules already covered in `AGENTS.md` or `.agents/skills/`.

- **MUST**: Keep `domain` modules pure Kotlin with zero Android framework dependencies.
- **MUST NOT**: Convert full-screen layout mockups under `docs/features/<feature-id>/ui/screens/` into Android drawable resources.
```

## `feature_list.json`

Purpose: lightweight, machine-readable feature queue (owned by `workflow-orchestrator` and `workflow-planner`). Detailed verification evidence lives strictly in `validation_path` (`docs/features/<feature-id>/validator/validation-report.md`) — never bloat `feature_list.json` with log arrays. Generate valid JSON only.

Schema:

```json
[
  {
    "id": "short-kebab-case-id",
    "area": "product-area",
    "title": "Short feature title",
    "user_visible_behavior": "What the user or system can observe when this works.",
    "depends_on": [],
    "status": "not_started",
    "require_review_after": null,
    "complexity": null,
    "pr": null,
    "last_verified_sha": null,
    "spec_path": "docs/features/short-kebab-case-id/spec.md",
    "validation_path": "docs/features/short-kebab-case-id/validator/validation-report.md",
    "verification": [
      "./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache",
      "Concrete acceptance or pure JVM unit test verification step."
    ],
    "notes": "Relevant constraints, source docs, dependencies, or known risks."
  }
]
```

Status values:

- `not_started`: Feature has not entered implementation yet.
- `in_progress`: Currently being implemented or repaired (set by `workflow-orchestrator` before spawning `workflow-implementer`).
- `passing`: `workflow-implementer` passed `static-audit.mjs` + `@compiler` self-verification; ready for `workflow-validator` (set by `workflow-orchestrator`).
- `accepted`: `workflow-validator` returned `accept` and `workflow-orchestrator` persisted `validation-report.md` + `last_verified_sha` and consolidated atomic commits.
- `accepted_override`: `workflow-validator` did not return `accept` (e.g. `needs_human_review` after `MAX_REPAIR_ATTEMPTS`), and the developer explicitly authorized a `Human Override` recorded in `validation-report.md` (with `OVERRIDE_SHA` and unvalidated-delta disclosure); `last_verified_sha` MUST be `null`. Qualifies for PR publication and `depends_on` once merged, without claiming Validator `ACCEPT`.
- `needs_human_review`: Repair loop reached `MAX_REPAIR_ATTEMPTS` without `accept`; awaiting explicit human decision (Override, Human Hint, Re-plan, or Cancel).
- `blocked`: Implementation or validation cannot proceed due to an explicit blocker recorded in `notes` and `PROGRESS.md`.

`require_review_after` values (Optional Human-in-the-Loop Checkpoints):

- `null` (or omitted): Unattended autonomous execution. Pipeline runs `planner -> implementer -> validator` without stopping.
- `"planner"`: Pause after `workflow-planner` creates `docs/features/<feature-id>/spec.md`. The developer inspects architecture decisions, API contracts, and acceptance scenarios before code is written.
- `"implementer"`: Pause after `workflow-implementer` passes self-verification (`status: passing`), before `workflow-validator` audits.
- `"validator"`: Pause after `workflow-validator` returns `accept`, before final git consolidation. The developer reviews the code diff and `validation-report.md`.
- `["planner", "validator"]` (Array): Pause at multiple stages for critical features (e.g. payment flows, core architecture shifts).
- *Permissive Evaluation*: Any unrecognized string, unknown value, or invalid stage name is treated permissively as `null` (autonomous flow continues without blocking).

`complexity` values (Optional — Solely Owned by `workflow-planner`):

- `null` (default at harness creation): Pending technical refinement. `@harness-starter` MUST NOT guess complexity before inspecting implementation code.
- `"low"` | `"medium"` | `"high"`: Assigned exclusively by `workflow-planner` during Stage 1 after inspecting the codebase, guiding model selection and Fast Path eligibility for Stages 2–5.
- *Permissive Evaluation*: If omitted, `null`, or unrecognized during execution (e.g. legacy specs), `@workflow-orchestrator` treats it permissively as `"medium"` without blocking.

## `.gitattributes` (PR Diff Noise Collapse)

Purpose: keep Roborazzi golden snapshots, Room exported schema JSONs, and verbose validator reports versioned in git while collapsing them by default in GitHub's *Files changed* tab so human reviewers focus on production and test code.

```gitattributes
# Collapse generated snapshots, exported schemas, and verbose validator reports in GitHub PR diffs
**/snapshots/**/*.png linguist-generated=true
**/schemas/**/*.json linguist-generated=true
docs/features/**/validator/*.md linguist-generated=true
```
