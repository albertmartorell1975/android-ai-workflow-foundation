# Conditional Local Profiling (`android profiler`)

Captures targeted runtime memory-leak and CPU/main-thread diagnostics from an active emulator or connected device across **macOS, Linux, and Windows**.

> **Strict On-Demand Policy**: Do **NOT** run `android profiler` on routine feature PRs. Execute it ONLY when:
> 1. `docs/features/<feature-id>/spec.md` explicitly declares `Profiling Required: yes (leakcanary | systemtrace)`, OR
> 2. The developer explicitly requests profiling in the prompt (e.g., investigating an ANR, startup stall, jank, or memory leak).

---

## Approved Subcommands (Full Standalone `heapdump` Disabled)

### 1. Memory Leaks — `android profiler leakcanary` *(Preferred, Compact Report)*
Uses Studio LeakCanary + Shark (requires **API 29+**, a **debuggable** build, and the **Studio LeakCanary library** dependency configured in the app's `debugImplementation`). Outputs a **short, structured summary table of leak groups and retention traces** on `stop`, avoiding multi-hundred-MB manual heap dumps:

```text
android profiler leakcanary start --package=<applicationId> --device=<serial> --output=app/build/outputs/profiler/leakcanary
android profiler leakcanary events --device=<serial>
android profiler leakcanary stop --device=<serial>
```

- Start monitoring, execute the suspected navigation/lifecycle flow (e.g., open screen → rotate/navigate back), then run `leakcanary stop`.
- `leakcanary stop` analyzes retained objects with Shark, prints the concise leak group summary directly to stdout, and terminates the session.
- **Missing dependency fallback**: If the target app does not include the Studio LeakCanary dependency, record a clear non-blocking note in `validation-report.md` (recommending adding Studio LeakCanary as `debugImplementation` if leak profiling is required) instead of falling back to standalone `heapdump`.

### 2. CPU & Main-Thread Stalls — `android profiler systemtrace` *(Short Captures Only)*
Records a Perfetto trace (`.perfetto-trace`) capturing CPU scheduling, thread slices, frame lifecycles, and Compose compositions:

```text
android profiler systemtrace prepare --device=<serial>
android profiler systemtrace start --device=<serial> --output=app/build/outputs/profiler/trace.perfetto-trace
android profiler session --help
```

- **Short Window Only**: Keep captures strictly short (5–10 seconds covering only the target user action / cold start).
- **Never Read Raw Binaries**: Never call `read_file` on `.perfetto-trace` files (excluded by `ai-context-exclusion`). Inspect traces strictly via compact CLI/PerfettoSQL summary queries (e.g., top 10 main-thread slices > 16 ms using optional catalog skills `perfetto-trace-analysis` / `perfetto-sql`).
- **Debug-Emulator Caveat**: Debug builds on CPU-throttled emulators are much slower than release builds on physical devices. Use `systemtrace` to spot gross main-thread stalls or blocking I/O, never for millisecond micro-benchmarks.

### 3. Standalone `android profiler heapdump` — **Disabled by Default**
Do **NOT** run standalone `android profiler heapdump` inside subagent workflows (deterministically blocked in `.worktrees/{impl,val,doc,wt}-*` by `protect-harness-files.js`/`.ps1`) to prevent huge binary dumps on disk and in context. Use `leakcanary` instead.

---

## Mandatory Output, Session & Cleanup Safeguards

1. **Prefer `app/build/outputs/profiler/` (Deterministically Enforced)**: `leakcanary start` defaults to the current working directory if `--output` is omitted! Inside subagent worktrees, `protect-harness-files.js`/`.ps1` blocks `leakcanary start` and `systemtrace` unless `--output` / `-o` explicitly targets a git-ignored Gradle `build/outputs/...` directory (preferred, since it is also wiped automatically when `.worktrees/impl-<id>` is removed at Stage 4 Consolidation) or the OS temp directory (`/tmp`, `$TMPDIR`, `%TEMP%`, `$env:TEMP`).
2. **Mandatory Session Termination & Disk Cleanup**: Before finishing the turn (even on failure), ALWAYS:
   - Stop any active profiling session (`android profiler leakcanary stop` or `android profiler session` termination), and
   - Delete generated `.perfetto-trace` / temporary leak folders from `app/build/outputs/profiler/` (or OS temp) so large binaries never accumulate on disk.
3. **Zero Trace Commits**: `static-audit.mjs` deterministically flags and blocks validation/consolidation (`PROFILER_ARTIFACT_COMMIT`) whenever a diff adds `*.perfetto-trace` or `*.hprof` files.
