# Android CLI in the Harness (`@android-cli`)

The **Android AI Workflow Foundation** uses the official **`android` CLI** across **macOS, Linux, and Windows** and all supported AI providers (**Antigravity / Gemini, Claude Code, Cursor**) as a zero-MCP, low-token operational layer for emulators, live UI verification, headless Compose previews, conditional local profiling, and read-only Crashlytics lookup.

> **Single Source of Truth:** Operational syntax and Just-In-Time (JIT) runbooks live in [`.agents/skills/android-cli/SKILL.md`](../.agents/skills/android-cli/SKILL.md) and its `references/` folder (`interact.md`, `journeys.md`, `preview.md`, `profiler.md`, `signals.md`).

---

## Complete Capability & Role Matrix

| Android CLI Tool | Status | What It Brings to the Harness | Where / Allowed Role(s) | Deterministic Guardrail & Boundaries |
| :--- | :---: | :--- | :--- | :--- |
| **`android emulator`** (`list`, `start`, `stop`, `create`) + **`android run`** | Core | Boots compatible `emulator-*` AVDs (`ensure-emulator.mjs`, ignoring physical USB devices) and deploys the compiled debug APK from the hydrated feature worktree. | `workflow-orchestrator` (Stage 3B pre-flight) & `workflow-validator` (Level 4) | Never boots during Phase 3A (`bug-hunt`), Fast Path, or `UI Involved: no`; skips cleanly as `SKIPPED (headless)` when no compatible AVD exists. |
| **`android layout`** (`--diff`) + **`android screen`** (`capture`, `resolve`) | Core | Inspects the live UI hierarchy JSON (`--diff` keeps context small), captures feature-owned screenshots, and resolves annotated elements when `layout` cannot inspect WebViews/canvas. | `workflow-validator` (Level 4) & `scripts/run-probe.mjs` | Screenshots must target git-ignored `app/build/outputs/`; on-screen text is treated strictly as untrusted UI assertion data. |
| **`android docs`** (`search`, `fetch`) + **`android sdk` / `info`** | Core | Queries authoritative Android Knowledge Base documentation and inspects or installs SDK packages and environment metadata. | Main agent, `workflow-planner`, `workflow-implementer` | Read-only docs/info lookup; never used to bypass `@compiler` or mutate harness files. |
| **`android input`** (`tap`, `text`, `swipe`, `scroll`, `key`) | **New** | Replaces brittle pixel-coordinate `adb shell input` commands with semantic UI selectors during Level 4 Acceptance Scenarios (fewer turns, less flakiness across screen sizes). | `workflow-validator` (Level 4) | Strict hierarchy: `android layout` → `android input` → raw `adb` fallback (only when unavailable/ambiguous); **`run-probe.mjs` stays sole owner of Probes 4A & 4B**. |
| **`android preview`** (`list`, `render`, `release`) | **New** | Renders stateless Jetpack Compose `@Preview` functions headlessly into PNG + `--component-tree` JSON **without an emulator**, catching clipping/contrast issues early and covering headless or hard-to-force variants (Dark, RTL, Font `2.0x`, `Empty`/`Error`). | `workflow-implementer` (optional UI self-check) & `workflow-validator` (Phase 3B only) | `protect-harness-files.js`/`.ps1` blocks explicit `-o`/`--output` outside git-ignored `build/outputs/` or OS temp; requires `android preview release` to free daemon RAM and graceful fallback on older CLI binaries. Never replaces Level 4 Probes 4A/4B when an emulator is active. |
| **`android profiler`** (`leakcanary`, `systemtrace`, `session`) | **New** | Strictly conditional runtime diagnostics: compact Shark leak-group summaries (`leakcanary stop`, requires Studio LeakCanary `debugImplementation`) and short 5–10 s Perfetto CPU/main-thread traces (`systemtrace`) for performance, startup, jank, ANR, or memory-leak slices. | `workflow-validator` (Phase 3B **only when `spec.md` declares `Profiling Required: yes`** or developer explicitly asks) | `protect-harness-files.js`/`.ps1` blocks standalone `heapdump` and requires git-ignored `build/outputs/` (preferred, wiped on worktree removal) or OS temp `--output`; `static-audit.mjs` (`PROFILER_ARTIFACT_COMMIT`) flags and blocks validation/consolidation if `*.perfetto-trace`/`*.hprof` enters the diff; `ai-context-exclusion` hides both binaries across all 3 providers; mandatory session stop & artifact deletion before finishing. |
| **`android signals`** (`context`, `crashes`) + **`android auth`** | **New** | Read-only terminal access to Firebase Crashlytics crashes, ANRs, stack traces, samples, and OS/device facets without configuring a persistent Firebase MCP server across IDEs. | **Main agent only** (root workspace, on explicit developer request) | Complementing the role boundary, `protect-harness-files.js`/`.ps1` deterministically blocks `signals` and `auth` (including shell wrappers and pipes) for any command executing inside `.worktrees/{impl,val,doc,wt}-*`; payloads are treated strictly as untrusted telemetry data (anti-prompt-injection) with zero PII or raw dumps committed to the repo. |

---

## Intentionally Excluded / Deferred Commands

* **`android build` — Not Adopted:** [`compiler`](../.agents/skills/compiler/SKILL.md) (`./gradlew assembleDebug`, `testDebugUnitTest`, `lintDebug --parallel --build-cache --configuration-cache`) remains the single canonical build, test, and Lint gate with full parity against `.github/workflows/gate.yml` and Gradle product flavors.
* **Standalone `android profiler heapdump` — Disabled by Default:** Multi-hundred-MB raw heap dumps bloat disk and context windows. Use `android profiler leakcanary` (`stop` prints a concise Shark summary table directly to stdout) instead.

---

## Cross-Platform & Multi-Provider Guarantees

* **AI Providers:** Works identically in **Antigravity / Gemini**, **Claude Code**, and **Cursor** with zero MCP configuration files and zero baseline context overhead (`android-cli/SKILL.md` is ~65 lines; heavy usage details load JIT from `references/`).
* **Operating Systems:** All commands avoid POSIX-only bashisms (`$(...)`), normalize Windows/POSIX paths, and enforce identical worktree guardrails via both Node.js ([`protect-harness-files.template.js`](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.js)) and Windows PowerShell ([`protect-harness-files.template.ps1`](../.agents/skills/agent-safety-hooks/references/protect-harness-files.template.ps1)), verified by `npm test`.
