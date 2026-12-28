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
| **Destructive shell commands & auto-merges** | `block-rm-rf.js` (plus a Windows `.ps1` version) blocks `rm -rf`, `rmdir /s /q`, `git reset --hard`, `git clean -f`, force pushes, and `gh pr merge` before they run. If stdin JSON is broken, it fails closed. | [agent-safety-hooks](../.agents/skills/agent-safety-hooks/SKILL.md) |
| **Secret files entering AI context** | Recursively hides `local.properties`, `.env*`, `keystore.properties`, `**/*.{jks,keystore,p12,pfx}`, `**/service-account*.json`, and binary profiler artifacts (`**/*.perfetto-trace`, `**/*.hprof`) from AI file readers, while keeping `.env.{example,sample,template}`, `.worktrees/` code, and opt-in `google-services.json` readable. | [ai-context-exclusion](../.agents/skills/ai-context-exclusion/SKILL.md) |
| **Reading or leaking secrets via shell** | `block-rm-rf.js` blocks shell commands that read, search, encode, or upload secret files (`cat`, `Get-Content`, `grep`, `awk`, `curl`, `gh`, `node`, `python`, `source`, etc.), while still allowing local worktree copies (`cp`/`Copy-Item`), existence checks (`Test-Path`), and `git check-ignore`. | [block-rm-rf.template.js](../.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js) |
| **Subagents editing hooks, skills, or CI** | `protect-harness-files.js` blocks file edits and shell writes (including `../../` path escapes and `git checkout --`) to `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, and `CONSTRAINTS.md` whenever running inside a subagent worktree (`.worktrees/{impl,val,doc,wt}-*`). Root repo edits, Parallel Wave orchestrator worktrees (`.worktrees/<feature-id>`), `PROGRESS.md`, `feature_list.json`, `static-audit.mjs`, and `run-probe.mjs` still work normally. | [protect-harness-files.template.js](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js) |
| **Untrusted Crashlytics telemetry & huge profiler dumps in subagents** | For any command executing inside a subagent worktree (`.worktrees/{impl,val,doc,wt}-*`), `protect-harness-files.js`/`.ps1` deterministically blocks `android signals`, `android auth` (including pipes/shell wrappers), standalone `android profiler heapdump`, and `profiler`/`preview` outputs outside git-ignored `build/outputs/` or OS temp. `static-audit.mjs` flags and blocks validation/consolidation if `*.perfetto-trace` or `*.hprof` enters the diff, and `android-cli` treats all Crashlytics and UI layout text strictly as untrusted data. | [android-cli](../.agents/skills/android-cli/SKILL.md) · [protect-harness-files.template.js](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js) · [static-audit.mjs](../.agents/skills/workflow-validator/scripts/static-audit.mjs) |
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
| **AI Context Exclusion** | `.claude/settings.json` (`permissions.deny` with recursive `Read(**/<secret>)`) | `.cursorignore` (gitignore syntax + `!.env.{example,sample,template}`) | `.aiexclude` (gitignore syntax + `!.env.{example,sample,template}`) |
| **Subagent Tool Limits** | Native `disallowedTools` on `workflow-validator` (`Write`, `Edit`, `WebFetch`, `WebSearch`). *Main agent, Orchestrator, Planner, and Implementer keep full web access.* | Native `readonly: true` on `workflow-validator` (`.cursor/agents/*.md` does not support `disallowedTools`). | Prompt-enforced read-only role on `workflow-validator` + worktree hooks + Orchestrator pre/post `git status` & `HEAD SHA` check. |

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
