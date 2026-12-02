---
name: agent-safety-hooks
description: Automated fail-closed safety, harness-protection, and context-size hooks (blocking destructive actions and secret exfiltration via block-rm-rf.js, protecting harness/CI/governance files inside subagent worktrees via protect-harness-files.js, and enforcing the 120-line / 6 KB AGENTS.md budget via check-agents-size.js) tailored to your active AI provider (Gemini, Cursor, or Claude Code).
metadata:
  author: Albert Martorell Garcia
  version: 1.2.0
  keywords:
  - hooks
  - safety
  - security
  - pretooluse
  - claude-code
  - cursor
  - gemini
---
# Agent Safety Hooks Governance

This skill manages provider-agnostic lifecycle hooks for Android projects following the **Single Responsibility Principle (SRP)**. It installs three focused hooks into the canonical hook locations of the active AI provider:

1. **`block-rm-rf.js` (Destructive Command & Secret-Read Guard)**: Fail-closed pre-execution shell guard that blocks `rm -rf`, `rmdir /s /q`, `git reset --hard`, `git clean -f`, autonomous `gh pr merge` (ensuring PR merges are strictly human), force pushes (`git push --force` / `-f`), and shell secret reads/exfiltration targeting `local.properties`, `.env*`, `keystore.properties`, keystores (`*.jks`, `*.keystore`, `*.p12`, `*.pfx`), or `service-account*.json` — while preserving non-piped local worktree hydration (`cp`/`Copy-Item`), existence checks (`Test-Path` / `[ -f ]`), `git check-ignore`, and `.env.{example,sample,template}`.
2. **`protect-harness-files.js` (Subagent Worktree Harness Protection Guard)**: Fail-closed guard active **exclusively** inside subagent worktrees (`.worktrees/{impl,val,doc}-*`) that blocks file edits and shell mutations targeting `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, or `CONSTRAINTS.md` (including `../../` parent-repo traversal escapes) without interfering with root repository maintenance, Parallel Wave worktrees (`.worktrees/<feature-id>`), `PROGRESS.md`, `feature_list.json`, `docs/features/**`, or read-only execution of Foundation helper scripts (`node .agents/skills/<skill>/scripts/<name>.mjs`).
3. **`check-agents-size.js` (`AGENTS.md` Context Size Guard)**: Deterministically blocks `git commit` if `AGENTS.md` exceeds the instruction budget hard cap of 120 lines or 6 KB (6,144 bytes) to prevent "lost in the middle" and context rot degradation in AI agent context windows.

> [!IMPORTANT]
> **Fail-Closed Malformed JSON Contract**: Both `block-rm-rf` and `protect-harness-files` resolve the active provider from the hook's materialized path (`/.claude/hooks/`, `/.cursor/hooks/`, `/.agents/hooks/`) and fail closed on malformed non-empty JSON stdin: writing a clear reason to `stderr`, emitting provider-native `deny` JSON on `stdout`, and exiting `2` on Claude Code / Cursor (`0` on Gemini / Antigravity).

## Supported Providers & Canonical Hook Locations

Following each provider's official specification (such as [Claude Code Hook Locations](https://code.claude.com/docs/en/hooks#hook-locations)), hooks are **never executed from inside `.agents/skills/`**. Instead, this skill materializes them into the provider's official project-level hook directories so they can be committed and shared with the team:

| AI Provider | Hook Configuration File | Hook Script Locations | Event / Matcher |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `.claude/settings.json` | `.claude/hooks/block-rm-rf.js`<br>`.claude/hooks/protect-harness-files.js`<br>`.claude/hooks/check-agents-size.js` | `PreToolUse` (`Bash\|PowerShell`, `Write\|Edit\|MultiEdit`) |
| **Gemini / Antigravity (Default)** | `.agents/hooks.json` | `.agents/hooks/block-rm-rf.js`<br>`.agents/hooks/protect-harness-files.js`<br>`.agents/hooks/check-agents-size.js` | `PreToolUse` (`run_command`, `write_file\|edit_file\|write_to_file\|replace_file_content\|multi_replace_file_content`) |
| **Cursor** | `.cursor/hooks.json` | `.cursor/hooks/block-rm-rf.js`<br>`.cursor/hooks/protect-harness-files.js`<br>`.cursor/hooks/check-agents-size.js` | `beforeShellExecution` (`failClosed: true`), `preToolUse` (`Write\|StrReplace\|Delete`, `failClosed: true`) |

> [!IMPORTANT]
> **Why `.claude/settings.json` + `.claude/hooks/` instead of Skill Frontmatter?**
> Per the Claude Code documentation, hooks defined in a skill's YAML frontmatter only activate *after* that specific skill is invoked during a session. Project-wide safety guards like blocking `rm -rf`, preventing secret exfiltration, protecting harness files, and checking `AGENTS.md` size must be active on every turn from session startup, which requires placing them in `.claude/settings.json` and `.claude/hooks/`.

---

## Templates Source of Truth

Because `npx skills add` only distributes directories inside `.agents/skills/`, the baseline templates are stored in this skill's `references/` folder and materialized into the project root when `workflow-initializer` runs:

* **Destructive Command & Secret-Read Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js`
* **Destructive Command & Secret-Read Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/block-rm-rf.template.ps1`
* **Protected Harness Files Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js`
* **Protected Harness Files Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/protect-harness-files.template.ps1`
* **AGENTS.md Size Guard Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/check-agents-size.template.js`
* **AGENTS.md Size Guard Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/check-agents-size.template.ps1`
* **Claude Code Config Template**: `.agents/skills/agent-safety-hooks/references/claude_hooks.template.json`
* **Gemini / Antigravity Config Template**: `.agents/skills/agent-safety-hooks/references/gemini_hooks.template.json`
* **Cursor Config Template**: `.agents/skills/agent-safety-hooks/references/cursor_hooks.template.json`

---

## Initial Materialization Protocol

When invoked during project initialization (e.g. delegated from `workflow-initializer`):

1. **Resolve Provider**: Check the selected AI Provider (`Gemini`, `Cursor`, or `Claude Code`). If omitted or ambiguous, prompt the user via `ask_user`.
2. **Materialize Hook Scripts (Into Official Hook Directory)**:
   - **Claude Code**: Copy `references/block-rm-rf.template.js` to `.claude/hooks/block-rm-rf.js`, `references/protect-harness-files.template.js` to `.claude/hooks/protect-harness-files.js`, and `references/check-agents-size.template.js` to `.claude/hooks/check-agents-size.js`.
   - **Gemini / Antigravity**: Copy `references/block-rm-rf.template.js` to `.agents/hooks/block-rm-rf.js`, `references/protect-harness-files.template.js` to `.agents/hooks/protect-harness-files.js`, and `references/check-agents-size.template.js` to `.agents/hooks/check-agents-size.js`.
   - **Cursor**: Copy `references/block-rm-rf.template.js` to `.cursor/hooks/block-rm-rf.js`, `references/protect-harness-files.template.js` to `.cursor/hooks/protect-harness-files.js`, and `references/check-agents-size.template.js` to `.cursor/hooks/check-agents-size.js`.
3. **Materialize Hook Configuration**:
   - **Claude Code (`.claude/settings.json`)**:
     Read `.claude/settings.json` if it already exists (for instance, created by `ai-context-exclusion` with `permissions.deny`). Safely merge the `hooks.PreToolUse` blocks (`Bash|PowerShell` and `Write|Edit|MultiEdit`) from `references/claude_hooks.template.json` without overwriting `permissions` or other existing keys. Do **not** restrict `block-rm-rf.js` with a narrow `if` command prefix filter.
   - **Gemini / Antigravity (`.agents/hooks.json`)**:
     Write `references/gemini_hooks.template.json` to `.agents/hooks.json` (merging if the file already exists).
   - **Cursor (`.cursor/hooks.json`)**:
     Write `references/cursor_hooks.template.json` to `.cursor/hooks.json` (merging if the file already exists, preserving `"failClosed": true` on all entries).

---

## Actionable Checklist for Safety Hooks
- [ ] Identify the target AI provider (`Gemini`, `Cursor`, or `Claude Code`).
- [ ] Materialize `block-rm-rf.js`, `protect-harness-files.js`, and `check-agents-size.js` into the provider's official hook folder (`.claude/hooks/`, `.agents/hooks/`, or `.cursor/hooks/`), never leaving active runtime paths pointing inside `.agents/skills/`.
- [ ] Materialize or safely merge the hook configuration file (`.claude/settings.json`, `.agents/hooks.json`, or `.cursor/hooks.json`) with both shell and file-edit matchers enabled.
- [ ] Verify fail-closed behavior (`failClosed: true` in Cursor, unfiltered shell interception in Claude Code) and confirm worktree hydration commands remain unaffected.
