---
name: agent-safety-hooks
description: Automated fail-closed safety, harness-protection, and context-size hooks for Gemini/Antigravity, Cursor, and Claude Code. Use when initializing, updating, or auditing PreToolUse/beforeShellExecution hooks guarding destructive commands, $HOME credentials, project secrets, subagent worktree boundaries, AGENTS.md size (120 lines / 6 KB), and PROGRESS.md size (80 lines / 4 KB).
metadata:
  author: Albert Martorell Garcia
  version: 2.1.0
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

Manages four focused, fail-closed lifecycle hooks materialized into the active AI provider's official project hook directory:

1. **`block-rm-rf.js`:** Pre-execution shell guard blocking destructive deletes/resets (`rm -rf`, `rmdir /s /q`, `Remove-Item -Recurse -Force`, `git reset --hard`, `git clean -f`, autonomous `gh pr merge`), CLI token extraction, dangerous Git config persistence, destructive pushes (`--force`, `--mirror`, `+refspec`, deleting `main`/`master`/`develop`), `$HOME` credentials & shell profiles (**zero copy exemption**; project-root `gradle.properties` allowed), and project secret reads/exfiltration (default-deny on `local.properties`, `.env*`, keystores, `service-account*.json`; allows non-piped hydration, existence checks, `git check-ignore`, and `.env.{example,sample,template}`).
2. **`protect-harness-files.js`:** Two scoped layers:
   - **Unconditional File-Edit Guard (root & worktrees):** Blocks AI file-edit tools from mutating `$HOME` credentials or shell startup profiles (project-root files stay editable).
   - **Subagent Worktree Guard (`.worktrees/{impl,val,doc,wt}-*` only):** Blocks mutations to `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, and `CONSTRAINTS.md` (including `../../` escapes); enforces Android CLI boundaries; blocks outbound network/transfer tools, remote publishing/external CLIs, and bare env dumps. Root maintenance, Parallel Wave worktrees, `PROGRESS.md`, `feature_list.json`, `docs/features/**`, and Foundation helper scripts stay unblocked.
3. **`check-agents-size.js`:** Blocks `git commit` (resolving `git -C <dir>` and `cwd`) if `AGENTS.md` exceeds **120 lines or 6 KB (6,144 bytes)**.
4. **`check-progress-size.js`:** Blocks `git commit` (resolving `git -C <dir>` and `cwd`) if `PROGRESS.md` exceeds **80 lines or 4 KB (4,096 bytes)**.

> [!IMPORTANT]
> **Fail-Closed Malformed JSON Contract:** All four hooks detect the provider from their materialized path (`/.claude/hooks/`, `/.cursor/hooks/`, `/.agents/hooks/`) and fail closed on malformed non-empty JSON stdin: write reason to `stderr`, emit provider-native `deny` JSON on `stdout`, and exit `2` on Claude Code / Cursor (`0` on Gemini / Antigravity).

## Supported Providers & Canonical Hook Locations

Hooks are **never executed from inside `.agents/skills/`**; materialize them into the project's canonical hook directory so they activate from session startup (frontmatter hooks in Claude Code only activate after a skill is invoked):

| Provider | Config File | Script Locations | Event / Matcher |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `.claude/settings.json` | `.claude/hooks/{block-rm-rf,protect-harness-files,check-agents-size,check-progress-size}.js` | `PreToolUse` (`Bash\|PowerShell`, `Write\|Edit\|MultiEdit`) |
| **Antigravity (Default)** | `.agents/hooks.json` | `.agents/hooks/{block-rm-rf,protect-harness-files,check-agents-size,check-progress-size}.js` | `PreToolUse` (`run_command`, `write_file\|edit_file\|write_to_file\|replace_file_content\|multi_replace_file_content`) |
| **Gemini CLI** | `.gemini/settings.json` | `.agents/hooks/{block-rm-rf,protect-harness-files,check-agents-size,check-progress-size}.js` | `BeforeTool` (`run_shell_command`, `write_file\|replace`) |
| **Cursor** | `.cursor/hooks.json` | `.cursor/hooks/{block-rm-rf,protect-harness-files,check-agents-size,check-progress-size}.js` | `beforeShellExecution` & `preToolUse` (`Write\|StrReplace\|Delete`, `failClosed: true`) |

## Templates Source of Truth

Stored in `references/` because `npx skills add` distributes only `.agents/skills/`:

- `block-rm-rf`: [block-rm-rf.template.js](references/block-rm-rf.template.js) · [block-rm-rf.template.ps1](references/block-rm-rf.template.ps1)
- `protect-harness-files`: [protect-harness-files.template.js](references/protect-harness-files.template.js) · [protect-harness-files.template.ps1](references/protect-harness-files.template.ps1)
- `check-agents-size`: [check-agents-size.template.js](references/check-agents-size.template.js) · [check-agents-size.template.ps1](references/check-agents-size.template.ps1)
- `check-progress-size`: [check-progress-size.template.js](references/check-progress-size.template.js) · [check-progress-size.template.ps1](references/check-progress-size.template.ps1)
- Config templates: [claude_hooks.template.json](references/claude_hooks.template.json) · [gemini_hooks.template.json](references/gemini_hooks.template.json) · [cursor_hooks.template.json](references/cursor_hooks.template.json)

## Actionable Checklist

- [ ] Identify target provider (`Gemini`, `Cursor`, or `Claude Code`); ask via `ask_user` if ambiguous.
- [ ] Copy all four `.template.js` scripts (stripping `.template`) into `.claude/hooks/`, `.agents/hooks/`, or `.cursor/hooks/` — never run from `.agents/skills/`.
- [ ] Materialize or safely merge `.claude/settings.json` (preserving `permissions.deny`; no narrow `if` prefix filters), `.agents/hooks.json` (or `.gemini/settings.json`), or `.cursor/hooks.json` (preserving `"failClosed": true`).
- [ ] Verify fail-closed behavior and confirm local worktree hydration commands remain allowed.
- [ ] Compact legacy `PROGRESS.md` diaries below 80 lines / 4 KB before enabling `check-progress-size.js`.

## References

- **For complete blocked-path lists, Android CLI subcommand boundaries, and step-by-step provider materialization instructions:** read [references/provider-setup-details.md](references/provider-setup-details.md).
