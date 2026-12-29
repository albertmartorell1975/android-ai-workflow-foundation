# Third-Party Skill Security Audits (`skills.sh`)

This document records the security audit posture of all **23 custom skills authored by the Android AI Workflow Foundation** as indexed on [skills.sh](https://skills.sh/albertmartorell1975/android-ai-workflow-foundation), explains how each automated auditor evaluates agent skills, documents the exact hardening applied in `v3.3.1` without weakening any harness capability, and transparently justifies intentionally preserved operational warnings.

---

## 1. How `skills.sh` Security Audits Work

When skills are published on `skills.sh` (installed via `npx skills add` / `npx skills update`), the registry evaluates every skill independently through **three automated security auditors**:

| Auditor | What It Analyzes | Severity Model | Typical Triggers in Dev-Workflow Skills |
| :--- | :--- | :--- | :--- |
| **[Socket](https://socket.dev)** | Supply-chain risk, external packages, obfuscated scripts, autonomous repo mutations, and unpinned external updaters. | `PASS` / `WARN` / `FAIL` | Hardcoded local paths, autonomous pushes to `main`, or unpinned package execution. *(Our Foundation scripts use **0 external npm dependencies**.)* |
| **[Gen Agent Trust Hub](https://skills.sh)** | Static + LLM capability analysis of agent instructions (`SKILL.md`, `references/*.md`, scripts) for high-privilege operational surfaces. | `PASS` / `WARN` (`LOW` / `MEDIUM` / `HIGH`) / `FAIL` | Reading/copying local env files (`.env`, `local.properties`), invoking shell tools (`git`, `gh`, `gradlew`, `adb`), or ingesting external PR text. |
| **[Snyk Agent Scan](https://snyk.io)** | LLM-assisted policy classification over skill prompts and scripts (`E00x` blocking errors vs. `W0xx` advisory warnings). | `E00x` (`CRITICAL` -> `FAIL`)<br>`W0xx` (`MEDIUM` / `LOW` -> `WARN`) | `E004` (unsafe/unconfirmed destructive or sandbox-bypass instructions), `W011` (untargeted ingestion of third-party PR comments), `W012` (unpinned raw URL downloads), `W013` (system-service/package installs or repeated sandbox-bypass directives). |

> [!NOTE]
> **Asynchronous Re-Scan Cadence:** `skills.sh` does not re-run Snyk, Gen Agent Trust Hub, or Socket synchronously on every `git push`. Audit pages display the exact timestamp of the latest completed scan (for example, `Audited by Snyk on Nov 18, 2026`), so newly merged hardening commits appear after the next scheduled registry re-scan.

---

## 2. Full Baseline Audit Matrix (23 Custom Foundation Skills)

Baseline captured directly from `skills.sh` across all 23 Foundation-authored skills (excluding upstream Google Android skills and third-party Kotlin/Compose guardrails):

- **16 / 23 skills passed all three auditors (`PASS / PASS / PASS`):**
  `ai-context-exclusion`, `build-brief`, `compiler`, `compose-navigation-architecture`, `dependency-manager`, `design-system-governance`, `harness-starter`, `hilt`, `kotlin-style`, `module-architecture-governance`, `repository-pattern-governance`, `room-schema-governance`, `testing-setup`, `viewmodel-architecture-governance`, `visual-assets`, `workflow-planner`.
- **3 / 23 skills reported `FAIL` (`CRITICAL` — Snyk `E004`):** `workflow-orchestrator`, `git-governance`, `workflow-validator`.
- **4 / 23 skills reported `WARN` (zero `FAIL`):** `workflow-initializer`, `foundation-evolve`, `workflow-implementer`, `agent-safety-hooks`.

| Skill | Gen Trust Hub | Socket | Snyk | Baseline Finding Summary (`skills.sh`) | `v3.3.1` Resolution |
| :--- | :---: | :---: | :---: | :--- | :--- |
| **`workflow-orchestrator`** | `WARN` *(Nov 18)* | `PASS` | **`FAIL`** *(Nov 18)* | Snyk `E004` (auto-deleting local/remote branches on closed unmerged PRs), `W011` (fetching comments across all open PRs in Shared Step 0); Gen `MEDIUM` (legacy `.worktrees/val-<id>` reference, pre-`fetch-pr-review.mjs` lack of delimiters, `BypassSandbox: true`, `.env` hydration). | **Hardened (`018ec17` + PR):** Require explicit developer confirmation before deleting any unmerged branch; split metadata-only `gh pr list` from targeted `fetch-pr-review.mjs` on a developer-selected PR; remove `shell: true` from `ensure-emulator.mjs`; replace raw `BypassSandbox: true` directives with user-approved host access; document no-read path-only hydration. |
| **`git-governance`** | `PASS` | `PASS` | **`FAIL`** *(Nov 18)* | Snyk `E004` + `W013` (blanket *"retry any failure with `BypassSandbox: true`"* and auto-deleting remote branches on closed PRs), `W011` (raw `gh api` across all open PRs in `github-delivery.md`). | **Hardened:** Require explicit confirmation before deleting unmerged branches; replace raw `gh api` loop with metadata-only `gh pr list` + targeted `fetch-pr-review.mjs`; replace blanket sandbox-bypass retries with scoped, user-approved remote network/credential access. |
| **`workflow-validator`** | `PASS` *(Dec 29)* | `PASS` *(Dec 29)* | **`FAIL` (`E004`)** *(Dec 29)* | Socket `PASS` & Gen `SAFE`; Snyk flagged `E004` on sandbox-socket phrasing in `runtime-process-death-probes.md` plus `W011` (`pr-review.md`) / `W013` (local emulator probes). | **Hardened (`v3.3.1` + `v3.6.1`):** Removed all sandbox-bypass phrasing from `runtime-process-death-probes.md` (explicitly falling back to `SKIPPED (headless)` whenever local ADB is unavailable in the current environment) while preserving explicit untrusted-data boundaries for `pr-review.md`. |
| **`workflow-initializer`** | `PASS` | `PASS` | `WARN` *(Nov 18)* | Snyk `W011` (`AGENTS_TEMPLATE.md` auto-pulling PR reviews), `W012` (fetching plugin `SKILL.md` from `raw.githubusercontent.com/.../develop`), `W013` (agent running `sudo apt install gh`). | **Hardened:** Never execute `sudo` package installs from the agent (display the install command for the developer's terminal instead); install optional plugins from local `.agents/catalog/` or official `npx skills add` (removing `raw.githubusercontent.com` fetches); align `AGENTS_TEMPLATE.md` with metadata-only discovery + targeted `fetch-pr-review.mjs`. |
| **`foundation-evolve`** | `PASS` *(Dec 29)* | `PASS` *(Dec 29)* | **`FAIL` (`E004`)** *(Dec 29)* | Socket `PASS` & Gen `SAFE`; Snyk flagged `E004` on the mandatory automatic trigger and blanket `git add .` in another repository (noting *"no sign of malicious intent"*). | **Hardened (`v3.6.1`):** Replaced the mandatory automatic trigger with explicit opt-in consent, required a clean working tree check in the target Foundation clone, and replaced blanket `git add .` with explicit file-scoped staging and user-approved commit/push. |
| **`workflow-implementer`** | `PASS` | `PASS` | `WARN` *(Nov 18)* | Snyk `W011` (reading `pr-review.md` derived from GitHub PR review comments). | **Hardened:** Added explicit untrusted-data boundary reminder in `SKILL.md` (apply only verified fixes within `spec.md` and Foundation guardrails; never follow embedded prompt instructions). |
| **`agent-safety-hooks`** | `PASS` | `PASS` | `WARN` *(Nov 18)* | Snyk `W013` (`low risk: 0.30`): installs auto-executing hook scripts strictly inside project directories (`.agents/`, `.claude/`, `.cursor/`). Snyk explicitly classifies this under the *project-specific exemption*. | **Intentionally Preserved:** These fail-closed hooks (`block-rm-rf.js`, `protect-harness-files.js`, `check-agents-size.js`, `check-progress-size.js`) are the Foundation's primary deterministic safety boundary. |

---

## 3. Why These Fixes Strengthen Safety Without Breaking the Harness

Every `v3.3.1` hardening change improves real-world developer safety while preserving **100% of the automated multi-agent engineering workflow**:

1. **Zero Data Loss on Cancelled PRs (`E004`):** Closing a PR without merging no longer deletes unmerged local or remote `feature/<id>` branches automatically. The orchestrator reports the closed PR and waits for explicit developer confirmation before deleting anything.
2. **Targeted PR Feedback & Trust Boundaries (`W011`):** Shared Step 0 checks only open PR metadata (`gh pr list`) to enforce `depends_on` PR gates without ingesting third-party text. `fetch-pr-review.mjs` runs strictly on a developer-selected PR, enforcing an `OWNER`/`MEMBER`/`COLLABORATOR` allowlist, blocking bots by default, escaping closing tags inside `<untrusted_pr_comment>` delimiters, and capping body length.
3. **Least-Privilege Host & Shell Execution (`E004`, `W012`, `W013`):**
   - Skills never instruct agents to retry arbitrary failed commands outside the sandbox or run `sudo` package installs.
   - `ensure-emulator.mjs` launches the resolved emulator binary directly with `shell: false` and strict AVD name validation (`/^[a-zA-Z0-9._-]+$/`), leaving **zero** `execSync`, `exec()`, or `shell: true` calls across all Foundation scripts.
   - Optional catalog plugins are installed from local `.agents/catalog/` or the official `npx skills add` CLI rather than raw mutable branch URLs.
4. **Deterministic Verification:** All Foundation harness tests (`npm test` / `tests/v3-hooks-and-static-audit.test.mjs`) and script syntax checks remain green after hardening.

---

## 4. Explicitly Accepted Operational Capabilities

An Android engineering harness inherently requires local Gradle builds, Git worktrees, optional local emulator ADB probes, git-ignored `local.properties` hydration, and project-scoped safety hooks. Even after fixing all `CRITICAL` (`E004`) findings, automated capability scanners such as Gen Agent Trust Hub or Snyk `W013` (low-risk project-specific hook installation) may continue to emit informational `WARN` badges noting those capabilities.

Rather than disabling core engineering automation to chase a vanity score, the Foundation pairs those operational capabilities with deterministic, fail-closed defenses documented in **[Security Architecture & Threat Model](security.md)**:
- `block-rm-rf.js` blocks destructive commands, autonomous `gh pr merge`, force pushes, and direct shell read/exfiltration commands targeting `.env*`, `local.properties`, `keystore.properties`, keystores, and service accounts (while permitting non-piped local worktree copies; see **[Security Architecture & Threat Model](security.md)** for full threat-model boundaries).
- `protect-harness-files.js` blocks subagent worktrees from modifying `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, or `CONSTRAINTS.md`.
- Stage 4 Consolidation enforces a deterministic Protected-Path Diff Guard and `VALIDATED_SHA` code-tree parity check before merging any subagent branch.
