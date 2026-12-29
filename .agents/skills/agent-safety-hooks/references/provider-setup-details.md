# Detailed Hook Scopes & Provider Materialization Guide

Detailed rule enumerations and provider setup steps for [agent-safety-hooks](../SKILL.md).

## 1. `block-rm-rf.js` Covered Patterns

- **Destructive deletes & git resets:** `rm -rf`, `rmdir /s /q`, `rmdir /s/q`, `rd /s /q`, PowerShell `Remove-Item -Recurse -Force` / `ri -r -fo`, `git reset --hard`, `git clean -f` (including `git -C <dir> ...` and quoted Windows binaries), autonomous `gh pr merge`.
- **Token extraction & credential dumps:** `gh auth token`, `gcloud auth print-*`, macOS Keychain `security find-*/dump-keychain`, `gpg --export-secret-*`.
- **Dangerous Git config persistence:** `-c` or `git config` mutating `core.hooksPath`, `core.fsmonitor`, `core.sshCommand`, `credential.helper`.
- **Destructive pushes:** `--force`, `--force-with-lease`, `--force-if-includes`, `-f`, `--mirror`, `+refspec`, and remote deletion of `main`/`master`/`develop`.
- **Developer-machine (`$HOME` / `%USERPROFILE%` / `%APPDATA%`) credentials & shell profiles (zero copy exemption):**
  - `~/.gradle/gradle.properties`, `~/.gradle/init.gradle*`, `~/.gradle/init.d/*` (project-root `gradle.properties` stays allowed)
  - `~/.android/adbkey` and keystores
  - `~/.config/configstore/firebase-tools.json`
  - `~/.ssh/*`, `~/.aws/*`, `~/.config/gh/*`, `GitHub CLI/hosts.yml`, `~/.config/gcloud/*`, `%APPDATA%\gcloud\*`
  - `~/.git-credentials`, `~/.netrc`/`_netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.kube/config`
  - `~/.bashrc`, `~/.zshrc`, `~/.profile`, PowerShell `$PROFILE`
- **Project secret reads / exfiltration (default-deny):** `local.properties`, `.env*`, `keystore.properties`, keystores, `service-account*.json`. Allowed exceptions: non-piped local worktree hydration (`cp`/`Copy-Item`, safe hydration loops), existence checks, `git check-ignore`, and `.env.{example,sample,template}`.

## 2. `protect-harness-files.js` Covered Patterns

### Layer A — Unconditional File-Edit Guard (root workspace & worktrees)

Blocks AI file-edit tools (`Write`/`Edit`/`MultiEdit`, `StrReplace`/`Delete`, `write_file`/`edit_file`) from mutating sensitive `$HOME` credentials or shell startup profiles (`~/.gradle/gradle.properties`, `~/.android/adbkey`, `~/.android/*.{jks,keystore,p12,pfx}`, `~/.config/configstore/firebase-tools.json`, `~/.ssh/*`, `~/.aws/*`, `~/.config/gh/*`, `~/.config/gcloud/*`, `~/.bashrc`, `~/.zshrc`, `~/.profile`, PowerShell profiles). Project-root `gradle.properties` and root repository files remain editable.

### Layer B — Subagent Worktree Guard (`.worktrees/{impl,val,doc,wt}-*` only)

Resolves `cwd`, `workspacePaths`, and `workspace_roots`. Does **not** interfere with root repository maintenance, Root Orchestrator commands, Parallel Wave orchestrator worktrees (`.worktrees/<feature-id>`), `PROGRESS.md`, `feature_list.json`, `docs/features/**`, or Foundation helper scripts (`node .agents/skills/<skill>/scripts/<name>.mjs`).

- **Protected harness paths (including `../../` escapes):** `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, `CONSTRAINTS.md`.
- **Blocked Android CLI operations:** `signals`, `auth`, `skills`, `update`, mutating `sdk`, `emulator remove/delete`, standalone `profiler heapdump`, and `profiler`/`preview`/`screen capture` `--output` writes outside git-ignored `build/outputs/` or OS temp.
- **Blocked outbound network/transfer tools:** `curl`, `wget`, `iwr`/`irm`, `certutil`, `bitsadmin`, `nc`/`ncat`/`socat`, `scp`, `sftp`, `rsync`, `ftp`, `tftp`, `ssh`.
- **Blocked remote publishing & external CLIs:** `gh`, `git push`, `git config --global/--system`, `firebase deploy/delete/auth:export`, `gcloud`, `aws`, `az`, `op`, `security`, `cmdkey`, `npx`, mutating `npm`, `pnpm`, `yarn`, `pip`, `brew`, `winget`, `choco`.
- **Blocked full env dumps:** bare `env`, bare `printenv`, `Get-ChildItem Env:`.

## 3. Initial Materialization Protocol

1. **Resolve Provider:** Identify `Gemini`, `Cursor`, or `Claude Code`. If omitted or ambiguous, prompt the user via `ask_user`.
2. **Materialize Hook Scripts (into the provider's official hook folder, stripping `.template`):**
   - **Claude Code:** Copy all four `.template.js` scripts into `.claude/hooks/`.
   - **Gemini / Antigravity:** Copy all four `.template.js` scripts into `.agents/hooks/`.
   - **Cursor:** Copy all four `.template.js` scripts into `.cursor/hooks/`.
3. **Materialize or Safely Merge Hook Config:**
   - **Claude Code (`.claude/settings.json`):** Read existing file first (e.g., `permissions.deny` from `ai-context-exclusion`). Merge `hooks.PreToolUse` (`Bash|PowerShell` and `Write|Edit|MultiEdit`) from [claude_hooks.template.json](claude_hooks.template.json) without overwriting existing keys. Do **not** restrict shell hooks with narrow `if` command prefix filters.
   - **Antigravity (`.agents/hooks.json`):** Write/merge [gemini_hooks.template.json](gemini_hooks.template.json).
   - **Gemini CLI (`.gemini/settings.json`):** Register the same 4 `.agents/hooks/*.js` scripts under `BeforeTool` (`run_shell_command`, `write_file|replace`).
   - **Cursor (`.cursor/hooks.json`):** Write/merge [cursor_hooks.template.json](cursor_hooks.template.json), preserving `"failClosed": true` on all entries.
