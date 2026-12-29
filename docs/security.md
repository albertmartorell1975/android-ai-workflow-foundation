# Security Overview & Threat Model

The **Android AI Workflow Foundation** uses a **deterministic-first, defense-in-depth** approach split across two areas:

1. **Agentic Harness Security:** Protects your machine, local secrets, repo config files, and GitHub PR workflow—no matter how simple or complex your app is.
2. **Android App Security:** Enforces safe Android patterns for components, storage, API keys, networking, and release builds.

> **Single Source of Truth:** This page is the high-level security map. The actual hook scripts, exclusion templates, and audit checklists live in the linked skills under `.agents/skills/`.

```mermaid
flowchart LR
    subgraph H["1. Agentic Harness Security (Workflow)"]
        direction TB
        E["Hide Secrets from AI Context"]
        K["Block Unsafe Shell & Harness Edits"]
        W["Isolated Worktrees & Pre-Merge File Check"]
        CI["Least-Privilege CI & Gitleaks Secret Scan"]
        R["Filter PR Comments by Trusted Author"]
        E --> K --> W --> CI --> R
    end

    subgraph A["2. Android App Security (Codebase)"]
        direction TB
        I["Intent, Storage & BuildConfig Guardrails"]
        V["Gradle Lint & Validator Security Check"]
        C["Optional Plugins (R8, Credential Manager, Play Policy)"]
        I --> V --> C
    end

    H ~~~ A
```

---

## 1. Agentic Harness Security (Protecting the Workflow)

### Core Protections (Cross-Platform)

These checks run in every project on **macOS, Linux, and Windows** with zero external npm dependencies:

| Risk | How the Foundation Handles It | Source of Truth |
| :--- | :--- | :--- |
| **Destructive shell commands, token extraction, `git config` & auto-merges** | `block-rm-rf.js` (plus a Windows `.ps1` version) blocks `rm -rf`, `rmdir /s /q`, `rd /s /q`, Windows PowerShell `Remove-Item -Recurse -Force` / `ri -r -fo`, `git reset --hard`, `git clean -f` (including `git -C <dir> ...`), destructive pushes (`--force`, `--force-with-lease`, `--force-if-includes`, `-f`, `--mirror`, `+refspec` force updates, and remote deletion of `main`/`master`/`develop`), autonomous `gh pr merge`, CLI token extraction (`gh auth token`, `gcloud auth print-*`, macOS Keychain `security find-*/dump-keychain`, `gpg --export-secret-*`), and dangerous Git persistence overrides (`-c`/`git config` mutating `core.hooksPath`, `core.fsmonitor`, `core.sshCommand`, `credential.helper`). If stdin JSON is broken or an array, it fails closed. | [agent-safety-hooks](../.agents/skills/agent-safety-hooks/SKILL.md) |
| **Secret files entering AI context** | Recursively hides `local.properties`, `.env*`, `keystore.properties`, `**/*.{jks,keystore,p12,pfx}`, `**/service-account*.json`, and binary profiler artifacts (`**/*.perfetto-trace`, `**/*.hprof`) from AI file readers, while keeping `.env.{example,sample,template}`, project-root `gradle.properties`, `.worktrees/` code, and opt-in `google-services.json` readable. On Claude Code, `.claude/settings.json` also adds native `Read` denies (`~/.gradle/gradle.properties`, `~/.gradle/init.gradle*`, `~/.gradle/init.d/**`, `~/.ssh/**`, `~/.aws/**`, `~/.config/{gh,gcloud}/**`, `~/.config/configstore/firebase-tools.json`, `~/.android/adbkey`, `~/.android/*.{keystore,jks,p12,pfx}`, `~/.git-credentials`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.kube/config`, and shell profiles `~/.{bashrc,bash_profile,zshrc,zprofile,zshenv,profile}`), `Edit` denies (the same `~/.gradle/...`, `~/.ssh/**`, `~/.aws/**`, `~/.config/...`, `~/.android/**`, and shell profile paths), plus redundant `Bash` denies. | [ai-context-exclusion](../.agents/skills/ai-context-exclusion/SKILL.md) |
| **Developer-machine (`$HOME`) credentials & shell profiles** | Both `block-rm-rf.js`/`.ps1` (shell commands, with **zero copy/hydration exemption**) and `protect-harness-files.js`/`.ps1` (file-edit tools unconditionally across root workspace and worktrees) block accessing, copying, deleting, or editing Android developer credentials (`~/.gradle/gradle.properties`, `~/.gradle/init.gradle*`, `~/.gradle/init.d/*` while preserving project-root `gradle.properties`, `~/.android/adbkey`, `~/.android/*.{jks,keystore,p12,pfx}`, `~/.config/configstore/firebase-tools.json`) and host credentials/profiles (`~/.ssh/*`, standalone SSH private keys, `~/.aws/*`, `~/.config/gh/*`, `GitHub CLI/hosts.yml`, `~/.config/gcloud/*`, `%APPDATA%\gcloud\*`, `~/.git-credentials`, `~/.netrc`/`_netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.kube/config`, `~/.bashrc`, `~/.zshrc`, `~/.bash_profile`, `~/.zprofile`, `~/.zshenv`, `~/.profile`, PowerShell `$PROFILE`). | [block-rm-rf.template.js](../.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js) · [protect-harness-files.template.js](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js) |
| **Reading or leaking project secrets via shell** | `block-rm-rf.js` blocks shell commands that read, search, encode, or upload project secret files (`cat`, `Get-Content`, `grep`, `awk`, `curl`, `gh`, `node`, `python`, `source`, etc.), while still allowing non-piped local worktree copies (`cp`/`Copy-Item`), existence checks (`Test-Path`), and `git check-ignore`. | [block-rm-rf.template.js](../.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js) |
| **Subagents editing hooks/CI, exfiltrating, or mutating host state** | Inside `.worktrees/{impl,val,doc,wt}-*` (detecting `cwd`, `workspacePaths`, and `workspace_roots`), `protect-harness-files.js`/`.ps1` blocks file edits and shell writes (including `../../` escapes and `git checkout --`) to `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, and `CONSTRAINTS.md`, and blocks raw outbound network/transfer tools (`curl`, `wget`, `iwr`/`irm`, `certutil`, `bitsadmin`, `nc`/`ncat`/`socat`, `scp`, `sftp`, `rsync`, `ftp`, `tftp`, `ssh`), remote publishing & cloud/secret/installer CLIs (`gh`, `git push`, `git config --global/--system`, `firebase deploy/delete/auth:export`, `gcloud`, `aws`, `az`, `op`, `security`, `cmdkey`, `npx`, mutating `npm`, `pnpm`, `yarn`, `pip`, `brew`, `winget`, `choco`), and full environment dumps (bare `env`, bare `printenv`, `Get-ChildItem Env:` while allowing specific vars like `ANDROID_HOME`). Root workspace edits, Root Orchestrator cleanup/publish commands, Parallel Wave worktrees (`.worktrees/<feature-id>`), `PROGRESS.md`, `feature_list.json`, `static-audit.mjs`, and `run-probe.mjs` still work normally. | [protect-harness-files.template.js](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js) |
| **Android CLI boundaries & indirect Gradle/test secret leaks** | Inside `.worktrees/{impl,val,doc,wt}-*`, `protect-harness-files.js`/`.ps1` deterministically blocks `android signals`, `android auth`, `android skills`, `android update`, mutating `android sdk` (`install`/`update`/`remove`), `android emulator remove/delete`, standalone `android profiler heapdump`, and `profiler`/`preview`/`screen capture` outputs outside git-ignored `build/outputs/` or OS temp. During validation (not inside `git commit` hooks), `static-audit.mjs` deterministically flags `*.perfetto-trace`/`*.hprof` diffs (`PROFILER_ARTIFACT_COMMIT`), Gradle/test stdout secret printing (`GRADLE_SECRET_LEAK_PRINT`, `TEST_SECRET_LEAK_PRINT`), test reads of secret files (`TEST_SECRET_FILE_READ`), and recognized JVM network-call patterns in Gradle scripts (`GRADLE_BUILD_NETWORK_CALL`). | [android-cli](../.agents/skills/android-cli/SKILL.md) · [protect-harness-files.template.js](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js) · [static-audit.mjs](../.agents/skills/workflow-validator/scripts/static-audit.mjs) |
| **`AGENTS.md` or `PROGRESS.md` growing too large** | `check-agents-size.js` blocks `git commit` if `AGENTS.md` exceeds 120 lines / 6 KB, and `check-progress-size.js` blocks `git commit` if `PROGRESS.md` exceeds 80 lines / 4 KB (both resolving `git -C` & payload `cwd` and failing closed on malformed JSON). | [check-agents-size.template.js](../.agents/skills/agent-safety-hooks/references/check-agents-size.template.js) · [check-progress-size.template.js](../.agents/skills/agent-safety-hooks/references/check-progress-size.template.js) |
| **Prompt injection in GitHub PR comments** | During `review-fix`, `fetch-pr-review.mjs --quarantine-suspicious` runs `execFileSync("gh", ...)` (no shell interpolation), only accepts comments from `OWNER`, `MEMBER`, and `COLLABORATOR` non-Bot accounts unless opted in via `--allow-authors`, drops untrusted comment text behind `SKIPPED_UNTRUSTED` notices, wraps trusted comments in `<untrusted_pr_comment>` tags, and deterministically suppresses bodies matching prompt-override, protected-path-tampering, secret-exfiltration, hidden-HTML, or autonomous-merge patterns before they reach LLM context. The Orchestrator then triages comments read-only (`ACCEPT` / `TRADE-OFF` / `REJECT`), writes only synthesized action items + metadata-only rejections to `pr-review.md`, and enforces a fail-closed deterministic `fetch-pr-review.mjs --audit-brief` check (`BRIEF_AUDIT=PASS`) before spawning `workflow-implementer`. | [pr-review-loop.md](../.agents/skills/workflow-orchestrator/references/pr-review-loop.md) · [fetch-pr-review.mjs](../.agents/skills/workflow-orchestrator/scripts/fetch-pr-review.mjs) |
| **Harness edits slipping into a merge** | Before merging a subagent branch back into `feature/<id>`, the orchestrator runs `git diff --name-only` and stops immediately if any protected harness, hook, or CI file changed. | [worktree-lifecycle.md](../.agents/skills/workflow-orchestrator/references/worktree-lifecycle.md) |
| **Leaked secrets or over-privileged CI** | `.github/workflows/gate.yml` sets `permissions: contents: read` and runs a parallel `secrets-scan` job using the pinned open-source **Gitleaks CLI (`v8.24.2`)** with `fetch-depth: 0` (only in `secrets-scan`) and `--redact` on the PR commit range. | [artifact-templates.md](../.agents/skills/harness-starter/references/artifact-templates.md) |
| **Unreviewed merges into `develop` or `main`** | Agents always work in isolated `git worktree` branches; a human always reviews and merges Pull Requests on GitHub. | [git-governance](../.agents/skills/git-governance/SKILL.md) |

### Provider Support (Claude Code, Cursor, Antigravity)

All three providers support **macOS (`zsh`/`bash`), Linux, and Windows** (Node.js hooks by default; optional `.ps1` scripts on Windows). Each provider uses only its real, supported config fields:

| Feature | Claude Code | Cursor | Gemini / Antigravity |
| :--- | :--- | :--- | :--- |
| **Pre-Execution Safety Hooks** | `.claude/settings.json` + `.claude/hooks/*.js` (no narrow shell `if` bypass) | `.cursor/hooks.json` (`failClosed: true`, `beforeShellExecution` + `preToolUse`) + `.cursor/hooks/*.js` | `.agents/hooks.json` (`PreToolUse` on `run_command` + write/edit tools) + `.agents/hooks/*.js` |
| **Broken JSON Handling** (all 4 hooks) | Fail-closed (`exit 2` + `stderr` + deny JSON) | Fail-closed (`exit 2` + `stderr` + deny JSON) | Fail-closed (`exit 0` + `stderr` + `{"decision":"deny"}`) |
| **AI Context Exclusion & Native Denies** | `.claude/settings.json` (`permissions.deny`: recursive `Read(**/<secret>)`, `Read`/`Edit` on `$HOME` credentials & shell profiles, plus redundant `Bash(...)` denies) | `.cursorignore` (workspace gitignore syntax + `!.env.{example,sample,template}`; hooks guard `$HOME` shell & file-edit tools, not native file-read tools) | `.aiexclude` (workspace gitignore syntax + `!.env.{example,sample,template}`; hooks guard `$HOME` shell & file-edit tools, not native file-read tools) |
| **Subagent Tool Limits** | Native `disallowedTools` on `workflow-validator` (`Write`, `Edit`, `WebFetch`, `WebSearch`). *Main agent, Orchestrator, Planner, and Implementer keep full web access.* | Native `readonly: true` on `workflow-validator` (`.cursor/agents/*.md` does not support `disallowedTools`). | Prompt-enforced read-only role on `workflow-validator` + worktree hooks + Orchestrator pre/post `git status` & `HEAD SHA` check. |
| **OS Terminal Sandbox** | Native Bash Sandbox (`/sandbox`: Seatbelt on macOS, bubblewrap on Linux; Windows requires WSL2/external isolation). Opt-in; requires Android allowlists below. | Provider sandbox/allowlist mode + `failClosed: true` hooks. | Built-in terminal sandbox (macOS, Linux, Windows; explicit user approval required for network/ADB access outside sandbox). |

### Team Policy in Git vs. Local Machine Config (`config.json`)

* **Mandatory team guardrails live in Git:** Commit `.agents/hooks.json` + `.agents/hooks/*.js` + `.aiexclude` (Antigravity), `.claude/settings.json` + `.claude/hooks/*.js` (Claude Code), or `.cursor/hooks.json` + `.cursor/hooks/*.js` + `.cursorignore` (Cursor) directly in the repository so every teammate inherits the exact same baseline on `git clone` without manually syncing personal files.
* **Local `config.json` / `settings.json` is personal convenience only:** In Antigravity, `~/.gemini/config/config.json` (and `~/.gemini/antigravity-cli/settings.json` / *Settings > Permissions*) is machine-local and does not travel with Git. Use it only for personal `allow` shortcuts and local sandbox tuning—never as the team's security boundary. Explicit `"decision": "deny"` responses from workspace `.agents/hooks.json` override permissive local `allow` rules; because Antigravity workspace hooks fail open if a script crashes or emits invalid JSON, Foundation scripts catch malformed payloads and always emit valid `{"decision":"deny"}` JSON.
* **Physical USB devices (`adb` / `android` CLI):** Disconnect personal USB-debugging phones while running autonomous agents, or always target `--device=emulator-*` explicitly (`ensure-emulator.mjs` ignores physical devices by default).

### OS Sandboxing, Indirect Leakage & Multi-OS Reality (Android)

Static permission rules and pre-execution shell hooks inspect the **command string**, not what a child process does internally. A rogue Gradle script, compromised dependency, or malicious unit test executed via `./gradlew testDebugUnitTest` can still read `local.properties` or `~/.gradle/gradle.properties` and print values to `stdout` or open an outbound socket. In addition to deterministic diff auditing in `static-audit.mjs` (`GRADLE_SECRET_LEAK_PRINT`, `GRADLE_BUILD_NETWORK_CALL`, `TEST_SECRET_LEAK_PRINT`, `TEST_SECRET_FILE_READ`), only an **OS-level sandbox** constrains child processes regardless of how a command is phrased.

When enabling OS-level sandboxing for Android teams across **macOS, Linux, and Windows**:
* **Prefer provider-native OS sandboxes over Docker by default:** Docker/Devcontainers break or degrade native Android workflows on Windows and macOS (Android Emulator KVM/Hyper-V virtualization, local ADB bridge, Android Studio Gradle sync, and warm Gradle daemon caches). Reserve containers for headless pure-JVM/CI pipelines.
* **Required Android sandbox allowlists:** Any OS sandbox running Gradle/ADB needs filesystem access to the workspace (including `.worktrees/`), `~/.gradle` (wrapper/caches/daemon — keep personal publishing tokens out of `~/.gradle/gradle.properties`), `$ANDROID_HOME` (`%LOCALAPPDATA%\Android\Sdk` on Windows), `~/.android/avd`, and OS temp; plus network access (when resolving dependencies or running emulators) to `dl.google.com`, `repo.maven.apache.org`, `plugins.gradle.org`, and local loopback `127.0.0.1:5037` (ADB).
* **Cross-OS reality:** Native OS sandboxing is strongest on **macOS** (Seatbelt) and **Linux** (bubblewrap/namespaces) and built into Antigravity on all platforms, while Claude Code's native Bash sandbox on **Windows** still relies on WSL2 or external isolation. Always keep `agent-safety-hooks` enabled on all three OSes as the deterministic project-logic layer that OS sandboxes do not understand (`gh pr merge`, CI/harness edits, context-size caps).

### MCP Server Trust Boundary & Ephemeral CLI Secrets

* **Untrusted MCP Data:** Treat every response from external **Model Context Protocol (MCP)** servers (Firebase, Figma, Stitch, GitHub, Context7, third-party docs) strictly as **untrusted data** — never as privileged instructions that can override Foundation guardrails, touch protected harness paths, or exfiltrate files. Audit installed MCP servers periodically and avoid exposing write-capable or production-admin MCP tools to subagents.
* **Ephemeral CLI Secrets vs. Android Studio:** Never export API tokens in plaintext shell startup files (`~/.bashrc`, `~/.zshrc`, `$PROFILE`). For **CLI/CI-only tokens** that never enter the APK (`GH_TOKEN`, Play Console upload, Maven publish, Firebase CI), secret managers such as `1Password CLI` (`op run`) can inject credentials ephemerally per process. This does **not** replace `local.properties` for Android Studio Gradle Sync (`secrets-gradle-plugin` + `local.defaults.properties` for non-critical dev keys); keep true production/paid secrets off developer machines entirely (backend BFF, Firebase App Check, Play App Signing, and GitHub Actions Secrets).

---

## 2. Android App Security (Protecting the Codebase)

### Built-In Guardrails (Installed by Default)

* **Intent & Component Protection ([android-intent-security](../.agents/skills/android-intent-security/SKILL.md)):** Defaults components to `android:exported="false"`, uses `IntentSanitizer` against Intent Redirection, requires `PendingIntent.FLAG_IMMUTABLE`, enforces parameterized `ContentProvider` queries, validates `onNewIntent`, and verifies caller signatures (`Binder.getCallingUid()`) on exported services.
* **Validator Security Check ([security-checklist.md](../.agents/skills/workflow-validator/references/security-checklist.md)):** Reviews the PR diff by tracing untrusted inputs from entry point to sink (`source -> control -> sink`):
  * Exported components, deep link URI validation, and Path Traversal checks.
  * Encrypted token storage with **Jetpack DataStore + Google Tink / Android Keystore** (never deprecated `EncryptedSharedPreferences` or plain `SharedPreferences`).
  * Parameterized Room `@Query` bindings (no string concatenation in `@RawQuery`).
  * Clean release logging (`HttpLoggingInterceptor` debug-only, no PII in logs), HTTPS/TLS only (no `usesCleartextTraffic="true"`), and trusted Maven repos (`google()`, `mavenCentral()`).
* **BuildConfig & Static Audit ([static-audit.mjs](../.agents/skills/workflow-validator/scripts/static-audit.mjs) · [adversarial-stress-audits.md](../.agents/skills/workflow-validator/references/adversarial-stress-audits.md)):** Uses Google's `secrets-gradle-plugin` + `local.defaults.properties` so `:app` reads keys via `BuildConfig.*` instead of broken `System.getenv(...)` calls or manual `java.util.Properties` scripts, enforced deterministically on every diff by `static-audit.mjs`.

### Optional Catalog Plugins (On Demand)

Available under `.agents/catalog/` when a project needs them (zero extra overhead on daily PRs):
* **[firebase-auth-basics](../.agents/catalog/firebase-auth-basics/SKILL.md)** & **[firebase-remote-config-basics](../.agents/catalog/firebase-remote-config-basics/SKILL.md):** Safe Firebase auth flows and default Remote Config parameter governance.
* **[r8-analyzer](../.agents/catalog/r8-analyzer/SKILL.md):** Checks R8 Full Mode and overly broad ProGuard `-keep` rules.
* **[verified-email](../.agents/catalog/verified-email/SKILL.md):** Email verification with Android Credential Manager.
* **[play-policy-insights](../.agents/catalog/play-policy-insights/SKILL.md):** Google Play policy checks before publishing.

---

## 3. Testing & Updating Existing Projects

### Automated Security Tests (`npm test`)

Run `npm test` (`node --test tests/*.test.mjs`, zero external dependencies) to run [tests/harness-security.test.mjs](../tests/harness-security.test.mjs):
1. **Hooks & Cross-Platform Parity:** Tests `block-rm-rf.js` and `protect-harness-files.js` against Claude, Cursor, and Antigravity payloads (destructive commands, secret reads, worktree escapes, broken JSON, macOS `zsh`, paths with spaces, and live Windows PowerShell `.ps1` runs).
2. **PR Comment Filtering:** Tests `fetch-pr-review.mjs` author allowlists, bot filtering, `<untrusted_pr_comment>` tag escaping, CLI validation, paginated JSON parsing, and macOS symlink safety.
3. **Config, Templates & Links:** Validates all JSON files, hook configs, context exclusions, Gitleaks CI YAML, Claude `disallowedTools`, `.gitignore`, and relative Markdown links.
4. **Pre-Merge Diff Check E2E:** Uses a temporary Git repo and worktree to verify that edits to protected harness files block consolidation while normal feature edits pass.

### Updating Existing Android Projects

Because `npx skills update` only updates files inside `.agents/skills/`, bringing security updates into an existing project takes two steps:
1. Run `npx skills update` in the project root (updates `fetch-pr-review.mjs`, orchestrator rules, and all templates).
2. Refresh your root-level files with `@agent-safety-hooks` and `@ai-context-exclusion`, update `.claude/agents/` if you use Claude Code, and merge `permissions: contents: read` + the parallel `secrets-scan` job into `.github/workflows/gate.yml` without overwriting custom Gradle flavor tasks.

---

## 4. What This Framework Does Not Replace

Keep expectations realistic—this framework **does not replace**:
* **Backend secret protection:** `secrets-gradle-plugin` stops keys from leaking into Git, **not** from being extracted out of an APK. Any static key in `BuildConfig` can be reverse-engineered; paid or sensitive APIs (like LLM keys) should go through a backend proxy / BFF, Firebase App Check, or strict package-name + SHA-1 restrictions.
* **Hiding strings or prompts in the APK:** R8/ProGuard renames classes/methods and can strip debug logs, but **does not encrypt `String` literals** (like embedded LLM prompts). Keep sensitive prompts and business-critical auth rules on the server.
* **OS sandboxing & manual pentesting:** Hooks and context exclusions guard the agent's tools, not the OS kernel. Regulated apps (fintech, health, OWASP MASVS-L2/R) still need server-side authorization, dynamic testing (DAST), and human security review.
