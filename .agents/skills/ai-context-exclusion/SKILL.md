---
name: ai-context-exclusion
description: Provider-agnostic AI context exclusion governance across Gemini, Cursor, and Claude Code. Translates semantic exclusion rules between provider formats (.aiexclude, .cursorignore, .claude/settings.json).
metadata:
  author: Albert Martorell Garcia
  version: 1.3.0
  keywords:
  - context-exclusion
  - aiexclude
  - cursorignore
  - claude-settings
  - security
  - privacy
---
# AI Context Exclusion Governance

This skill manages provider-agnostic AI context exclusion policies for Android projects. It ensures that sensitive developer files, `.env` secrets, signing keystores, service accounts, build artifacts, and local configurations are recursively excluded from the AI agent's context regardless of which AI assistant or IDE tool is used — without hiding `.env.example`/`.env.sample`/`.env.template`, `google-services.json`, Kotlin source files, or `.worktrees/` subagent workspaces.

## Supported Providers & Formats

Different AI assistants use different exclusion formats and file paths:

| AI Provider | Configuration File | Format / Pattern Style |
| :--- | :--- | :--- |
| **Gemini / Android Studio (Default)** | `.aiexclude` (project root) | Gitignore-style patterns |
| **Cursor** | `.cursorignore` (project root) | Gitignore-style patterns |
| **Claude Code** | `.claude/settings.json` (project root) | JSON permission rules (`permissions.deny` array with `Read(...)` strings) |

> [!IMPORTANT]
> **Default Provider Rule**: If no AI provider is specified, or if an unrecognized provider name is entered, default to **Gemini (`.aiexclude`)** or prompt the user using `ask_user`.

---

## Templates Source of Truth

Since `docs/` is not installed in consuming projects, all baseline exclusion templates are stored directly in the `references/` directory associated with this skill. Use the `read_file` tool to access them.

* **Gemini Template**: `.agents/skills/ai-context-exclusion/references/aiexclude.template`
* **Cursor Template**: `.agents/skills/ai-context-exclusion/references/cursorignore.template`
* **Claude Code Template**: `.agents/skills/ai-context-exclusion/references/claude_settings.template.json`

---

## Initial Creation Protocol

When invoked during project kickoff (e.g. delegated from `workflow-initializer`):

1. **Resolve Provider**: Check the provided AI Provider argument.
   - If no AI provider argument is specified or if it is ambiguous, the agent **MUST** use the `ask_user` tool to prompt the user to select their provider:
     * `Gemini / Android Studio (.aiexclude)`
     * `Cursor (.cursorignore)`
     * `Claude Code (.claude/settings.json)`
   - If `Gemini` is chosen/specified → Read the `.aiexclude` template.
   - If `Cursor` is chosen/specified → Read the `.cursorignore` template.
   - If `Claude Code` is chosen/specified → Read the `.claude/settings.json` template.
2. **Materialize File**: Write the content of the selected template to the project root as `.aiexclude`, `.cursorignore`, or `.claude/settings.json`.
3. **Single File Constraint**: Create **only** the selected provider's exclusion configuration file. Do not generate all provider files by default.

---

## Format Translation Rules

When converting or synchronizing exclusion rules between providers, translate the **semantic rules**, not simple string copies.

### Non-Negotiable Safety & Non-Interference Constraints
* **NEVER exclude `.worktrees/**`** in `.aiexclude`, `.cursorignore`, or `.claude/settings.json`. Subagents (`workflow-implementer`, `workflow-validator`) execute inside `.worktrees/*` and require full AI tool readability there; `.worktrees/` belongs strictly in `.gitignore`.
* **Preserve safe templates & project Gradle config**: `.env.example`, `.env.sample`, `.env.template`, and project-root `gradle.properties` MUST remain readable across all providers (only developer-home `~/.gradle/gradle.properties` is protected).
* **Keep opt-in patterns commented out by default**: Do NOT activate `**/google-services.json` or broad filename globs (`**/*token*`, `**/*password*`, `**/*api-key*`) in the baseline, as they can break Firebase Gradle inspection or hide Kotlin source files like `TokenRepository.kt`.
* **Provider Scope Difference (`$HOME` & `Edit`/`Bash` Deny Rules)**: `.aiexclude` and `.cursorignore` are workspace-relative gitignore files, so they cannot reference `~/.ssh/**` or `~/.gradle/gradle.properties` outside the repository. On **Claude Code**, `.claude/settings.json` adds verified native `Read(~/.ssh/**)`, `Read(~/.gradle/gradle.properties)`, `Read(~/.aws/**)`, `Read(~/.config/gh/**)`, shell-profile `Read`/`Edit` rules (note: Claude Code's `Edit(path)` governs file-write tools; never emit invalid `Write(path)`), and redundant `Bash(...)` denies as defense in depth. Across **all three providers** (including Antigravity and Cursor), `agent-safety-hooks` (`block-rm-rf.js` + `protect-harness-files.js`) guards **shell commands and file-edit tools** against `$HOME` / `%USERPROFILE%` credential and shell-profile access — it does **not** intercept native file-read tools (only Claude Code's `Read(~/...)` deny rules govern native file reads outside the workspace).

### 1. Gitignore Style (`.aiexclude` ↔ `.cursorignore`)
Since both `.aiexclude` and `.cursorignore` use standard Gitignore-style matching, rules can be synchronized directly line-by-line while preserving comment blocks and negation rules (`!.env.example`, `!.env.sample`, `!.env.template`).

### 2. Gitignore Style → Claude Code (`.claude/settings.json`)
Convert Gitignore entries into recursive `Read(...)` strings inside the `permissions.deny` array:

* `local.properties` → `"Read(**/local.properties)"`
* `.env`, `.env.*` + `!.env.{example,sample,template}` → expand to explicit environment entries (`"Read(**/.env)"`, `"Read(**/.env.local)"`, `"Read(**/.env.dev)"`, `"Read(**/.env.development)"`, `"Read(**/.env.staging)"`, `"Read(**/.env.prod)"`, `"Read(**/.env.production)"`, `"Read(**/.env.test)"`, `"Read(**/.env.*.local)"`). **NEVER** emit `"Read(**/.env.*)"`, because Claude Code `permissions.deny` does not support `!` negation rules and would block `.env.example`.
* `keystore.properties` → `"Read(**/keystore.properties)"`
* `**/*.jks`, `**/*.keystore`, `**/*.p12`, `**/*.pfx` → `"Read(**/*.jks)"`, `"Read(**/*.keystore)"`, `"Read(**/*.p12)"`, `"Read(**/*.pfx)"`
* `**/service-account*.json` → `"Read(**/service-account*.json)"`
* `/build/` or `build/` → `"Read(./build/**)"`
* `/.cxx/` → `"Read(./.cxx/**)"`
* `**/*.perfetto-trace`, `**/*.hprof` → `"Read(**/*.perfetto-trace)"`, `"Read(**/*.hprof)"`
* `*.iml` → `"Read(./*.iml)"`

**Safe Merging Rule for `.claude/settings.json`**:
When writing to `.claude/settings.json`:
1. Read existing `.claude/settings.json` if it exists.
2. Preserve all existing keys (e.g. `$schema`, `permissions.allow`, `hooks`, etc.).
3. Under `permissions.deny`, merge all new `Read(...)`, `Edit(...)`, and `Bash(...)` entries from `claude_settings.template.json` without removing existing ones.
4. Format the JSON cleanly with 2-space indentation.

### 3. Claude Code (`.claude/settings.json`) → Gitignore Style (`.aiexclude` / `.cursorignore`)
Extract workspace-relative `Read(...)` strings from `permissions.deny` and map back to Gitignore patterns (omit Claude-specific `Read(~/...)`, `Edit(...)`, and `Bash(...)` rules because gitignore-style files are workspace-scoped; converting `.claude/settings.json` to `.aiexclude`/`.cursorignore` does **not** translate `Read(~/...)` denials — on Antigravity and Cursor, `agent-safety-hooks` guards shell commands and file-edit tools, not native file-read tools outside the workspace):

* `"Read(**/local.properties)"` → `local.properties`
* Explicit `Read(**/.env)` + `Read(**/.env.local)` / `development` / `staging` / `production` / `*.local` → `.env`, `.env.*`, `!.env.example`, `!.env.sample`, `!.env.template`
* `"Read(**/keystore.properties)"` → `keystore.properties`
* `"Read(**/*.jks)"`, `"Read(**/*.keystore)"`, `"Read(**/*.p12)"`, `"Read(**/*.pfx)"` → `**/*.jks`, `**/*.keystore`, `**/*.p12`, `**/*.pfx`
* `"Read(**/service-account*.json)"` → `**/service-account*.json`
* `"Read(./build/**)"` or `"Read(./build/*)"` → `/build/`
* `"Read(**/*.perfetto-trace)"`, `"Read(**/*.hprof)"` → `**/*.perfetto-trace`, `**/*.hprof`
* `"Read(./*.iml)"` → `*.iml`

---

## Provider Switching Protocol

When a developer switches AI providers (e.g., Gemini → Cursor → Claude Code → Gemini):

1. **Identify Source Format**: Locate the existing active exclusion file (`.aiexclude`, `.cursorignore`, or `.claude/settings.json`).
2. **Extract Rules**: Parse all active non-commented exclusion rules.
3. **Target Format Generation**:
   - Create only the target provider's configuration file.
   - Apply semantic conversion according to the Format Translation Rules.
   - Do not delete old configuration files unless requested by the user, but ensure the new provider file is fully active.
4. **Verify Baseline Integrity**: Confirm that all core baseline entries (`local.properties`, `.env` / `.env.*` with `.env.{example,sample,template}` preserved, `keystore.properties`, `**/*.{jks,keystore,p12,pfx}`, `**/service-account*.json`, `/build/`, `.gradle/`, `.idea/`, `.DS_Store`) remain protected in the target format, and `.worktrees/` is NOT excluded.

---

## Actionable Checklist for Context Exclusion
- [ ] If no AI provider is specified or ambiguous, prompt the user interactively using the `ask_user` tool (`Gemini`, `Cursor`, or `Claude Code`).
- [ ] Ensure only the selected provider's configuration file is created or updated.
- [ ] Verify recursive baseline secret rules (`local.properties`, `.env`, `keystore.properties`, keystores, `service-account*.json`) are active while `.env.{example,sample,template}` remain readable.
- [ ] Confirm `.worktrees/` is NEVER excluded in AI context files (belongs in `.gitignore` only) and `google-services.json` / broad globs remain opt-in.
- [ ] When switching providers, perform semantic translation between formats and safely merge `.claude/settings.json` without overwriting existing `hooks` or `permissions`.
