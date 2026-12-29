---
name: agent-safety-hooks
description: Automated fail-closed safety, harness-protection, and context-size hooks (blocking destructive commands, $HOME credential/shell-profile access, and secret exfiltration via block-rm-rf.js; protecting harness/CI/governance files, host credentials/profiles, Android CLI boundaries, and outbound network/remote-publish commands inside subagent worktrees via protect-harness-files.js; enforcing AGENTS.md and PROGRESS.md budgets) tailored to your active AI provider (Gemini, Cursor, or Claude Code).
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

This skill manages provider-agnostic lifecycle hooks for Android projects following the **Single Responsibility Principle (SRP)**. It installs four focused fail-closed hooks into the canonical hook locations of the active AI provider:

1. **`block-rm-rf.js` (Destructive Command, Token Extraction, `$HOME` Credential & Secret-Read Guard)**: Fail-closed pre-execution shell guard that blocks `rm -rf`, `rmdir /s /q`, `rmdir /s/q`, `rd /s /q`, Windows PowerShell `Remove-Item -Recurse -Force` / `ri -r -fo`, `git reset --hard`, `git clean -f` (including `git -C <dir> ...` and quoted Windows binaries), autonomous `gh pr merge`, CLI token extraction (`gh auth token`, `gcloud auth print-*`, macOS Keychain `security find-*/dump-keychain`, `gpg --export-secret-*`), dangerous Git config persistence (`-c`/`git config` mutating `core.hooksPath`, `core.fsmonitor`, `core.sshCommand`, `credential.helper`), destructive pushes (`--force`, `--force-with-lease`, `--force-if-includes`, `-f`, `--mirror`, `+refspec`, and remote deletion of `main`/`master`/`develop`), developer-machine (`$HOME` / `%USERPROFILE%` / `%APPDATA%`) credentials & shell profiles with **zero copy exemption** (`~/.gradle/gradle.properties`, `~/.gradle/init.gradle*`, `~/.gradle/init.d/*` while preserving project-root `gradle.properties`, `~/.android/adbkey` & keystores, `~/.config/configstore/firebase-tools.json`, `~/.ssh/*`, `~/.aws/*`, `~/.config/gh/*`, `GitHub CLI/hosts.yml`, `~/.config/gcloud/*`, `%APPDATA%\gcloud\*`, `~/.git-credentials`, `~/.netrc`/`_netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.kube/config`, `~/.bashrc`/`~/.zshrc`/`~/.profile`/PowerShell `$PROFILE`), and project secret reads/exfiltration (default-deny on `local.properties`, `.env*`, `keystore.properties`, keystores, `service-account*.json`) — allowing only non-piped local worktree hydration (`cp`/`Copy-Item`, safe hydration loops), existence checks, `git check-ignore`, and `.env.{example,sample,template}`.
2. **`protect-harness-files.js` (Host Profile & Subagent Worktree Protection Guard)**: Fail-closed guard enforcing two scoped layers:
   - **Unconditional File-Edit Guard (root workspace & worktrees)**: Blocks AI file-edit tools (`Write`/`Edit`/`MultiEdit`, `StrReplace`/`Delete`, `write_file`/`edit_file`) from mutating sensitive developer-machine `$HOME` credentials or shell startup profiles (`~/.gradle/gradle.properties`, `~/.android/adbkey`, `~/.android/*.{jks,keystore,p12,pfx}`, `~/.config/configstore/firebase-tools.json`, `~/.ssh/*`, `~/.aws/*`, `~/.config/gh/*`, `~/.config/gcloud/*`, `~/.bashrc`, `~/.zshrc`, `~/.profile`, PowerShell profiles) while keeping project-root `gradle.properties` and root repository files editable.
   - **Subagent Worktree Guard (exclusively inside `.worktrees/{impl,val,doc,wt}-*`, resolving `cwd`, `workspacePaths`, and `workspace_roots`)**: Blocks file edits and shell mutations targeting `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, or `CONSTRAINTS.md` (including `../../` escapes), enforces deterministic Android CLI worktree boundaries (`signals`, `auth`, `skills`, `update`, mutating `sdk`, `emulator remove/delete`, standalone `profiler heapdump`, and `profiler`/`preview`/`screen capture` `--output` writes outside git-ignored `build/outputs/` or OS temp), and blocks raw outbound network/transfer tools (`curl`, `wget`, `iwr`/`irm`, `certutil`, `bitsadmin`, `nc`/`ncat`/`socat`, `scp`, `sftp`, `rsync`, `ftp`, `tftp`, `ssh`), remote publishing & external CLIs (`gh`, `git push`, `git config --global/--system`, `firebase deploy/delete/auth:export`, `gcloud`, `aws`, `az`, `op`, `security`, `cmdkey`, `npx`, mutating `npm`, `pnpm`, `yarn`, `pip`, `brew`, `winget`, `choco`), and full environment dumps (bare `env`, bare `printenv`, `Get-ChildItem Env:`) — without interfering with root repository maintenance, Root Orchestrator commands, Parallel Wave orchestrator worktrees (`.worktrees/<feature-id>`), `PROGRESS.md`, `feature_list.json`, `docs/features/**`, or Foundation helper scripts (`node .agents/skills/<skill>/scripts/<name>.mjs`).
3. **`check-agents-size.js` (`AGENTS.md` Context Size Guard)**: Fail-closed guard that deterministically blocks `git commit` (resolving `git -C <dir>` and payload `cwd`) if `AGENTS.md` exceeds the instruction budget hard cap of 120 lines or 6 KB (6,144 bytes) to prevent "lost in the middle" and context rot degradation.
4. **`check-progress-size.js` (`PROGRESS.md` Compact Live-Board Guard)**: Fail-closed guard that deterministically blocks `git commit` (resolving `git -C <dir>` and payload `cwd`) if `PROGRESS.md` exceeds the compact live-board hard cap of 80 lines or 4 KB (4,096 bytes), preventing append-only session diaries from inflating agent context.

> [!IMPORTANT]
> **Fail-Closed Malformed JSON Contract**: All four hooks resolve the active provider from the hook's materialized path (`/.claude/hooks/`, `/.cursor/hooks/`, `/.agents/hooks/`) and fail closed on malformed non-empty JSON stdin: writing a clear reason to `stderr`, emitting provider-native `deny` JSON on `stdout`, and exiting `2` on Claude Code / Cursor (`0` on Gemini / Antigravity).

## Supported Providers & Canonical Hook Locations

Following each provider's official specification (such as [Claude Code Hook Locations](https://code.claude.com/docs/en/hooks#hook-locations)), hooks are **never executed from inside `.agents/skills/`**. Instead, this skill materializes them into the provider's official project-level hook directories so they can be committed and shared with the team:

| AI Provider | Hook Configuration File | Hook Script Locations | Event / Matcher |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `.claude/settings.json` | `.claude/hooks/block-rm-rf.js`<br>`.claude/hooks/protect-harness-files.js`<br>`.claude/hooks/check-agents-size.js`<br>`.claude/hooks/check-progress-size.js` | `PreToolUse` (`Bash\|PowerShell`, `Write\|Edit\|MultiEdit`) |
| **Antigravity (Default)** | `.agents/hooks.json` | `.agents/hooks/block-rm-rf.js`<br>`.agents/hooks/protect-harness-files.js`<br>`.agents/hooks/check-agents-size.js`<br>`.agents/hooks/check-progress-size.js` | `PreToolUse` (`run_command`, `write_file\|edit_file\|write_to_file\|replace_file_content\|multi_replace_file_content`) |
| **Gemini CLI** | `.gemini/settings.json` | `.agents/hooks/block-rm-rf.js`<br>`.agents/hooks/protect-harness-files.js`<br>`.agents/hooks/check-agents-size.js`<br>`.agents/hooks/check-progress-size.js` | `BeforeTool` (`run_shell_command`, `write_file\|replace`) |
| **Cursor** | `.cursor/hooks.json` | `.cursor/hooks/block-rm-rf.js`<br>`.cursor/hooks/protect-harness-files.js`<br>`.cursor/hooks/check-agents-size.js`<br>`.cursor/hooks/check-progress-size.js` | `beforeShellExecution` (`failClosed: true`), `preToolUse` (`Write\|StrReplace\|Delete`, `failClosed: true`) |

> [!IMPORTANT]
> **Why `.claude/settings.json` + `.claude/hooks/` instead of Skill Frontmatter?**
> Per the Claude Code documentation, hooks defined in a skill's YAML frontmatter only activate *after* that specific skill is invoked during a session. Project-wide safety guards like blocking `rm -rf`, preventing secret exfiltration, protecting harness files, and checking `AGENTS.md` / `PROGRESS.md` size must be active on every turn from session startup, which requires placing them in `.claude/settings.json` and `.claude/hooks/`.

---

## Templates Source of Truth

Because `npx skills add` only distributes directories inside `.agents/skills/`, the baseline templates are stored in this skill's `references/` folder and materialized into the project root when `workflow-initializer` runs:

* **Destructive Command & Secret-Read Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js`
* **Destructive Command & Secret-Read Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/block-rm-rf.template.ps1`
* **Protected Harness Files Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js`
* **Protected Harness Files Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/protect-harness-files.template.ps1`
* **AGENTS.md Size Guard Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/check-agents-size.template.js`
* **AGENTS.md Size Guard Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/check-agents-size.template.ps1`
* **PROGRESS.md Size Guard Hook Template (Node.js)**: `.agents/skills/agent-safety-hooks/references/check-progress-size.template.js`
* **PROGRESS.md Size Guard Hook Template (PowerShell)**: `.agents/skills/agent-safety-hooks/references/check-progress-size.template.ps1`
* **Claude Code Config Template**: `.agents/skills/agent-safety-hooks/references/claude_hooks.template.json`
* **Antigravity Config Template**: `.agents/skills/agent-safety-hooks/references/gemini_hooks.template.json` *(For Gemini CLI, register the same 4 `.agents/hooks/*.js` scripts under `.gemini/settings.json` using `BeforeTool` with `run_shell_command` and `write_file|replace`.)*
* **Cursor Config Template**: `.agents/skills/agent-safety-hooks/references/cursor_hooks.template.json`

---

## Initial Materialization Protocol

When invoked during project initialization (e.g. delegated from `workflow-initializer`):

1. **Resolve Provider**: Check the selected AI Provider (`Gemini`, `Cursor`, or `Claude Code`). If omitted or ambiguous, prompt the user via `ask_user`.
2. **Materialize Hook Scripts (Into Official Hook Directory)**:
   - **Claude Code**: Copy `block-rm-rf.template.js`, `protect-harness-files.template.js`, `check-agents-size.template.js`, and `check-progress-size.template.js` into `.claude/hooks/` (stripping `.template`).
   - **Gemini / Antigravity**: Copy all four `.template.js` files into `.agents/hooks/` (stripping `.template`).
   - **Cursor**: Copy all four `.template.js` files into `.cursor/hooks/` (stripping `.template`).
3. **Materialize Hook Configuration**:
   - **Claude Code (`.claude/settings.json`)**:
     Read `.claude/settings.json` if it already exists (for instance, created by `ai-context-exclusion` with `permissions.deny`). Safely merge the `hooks.PreToolUse` blocks (`Bash|PowerShell` and `Write|Edit|MultiEdit`) from `references/claude_hooks.template.json` without overwriting `permissions` or other existing keys. Do **not** restrict shell hooks with narrow `if` command prefix filters.
   - **Gemini / Antigravity (`.agents/hooks.json`)**:
     Write `references/gemini_hooks.template.json` to `.agents/hooks.json` (merging if the file already exists).
   - **Cursor (`.cursor/hooks.json`)**:
     Write `references/cursor_hooks.template.json` to `.cursor/hooks.json` (merging if the file already exists, preserving `"failClosed": true` on all entries).

---

## Actionable Checklist for Safety Hooks
- [ ] Identify the target AI provider (`Gemini`, `Cursor`, or `Claude Code`).
- [ ] Materialize `block-rm-rf.js`, `protect-harness-files.js`, `check-agents-size.js`, and `check-progress-size.js` into the provider's official hook folder (`.claude/hooks/`, `.agents/hooks/`, or `.cursor/hooks/`), never leaving active runtime paths pointing inside `.agents/skills/`.
- [ ] Materialize or safely merge the hook configuration file (`.claude/settings.json`, `.agents/hooks.json`, or `.cursor/hooks.json`) with both shell and file-edit matchers enabled.
- [ ] Verify fail-closed behavior (`failClosed: true` in Cursor, unfiltered shell interception in Claude Code) and confirm worktree hydration commands remain unaffected.
- [ ] On existing projects with legacy long `PROGRESS.md` diaries, compact `PROGRESS.md` (< 80 lines / 4 KB) before enabling `check-progress-size.js`.
