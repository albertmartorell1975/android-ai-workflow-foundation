# Scoped Mutation Testing Protocol (`workflow-validator` — Level 3 Mandatory When `PITEST_REQUIRED=true`)

Triggered deterministically by `static-audit.mjs` (`PITEST_REQUIRED=true` + `PITEST_TARGETS`) whenever `gradle.properties` does not set `pitest.enabled=false` and `git diff --name-only` touches production `.kt` files inside pure Kotlin/JVM modules (`org.jetbrains.kotlin.jvm`) with PITest configured. When `PITEST_REQUIRED=true`, running scoped PITest across **every** target module in `PITEST_TARGETS` is **MANDATORY** (never skip with `"not requested in spec.md"`, leave `Pending`, or run only a subset; `workflow-orchestrator` will reject `ACCEPT`). If `PITEST_REQUIRED=false` (no pure-JVM production files changed, `pitest.enabled=false`, or PITest not configured), record `Mutation Testing (PITest): SKIPPED` in 0 seconds without invoking Gradle.

---

## 1. Module Eligibility, Kill-Switch & Topology Independence

- **Global Kill-Switch (`pitest.enabled`)**: Check `gradle.properties` first. If `pitest.enabled=false`, immediately record `Mutation Testing (PITest): SKIPPED (disabled via pitest.enabled=false)` and proceed without invoking Gradle.
- **Eligibility (by Gradle plugin type, never module name)**:
  - **Eligible**: Any pure Kotlin/JVM module (`org.jetbrains.kotlin.jvm`, no `com.android.*`) applying PITest or a project convention plugin (e.g. `alias(libs.plugins.<project>.jvm.pitest)` on `:domain`, `:usecases`, `:data` in Layer-Based, or `:<feature>:domain`, `:<feature>:usecases`, `:core:common` in Feature-First).
  - **Excluded (always `SKIPPED`)**: Android modules (`com.android.application`, `com.android.library`, such as `:app`, `:<feature>:presentation`, or Android-library `:<feature>:data`). Presentation/ViewModel logic continues to rely on the Validator's manual Adversarial Audit.
- **`review-fix` Mode Scoping**: When validating PR Review Round `#N`, target **strictly the Round `#N` delta** (`git diff feature/<feature-id>...HEAD`). Never mutate pre-existing files untouched in Round `#N`.

---

## 2. Read-Only Execution Command

Running `:<module>:pitest` writes solely to gitignored `<module>/build/reports/pitest/` and complies with the Validator's strictly read-only repository contract.

1. For each changed production `.kt` file inside an eligible module, read its `package` declaration and map `<package>.<FileName>.kt` to the glob **`<package>.<FileName>*`**.
   - The trailing `*` is **mandatory** in Kotlin so PITest covers `Companion` objects (`Foo$Companion`), top-level file facades (`FooKt`), and coroutine/lambda classes (`Foo$invoke$1`).
2. Execute per touched eligible module (always quote the full `"-PpitestTargetClasses=..."` flag so PowerShell, Bash, and Zsh do not split on dots):
   ```bash
   ./gradlew :<module>:pitest "-PpitestTargetClasses=<pkg>.<File1>*,<pkg>.<File2>*" --configuration-cache
   ```
3. **Never read the full `mutations.xml` into context** when `KILLED` entries dominate. Filter strictly to `SURVIVED` and `NO_COVERAGE` rows:
   - PowerShell: `Select-String -Path "<module>/build/reports/pitest/mutations.xml" -Pattern "status='(SURVIVED|NO_COVERAGE)'"`
   - Unix/Bash: `grep -E "status='(SURVIVED|NO_COVERAGE)'" <module>/build/reports/pitest/mutations.xml`

---

## 3. 4-Step Validator Decision Tree (Deterministic Signal + LLM Judgment)

Never chase a numeric mutation-score percentage. Classify every filtered entry with this decision tree:

1. **Ignore `KILLED` and `TIMED_OUT`**: Both prove existing tests detected the injected defect. If `0` `SURVIVED`/`NO_COVERAGE` entries remain → **`PASS`**.
2. **Discard Kotlin Bytecode & Compiler False Positives**:
   - **`inline fun` blind spot**: Kotlin copies `inline` function bodies directly into `*Test.class` call sites, so PITest reports `NO_COVERAGE` on `foo`, `foo$$forInline`, and default-parameter lambda classes (`foo$1`/`foo$2`) inside `*Kt.class` even when tests exercise them thoroughly. Verify the call-site test exists and discard.
   - Compiler-generated null checks (`Intrinsics`), `data class` synthetic methods, logging calls, or semantically equivalent mutants whose mutation cannot change observable behavior.
3. **Discard Intentional `NO_COVERAGE` (`testing-setup` §3.4 Zero Trivial Tests Mandate)**:
   - 1:1 pass-through UseCases, 1:1 mappers without branching, and `data class` constructors are explicitly forbidden from having trivial tests. Record as *Intentional `NO_COVERAGE` per Zero Trivial Tests* — **NEVER** trigger `REVISE` for them.
4. **Evaluate Remaining Genuine Behavioral Gaps**:
   - **`SURVIVED`** (highest signal — a test executed the line yet stayed green when logic broke; literal *Watermelon test*) or **`NO_COVERAGE`** on a real conditional branch/error guard inside an already-tested class:
     - **Blocking (`REVISE`)**: Boundary condition (`>=` vs `>`), negated business invariant, swallowed error/exception, missing `CancellationException` rethrow, or broken fallback path.
     - **Non-Blocking (`Observation`)**: Minor defensive branch or low-impact edge case.

---

## 4. Budget-First Repair Brief Mandate

When emitting a `REVISE` finding from a surviving mutant:
1. Cite exact `<File.kt#L..>`, mutator description, and why the missed behavior matters.
2. **Strengthen an existing `@Test` first** (add 1–2 assertions or boundary inputs inside an existing cohesive `@Test` → **0 new `@Test` methods**).
3. Propose a new `@Test` **only** if no cohesive test owns that scenario AND the Strict Test Budget (`<= 3 @Test/class`, `<= 6 @Test/feature`) still has room.
4. Include the exact scoped re-verification command (`./gradlew :<module>:pitest -PpitestTargetClasses=... --configuration-cache`) in the Repair Brief.
