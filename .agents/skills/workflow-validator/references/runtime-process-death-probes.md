# Level 4 Runtime, Activity Recreation & Process Death Probes (`workflow-validator`)

Execute this runbook whenever `spec.md` declares `UI Involved: yes` and a compatible `emulator-*` is active and reachable via local ADB in the current environment (resolved/auto-started by `workflow-orchestrator` via `ensure-emulator.mjs`, strictly excluding physical USB devices). If no compatible emulator is reachable (or `UI Involved: no`), record Level 4 as `SKIPPED (headless)` and note that behavior was verified via Pure JVM tests, static Trigger #18 audit, and `@Preview`s—never attempt to bypass environment or sandbox restrictions. This never blocks the pipeline.

---

## 1. Pre-Conditions, Visual Scope & Black-Box User Flows (`@android-cli`)

1. Verify that the pre-installed application is launched on `<EMULATOR_SERIAL>`, or deploy the hydrated APK artifact located at `app/build/outputs/apk/` using `android run --device=<EMULATOR_SERIAL> --apks=<path>`.
2. Execute the feature's `Given / When / Then` Acceptance Scenarios of `docs/features/<feature-id>/spec.md` as black-box `android-cli` journeys: inspect UI via `android layout --device=<EMULATOR_SERIAL> --diff` and prefer semantic `android input --device=<EMULATOR_SERIAL>` actions (`tap`, `text`, `swipe`, `scroll`, `key`), falling back to raw `adb -s <EMULATOR_SERIAL> shell input` only when `android input` is unavailable or a selector is ambiguous (see `android-cli` `references/interact.md` and `references/journeys.md`). Verify the flow without crashes.
3. **Strict Visual Audit Scope (Zero Noise, Zero Quality Loss)**:
   - **Feature-owned screens/states (created or modified by `<feature-id>`)**: Capture `android screen capture --device=<EMULATOR_SERIAL> -o app/build/outputs/<name>.png` on the feature's key visual states (e.g., `Success`, `Error`, Light/Dark when applicable) to inspect edge-to-edge system-bar contrast, clipping, and Stitch / `DESIGN.md` alignment.
   - **Untouched / `Non-Goals` screens** (e.g., legacy screens visited solely as backstack canaries under the *Shared Navigation Infrastructure Rule*): Perform **structural survival checks only** (route restored, zero crashes via `run-probe.mjs`); do **NOT** capture screenshots or perform aesthetic audits on untouched screens.
   - **Probe 4A / 4B repetitions**: Do **NOT** take `android screen capture` images during Probe 4A or Probe 4B cycles unless a probe fails and visual diagnosis is required.
   - **`review-fix` Mode Precedence**: Skip any `spec.md` scenario superseded by `docs/features/<feature-id>/validator/pr-review.md`, and focus runtime re-checks on screens/flows affected by the Round `#N` delta (unless the delta modifies `MainActivity`, `NavHost`, or `AppState`).

---

## 2. Building the Mandatory Probe Checklist

Lifecycle & Process Death runtime probes are **MANDATORY across EVERY stateful screen, non-root route, and critical persistable interactive state** touched by the feature when an emulator is active *(mark `N/A — stateless component/token slice` only for pure Design System slices)*:

- Build the **Probe Checklist** from `spec.md` Section 5 (*Process Death & State Restoration*) cross-checked against `git diff` (and `pr-review.md` in `review-fix` mode):
  - Include **every distinct stateful destination and critical persistable state** introduced or modified by the feature (e.g., list screen with active search/filter/tab, each non-root detail or sub-graph route, active form/draft input, or open stateful modal/sheet when `spec.md` expects it to survive).
  - **Do NOT probe** purely ephemeral network-error or loading overlays (those belong to pure JVM tests and Section 3.5 State Machine Audit).
  - **Shared Navigation Infrastructure Rule**: If the feature modifies `MainActivity`, `NavHost`, or `AppState`, include the root destination plus at least one existing non-root destination to verify global backstack restoration (structural survival check only — zero visual audit if those screens are `Non-Goals`).
- Running only a single probe on one screen is **insufficient** when a feature spans multiple screens or stateful flows.

---

## 3. Canonical Execution — Deterministic Probe Runner (`run-probe.mjs`)

For **every** screen/state in the Probe Checklist:
1. Navigate to the target screen and set up its active UI state (e.g., form input, selected tab, detail route) via `android input --device=<EMULATOR_SERIAL>` (or `adb -s <EMULATOR_SERIAL> shell input` fallback) + `android layout --device=<EMULATOR_SERIAL>`.
2. Run **both Probe 4A and Probe 4B in a single deterministic command** (strictly read-only on the repository, using the active local emulator session):
   ```bash
   node .agents/skills/workflow-validator/scripts/run-probe.mjs \
     --device=<EMULATOR_SERIAL> \
     --pkg=<applicationId> \
     --mode=both \
     --expect-text="<expected visible text or restored input>"
   ```
   - **What `run-probe.mjs` enforces atomically**:
     - **Probe 4A (Activity Destruction)**: Captures `UI_BEFORE`, `PID_BEFORE`, and DropBox `data_app_anr` baseline timestamps, clears `logcat`, sets `always_finish_activities = 1`, backgrounds via `KEYCODE_HOME`, restores from Recents (locating the task card via `android layout`, never cold `am start`), verifies foreground package restoration + `0` `AndroidRuntime:E`/`JavaBinder:E` crashes + `0` new `data_app_anr` / `ActivityManager:E` ANRs + `UI_AFTER` matches `--expect-text`, and **guarantees `always_finish_activities = 0` inside `finally`**.
     - **Probe 4B (True OS LMK Process Death)**: Captures `UI_BEFORE`, `PID_BEFORE` (must be non-empty), and DropBox `data_app_anr` baseline timestamps, clears `logcat`, backgrounds via `KEYCODE_HOME`, waits for cached state, kills cleanly with `am kill <pkg>` (NEVER `am force-stop`), verifies `pidof` is empty (`killed=true`), restores exclusively via Recents, confirms **`PID_AFTER != PID_BEFORE`**, verifies `0` crashes (`NullPointerException`, `TransactionTooLargeException`, `FAILED BINDER TRANSACTION`) and `0` new `data_app_anr` / `ActivityManager:E` ANRs, surfaces `DROPBOX_PRE_EXISTING_ANRS` if earlier ANRs exist for `<pkg>`, and returns compact `UI_BEFORE` vs `UI_AFTER` text summaries. *(On slow/CPU-throttled debug emulators where ART cold-start verification takes longer than 6 s, pass `--restore-wait-ms=20000`.)*
   - Use `--mode=4a` or `--mode=4b` if you need to re-run only one probe; pass multiple `--expect-text="..."` flags for multi-field state assertions.
3. **Final Hygiene Cleanup (Mandatory before returning report)**:
   ```bash
   node .agents/skills/workflow-validator/scripts/run-probe.mjs --reset-only --device=<EMULATOR_SERIAL>
   ```
   Verifies `always_finish_activities = 0` and `Night mode: no` while leaving the emulator open.

*(Manual fallback only if Node.js is unavailable: run `adb -s <serial> shell settings put global always_finish_activities 1`, `KEYCODE_HOME`, Recents restore, `always_finish_activities 0`, then `pidof`, `KEYCODE_HOME`, `am kill <pkg>`, confirm empty `pidof`, Recents restore, confirm `PID_AFTER != PID_BEFORE`, and inspect `adb logcat -d AndroidRuntime:E JavaBinder:E *:S`.)*

---

## 4. Mandatory Reporting & ANR / Crash Visibility Rule

1. Record every probed screen/state as its own row in the **Level 4 Process Death & Recreation Matrix** (Section 3.3 of [Validation Rubric](validation-rubric.md)). Omitting any stateful screen, non-root route, or persistable interactive state touched by the feature invalidates `accept`.
2. **Zero-Silent-ANR Policy**: Whenever **any** ANR, crash, or `data_app_anr` DropBox entry for the app is observed during Level 4 (via `run-probe.mjs` `ANRS` / `DROPBOX_PRE_EXISTING_ANRS` or manual `dumpsys dropbox`):
   - **In-scope or diff-triggered**: Classify as a blocking **`Critical` / `High`** finding in Section 2.1 (`REVISE`).
   - **Provably pre-existing & out-of-scope (`WIP=1`)**: Do **NOT** bury it inside Section 2.3 `Low` notes. Record it prominently in the dedicated **Section 2.4 (`⚠️ Runtime Anomalies — Pre-Existing / Out-of-Scope ANRs & Crashes`)** of `validation-report.md` with exact timestamp, PID, `Subject`, key main-thread stack frame (`file:line`), proof that zero frames belong to the feature diff, and a concrete follow-up action — so `workflow-orchestrator` surfaces it unmistakably to the human developer.

---

## 5. Optional Headless Previews & Conditional Profiling (`@android-cli`)

- **Headless Compose Previews (`android preview` — Phase 3B Selective Trigger)**: When `UI Involved: yes` and no emulator is active (`SKIPPED (headless)`), list touched `@Preview` FQNs against their owning module via `android preview list [<target>]` (e.g., `:<feature>:presentation`, or `android preview list :app --all` to discover dependent modules from `:app`) and render each via `android preview render --fqn=<FQN> --component-tree -o app/build/outputs/previews [<owning-module>]` (no `--all` on `render`). Even when an emulator is active, if the diff adds or modifies `@Preview`s for states/screens not yet reachable via live navigation or variant previews (`Font 2.0x`, `RTL`, `Dark`, `Error`, `Empty`), render **only those specific `--fqn` targets** (`android preview render --fqn=<FQN> -o app/build/outputs/previews [<owning-module>]`), inspect via `read_file`, and run `android preview release` (`android-cli/references/preview.md`). Never duplicate screens already verified on the emulator or treat static previews as a substitute for Probes 4A/4B.
- **Conditional Profiling (`android profiler`)**: Run **ONLY** when `spec.md` Section 5 declares `Profiling Required: yes (leakcanary | systemtrace)` or the developer explicitly requests it — never on routine PRs. Prefer `android profiler leakcanary` (compact Shark summary on `stop`) or a short 5–10 s `systemtrace` into `app/build/outputs/profiler/`; never run standalone `heapdump`. Always stop the session and delete generated trace/leak folders before ending the turn (`android-cli/references/profiler.md`).
