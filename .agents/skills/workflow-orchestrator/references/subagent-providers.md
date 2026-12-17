# Subagent Providers & Model Tier Configuration

This reference defines the role-tuned model tier matrix and provider-specific invocation protocols (`Gemini / Antigravity`, `Claude Code`, and `Cursor`) for `workflow-orchestrator`.

---

## 1. Visual Badges & Role Identity

Every agent in the pipeline identifies itself with its canonical color badge:
* 🟣 **`[ORCHESTRATOR · workflow-orchestrator]`** — Pipeline coordination, exclusive owner of `PROGRESS.md` & `feature_list.json`, single hydrated feature worktree, durable Markdown updates (`spec.md`, `ARCHITECTURE.md`, `CONSTRAINTS.md`), and final `@git-governance` commits/PRs.
* 🔵 **`[PLANNER · workflow-planner]`** — Technical diagnosis, semantic PR slicing, `complexity`, and specification at `docs/features/<feature-id>/spec.md`.
* 🟡 **`[IMPLEMENTER · workflow-implementer]`** — Clean Architecture code, concise English KDoc, pure JVM tests, `static-audit.mjs`, and `@compiler` in `.worktrees/impl-<feature-id>`.
* 🟢/🔴 **`[VALIDATOR · workflow-validator]`** — Independent read-only 4-level auditor inside `.worktrees/impl-<feature-id>` (Spec & Anti-Slop, Security/Scope, `static-audit.mjs` + Architecture/Perf/Memory, Runtime Probes).

> **See [Git Worktree Lifecycle](worktree-lifecycle.md)** for detailed worktree setup, hydration, SHA integrity guard, and consolidation steps.

---

## 2. Role-Tuned Model Tier Matrix

Each subagent is configured with an optimal model tier matching its cognitive requirements:

| Subagent Role | Antigravity / Gemini | Claude Code | Cursor | Cognitive Profile |
| :--- | :--- | :--- | :--- | :--- |
| 🔵 **`workflow-planner`** | `inherit` | `opus` | `inherit` | Deep architectural reasoning & contract design |
| 🟡 **`workflow-implementer`** | `inherit` | `sonnet` | `fast` | High-speed deterministic code, concise KDoc & test generation |
| 🟢 **`workflow-validator`** | `inherit` | `opus` | `inherit` | Strict adversarial audit, anti-slop, security, perf & memory analysis |

### Two-Block Model Selection Guidance (Complexity-Driven)

On providers that expose only abstract subagent tiers (e.g. Antigravity's `inherit` / `pro` / `flash` / `flash_lite`) and run Stages 2–5 as an autonomous loop without a human pause between Implementer and Validator, model selection operates across **two natural blocks** separated by the `"planner"` checkpoint:

* **Block 1 — Planning (`workflow-planner`)**: Always run on a **top-tier / high-thinking model** to prevent downstream repair loops. During Stage 1, the Planner inspects the real codebase and persists `"complexity": "low" | "medium" | "high"` into `feature_list.json` and `spec.md` Section 1 (sole owner; if omitted/`null` on a reused legacy spec, treat permissively as `"medium"`).
* **Block 2 — Autonomous Execution (`workflow-implementer` ⇄ `workflow-validator` → Consolidation & PR)**: Keep `inherit` for both Implementer and Validator. At the `require_review_after: "planner"` checkpoint, the orchestrator displays `complexity` and **Execution Model Guidance** so the developer can decide whether to switch the active chat model before approving Block 2:
  - **`low`** — Safe to switch to a fast/mid-tier chat model for Stages 2–5 (Fast Path eligible when no UI/navigation/state/migration changes).
  - **`medium`** — Safe to switch to a mid-tier chat model (or keep top-tier for extra margin).
  - **`high`** — Keep a top-tier chat model throughout the entire `Implementer ⇄ Validator` loop.

---

## 3. Provider-Specific Subagent Invocation

### A. Gemini / Google Antigravity
In Antigravity, subagent instructions are materialized under `.agents/agents/` and invoked using the native `invoke_subagent` tool:
* **`TypeName`**: Use `"self"` for all three subagents (`workflow-planner`, `workflow-implementer`, `workflow-validator`) so shell execution (`run_command`), file tools, and Just-In-Time skill loading remain predictable across Antigravity versions. *(Do not switch blindly to YAML-registered custom `TypeName`s without empirically verifying tool inheritance and confirming frontmatter skills are not eagerly loaded into context.)* Read-only boundaries for Validator are enforced via prompt, `protect-harness-files.js`, and the Orchestrator's deterministic pre/post-Validator `git status --porcelain` + `HEAD SHA` check.
* **`Model`**: `"inherit"` for `workflow-planner`, `workflow-implementer`, and `workflow-validator`.
* **`Role`**:
  - `"🔵 Planner (workflow-planner)"`
  - `"🟡 Implementer (workflow-implementer)"`
  - `"🟢 Validator (workflow-validator)"`
* **`Workspace`**: `"inherit"`
* **`Prompt`**: Instruct the subagent to read its corresponding `.agents/agents/workflow-<role>.md` file (materialized by `workflow-initializer`). Pass dynamic handoff payload (feature ID, worktree path `.worktrees/impl-<feature-id>`, spec path, `VALIDATED_SHA`, Fast Path eligibility, repair brief on revise, or PR review brief).
* **Visual Assets (`image-generator` / Nano Banana)**: On Antigravity, when `spec.md` §4 declares pending raster assets (or during `@build-brief`), invoke the built-in `image-generator` subagent per `.agents/skills/visual-assets/SKILL.md` (1–3 images/batch, 1K max, RGBA transparent). On Cursor / Claude Code without an image MCP/CLI, emit the manual fallback prompt card and wait for PNG placement in `docs/features/<feature-id>/ui/resources/`.

### B. Cursor (`.cursor/agents/`)
Cursor loads subagent definitions from `.cursor/agents/<name>.md`:
* `model`: `inherit` for `workflow-planner` and `workflow-validator`; `fast` for `workflow-implementer`.
* Roles: `workflow-planner.md`, `workflow-implementer.md`, `workflow-validator.md`.
* For `workflow-validator.md`: `readonly: true` ensures the evaluator cannot modify any files on disk.
* For `workflow-planner.md`: writes strictly to `docs/features/<feature-id>/spec.md`, `feature_list.json`, and `PROGRESS.md`.
* Both Implementer and Validator operate sequentially inside `.worktrees/impl-<feature-id>`.

### C. Claude Code (`.claude/agents/`)
Claude Code natively loads subagents from `.claude/agents/<name>.md`:
* `name`: `workflow-planner` | `workflow-implementer` | `workflow-validator`
* `model`: `opus` for planner/validator; `sonnet` for implementer.
* **No `isolation: worktree` frontmatter**: Worktree creation and Android environment hydration (`local.properties`, `google-services.json`, warm `build/` cache) are managed explicitly by `workflow-orchestrator` in `.worktrees/impl-<feature-id>` so both Implementer and Validator share the exact hydrated Android build directory without spawning unhydrated `.claude/worktrees/` clones.
* `color`: `blue` | `yellow` | `green`.
* `skills`: The explicit scoped list of Foundation skills for that specific role.
* For `workflow-validator.md`: `disallowedTools: [Write, Edit, WebFetch, WebSearch]` guarantees strict read-only operation.
