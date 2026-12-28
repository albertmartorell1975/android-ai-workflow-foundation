# Feature Validation Rubric & Report Template (`workflow-validator`)

Return this structured evaluation directly to **`workflow-orchestrator`** (which persists it to `docs/features/<feature-id>/validator/validation-report.md`). Never write or edit repository files from `workflow-validator`.

---

## 1. Evaluation Rubric

| Category | Question | Pass Signal | Fail Signal |
| :--- | :--- | :--- | :--- |
| **Level 1: Spec, Behavior & Anti-Slop** | Does the implementation satisfy `spec.md` with the smallest correct solution and zero slop? | All `Given/When/Then` scenarios and UI states (`Loading`, `Error`, `Empty`, `Success`) work with real logic; proportionate diff; zero speculative abstractions or stacked patches. | Missing/stubbed behavior, unchallenged spec-smells, over-engineering/bloat, or KDoc drift/forbidden-zone KDoc. |
| **Level 2: Scope & Security** | Did changes stay strictly within `<feature-id>` (`WIP=1`, zero piggybacking) and pass Android AppSec checks? | Only justified files changed (`.webp`, Roborazzi `snapshots/*.png`, Room `schemas/*.json` verified for parity); exported components, Intents, storage, and `BuildConfig` secure. | Unplanned files, piggybacked refactors, unprotected exported components, Intent redirection, hardcoded secrets, or PII logged. |
| **Level 3: `static-audit`, Tests, Architecture, Perf & Memory** | Do `static-audit.mjs`, scoped `@compiler`/Lint XML, pure JVM tests, Architecture/Process Death, and conditional Compose Perf & Memory lenses pass? | `static-audit.mjs` exits `0`; Lint XML clean on new/modified hunks; tests pass Value & Falsifiability Audit within `0–6` budget; all blocking Architecture, Process Death (#18), Compose Perf, and Memory Leak checks pass. | Any `static-audit.mjs` blocker, Lint warnings on modified hunks, blocking Architecture/Perf/Memory/Process Death violation, or `DELETE`/`CONSOLIDATE` test. |
| **Level 4: Runtime & Process Death (`@android-cli`)** | Were runtime flows and Probes 4A/4B verified on emulator when required (or cleanly carried forward on Fast Path)? | Acceptance Scenarios + Probe 4A + Probe 4B (`PID_AFTER != PID_BEFORE`) pass via `run-probe.mjs` across all touched stateful screens/states (§3.3), OR `Carried forward` / `N/A (Fast Path)` / `SKIPPED (headless)`. | Crash, broken flow, lost state after recreation or LMK kill, `TransactionTooLargeException`, omitted touched stateful screen, or unreset `always_finish_activities`. |

> **Documentation Scope**: Do NOT raise `REVISE` for un-updated `ARCHITECTURE.md` / `README.md` / `spec.md` `[x]` checkboxes (owned by `workflow-orchestrator` in Stage 4 Consolidation). **DO** check inline KDoc in the diff for factual accuracy (zero drift) and zero forbidden-zone bloat (`@Preview`, `*Test.kt`, `private`, DTOs).

---

## 2. Severity Levels & Convergence Rules

### Severity Separation
- **Critical (Blocking -> `revise`/`block`)**: Crash, data loss, security vulnerability, memory leak, build failure, or fundamentally wrong behavior.
- **High (Blocking -> `revise`)**: Failing Acceptance Scenario, missing/broken/tautological tests, Process Death loss (#18), Clean Architecture/DIP/SSOT breach, or Compose performance regression.
- **Medium (Blocking -> `revise`)**: `static-audit.mjs` blocker, unjustified `@Suppress*`, redundant `Dispatchers.IO`, dead code, material over-engineering/slop, KDoc drift or forbidden-zone KDoc, or unhandled edge-case bug.
- **Low (Non-Blocking — NEVER triggers `revise`)**: Minor style/naming preference, member ordering, cross-OS advisory, or optional improvement outside `<feature-id>` scope. Record strictly under `Follow-ups & Non-Blocking Observations`.

### Review Convergence Rules
- Your recommendations are also scope: **never** demand unrelated out-of-scope hardening or refactors as a condition for `accept`.
- **Blast-Radius Exception**: A concrete functional regression, stale-state bug, or redundant side-effect loop triggered in an **untouched caller or observer** by the current diff IS in-scope and blocking (`Medium`/`High` -> `REVISE`), provided it cites exact `file:line`, concrete realistic trigger, and observable broken outcome.
- **Never** reopen previously resolved findings without new evidence tied to the current commit SHA.
- Escalate non-converging loops or disproportionate diff growth to the human developer.

### Verdict Rules
- **Phase 3A (`mode: bug-hunt`)**:
  - **`PHASE_3A_VERDICT: CLEAN`**: All 3 mandatory mechanical traces (`Untouched-Caller Ripple Trace`, `SDK Callback & Failure-Path Trace`, `State/Data Continuity & Preview Trace`) completed (`Executed`/`Inspected`, or explicitly justified `N/A` when that layer is untouched — never `Pending`) with zero concrete `Critical`/`High`/`Medium` failure chains. Proceeds to Phase 3B.
  - **`PHASE_3A_VERDICT: REVISE`**: At least one concrete, realistic failure chain (`file:line` + trigger + observable broken outcome) found. Short-circuits directly to Stage 2 Repair Brief without running Phase 3B Gradle/Roborazzi/emulator checks.
- **Phase 3B (`mode: qa-verify`)**:
  - **`accept`**: Zero `Critical`, `High`, or `Medium` findings; SHA-tied `Verification & Edge-Case Audit` table (§3.2) populated with honest `Executed`/`Inspected`/`Inferred`/`Pending` statuses **including all 3 Phase 3A mechanical traces each marked `Executed`/`Inspected` (or explicitly justified `N/A` when that layer is untouched — never `Pending`)**; scoped PITest `Executed` for **every** target in `PITEST_TARGETS` whenever `static-audit.mjs` reports `PITEST_REQUIRED=true`; **every** PNG in `SNAPSHOT_VISUAL_AUDIT_REQUIRED` visually `Inspected` via `read_file`; Level 4 Matrix (§3.3) populated when Level 4 ran on stateful UI. *(Orchestrator mechanically rejects `ACCEPT` — bounded by `MAX_COMPLETENESS_RETRIES = 1`, then escalates to `needs_human_review` — if any of these manifest gates are omitted or partial.)*
  - **`revise`**: Fixable blocking findings exist. Include a minimal, surgical `Implementation Repair Brief` (§4).
  - **`block`**: Fundamental architectural/security blocker, wrong feature, missing spec, or unsafe repo state.

---

## 2.5 Mandatory Phase 3A Output Format (`mode: bug-hunt`)

Return this compact structure directly to `workflow-orchestrator` (never write files):

```markdown
🟢 / 🔴 `[VALIDATOR · workflow-validator · Phase 3A: bug-hunt]`
- **PHASE_3A_VERDICT**: `CLEAN` | `REVISE`
- **Reviewed SHA**: `<short-sha>`

### Mandatory Mechanical Traces
1. **[Trace 1 — Untouched-Caller Ripple Trace]** (`Executed` / `Inspected` / `N/A — <reason>`): `<PASS / FAIL — exact callers/observers searched & checked>`
2. **[Trace 2 — SDK Callback & Failure-Path Trace]** (`Executed` / `Inspected` / `N/A — <reason>`): `<PASS / FAIL — exact catch/else/return/callbacks audited>`
3. **[Trace 3 — State/Data Continuity & Preview Trace]** (`Executed` / `Inspected` / `N/A — <reason>`): `<PASS / FAIL — migrations, REPLACE vs UPDATE, SavedStateHandle, @Preview wrappers>`

### Blocking Failure Chains *(Required only if `REVISE` — omit if `CLEAN`)*
1. **[<Severity>] `<file:line>`** — **Trigger:** `<concrete input/lifecycle/error>` → **Broken outcome:** `<observable defect>` → **Smallest fix:** `<minimal surgical fix>`

### Non-Blocking Notes / Spec-Smell Advisories *(Optional — never triggers `REVISE`)*
- <None or concise low-priority notes>
```
*(If `PHASE_3A_VERDICT` is `REVISE`, append the standard `## 4. Implementation Repair Brief` block below.)*

---

## 3. Mandatory Output Structure (Returned to `workflow-orchestrator`)

```markdown
# Validation Report: <feature-id>

> 🟢 / 🔴 **Validator**: `[VALIDATOR · workflow-validator]`
> **Verdict**: `accept` | `revise` | `block`
> **Reviewed SHA**: `<short-sha>`
> **Mode**: `Full 4-Level` | `Fast Path` (`complexity: low` / bounded `review-fix`)
> **Spec Contract**: `docs/features/<feature-id>/spec.md`
> **Iteration**: <1, 2, ...>

---

## 1. 4-Level Validation Matrix

| Validation Level | Status (`PASS` / `FAIL` / `SKIPPED` / `FAST-PATH`) | Summary & Evidence |
| :--- | :--- | :--- |
| **1. Spec Contract, Behavior & Anti-Slop** | `PASS` / `FAIL` | <Given/When/Then fidelity, diff proportionality, KDoc accuracy, UI asset checks> |
| **2. Security & Scope Discipline** | `PASS` / `FAIL` | <`android-intent-security`, secrets, boundary inputs, `WIP=1` scope check> |
| **3. `static-audit`, Compiler/Tests, Architecture, Perf & Memory** | `PASS` / `FAIL` | <`static-audit.mjs` exit/counts, scoped `@compiler` + Lint XML, Architecture/Process Death (#18), conditional Compose Perf & Memory lenses, Pure JVM tests & opt-in PITest> |
| **4. Runtime, Activity Recreation & Process Death** | `PASS` / `FAST-PATH` / `SKIPPED` / `FAIL` | <Emulator flows + Probes 4A/4B across touched stateful screens (§3.3), `Carried forward from <prev_sha>`, or `SKIPPED (headless)`> |

---

## 2. Findings

### 2.1 Blocking Findings (Critical / High / Medium)
*(If Verdict is `accept`, write: "No blocking findings identified.")*

#### Finding 1: <Short Descriptive Title>
* **Severity**: `Critical` | `High` | `Medium`
* **File / Evidence**: `<path/to/File.kt#L10-L25 or command output>`
* **Why it matters**: <Impact on correctness, architecture, security, performance, memory, or complexity>
* **Smallest correct fix**: <Concrete minimal change required>
* **Verification after fix**: `<Exact command or test class>`

### 2.2 Code & Abstractions To Remove (Anti-Slop)
*(List dead code, speculative wrappers, redundant helpers, or forbidden-zone KDoc that should be deleted/simplified. Write "None — diff is minimal and proportionate." if clean.)*

### 2.3 Follow-ups, Spec-Smell Advisories & Non-Blocking Observations (Low / Out-of-Scope)
*(Never triggers `REVISE`. Record minor naming/style observations, cross-OS advisories, Phase 3A `Spec-Smell Advisories` where `spec.md` itself may have a blind spot, or out-of-scope non-crash follow-ups for human review. Write "None." if genuinely zero. NEVER bury an ANR or crash here — use Section 2.4.)*

### 2.4 ⚠️ Runtime Anomalies (Pre-Existing / Out-of-Scope ANRs & Crashes)
*(MANDATORY whenever Level 4 runs. If zero crashes and zero new/pre-existing app ANRs or DropBox anomalies were observed, write: "None — 0 crashes and 0 ANR/DropBox entries observed." Whenever ANY ANR, crash, or `data_app_anr` DropBox entry was observed — even if 100% pre-existing and out-of-scope — list it prominently here with: Timestamp, PID, Subject, key main-thread stack frame `file:line`, scope justification, and recommended follow-up feature/action. `workflow-orchestrator` MUST surface this block directly in its user-facing Output Report.)*

---

## 3. Security Assessment Summary
* **Status**: `No issues found` | `Notes recorded` | `Blocking security findings`
* **Details**: <Concise summary of `android-intent-security`, secrets, storage, and boundary validation>

---

## 3.1 Per-Test Value & Falsifiability Audit *(Required when `*Test.kt` added/modified)*

| `@Test` | Subject & Real Complexity | Production Line That Breaks If Inverted | Verdict (`KEEP` / `CONSOLIDATE` / `DELETE`) |
| :--- | :--- | :--- | :--- |
| `<ClassTest.method>` | `<Branch / Math / Error Mapping / State Machine>` | `<File.kt#L..>` | `KEEP` / `CONSOLIDATE` / `DELETE` |

*(If no `*Test.kt` files were added/modified, write: "N/A — 0 unit tests added/modified.")*

---

## 3.2 Verification & Edge-Case Audit (SHA `<short-sha>`) *(Mandatory before `accept` — must include all 3 Phase 3A Mechanical Traces)*

| Check / Mechanical Trace Probed | Verification Type (`Executed` / `Inspected` / `N/A` / `Inferred` / `Pending`) | Result | Concise Evidence |
| :--- | :---: | :---: | :--- |
| `static-audit.mjs --base <ref>` | `Executed` | `PASS` | `0 blockers, N warnings, PITEST_REQUIRED=..., SNAPSHOT_VISUAL_AUDIT_REQUIRED=... @ <short-sha>` |
| `[Phase 3A · Trace 1 — Untouched-Caller Ripple Trace]` | `Executed` / `Inspected` / `N/A` | `PASS` / `FAIL` / `N/A` | `<Untouched observers/callers searched & verified or justified N/A>` |
| `[Phase 3A · Trace 2 — SDK Callback & Failure-Path Trace]` | `Executed` / `Inspected` / `N/A` | `PASS` / `FAIL` / `N/A` | `<Exact catch/else/return/SDK callbacks verified or justified N/A>` |
| `[Phase 3A · Trace 3 — State/Data Continuity & Preview Trace]` | `Executed` / `Inspected` / `N/A` | `PASS` / `FAIL` / `N/A` | `<Legacy rows, REPLACE vs UPDATE, SavedStateHandle, @Preview wrappers verified or justified N/A>` |

---

## 3.3 Level 4 Process Death & Recreation Matrix *(Required when Level 4 runs on stateful UI)*

| Screen / Destination & Active State | Probe 4A (Activity Recreation) | Probe 4B (LMK `am kill` + Recents) | Logcat & Restored UI Evidence |
| :--- | :---: | :---: | :--- |
| `<Route / Screen + active state>` | `PASS` / `FAIL` | `PASS` / `FAIL` | `<Zero crashes, PID_AFTER != PID_BEFORE, exact state restored>` |

*(If Fast Path, `SKIPPED (headless)`, or `N/A — stateless/non-UI slice`, state why and cite prior verified SHA when carried forward.)*

---

## 4. Implementation Repair Brief *(Required only when Verdict is `revise` or `block`)*

```text
MODE: REPAIR PASS (Iteration <N>)
TARGET WORKTREE: .worktrees/impl-<feature-id>
BLOCKING ITEMS TO FIX (SMALLEST CORRECT CHANGE ONLY):
1. [<Severity>] <File:Line> — <Exact fix required>
VERIFICATION TO RE-RUN:
- node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<feature-id>
- <Exact Gradle / test command>
DO NOT expand scope or refactor unrelated code.
```
```
