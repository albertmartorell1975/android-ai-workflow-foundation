---
name: workflow-initializer
description: Initializes a new or existing Android project with the unified Android AI Workflow Foundation multi-agent setup. Configures AGENTS.md, root .gitignore baseline, AI context exclusions, safety hooks, and provider-specific subagent definitions (planner, implementer, validator) with git worktree isolation.
metadata:
  author: Albert Martorell Garcia
  version: 3.2.0
  keywords:
    - setup
    - initialization
    - multi-agent
    - git-worktree
    - project-kickoff
---

# Workflow Initializer Specialist (`workflow-initializer`)

This skill provides a structured process for setting up the **Unified Android AI Workflow Foundation** in a new or existing Android project. It configures the core workflow engine, technical guardrails, safety hooks, and multi-agent worktree definitions.

## Proactive Behavior
If you are loaded in a project where `AGENTS.md` is missing, you MUST immediately notify the user and offer to perform **PHASE 1: Mandatory Foundation Deployment**.

## Initialization Process

### PHASE 1: Mandatory Foundation Deployment
When this skill is activated, acknowledge the core foundation installed under `.agents/skills/`:

1. **List Active Core Skills**: Read `.agents/skills/README.md` to present a summary of the active Core Workflow Engine (`workflow-initializer`, `build-brief`, `harness-starter`, `workflow-orchestrator`, `workflow-planner`, `workflow-implementer`, `workflow-validator`, `compiler`, `git-governance`, `foundation-evolve`) and Shared Engineering Guardrails (Architecture, Compose, Kotlin, Testing, Hilt, Room). If `.agents/skills/README.md` is missing, instruct the developer to run `npx skills update` (or `npx skills add albertmartorell1975/android-ai-workflow-foundation -y`) from their terminal.

### PHASE 2: Stack Auto-Detection & Interactive Selection
The Foundation uses opinionated, industry-standard engineering defaults (**MVVM with Hybrid UI State**, **Hilt** for DI, **Room** for local database). Optional cloud/navigation plugins (`firebase-*`, `navigation-3`, etc.) live in `.agents/catalog/` so projects only install what they use. Do not quiz the user about core defaults, but **NEVER guess, assume, or bypass asking the user for the target AI Provider or optional catalog plugins**.

1. **Project Auto-Inspection**:
   - **Project Name**: Read `rootProject.name` from `settings.gradle.kts` (or fallback to root directory name).
   - **Module Topology**: Inspect existing modules:
     * If `:domain`, `:usecases`, `:data`, or `:app` exist -> **`Layer-Based`** (`:domain`, `:usecases`, `:data`, `:app`).
     * If feature submodules exist (e.g. `:<feature>:presentation`) -> **`Feature-First`** (`:<feature>:*` + `:core:*` + `:app`).
     * If bootstrapping a brand-new project without modules yet -> Default to **`Layer-Based`** (or suggest `Feature-First` if the user is planning a large multi-feature enterprise app).
   - **Tooling Inspection (GitHub CLI)**:
     * Run `gh --version` (and `gh auth status` if found).
     * If `gh` is installed and authenticated -> Report ready for automated PR creation in `publish` mode.
     * If `gh` is missing or unauthenticated -> Report that `gh` is required for automated PR generation, and include Question 3 in the prompt below.

2. **MANDATORY User Prompt (Target AI Provider & Catalog Plugins)**:
   > [!CAUTION]
   > **CRITICAL EXECUTION RULE — HARD STOPPING GATE**
   > After auto-inspecting the repository and listing the active skills, **YOU MUST IMMEDIATELY STOP CALLING TOOLS AND END YOUR TURN**.
   > **DO NOT** execute Phase 3 in the same turn.
   > **DO NOT** create `AGENTS.md`.
   > **DO NOT** create or write subagents (`workflow-planner.md`, `workflow-implementer.md`, etc.).
   > **DO NOT** configure context exclusions or safety hooks.
   > You MUST first send the message with Question 1 (AI Provider) and Question 2 (Optional Catalog Plugins) and **WAIT** for the user's explicit response. Any execution that creates Phase 3 files without explicit user response to these two questions is a critical failure.
   > Even if you detect that you are executing inside Android Studio, Gemini, Antigravity, Cursor, or Claude Code, **NEVER silently assume or auto-select the provider based on the current execution environment**. The AI assistant running the initialization session might not be the primary AI provider the developer plans to use for ongoing project development.

   Present the auto-detected project findings and ask the user:
   - **Question 1: Target AI Provider (MANDATORY)**: Ask the user to explicitly select their target AI environment:
     1. `Gemini / Antigravity` (generates `.agents/agents/`, `.aiexclude`, `.agents/hooks.json`)
     2. `Cursor` (generates `.cursor/agents/`, `.cursorignore`, `.cursor/hooks.json`)
     3. `Claude Code` (generates `.claude/agents/`, `.claude/settings.json`)
   - **Question 2: Optional Catalog Plugins (MANDATORY)**:
     Present the categorized optional plugins and ask the user to select which ones to install:
     * **Navigation & Cloud (Firebase)**: `navigation-3`, `firebase-basics`, `firebase-auth-basics`, `firebase-remote-config-basics`
     * **Architecture & Planning**: `to-plan`, `using-chrisbanes-skills`
     * **Hardware & System**: `camerax`, `wear-compose-m3`, `verified-email`, `appfunctions`, `agp-9-upgrade`, `play-billing-library-version-upgrade`, `play-policy-insights`
     * **Compose & UI**: `compose-animations`, `compose-stability-diagnostics`, `compose-recomposition-performance`, `compose-focus-navigation`, `compose-slot-api-pattern`, `compose-state-deferred-reads`
     * **Kotlin & Profiling**: `kotlin-control-flow`, `kotlin-functions`, `kotlin-multiplatform-expect-actual`, `kotlin-types-value-class`, `perfetto-trace-analysis`, `perfetto-sql`, `r8-analyzer`, `migrate-xml-views-to-jetpack-compose`, `hook-creator`, `skill-creator`
     Ask: *"Which optional plugins would you like to install? (List their names separated by commas, or reply 'None')"*
   - **Question 3: GitHub CLI Guidance (Conditional)**:
     If `gh` was not detected during auto-inspection, inform the developer that GitHub CLI (`gh`) is required for automated Pull Request delivery in `publish` mode and print the platform-appropriate install command for them to run in their own terminal (`winget install --id GitHub.cli` on Windows, `brew install gh` on macOS, or `sudo apt install gh` on Linux) followed by `gh auth login`. **Never** run `sudo` or system package manager installs autonomously from the agent.

   *End your turn here. Wait for the user's explicit response before proceeding to PHASE 3.*

3. **Optional Plugin Installation**: For each selected plugin, copy its `SKILL.md` from the local `.agents/catalog/[plugin-name]/SKILL.md` into `.agents/skills/[plugin-name]/SKILL.md` (or instruct the developer to install it via the official `npx skills add` CLI if `.agents/catalog/` is not present locally — never download unpinned raw scripts or Markdown from mutable branches via `curl`/`raw.githubusercontent.com`). If the user answered "None", skip this step.
4. **GitHub CLI Setup Reminder**: If `gh` was missing or unauthenticated during inspection, remind the developer to complete installation and run `gh auth login` in their terminal before running `publish` or `review-fix` modes.

### PHASE 3: Project Customization & Subagent Setup
> [!IMPORTANT]
> **PREREQUISITE**: You may ONLY execute Phase 3 after the user has responded to Question 1 (AI Provider) and Question 2 (Optional Catalog Plugins) from Phase 2.

1. **Materialize `AGENTS.md`**: Create a provider-agnostic `AGENTS.md` in the project root by reading `.agents/skills/workflow-initializer/references/AGENTS_TEMPLATE.md` and replacing `[PROJECT_NAME]` and `[MODULE_TOPOLOGY]`:
   - `[PROJECT_NAME]` -> Detected or confirmed Project Name.
   - `[MODULE_TOPOLOGY]` -> `Layer-Based (:domain -> :usecases <- :data -> :app)` or `Feature-First (:<feature>:domain, :<feature>:usecases, :<feature>:data, :<feature>:presentation + :core:* + :app)`.

2. **Materialize Root `.gitignore` & Subagents**:
   - **Root `.gitignore`**: Read [gitignore.template](references/gitignore.template) (`.agents/skills/workflow-initializer/references/gitignore.template`):
     * If no root `.gitignore` exists, materialize it directly from `references/gitignore.template`.
     * If a root `.gitignore` already exists, preserve existing entries and append only missing baseline rules (`.worktrees/`, `.kotlin/`, `local.properties`, `.env`/`.env.*` with `!.env.{example,sample,template}`, `keystore.properties`, `*.{jks,keystore,p12,pfx}`, `service-account*.json`, `*.perfetto-trace`, `.claude/settings.local.json`). Preserve effective negation precedence during merges: whenever appending `.env.*` (or any broad ignore pattern), place or repeat `!.env.example`, `!.env.sample`, and `!.env.template` **after** it so template files remain trackable. Keep `local.defaults.properties` tracked and keep `**/google-services.json` commented out (opt-in) unless CI injects it via secrets.
   - Consult [SUBAGENTS_TEMPLATE.md](references/SUBAGENTS_TEMPLATE.md) for the model-tier matrix and 3-layer hybrid loading contract.
   - Read the Single Source of Truth for minimal core role skills from `.agents/skills/workflow-initializer/references/SUBAGENT_SKILLS.json` (3-layer hybrid loading: Layer 1 core preload, Layer 2 `## Required Skills` from `spec.md`, Layer 3 JIT fallback routing table + `static-audit.mjs --spec` safety net).
   - Read the subagents template matching the selected AI Provider:
     * For **Gemini / Antigravity**: `.agents/skills/workflow-initializer/references/subagents/gemini.md`
     * For **Cursor**: `.agents/skills/workflow-initializer/references/subagents/cursor.md`
     * For **Claude Code**: `.agents/skills/workflow-initializer/references/subagents/claude.md`
   - Determine the minimal core preload skills for subagents:
     * For each subagent (`workflow-planner`, `workflow-implementer`, `workflow-validator`), take the baseline core list from `SUBAGENT_SKILLS.json` (do **not** dump all domain or optional catalog skills into static turn-0 preload — installed optional catalog plugins such as `firebase-*`, `navigation-3`, or `camerax` stay out of turn-0 preload and load on demand via `spec.md` `## 2. Required Skills` or the template's JIT fallback routing table whenever a feature touches their domain).
     * Filter all subagent skill lists to only include skills that are actually physically installed under `.agents/skills/` (preventing dangling references if the developer chose to install a custom subset of skills during `npx skills add`).
   - Substitute the placeholders (`[INJECT_PLANNER_SKILLS]`, `[INJECT_IMPLEMENTER_SKILLS]`, `[INJECT_VALIDATOR_SKILLS]`) in the template with the filtered lists, formatted correctly for the chosen provider:
     * For **Antigravity**, format as: `  - skills/<skill-name>`
     * For **Claude Code**, format as: `  - <skill-name>`
     * For **Cursor**, format as: `- <skill-name>`
   - Materialize the three subagent files (`workflow-planner`, `workflow-implementer`, `workflow-validator`) into the correct provider directory (`.agents/agents/`, `.claude/agents/`, or `.cursor/agents/`).
3. **AI Context Exclusion & Safety Hooks Setup**:
   - Delegate context exclusion creation to the `ai-context-exclusion` skill, passing the user-selected AI Provider to materialize `.aiexclude`, `.cursorignore`, or `.claude/settings.json`.
   - Delegate safety hooks setup to the `agent-safety-hooks` skill, passing the user-selected AI Provider to materialize the hook configuration and all four scripts (`block-rm-rf.js`, `protect-harness-files.js`, `check-agents-size.js`, `check-progress-size.js`) into the provider's official location (`.claude/settings.json` + `.claude/hooks/`, `.agents/hooks.json` + `.agents/hooks/`, or `.cursor/hooks.json` + `.cursor/hooks/`).
4. **Git Baseline & Next Step Guidance**:
   - If not already initialized, run `git init` and establish the `main` and `develop` branches according to `git-governance`.
   - Guide the user on the two entry modes available next:
     * **New Product / Full Backlog Mode**: Run `@build-brief` -> `@harness-starter` -> `@workflow-orchestrator`.
     * **Existing Project / Standalone Feature Mode**: Run `@harness-starter` (for an initial backlog) or invoke `@workflow-orchestrator` directly with a feature request.

## Actionable Checklist for Project Setup
- [ ] Acknowledge mandatory foundation deployment and list active skills from `.agents/skills/README.md`.
- [ ] Auto-detect Project Name and Module Topology from repository files.
- [ ] Inspect GitHub CLI (`gh`) status and offer proactive installation if missing.
- [ ] Stop execution turn and prompt user: confirm target AI Provider (`Gemini`, `Cursor`, `Claude Code`) and catalog plugins selection — NEVER assume.
- [ ] Install selected **Optional Catalog Plugins** (if requested by user).
- [ ] Materialize `AGENTS.md` from `references/AGENTS_TEMPLATE.md` with dynamic replacements.
- [ ] Materialize or safely merge root `.gitignore` from `references/gitignore.template` (preserving existing rules and ensuring `.worktrees/`, secrets, `.kotlin/`, and `*.perfetto-trace` are ignored) and materialize provider-specific subagents from `references/subagents/<provider>.md` using `SUBAGENT_SKILLS.json` (installed optional catalog plugins stay out of turn-0 preload and load on demand via `spec.md` `## 2. Required Skills` or JIT routing).
- [ ] Delegate AI context exclusion creation to `ai-context-exclusion` with user-selected AI Provider.
- [ ] Delegate safety hooks creation to `agent-safety-hooks` with user-selected AI Provider.
- [ ] Verify Git baseline (`main` / `develop`) per `git-governance`.
