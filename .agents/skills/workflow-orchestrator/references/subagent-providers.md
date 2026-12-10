# Subagent Providers & Model Tier Configuration

This reference defines the role-tuned model tier matrix and provider-specific invocation protocols (`Gemini / Antigravity`, `Claude Code`, and `Cursor`) for `workflow-orchestrator`.

---

## 1. Visual Badges & Role Identity

Every agent in the pipeline identifies itself with its canonical color badge:
* 🟣 **`[ORCHESTRATOR · workflow-orchestrator]`** — Pipeline coordination, `feature_list.json`, `git worktree` management, durable Markdown/harness updates (`spec.md`, `PROGRESS.md`, `ARCHITECTURE.md`, `CONSTRAINTS.md`), and final `@git-governance` commits/PRs.
* 🔵 **`[PLANNER · workflow-planner]`** — Technical diagnosis and specification at `docs/features/<feature-id>/spec.md`.
* 🟡 **`[IMPLEMENTER · workflow-implementer]`** — Clean Architecture code, tests, and `@compiler` verification in an isolated worktree.
* 🟢/🔴 **`[VALIDATOR · workflow-validator]`** — Independent 4-level audit (Spec, Security/Scope, Compiler/Tests, Runtime).
* 🔷 **`[DOCUMENTER · workflow-documenter]`** — English KDoc comments on public project classes in an isolated worktree.

> **See [Git Worktree Lifecycle](worktree-lifecycle.md)** for detailed worktree setup, hydration, and consolidation steps.

---

## 2. Role-Tuned Model Tier Matrix

Each subagent is configured with an optimal model tier matching its cognitive requirements:

| Subagent Role | Antigravity / Gemini | Claude Code | Cursor | Cognitive Profile |
| :--- | :--- | :--- | :--- | :--- |
| 🔵 **`workflow-planner`** | `inherit` | `opus` | `inherit` | Deep architectural reasoning & contract design |
| 🟡 **`workflow-implementer`** | `inherit` | `sonnet` | `fast` | High-speed deterministic code & test generation |
| 🟢 **`workflow-validator`** | `inherit` | `opus` | `inherit` | Strict adversarial audit & security analysis |
| 🔷 **`workflow-documenter`** | `flash` | `haiku` | `fast` | Fast English KDoc synthesis on project classes |

### Two-Block Model Selection Guidance (Complexity-Driven)

On providers that expose only abstract subagent tiers (e.g. Antigravity's `inherit` / `pro` / `flash` / `flash_lite`) and run Stages 2–6 as an autonomous loop without a human pause between Implementer and Validator, model selection operates across **two natural blocks** separated by the `"planner"` checkpoint:

* **Block 1 — Planning (`workflow-planner`)**: Always run on a **top-tier / high-thinking model** to prevent downstream repair loops. During Stage 1, the Planner inspects the real codebase and persists `"complexity": "low" | "medium" | "high"` into `feature_list.json` and `spec.md` Section 1 (sole owner; if omitted/`null` on a reused legacy spec, treat permissively as `"medium"`).
* **Block 2 — Autonomous Execution (`workflow-implementer` ⇄ `workflow-validator` → `workflow-documenter`)**: Keep `inherit` for both Implementer and Validator (`flash` for Documenter). At the `require_review_after: "planner"` checkpoint, the orchestrator displays `complexity` and **Execution Model Guidance** so the developer can decide whether to switch the active chat model before approving Block 2:
  - **`low`** — Safe to switch to a fast/mid-tier chat model for Stages 2–6.
  - **`medium`** — Safe to switch to a mid-tier chat model (or keep top-tier for extra margin).
  - **`high`** — Keep a top-tier chat model throughout the entire `Implementer ⇄ Validator` loop.

---

## 3. Provider-Specific Subagent Invocation

### A. Gemini / Google Antigravity
In Antigravity, subagents are defined under `.agents/agents/` and invoked using the native `invoke_subagent` tool:
* **`TypeName`**: Use `"self"` for ALL subagents (`workflow-planner`, `workflow-implementer`, `workflow-validator`, `workflow-documenter`). Subagents require shell execution (`run_command`) for `git diff`, Gradle (`./gradlew`), and `android-cli`. Read-only boundaries for Validator are enforced via prompt and worktree isolation.
* **`Model`**:
  - `"inherit"` for `workflow-planner`, `workflow-implementer`, and `workflow-validator`.
  - `"flash"` for `workflow-documenter`.
* **`Role`**:
  - `"🔵 Planner (workflow-planner)"`
  - `"🟡 Implementer (workflow-implementer)"`
  - `"🟢 Validator (workflow-validator)"`
  - `"🔷 Documenter (workflow-documenter)"`
* **`Workspace`**: `"inherit"`
* **`Prompt`**: Instruct the subagent to read its corresponding `.agents/agents/workflow-<role>.md` file (materialized by `workflow-initializer`). Pass dynamic handoff payload (feature ID, spec path, repair brief on revise, or PR review brief).

### B. Cursor (`.cursor/agents/`)
Cursor loads subagent definitions from `.cursor/agents/<name>.md`:
* `model`: `inherit` for `workflow-planner` and `workflow-validator`; `fast` for `workflow-implementer` and `workflow-documenter`.
* Roles: `workflow-planner.md`, `workflow-implementer.md`, `workflow-validator.md`, `workflow-documenter.md`.
* For `workflow-validator.md`: `readonly: true` ensures the evaluator cannot modify any files on disk.
* For `workflow-planner.md`: writes strictly to `docs/features/<feature-id>/spec.md`, `feature_list.json`, and `PROGRESS.md`.
* Executes inside the workspace or isolated `.worktrees/<role>-<feature-id>` worktree.

### C. Claude Code (`.claude/agents/`)
Claude Code natively loads subagents from `.claude/agents/<name>.md`:
* `name`: `workflow-planner` | `workflow-implementer` | `workflow-validator` | `workflow-documenter`
* `model`: `opus` for planner/validator; `sonnet` for implementer; `haiku` for documenter.
* `isolation`: `worktree` (for implementer, validator, documenter).
* `color`: `blue` | `yellow` | `green` | `cyan`.
* `skills`: The explicit scoped list of Foundation skills for that specific role.
* For `workflow-validator.md`: `disallowedTools: [Write, Edit]` guarantees strict read-only operation.
