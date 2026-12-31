# Changelog

All notable changes to the **Android AI Workflow Foundation** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.6.3] - 2026-12-31

### Fixed
* **Stage 5 GitHub Issue Sync ([`workflow-orchestrator/SKILL.md`](.agents/skills/workflow-orchestrator/SKILL.md)):** Added an explicit Stage 5 (*PR Delivery*) reminder to check or create the `[<feature-id>] <title>` GitHub Issue and include `Closes #<issue>` in the PR body per [`github-delivery.md`](.agents/skills/git-governance/references/github-delivery.md).
* **Multi-Module `android preview` Targeting & Phase 3B Trigger ([`preview.md`](.agents/skills/android-cli/references/preview.md), [`workflow-validator/SKILL.md`](.agents/skills/workflow-validator/SKILL.md), [`runtime-process-death-probes.md`](.agents/skills/workflow-validator/references/runtime-process-death-probes.md)):** Documented explicit owning-module targets (including `android preview list :app --all` for discovering dependent-module previews, with no `--all` on `render`) and the ~295 MB first-run pack download. Added a selective Phase 3B trigger for unreachable or accessibility/variant `@Preview`s (`Font 2.0x`, `RTL`, `Dark`, `Error`, `Empty`) and `--fqn=<FQN>` list-then-render instructions for headless fallback.
* **PowerShell Worktree Hydration & Safety-Hook Parity ([`worktree-lifecycle.md`](.agents/skills/workflow-orchestrator/references/worktree-lifecycle.md), [`block-rm-rf.template.{js,ps1}`](.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js), [`tests/harness-security.test.mjs`](tests/harness-security.test.mjs)):** Removed `| Out-Null` from the official PowerShell `New-Item` hydration snippet and updated JS/PS1 hooks in parity to allow safe single-line and multi-line `if (Test-Path ...) { git check-ignore -q ...; if ($LASTEXITCODE -eq 0) { Copy-Item ... } }` blocks while keeping pipes, `Write-Host`, secret reads, non-directory `New-Item` link types (`SymbolicLink`, `HardLink`, `Junction`, `-Value`, `-Target`), comma-separated path arrays, and destinations outside `.worktrees/` strictly blocked.

---

## [3.6.2] - 2026-12-30

### Added
* **Android Project `.gitignore` Template ([`workflow-initializer`](.agents/skills/workflow-initializer/SKILL.md), [`gitignore.template`](.agents/skills/workflow-initializer/references/gitignore.template)):** Added a canonical Android + Foundation root `.gitignore` template covering build outputs, Gradle/Kotlin caches, secrets/keystores (preserving `.env.{example,sample,template}` and `local.defaults.properties`, keeping `**/google-services.json` opt-in), IDE/native artifacts, profiler traces (`*.perfetto-trace`, `*.hprof`), `.worktrees/`, and `.claude/settings.local.json`. `workflow-initializer` now materializes it on greenfield projects or merges missing rules conservatively into existing `.gitignore` files, backed by regression coverage in [`tests/harness-security.test.mjs`](tests/harness-security.test.mjs).

---

## [3.6.1] - 2026-12-29

### Fixed
* **Hardened Skills Against `skills.sh` Snyk Audit Flags ([`foundation-evolve`](.agents/skills/foundation-evolve/SKILL.md), [`workflow-validator`](.agents/skills/workflow-validator/references/runtime-process-death-probes.md), [`room-schema-governance`](.agents/skills/room-schema-governance/SKILL.md), [`docs/security-audits.md`](docs/security-audits.md)):**
  - `foundation-evolve`: Replaced the mandatory automatic trigger with explicit developer opt-in, required a clean `git status` check on the Foundation clone, and replaced blanket `git add .` with explicit file-scoped staging (`E004`).
  - `workflow-validator`: Removed remaining sandbox-socket workaround phrasing in `runtime-process-death-probes.md`, falling back cleanly to `SKIPPED (headless)` whenever local ADB is unavailable (`E004`).
  - `room-schema-governance`: Clarified unmerged-branch migration refinement wording to eliminate the `W011` false-positive trigger without changing the Room migration rule.

---

## [3.6.0] - 2026-12-29

Introduced **progressive disclosure**, **3-layer hybrid subagent skill loading**, deterministic diff-based skill routing, automated skill hygiene enforcement, pragmatic pruning governance, and human-first / concept-first documentation standards across the Foundation—cutting baseline subagent context preload with zero loss of architectural rules.

### Added
* **3-Layer Hybrid Subagent Skill Loading ([`SUBAGENT_SKILLS.json`](.agents/skills/workflow-initializer/references/SUBAGENT_SKILLS.json), [`SUBAGENTS_TEMPLATE.md`](.agents/skills/workflow-initializer/references/SUBAGENTS_TEMPLATE.md), `subagents/{claude,cursor,gemini}.md`):** Slimmed static role preload to minimal core skills (`workflow-planner`, `workflow-implementer` + `compiler`/`kotlin-style`, `workflow-validator` + `compiler`/`kotlin-style`). Feature-specific skills load via `spec.md` `## Required Skills` (Layer 2) or a compact JIT fallback routing table (Layer 3) for legacy specs without that section.
* **Diff-Based Skill Detector ([`static-audit.mjs`](.agents/skills/workflow-validator/scripts/static-audit.mjs)):** Added optional `--spec <path>` support plus exported `parseRequiredSkillsFromSpec` and `detectTriggeredSkillsFromDiff` helpers emitting non-blocking `TRIGGERED_DIFF_SKILLS` and `UNDECLARED_DIFF_SKILLS` advisories (exit `0`) so touched Android domains are caught deterministically without blocking or deadlocking.
* **Deterministic Skills Hygiene Gate ([`tests/skills-hygiene.test.mjs`](tests/skills-hygiene.test.mjs)):** Auto-discovered by `npm test` to enforce bidirectional registry sync (33 active skills), KB size budgets, YAML frontmatter trigger hygiene, `SUBAGENT_SKILLS.json` preload ceilings, zero orphan `references/` files, and the `AGENTS_TEMPLATE.md` size cap.
* **Pragmatic Pruning Governance ([`foundation-evolve/SKILL.md`](.agents/skills/foundation-evolve/SKILL.md), `skill-creator`):** Added lifecycle rules for retiring stale skills and auditing skill bloat during evolution.

### Changed
* **Progressive Disclosure Refactor of Monolithic Skills:** Split verbose examples and edge-case matrices from oversized active skills into linked `references/` files with zero rules lost, and upgraded frontmatter `description` triggers (`Use when...`) across active Android/Kotlin skills including [`kotlin-style`](.agents/skills/kotlin-style/SKILL.md).
* **Human-First Concise Prose & Concept-First SSOT ([`AGENTS.md`](AGENTS.md), [`AGENTS_TEMPLATE.md`](.agents/skills/workflow-initializer/references/AGENTS_TEMPLATE.md), [`docs/overview.md`](docs/overview.md), [`README.md`](README.md), [`.agents/skills/README.md`](.agents/skills/README.md)):** Standardized short, plain-English comments/KDoc (non-obvious *why* only; no AI filler) and concept-first documentation linking once to canonical sources instead of repeating exhaustive path, glob, or flag catalogs.
* **Role & Spec Alignment (`workflow-planner`, `workflow-orchestrator`, `workflow-implementer`, `workflow-validator`):** Added `## 2. Required Skills` to the unified `spec.md` template (renumbering sections 3–8 and updating cross-references), forwarded declared skills at delegation time, wired `--spec` into self-verification and Phase 3B audits, and flagged inflated AI prose or code-paraphrasing comments as non-blocking `Minor` findings.

### Upgrade Checklist (Consuming Projects)
1. Run `npx skills update` (or `npx skills add albertmartorell1975/android-ai-workflow-foundation -y`) to pull the slimmed v3.6.0 skills and `static-audit.mjs --spec` support.
2. Refresh your provider-native subagent files (`.agents/agents/`, `.claude/agents/`, or `.cursor/agents/`) from the updated `workflow-initializer` templates so they use minimal core preload plus the JIT fallback routing table.
3. Optional: add the concise human-first / concept-first bullet from `AGENTS_TEMPLATE.md` to your project's `AGENTS.md` (keeping it under 120 lines / 6 KB). Existing `spec.md` files without `## 2. Required Skills` continue to work via the fallback routing table and `static-audit.mjs` advisories; if your project also has installed optional catalog plugins (e.g., `firebase-*`, `navigation-3`, `camerax`), add applicable plugin names to `## 2. Required Skills` (or load them JIT) when regenerating subagents.

---

## [3.5.1] - 2026-12-29

Deterministic, cross-OS (`macOS`, `Linux`, `Windows` PowerShell 5.1 / 7) and multi-provider (`Antigravity`, `Claude Code`, `Cursor`) **Security Harness Hardening** tailored strictly to native Android workflows — protecting developer-machine credentials, blocking CLI token extraction and subagent exfiltration, tightening Android CLI worktree boundaries, and catching indirect Gradle/test secret leaks without adding new agents, skills, or hook files.

### Added
* **Modular Indirect Secret-Leak Auditing ([`static-audit.mjs`](.agents/skills/workflow-validator/scripts/static-audit.mjs), [`secret-leak-audit.mjs`](.agents/skills/workflow-validator/scripts/secret-leak-audit.mjs)):** Extracted Gradle & test secret auditing into a zero-dependency sibling module (keeping `static-audit.mjs` compact at ~1,185 lines) enforcing 5 diff-scoped blockers (`GRADLE_SECRET_LEAK_PRINT`, `GRADLE_BUILD_NETWORK_CALL`, `GRADLE_SECRET_FILE_READ`, `TEST_SECRET_LEAK_PRINT`, `TEST_SECRET_FILE_READ`) plus 1 warning (`GRADLE_SENSITIVE_FILE_READ`) across Gradle scripts, build plugins (excluding plugin tests from the build-network rule), and unit/instrumented tests — with multi-line statement reconstruction, brace-depth-scoped taint tracking (safe for `@Test fun ... = runTest`), Kotlin raw/template string awareness, Java generic declarations, Windows path normalization, and static literal log exemption.
* **Host Credential & Shell-Profile Protection ([`block-rm-rf.template.{js,ps1}`](.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js), [`protect-harness-files.template.{js,ps1}`](.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js)):** Deterministically blocks shell access (zero copy exemption) and AI file-edit mutations against developer-machine Android/Gradle/Firebase credentials, SSH/cloud/Git/package tokens, and shell startup profiles while preserving project-root `gradle.properties`, and validates project-secret hydration copies strictly inside `.worktrees/<id>`.
* **Hardened Shell, CLI & Subagent Worktree Isolation ([`block-rm-rf.template.{js,ps1}`](.agents/skills/agent-safety-hooks/references/block-rm-rf.template.js), [`protect-harness-files.template.{js,ps1}`](.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js)):** Added linear CLI parsing, quote-aware segment splitting, PowerShell 7 JSON array/BOM fail-closed guards, and bounded nested-shell unwrapping to block CLI token extraction, Git config persistence overrides (evaluated before commit-metadata exemptions), destructive pushes/protected-branch deletion, and Windows recursive deletes. Inside subagent worktrees (`.worktrees/{impl,val,doc,wt}-*`), additionally blocks privileged/mutating `android` CLI commands, unsafe capture/preview output paths, raw outbound network tools, external cloud/package CLIs, and full environment dumps.
* **Cross-Provider & Cross-OS Adversarial Security Tests ([`tests/harness-security.test.mjs`](tests/harness-security.test.mjs), [`tests/v3-hooks-and-static-audit.test.mjs`](tests/v3-hooks-and-static-audit.test.mjs)):** Expanded deterministic test coverage (`56/56` passing) across Claude Code, Cursor, Antigravity, ESM recipes, Windows PowerShell 5.1 / PowerShell 7 runtime parity, ReDoS bounds, indirect Gradle/test leak auditing, and Markdown link integrity.

### Changed
* **Claude Code Permission Deny Matrix ([`claude_settings.template.json`](.agents/skills/ai-context-exclusion/references/claude_settings.template.json), [`ai-context-exclusion/SKILL.md`](.agents/skills/ai-context-exclusion/SKILL.md)):** Expanded `permissions.deny` with valid `Read`, `Edit`, and `Bash` rules covering sensitive `$HOME` credentials, shell profiles, and token-extraction CLIs, aligned `.env` exclusion rules across providers, and updated the safe-merge upgrade rule to preserve and merge `Read`, `Edit`, and `Bash` denies.
* **Single Source of Truth Security & CLI Documentation ([`docs/security.md`](docs/security.md), [`docs/android-cli.md`](docs/android-cli.md), [`docs/overview.md`](docs/overview.md), [`README.md`](README.md), [`.agents/skills/README.md`](.agents/skills/README.md), [`agent-safety-hooks/SKILL.md`](.agents/skills/agent-safety-hooks/SKILL.md), [`android-cli/SKILL.md`](.agents/skills/android-cli/SKILL.md), [`security-checklist.md`](.agents/skills/workflow-validator/references/security-checklist.md), [`hook-creator`](.agents/catalog/hook-creator/SKILL.md)):** Kept [`docs/security.md`](docs/security.md) concise and concept-first (linking to templates as canonical path sources), documenting team-wide Git-tracked hooks vs. local Antigravity `config.json`, Antigravity fail-open catch-and-deny behavior, native Android sandboxing & CLI/CI secret boundaries, explicit `emulator-*` serial syntax, and ESM-compatible hook-creator recipes.

---

## [3.5.0] - 2026-12-28

Lean, cross-platform (`macOS`, `Linux`, `Windows`) and multi-provider (`Antigravity`, `Claude Code`, `Cursor`) integration of modern **Android CLI** capabilities (`android preview`, `android input`, conditional `android profiler`, and main-agent-only `android signals`) backed by deterministic hook, context-exclusion, and `static-audit.mjs` guardrails, paired with the mandatory **Pre-Implementation PR Review Triage Gate** (`workflow-orchestrator` v3.4.3), deterministic prompt-injection quarantine & brief auditing (`fetch-pr-review.mjs`), and deterministic GitHub Actions checkpoint/release tagging (`.github/workflows/auto-tag.yml`).

### Added
* **JIT Android CLI Reference Guides (`android-cli/references/`):** Refactored `android-cli/SKILL.md` down to a compact routing index and extracted Just-In-Time guides for [`preview.md`](.agents/skills/android-cli/references/preview.md) (headless Compose `@Preview` rendering to PNG + `--component-tree` JSON), [`profiler.md`](.agents/skills/android-cli/references/profiler.md) (strictly conditional `leakcanary` compact Shark summaries and short 5–10 s `systemtrace` captures; standalone `heapdump` disabled), and [`signals.md`](.agents/skills/android-cli/references/signals.md) (main-agent-only read-only Crashlytics queries with explicit untrusted-telemetry anti-prompt-injection and zero-PII rules).
* **Dedicated Android CLI Harness Guide ([`docs/android-cli.md`](docs/android-cli.md)):** Centralizes the complete Android CLI capability, role, and deterministic guardrail matrix (covering both existing core tools — `emulator`/`run`, `layout`/`screen`, `docs`/`sdk` — and the newly integrated tools) while keeping `README.md` and `docs/overview.md` concise.
* **Deterministic Subagent Android CLI Worktree Hooks (`protect-harness-files.template.{js,ps1}`):** Extended both Node.js and Windows PowerShell parity hooks (active exclusively inside `.worktrees/{impl,val,doc,wt}-*` across Claude Code, Cursor, and Antigravity) to deterministically block `android signals`, `android auth` (including shell wrappers and pipes), standalone `android profiler heapdump`, `android profiler leakcanary start` / `systemtrace` captures missing a git-ignored (`build/outputs/` or OS temp) `--output` path, and `android preview render` `-o`/`--output` writes targeting tracked repository directories (verified via `git check-ignore` inside git worktrees).
* **Binary Profiler Artifact Guards (`static-audit.mjs`, `ai-context-exclusion`):** Added a deterministic `PROFILER_ARTIFACT_COMMIT` blocker in `static-audit.mjs` flagging diffs that add/modify `*.perfetto-trace` or `*.hprof` files (while allowing deletions), and excluded `**/*.perfetto-trace` and `**/*.hprof` across `.aiexclude`, `.cursorignore`, and `.claude/settings.json` templates.
* **Automated Cross-Provider & Cross-OS Test Coverage (`tests/v3-hooks-and-static-audit.test.mjs`):** Added 5 test suites verifying `protect-harness-files.js` (Claude/Cursor/Antigravity + macOS/Linux/Windows paths + real `git check-ignore`), live Windows `protect-harness-files.ps1`, `PROFILER_ARTIFACT_COMMIT`, binary exclusions, `android-cli/SKILL.md` compactness, and `SUBAGENT_SKILLS.json` wiring.
* **Mandatory PR Review Triage Gate (`workflow-orchestrator` v3.4.3, `pr-review-loop.md`, `worktree-lifecycle.md`, `operational-modes.md`, `evals.md`):** Requires `workflow-orchestrator` to inspect referenced source files, `spec.md`, `CONSTRAINTS.md`, and Foundation skills read-only before running `review-fix` implementation, classifying every comment as `ACCEPT`, `TRADE-OFF / DISCUSS`, or `REJECT` with a 1-line technical rationale, surfacing a Triage Table for developer confirmation, and applying a **Zero-Work Short-Circuit** (skipping worktree/Implementer/Validator entirely) when 0 items qualify as `ACCEPT`.
* **Deterministic Prompt-Injection Quarantine & Brief Auditor (`workflow-orchestrator/scripts/fetch-pr-review.mjs`):** Added `detectSuspiciousInjection()` + `--quarantine-suspicious` (deterministically suppressing comment bodies matching prompt-override, protected-path-tampering, secret-exfiltration, hidden-HTML-injection, or autonomous-merge directives before they reach LLM context) and `auditPrReviewBrief()` + `--audit-brief <pr-review.md>` (fail-closed pre-Implementer gate rejecting leaked `<untrusted_pr_comment>` tags, injection payloads, missing/empty `ACCEPT` sections, or raw copied blockquotes/code blocks inside `Rejected / Deferred Items`).
* **Contract & Runtime Test Coverage (`tests/pr-review-triage.test.mjs`):** Verifies both the Triage Gate skill contracts and live deterministic execution of `detectSuspiciousInjection`, `--quarantine-suspicious`, and `--audit-brief` across pass/fail cases.
* **Deterministic Checkpoint & Release Auto-Tagging (`.github/workflows/auto-tag.yml`, `tests/auto-tag-workflow.test.mjs`):** Least-privilege GitHub Actions workflow creating idempotent annotated tags automatically on `develop` (`dev/v<version>-pr<number>` / `dev/v<version>-<short-sha>`) and canonical SemVer release tags on `main` (`v<version>`), backed by 4 automated workflow contract tests.

### Changed
* **Semantic Device Interaction Hierarchy (`android-cli/references/interact.md`, `runtime-process-death-probes.md`):** Updated interactive Level 4 flows to prefer semantic `android input` selectors (`tap`, `text`, `swipe`, `scroll`, `key`) with raw `adb shell input` strictly as fallback, removed POSIX-only `$(...)` shell substitutions for Windows PowerShell portability, added an Untrusted UI Text rule, and kept `run-probe.mjs` as the sole owner of Probes 4A & 4B.
* **Subagent & Planning Wiring (`SUBAGENT_SKILLS.json`, `workflow-implementer`, `workflow-validator`, `workflow-planner`):** Added `android-cli` to `workflow-implementer` for optional headless `@Preview` self-checks (`app/build/outputs/previews` + `android preview release`), added optional headless/variant `android preview` and strictly conditional `android profiler` guidance to `workflow-validator` Phase 3B, and added an optional `Profiling Required` field (`no` by default) to `spec.md` Section 4.
* **Framework Documentation (`README.md`, `docs/overview.md`, `docs/security.md`, `.agents/skills/README.md`, `agent-safety-hooks/SKILL.md`, `AGENTS.md`):** Linked [`docs/android-cli.md`](docs/android-cli.md) from `README.md` and `docs/overview.md`, synchronized security threat-model entries for untrusted telemetry, binary trace isolation, and deterministic PR-review injection quarantine/brief auditing (`--quarantine-suspicious` / `--audit-brief`), updated `review-fix` documentation for the mandatory Triage Gate, and documented deterministic checkpoint/release tagging in `AGENTS.md`.
* **Strict Approved-Only PR Fix Scope (`workflow-implementer`):** Instructed `workflow-implementer` in `review-fix` rounds to implement exclusively items listed under `### Approved Action Items (ACCEPT)` in `pr-review.md` and ignore `### Rejected / Deferred Items (DO NOT IMPLEMENT)`.

---

## [3.4.2] - 2026-12-28

Enforced strict **Human Checkpoint Parity** across `review-fix` rounds so post-PR code-review loops follow the exact same `require_review_after` pause contract (`"implementer"` / `"validator"`) as the initial engineering loop.

### Changed
* **`review-fix` Checkpoint Parity (`workflow-orchestrator` v3.4.2):** Updated `SKILL.md` (pipeline diagram `Implementer (*) -> Validator (*)` + Stage 6 mandatory rule), `references/worktree-lifecycle.md` (Step E.3 explicit `status: "passing"` + `MUST STOP` `"implementer"` checkpoint between Implementer and Validator, plus `"validator"` checkpoint after `ACCEPT`), `references/human-checkpoints.md`, `references/pr-review-loop.md`, and `references/operational-modes.md` so `review-fix` rounds never auto-chain `workflow-validator` after `workflow-implementer` when `require_review_after` includes `"implementer"` (preserving 3-Block model-switching parity unless explicitly waived in the prompt).

---

## [3.4.1] - 2026-12-23

Deterministic Level 4 ANR & DropBox detection in `run-probe.mjs` paired with a strict **Zero-Silent-ANR** reporting contract across `workflow-validator` and `workflow-orchestrator`, ensuring runtime ANRs and crashes are never buried in low-priority notes or omitted from user-facing reports even when pre-existing and out-of-scope.

### Added
* **Deterministic ANR & DropBox Capture (`workflow-validator/scripts/run-probe.mjs`):** Snapshots `dumpsys dropbox data_app_anr` baseline timestamps before Probe 4A and Probe 4B, inspects any new app-matching DropBox `data_app_anr` entries (extracting `PID`, `Activity`, `Subject`, and top `"main"` thread stack frames) alongside `ActivityManager:E` logcat ANR lines, prints `DROPBOX_PRE_EXISTING_ANRS` and per-probe `ANRS`, and marks probes `FAIL (ANR_DETECTED)` when a new ANR occurs during execution.
* **Dedicated Runtime Anomalies Section (`validation-rubric.md`, `runtime-process-death-probes.md`):** Added mandatory `### 2.4 ⚠️ Runtime Anomalies (Pre-Existing / Out-of-Scope ANRs & Crashes)` to `validation-report.md` so provably pre-existing, out-of-scope ANRs and crashes are recorded with timestamp, PID, `Subject`, `file:line`, scope justification, and follow-up action instead of being buried in `§2.3` `Low` notes.

### Changed
* **Zero-Silent-ANR Surfacing Rule (`workflow-orchestrator` v3.4.1, `operational-modes.md`):** Mandated that whenever `validation-report.md` `§2.4` reports any ANR, crash, or DropBox entry (even on `ACCEPT`), the Orchestrator MUST emit a prominent `⚠️ Runtime Anomalies Detected` block directly in its user-facing Output Report with root cause, `file:line`, and follow-up recommendation.
* **Slow Debug Cold-Start Guidance (`runtime-process-death-probes.md`):** Documented passing `--restore-wait-ms=20000` to `run-probe.mjs` on CPU-throttled debug emulators where ART cold-start bytecode verification exceeds 6 seconds.

---

## [3.4.0] - 2026-12-22

Structural two-phase isolation of `workflow-validator` (`Phase 3A: bug-hunt` → `Phase 3B: qa-verify`) eliminating QA-checklist saturation and confirmation bias without adding a fourth subagent, paired with 3 mandatory mechanical blast-radius traces and cross-provider / cross-OS alignment.

### Added
* **Two-Phase Isolated Validation (`workflow-validator` v3.4.0, `workflow-orchestrator` v3.4.0):** Splits validation into two separate fresh clean-context invocations of the same read-only `workflow-validator` role inside `.worktrees/impl-<id>`:
  * **Phase 3A (`mode: bug-hunt`):** Runs on every feature and `review-fix` round touching code, resources, manifests, or build files (including `complexity: low` and Fast Path; skipped only for pure Markdown/comment-only deltas), physically withholding `spec.md`, Gradle, Roborazzi, PITest, and emulator work. Uses an incisive QA posture backed by a concrete failure-chain filter (`file:line` + realistic trigger + observable broken outcome) across **3 mandatory mechanical traces**: (1) *Untouched-Caller Ripple Trace*, (2) *SDK Callback & Failure-Path Trace*, and (3) *State/Data Continuity & Preview Trace*. Short-circuits fail-fast (`PHASE_3A_VERDICT: REVISE`) directly back to Stage 2 before booting emulators or running slow QA suites on defective code.
  * **Phase 3B (`mode: qa-verify`):** Runs in a second fresh clean context only after Phase 3A returns `CLEAN`, verifying `spec.md` / `pr-review.md` fidelity, mandatory scoped PITest (`PITEST_REQUIRED=true`), `read_file` visual inspection of changed Roborazzi PNGs (`SNAPSHOT_VISUAL_AUDIT_REQUIRED > 0`), `@compiler` / Lint XML, Architecture/Perf/Memory, and Level 4 emulator probes (`run-probe.mjs`) or Fast Path.
* **Compact Phase 3A Output Format (`validation-rubric.md`):** Standardizes `PHASE_3A_VERDICT: CLEAN | REVISE` and integrates all 3 Phase 3A mechanical trace evidences into `§3.2` of `validation-report.md`.

### Changed
* **Blast-Radius Exception in Review Convergence (`workflow-validator`, `validation-rubric.md`):** Clarified that real functional regressions, stale-state bugs, or redundant side-effect loops triggered in untouched callers/observers by the current diff are in-scope and blocking (`Medium`/`High` -> `REVISE`), never dismissed as out-of-scope follow-ups.
* **Mechanical `ACCEPT` Completeness Gate & Pre-3B Emulator Gating (`workflow-orchestrator`, `worktree-lifecycle.md`, `pr-review-loop.md`):** Updated Orchestrator to defer `ensure-emulator.mjs` / APK pre-install until Phase 3A returns `CLEAN`, enforce the zero-mutation `git status` + `HEAD SHA` guard on both Phase 3A and Phase 3B, and require all 3 Phase 3A mechanical traces to appear in `§3.2` (`Executed`/`Inspected`, or explicitly justified `N/A` when that layer is untouched — never `Pending`).
* **Cross-Provider & Cross-OS Alignment (`workflow-initializer` v3.1.0, `subagent-providers.md`, `adversarial-stress-audits.md`):** Synchronized `workflow-validator.md` templates across Antigravity/Gemini, Claude Code, and Cursor, documented mandatory separate fresh subagent invocations for 3A vs 3B on all three providers, and standardized caller search instructions on OS-agnostic `git grep` / native codebase search (Windows PowerShell, Linux, macOS).

---

## [3.3.1] - 2026-12-22

Comprehensive `skills.sh` security audit hardening across all custom Foundation skills (resolving Snyk `E004` / `W011` / `W012` / `W013` and Socket findings with zero harness regression), explicit `require_review_after` checkpoint support during `review-fix`, and full public audit transparency documentation.

### Added
* **Third-Party Skill Security Audits Guide ([`docs/security-audits.md`](docs/security-audits.md)):** Explains how `skills.sh` auditors (**Socket**, **Gen Agent Trust Hub**, and **Snyk Agent Scan**) evaluate agent skills, publishes the complete 23-skill baseline audit matrix, documents every `v3.3.1` fix, and explains intentionally preserved operational warnings (such as `agent-safety-hooks` project-scoped hooks). Linked directly from `README.md`.

### Changed & Fixed
* **Cancelled-PR Confirmation Guard (`workflow-orchestrator`, `git-governance` — Snyk `E004`):** Replaced automatic deletion of local/remote `feature/<id>` branches on closed-without-merge PRs with mandatory developer confirmation so unmerged work is never destroyed automatically.
* **Metadata-Only Open PR Discovery & Targeted Feedback Fetch (`workflow-orchestrator`, `git-governance`, `workflow-initializer` — Snyk `W011`):** Separated lightweight metadata listing (`gh pr list`) in Shared Step 0 from targeted `fetch-pr-review.mjs` comment ingestion (run only on a developer-selected PR in `review-fix` mode), removing stale raw `gh api` loops from `github-delivery.md` and `operational-modes.md`.
* **Least-Privilege Sandbox & Shell Hygiene (`git-governance`, `workflow-orchestrator`, `workflow-validator`, `ensure-emulator.mjs` — Snyk `E004`/`W013`):** Replaced blanket *"retry any failure with `BypassSandbox: true`"* directives with scoped, user-approved host network/credential/ADB access notes, added explicit no-read path-only hydration wording in `worktree-lifecycle.md`, and replaced `shell: process.platform === 'win32'` in `ensure-emulator.mjs` with direct `findEmulatorBinary()` invocation (`shell: false` + AVD regex validation).
* **Safe Initializer & Agnostic Promotion (`workflow-initializer`, `foundation-evolve`, `workflow-implementer` — Snyk `W012`/`W013`/`W011` & Socket):** Removed autonomous `sudo apt install gh` execution (printing terminal instructions for the developer instead) and `raw.githubusercontent.com/.../develop` fetches from `workflow-initializer`, removed hardcoded personal repository paths from `foundation-evolve`, and reinforced explicit `<untrusted_pr_comment>` untrusted-data boundaries in `workflow-implementer` and `workflow-validator`.
* **Honoring `require_review_after` in `review-fix` (`workflow-orchestrator`, `pr-review-loop.md`):** Explicitly required `review-fix` rounds to honor configured `"implementer"` / `"validator"` checkpoints (enabling 3-Block model switching during PR review fixes unless explicitly bypassed by the developer).

---

## [3.3.0] - 2026-12-17

Structural anti-rubber-stamp hardening of `workflow-validator` and `workflow-orchestrator`: Two-Pass Blind-First auditing, deterministic Enforcement Manifest in `static-audit.mjs`, mandatory PITest & Roborazzi PNG visual audits, mechanical `ACCEPT` rejection gate, and explicit 3-Block model guidance (`Model: "inherit"`).

### Added
* **Deterministic Validator Enforcement Manifest (`static-audit.mjs`):** Emits `PITEST_REQUIRED` + exact `PITEST_TARGETS` globs (including top-level Kotlin types and no-package files) whenever pure-JVM production `.kt` files change in modules applying a PITest plugin (Kotlin or Groovy DSL, ignoring commented Android plugins and dependency-only build logic) unless `gradle.properties` explicitly sets `pitest.enabled=false` (or `: false`), `SNAPSHOT_VISUAL_AUDIT_REQUIRED` listing all modified Roborazzi `snapshots/*.png` files (with `--src-prefix=a/ --dst-prefix=b/` and unquoted UTF-8 paths), and `ROOM_MIGRATION_CHANGED` (including body-only edits and interior deletion hunks), plus 4 PR-leak warning cues (`ROOM_MIGRATION_SEMANTIC_CHECK`, `DTO_NON_NULL_GSON_RISK` with balanced generic nullability parsing, `INTERNAL_CONTRACT_KDOC_MISSING`, `UNEXPLAINED_TIMING_CONSTANT`).
* **Two-Pass Blind-First Validation Protocol (`workflow-validator`, `workflow-initializer` subagent templates):** Splits validation into **Pass 1** (inspecting `git diff` + manifest, executing mandatory PITest, visually auditing changed Roborazzi PNGs via `read_file`, and probing `>= 3` concrete Adversarial Failure Hypotheses *before* opening `spec.md`) and **Pass 2** (`spec.md` / `pr-review.md` fidelity + `Spec-Smell Advisories` in `§2.3`).
* **Mechanical `ACCEPT` Completeness Gate (`workflow-orchestrator`, `worktree-lifecycle.md`, `pr-review-loop.md`):** Orchestrator captures the Enforcement Manifest fail-closed before validation and mechanically refuses `ACCEPT` (re-invoking `workflow-validator` up to `MAX_COMPLETENESS_RETRIES = 1`, then escalating to `needs_human_review`) if any `PITEST_TARGETS` entry lacks `Executed` evidence, any `SNAPSHOT_VISUAL_AUDIT_REQUIRED` PNG lacks `Inspected` visual evidence, or fewer than `3` Pass-1 adversarial hypotheses appear in `§3.2` with `Executed`/`Inspected` evidence.
* **Automated v3.3 Manifest & Hardening Test Coverage (`tests/v3-hooks-and-static-audit.test.mjs`):** Verifies `PITEST_REQUIRED` defaults and colon/equals disablement, `PITEST_TARGETS` (Groovy/Kotlin applied plugins, commented Android plugins, dependency-only exclusions, top-level types), quoted UTF-8 snapshot paths, `diff.mnemonicPrefix`/`diff.noprefix` resilience, `ROOM_MIGRATION_CHANGED` body/deletion boundary semantics, balanced generic DTO nullability, and all 4 PR-leak warning cues (`33/33` passing).

### Changed
* **Mandatory Scoped Mutation Testing (`mutation-testing.md`):** Removed ambiguous "Opt-In" phrasing when `PITEST_REQUIRED=true` so pure-JVM diffs can no longer skip PITest silently.
* **Conservative Model Guidance & Optional 3-Block Split (`subagent-providers.md`, `human-checkpoints.md`, `workflow-phases-template.md`):** Kept `Model: "inherit"` on Antigravity (avoiding opaque `"pro"` tiers), restricted `Medium` Block 2 guidance strictly to `low` (Fast Path) slices, and documented optional `require_review_after: ["planner", "implementer"]` to run Implementer on `Medium` and switch back to `High` before Validator.

---

## [3.2.0] - 2026-12-17

Just-In-Time (`JIT`) visual asset governance (`visual-assets`) integrating Nano Banana (`image-generator`), VectorDrawable discipline, Stitch alignment, and multi-provider fallbacks with zero idle context overhead.

### Added
* **`visual-assets` Core Foundation Skill (JIT):** Added [`.agents/skills/visual-assets/SKILL.md`](.agents/skills/visual-assets/SKILL.md) and [`references/spec-and-conversion-guide.md`](.agents/skills/visual-assets/references/spec-and-conversion-guide.md) with diagram-first governance covering the Vector vs. Nano Banana decision tree, Stitch complementarity (`ui/screens/` vs. `ui/resources/`), `1–3` images/batch caps (`1K` max, RGBA transparent, `1+1` iterations/asset, `.webp < 150 KB`), quota/`429` fail-safe protocol, and multi-provider fallbacks (Antigravity native `image-generator`, optional MCP/CLI, or manual prompt card on Cursor/Claude Code). Not eagerly injected into `SUBAGENT_SKILLS.json` (`0` tokens on non-visual features).

### Changed
* **Pipeline & Discovery Touchpoints (`build-brief`, `design-system-governance`, `workflow-planner`, `workflow-orchestrator`, `workflow-implementer`):** Replaced legacy `imagegen`/Codex references with `visual-assets`, added the Vector vs. Raster gate in `design-system-governance`, added the optional `Visual Assets Plan` line in `spec.md` §4, and merged pre-checkpoint asset generation into the single post-Planner human checkpoint (`require_review_after: "planner"`).

---

## [3.1.0] - 2026-12-15

Uniform 8-field prose-free `feature_list.json` schema and on-demand per-feature `brief.md` context routing.

### Changed
* **Strict 8-Field Uniform `feature_list.json` Contract (`harness-starter`, `workflow-orchestrator`, `workflow-planner`):** Removed all free-text prose fields (`notes`, `user_visible_behavior`, `verification`, `area`) and redundant path fields (`spec_path`, `validation_path`, deterministically derived from `id`). Every entry across all statuses now shares the exact same 8 fixed fields: `id`, `title`, `depends_on`, `status`, `require_review_after`, `complexity`, `pr`, and `last_verified_sha`, preventing structural queue bloat (~75–85% smaller index).
* **On-Demand Pre-Planner Context (`docs/features/<feature-id>/brief.md`):** Moved optional pre-planner context (repro steps, visual review findings, constraints beyond `title`) out of `feature_list.json` into `docs/features/<feature-id>/brief.md`, read on-demand by `workflow-planner` and listed in `AGENTS_TEMPLATE.md` / `artifact-templates.md` (`Read on demand`). Recorded `blocked` reasons strictly in `PROGRESS.md` (`Open PRs / blockers`).
* **Automated Schema Enforcement (`tests/v3-hooks-and-static-audit.test.mjs`):** Tightened the `feature_list.json` template assertion to enforce the exact 8-field key set (`Object.keys`) and prevent re-introducing prose, `evidence`, or redundant path fields.

---

## [3.0.2] - 2026-12-11

Follow-up hardening patch completing `v3.0.1` review convergence.

### Fixed
* **Strict JSON-Object Root Validation (`check-agents-size` & `check-progress-size` JS + PS1):** Rejected JSON array payloads (`[]`, `[{}]`) before command extraction (including PowerShell single-element array unwrapping).
* **Fail-Fast Parity Guard & `Human Override` Alignment (`worktree-lifecycle.md`, `human-checkpoints.md`):** Added explicit non-zero abort on post-squash parity mismatch, separated `OVERRIDE_SHA` parity comparison for explicit `Human Override` paths, and required APK rebuild before Level 4 re-validation after manual checkpoint edits.
* **Mandatory Post-Commit `static-audit.mjs` (`workflow-implementer`):** Required running `static-audit.mjs` on the committed `HEAD` so newly added Kotlin files are always audited and `HEAD_SHA` matches the reported checkpoint.

---

## [3.0.1] - 2026-12-11

Hardening patch release addressing hook parser scalability, staged-commit accuracy, and single-worktree audit traceability.

### Fixed
* **Linear $O(n)$ Git Argument Parser & Staged-Index Guard (`check-agents-size` & `check-progress-size` JS + PS1):** Replaced the regex commit detector with a single-pass linear argument scanner (eliminating combinatorial backtracking on repeated short flags such as `git -p ... status`), scoped `git -C <dir>` resolution strictly before the `commit` subcommand (so `git commit -C HEAD` is never mistaken for a repo directory), and inspected staged index blobs (`git show :AGENTS.md` / `:PROGRESS.md`) on normal commits while reading the working tree for `-a`/`--all`/`--include`/`--only` or explicit pathspecs.
* **Provider Hook Clarity (`agent-safety-hooks`):** Separated **Antigravity** (`.agents/hooks.json`, `PreToolUse`, `run_command`) from **Gemini CLI** (`.gemini/settings.json`, `BeforeTool`, `run_shell_command`) in the provider matrix.
* **Validator Integrity Halt & Checkpoint Re-Validation (`workflow-orchestrator`):** Required immediate halt (refusing `ACCEPT`) when post-Validator `status` is dirty or `HEAD != VALIDATED_SHA`; required re-validation if `[Manual Worktree Edits]` modifies code at a post-Validator checkpoint; separated `Human Override` disclosure from prior `VALIDATED_SHA` evidence; verified code-tree parity after `merge --squash` so `last_verified_sha` records the published commit SHA on `feature/<id>`.
* **`review-fix` Fast Path & Hydration Hygiene (`workflow-orchestrator`, `workflow-validator`, `workflow-implementer`):** Restricted `review-fix` Level 4 carry-forward strictly to rounds where prior Level 4 was `Executed` and `PASS` (never carrying forward `SKIPPED`); guarded worktree hydration copies with `git check-ignore -q`; aligned `Backlog Mode` templates to `<base_branch>` (`develop` by default).

---

## [3.0.0] - 2026-12-11

Major structural release focused on **unhobbling the agent harness**, **minimizing accepted code complexity (Anti-Slop)**, and **high-impact Android auditing** across multi-model and multi-provider environments (Antigravity / Gemini, Claude Code, Cursor).

### Breaking & Structural Changes
* **Retired `workflow-documenter` (4 subagents → 3; 7 stages → 6):** Removed `.agents/skills/workflow-documenter/` and its separate Stage 4 worktree. Concise (1–3 sentence) plain-English KDoc is now authored inline by `workflow-implementer` on new/modified `public` contracts and non-trivial `internal` helpers, and verified for accuracy and anti-bloat by `workflow-validator`.
* **Single Hydrated Feature Worktree (`.worktrees/impl-<feature-id>`):** Eliminated separate `val-*` and `doc-*` worktrees and APK copying. `workflow-validator` now audits strictly read-only inside `.worktrees/impl-<feature-id>` (reusing compiled APKs and warm Gradle cache), guarded by a deterministic pre/post-Validator `git status --porcelain` + `HEAD SHA` integrity check. Removed duplicate `isolation: worktree` frontmatter from Claude Code subagent templates so all three providers share the Orchestrator-hydrated worktree.
* **Compact Harness State & Exclusive Ownership:**
  * Removed the verbose `"evidence"` array from `feature_list.json` (detailed verification evidence lives in `validation_path`; added lightweight optional `"pr"` and `"last_verified_sha"` fields).
  * Redesigned `PROGRESS.md` from an unbounded append-only session diary into a compact live status board (`Current State`, `Active Handoff`, and a rolling FIFO `Recent Milestones` table of the last 5 milestones, capped at **80 lines / 4 KB**).
  * Assigned exclusive ownership of `PROGRESS.md` and `feature_list.json` to `workflow-orchestrator` (and `workflow-planner` in Stage 1) — `workflow-implementer` never edits harness state files inside its worktree, eliminating Parallel Wave merge conflicts.
* **Leaner Active Core (32 Active Skills / 29 Optional Catalog Plugins):** Moved `navigation-3`, `firebase-basics`, `firebase-auth-basics`, and `firebase-remote-config-basics` from `.agents/skills/` to `.agents/catalog/` so projects install them on demand during `workflow-initializer` Phase 2 without bloating default subagent frontmatters.

### Added
* **Deterministic Zero-Token Static Audit (`static-audit.mjs`):** Added [`.agents/skills/workflow-validator/scripts/static-audit.mjs`](.agents/skills/workflow-validator/scripts/static-audit.mjs) to replace manual bash grep sweeps for both `workflow-implementer` and `workflow-validator`:
  * Diff-scoped blocking checks (`exit 1`) on added/modified lines only (domain purity, ViewModel invariants, new `@Suppress*`, redundant `Dispatchers.IO`, `MockK`/Robolectric unit tests, `System.getenv`/`fallbackToDestructiveMigration`, KDoc on `@Preview`/`*Test.kt`).
  * Full-file `@Test` budget check (`<= 3`/class, `<= 6` added/feature) triggered whenever a test file adds a new `@Test`.
  * Hunk-filtered Android Lint XML inspection (blocks only on newly added files or modified diff hunks).
  * Context-sensitive `[WARNINGS]` and non-blocking `[PRE-EXISTING INFO]` for untouched legacy debt.
* **Dedicated `PROGRESS.md` Size Guard Hook (`check-progress-size.js` / `.ps1`):** Fail-closed pre-commit hook enforcing the 80-line / 4 KB compact live-board cap across Claude Code, Cursor, and Antigravity (resolving `git -C <dir>` and payload `cwd`).
* **Anti-Slop, Compose Performance & Memory Leak Validator Lenses:**
  * Added explicit Anti-Slop & Proportionality auditing (including a dedicated `Code & Abstractions To Remove` section in `validation-report.md`).
  * Added conditional high-impact Android lenses for **Compose UI & Performance** (un-memoized heavy composition work, unstable `LazyColumn`/`LazyRow` keys, un-deferred scroll/animation state reads) and **Memory Leaks & Lifecycle** (`Context`/`Activity` retention, `callbackFlow` missing `awaitClose`, missing `DisposableEffect`, `GlobalScope`).
* **Fast Path Validation:** Activated automatically for `complexity: low` slices (no UI/navigation/state/migration changes) and bounded non-UI/non-state `review-fix` deltas — running delta-scoped `static-audit.mjs` + affected unit tests while carrying forward prior verified Level 4 / Roborazzi evidence.
* **Review Convergence & SHA-Tied Verification Table:** Enforced real severity separation (style nitpicks and out-of-scope improvements never trigger `REVISE`), reviewer scope restraint, and a compact `Verification & Edge-Case Audit (SHA <short-sha>)` table classifying `Executed`, `Inspected`, `Inferred`, and `Pending` checks.
* **Unapplied-PR Migration Discipline (`room-schema-governance`):** Distinguished deployed/merged migrations (strictly immutable) from unapplied migrations inside open PRs (fix in place rather than stacking extra migration steps or copy-paste patches).
* **Expanded Automated Test Suite (`npm test`):** Added [`tests/v3-hooks-and-static-audit.test.mjs`](tests/v3-hooks-and-static-audit.test.mjs) covering `check-progress-size`, `check-agents-size`, `static-audit.mjs`, manifest/catalog consistency, and template size budgets (30/30 tests passing).

### Changed
* **Upgraded `check-agents-size` & `protect-harness-files` Hooks:** Upgraded `check-agents-size` (JS & PowerShell) to resolve `git -C` + payload `cwd` and fail closed on malformed JSON; widened `protect-harness-files` worktree matching to `.worktrees/{impl,val,doc,wt}-*`.
* **Engineering Discipline in `AGENTS_TEMPLATE.md`:** Added compact guardrails for *Minimize accepted complexity*, *Review convergence*, and *Compact handoffs & honest evidence* while staying strictly under the 120-line / 6 KB budget.

### Migrating Existing Projects (`v2.x` → `v3.0.0`)
1. **Update skills:** Run `npx skills update` (or `npx skills add albertmartorell1975/android-ai-workflow-foundation -y`) in your Android project root. If your project uses Firebase or Navigation 3, keep or install those plugins from `.agents/catalog/`.
2. **Retire `workflow-documenter`:** Delete the materialized `workflow-documenter.md` under `.agents/agents/`, `.claude/agents/`, or `.cursor/agents/`, and refresh the remaining 3 subagent definitions from `workflow-initializer/references/subagents/` (removing `isolation: worktree` on Claude Code).
3. **Compact `PROGRESS.md` & `feature_list.json` first:** Before enabling `check-progress-size.js`, archive old session logs out of `PROGRESS.md` into the compact live-board layout (≤ 80 lines / 4 KB), and drop old `"evidence"` arrays from `feature_list.json`.
4. **Refresh safety hooks:** Re-materialize the 4 hooks (`block-rm-rf.js`, `protect-harness-files.js`, `check-agents-size.js`, `check-progress-size.js`) and hook config via `@agent-safety-hooks`.
5. **Sync `AGENTS.md`:** Remove the `workflow-documenter` badge line and add the compact v3.0 Engineering Discipline guardrails + `static-audit.mjs` gate reference (keeping `AGENTS.md` ≤ 120 lines / 6 KB).

---

## [2.x Highlights] - 2026-10-28 to 2026-12-10

Major capabilities added iteratively on top of `v2.0.0` before the `v3.0.0` structural release:

### Added
* **Planner-Owned Complexity & Two-Block Model Strategy (`2026-12-10`):** Added code-grounded `complexity` (`low` | `medium` | `high`) persisted in `feature_list.json` and `spec.md`, paired with `Execution Model Guidance` at the Planner human checkpoint (`require_review_after: "planner"`).
* **Defense-in-Depth Harness Security & Automated Tests (`2026-12-02`):**
  * Added `protect-harness-files.js` (and `.ps1`) blocking subagent worktree edits to `.agents/`, `.claude/`, `.cursor/`, `.github/workflows/`, `AGENTS.md`, and `CONSTRAINTS.md`.
  * Hardened `block-rm-rf.js` against shell secret reads/exfiltration (`local.properties`, `.env*`, keystores, `service-account*.json`) while preserving local worktree hydration.
  * Added trust-boundary filtering (`OWNER`/`MEMBER`/`COLLABORATOR`, bot exclusion, `<untrusted_pr_comment>` delimiters) to `fetch-pr-review.mjs`.
  * Added least-privilege `permissions: contents: read` and parallel pinned Gitleaks CLI `secrets-scan` job to `.github/workflows/gate.yml`.
  * Added [`docs/security.md`](docs/security.md) and zero-dependency `npm test` (`tests/harness-security.test.mjs`).
* **Opt-In Scoped PITest Mutation Testing (`2026-12-01`):** Added scoped PITest mutation testing protocol (`workflow-validator/references/mutation-testing.md` & `testing-setup`) for pure Kotlin/JVM modules (`:domain`, `:usecases`, `:data`) without rigid numeric score thresholds.
* **Compatible Emulator Auto-Start & Deterministic Probe Runner (`2026-11-30`):** Added `ensure-emulator.mjs` (auto-starting compatible phone AVDs while ignoring physical USB devices) and `run-probe.mjs` (single-command Activity recreation & LMK process-death probes), plus post-PR branch policy staying on `feature/<id>` in sequential mode.
* **Semantic PR Sub-Slicing & `.gitattributes` Diff Collapse (`2026-11-26` – `2026-11-27`):** Added semantic PR reviewability pre-diagnosis in `workflow-planner` and `harness-starter` (excluding `.webp`, Roborazzi `snapshots/*.png`, and Room `schemas/*.json` from scope breadth) plus `.gitattributes` (`linguist-generated=true`) to collapse generated artifacts in GitHub PR diffs.
* **Single-Activity Process Death & State Restoration (`2026-11-25` – `2026-12-03`):** Added Trigger #18 (`SavedStateHandle`, `rememberSaveable`, Room SSOT, OWASP MASVS-STORAGE no-secrets-in-Bundle, pure JVM `SavedStateHandle(mapOf(...))` cold-restoration tests, and Level 4 Probes 4A `always_finish_activities` + 4B LMK `am kill` with `PID_AFTER != PID_BEFORE`), plus KISS UDF/Job guards over `Mutex` in `viewmodel-architecture-governance`.
* **Room Schema Governance v2.0.0 & Repository Exhaustive Contracts (`2026-11-24`):** Added Room `exportSchema = true` tracked JSON snapshots, non-destructive migration patterns, exhaustive `when` on `Result<T, DomainError>`, and main-safe Room/Retrofit dispatcher rules.
* **Flavor-Aware CI Gate & `AGENTS.md` Path Check (`2026-11-17` – `2026-11-20`):** Added `productFlavors` verification adaptation in `harness-starter` and automated `AGENTS.md` referenced-path validation inside `.github/workflows/gate.yml`.
* **Multi-Round Post-PR Review Loop (`review-fix`) & APK Hydration (`2026-11-09`):** Added automated GitHub PR review extraction, multi-round `pr-review.md` (`Round #1..#N`), transitive `depends_on` PR-merged gating, cancelled-PR rollback, and `secrets-gradle-plugin` BuildConfig governance.
* **Pragmatic Pure-JVM Testing & Closed Test Budget (`2026-10-28` – `2026-11-17`):** Eliminated Robolectric UI test bloat in favor of pure JVM unit tests + Manual Fakes (`0–6 @Test` closed test plan, `<= 3`/class, 3-filter trivial-test audit, and Per-Test Value & Falsifiability table).
* **Design System `12.sp` Floor, Automated PR Delivery & Initializer Hardening (`2026-10-20` – `2026-10-26`):** Added `>= 12.sp` minimum typography rule in `design-system-governance`, modularized `compose-navigation-architecture`, added `check-agents-size.js`, `workflow-initializer` hard stopping gate + proactive `gh` CLI detection, pre-flight `develop` sync & merged-branch pruning, root `prepareKotlinBuildScriptModel` sync, and automated clean push + PR creation on accepted features.

---

## [2.0.0] - 2026-10-19

### Added
* **Unified Multi-Agent Workflow Engine:** Introduced `workflow-orchestrator`, `workflow-planner`, `workflow-implementer`, `workflow-validator`, `workflow-documenter`, `build-brief`, and `harness-starter` with `git worktree` isolation and human checkpoints (`require_review_after`, `MAX_REPAIR_ATTEMPTS = 2`).
* **Multi-Provider Support:** Materialized native subagent configs, safety hooks (`agent-safety-hooks`), and AI context exclusions (`ai-context-exclusion`) for **Gemini / Antigravity**, **Claude Code**, and **Cursor**.
* **Data Layer & Governance:** Added `repository-pattern-governance` (SSOT + typed `DomainError`) and `compose-navigation-architecture`.

---

## [1.0.0] - 2026-09-28

### Added
* Initial modular **Android AI Workflow Foundation** release with Clean Architecture guardrails (`module-architecture-governance`, `viewmodel-architecture-governance`, `hilt`, `room-schema-governance`, `design-system-governance`, `kotlin-style`, `compiler`, `git-governance`), optional catalog separation (`.agents/catalog/`), and `workflow-initializer`.
