# Provider-Specific Subagent Templates (`workflow-initializer`)

During **PHASE 3: Project Customization**, materialize the three subagent definitions (`workflow-planner`, `workflow-implementer`, `workflow-validator`) matching the user's selected **AI Provider** (`Gemini/Antigravity`, `Claude Code`, or `Cursor`) and ensure `.worktrees/` is added to the project's `.gitignore`.

To prevent context saturation, the concrete agent templates live in provider-specific reference files:

- **Antigravity / Gemini**: [subagents/gemini.md](subagents/gemini.md)
- **Cursor**: [subagents/cursor.md](subagents/cursor.md)
- **Claude Code**: [subagents/claude.md](subagents/claude.md)

## Role-Tuned Model Tier Matrix

Each subagent is assigned the optimal model tier for its cognitive profile across providers:

| Subagent Role | Cognitive Profile | Antigravity / Gemini | Claude Code | Cursor |
| :--- | :--- | :--- | :--- | :--- |
| 🔵 **`workflow-planner`** | Deep architectural reasoning & specification design | `inherit` | `opus` | `inherit` |
| 🟡 **`workflow-implementer`** | High-speed deterministic code, concise KDoc & test generation | `inherit` | `sonnet` | `fast` |
| 🟢 **`workflow-validator`** | Strict read-only 4-level audit (Anti-Slop, Architecture, Perf, Memory, Security) | `inherit` | `opus` | `inherit` |

---

## 1. Git Ignore Rule (All Providers)

Ensure `.gitignore` in the consuming Android project includes:
```gitignore
# Temporary Multi-Agent Git Worktrees
.worktrees/
```

---

## 2. 3-Layer Hybrid Skill Loading

Subagent templates preload only the minimal core skills from `SUBAGENT_SKILLS.json` and load domain skills on demand:
1. **Layer 1 (Core Preload)**: Minimal role skills from `SUBAGENT_SKILLS.json`.
2. **Layer 2 (Declared Spec Skills)**: Explicit `## Required Skills` section from `docs/features/<feature-id>/spec.md`, forwarded by `workflow-orchestrator`.
3. **Layer 3 (JIT Fallback & Safety Net)**: Compact routing table inside each subagent template (covering Foundation skills plus any installed optional catalog plugins under `.agents/skills/` such as `firebase-*`, `navigation-3`, or `camerax` for older specs without `## 2. Required Skills`), backed by deterministic `UNDECLARED_DIFF_SKILLS` advisories from `static-audit.mjs --spec`.

---

## 3. Provider Template References

Consult the exact provider template file matching the user-selected AI Provider:
* For **Gemini / Antigravity**: Read and materialize from [subagents/gemini.md](subagents/gemini.md) into `.agents/agents/`.
* For **Cursor**: Read and materialize from [subagents/cursor.md](subagents/cursor.md) into `.cursor/agents/`.
* For **Claude Code**: Read and materialize from [subagents/claude.md](subagents/claude.md) into `.claude/agents/`.
