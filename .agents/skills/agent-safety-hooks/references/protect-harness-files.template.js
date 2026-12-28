#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - Protected Harness Files Guard Hook (JavaScript / Node.js)
 *
 * PURPOSE & PLATFORM COMPATIBILITY:
 * - Language: Node.js (JavaScript). Universal multi-platform implementation (macOS, Linux, Windows).
 * - Target Providers: Claude Code, Gemini / Antigravity, Cursor.
 * - Single Responsibility: Prevents subagent worktrees (.worktrees/{impl,val,doc,wt}-*) from mutating
 *   Foundation harness, hook, CI workflow, or governance files (.agents/, .claude/, .cursor/,
 *   .github/workflows/, AGENTS.md, CONSTRAINTS.md) via file-edit tools or shell commands, including
 *   parent-repo path traversal escapes (e.g., ../../AGENTS.md).
 *
 * GUARANTEED NON-INTERFERENCE:
 * - Never relies on process.cwd() (reads payload cwd, file paths, and commandLine only).
 * - Always allows root repository edits and Parallel Wave orchestrator worktrees (.worktrees/<feature-id>).
 * - Always allows non-protected files inside subagent worktrees (PROGRESS.md, feature_list.json,
 *   docs/features/**, Kotlin/Gradle/test files).
 * - Allows read-only execution of Foundation helper scripts (node .agents/skills/<skill>/scripts/<name>.mjs).
 * - Fail-closed on malformed JSON payloads (exit 2 + stderr + deny JSON on Claude/Cursor; exit 0 + stderr + deny JSON on Antigravity).
 *
 * Materialized into the target project's hook directory:
 * - Claude Code: .claude/hooks/protect-harness-files.js
 * - Gemini / Antigravity: .agents/hooks/protect-harness-files.js
 * - Cursor: .cursor/hooks/protect-harness-files.js
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const PROTECTED_PATH_TEXT_RE =
  /(?:^|[\s"'`(=<>:,;{/])(?:\.\.\/)*(?:(?:\.agents|\.claude|\.cursor|\.github\/workflows)(?:\/|$|[\s"'`);,|&><}])|(?:agents\.md|constraints\.md)(?=$|[\s"'`);,|&><}]))/i;

const SAFE_HELPER_SCRIPT_RE =
  /^\s*(?:["'](?:(?:\/[^"'`/]+)+\/|[A-Za-z]:\/(?:[^"'`/]+\/)+)?node(?:\.exe)?["']|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?node(?:\.exe)?)\s+(?:["'](?:[^"'`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs["']|(?:[^\s"'`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs)(?=$|\s)(.*)$/i;

const SINGLE_PIPE_RE = /(?<!\|)\|(?!\|)/;

const MUTATING_VERBS =
  "tee|rm|mv|cp|install|chmod|touch|truncate|dd|ln|patch|del|erase|rd|rmdir|cmd|set-content|add-content|out-file|remove-item|move-item|copy-item|new-item|clear-content|rename-item|sc|ac|ri|mi|ni|node|python|python3|py|ruby|perl|pwsh|powershell|bash|sh|zsh";

const MUTATING_CMD_RE = new RegExp(
  `(?:^|[|({]\\s*)(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+\\s+)*(?:sudo|command|nohup|env(?:\\s+[A-Za-z_][A-Za-z0-9_]*=[^\\s]+)*|busybox|if|then|elif|else|do)\\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+\\s+)*(?:["'](?:\\\\|(?:\\/[^"'\`/]+)+\\/|[A-Za-z]:\\/(?:[^"'\`/]+\\/)+)?(?:${MUTATING_VERBS})(?:\\.exe)?["']|(?:\\\\|(?:\\/[\\w.-]+)+\\/|[A-Za-z]:\\/(?:[\\w .-]+\\/)+)?(?:${MUTATING_VERBS})(?:\\.exe)?)(?=$|[\\s"'\`(/])`,
  "i"
);

const INPLACE_EDIT_CMD_RE =
  /(?:^|[|({]\s*)(?:(?:sudo|command|env)\s+)*(?:sed|perl)(?:\.exe)?(?:\s+.*?)?\s+-[a-zA-Z]*i/i;

const GIT_MUTATE_RE =
  /\bgit(?:\s+(?:-[A-Za-z]\s+\S+|--[a-z-]+(?:=\S+)?))*\s+(?:apply\b|restore\b|rm\b|mv\b|checkout\s+(?:[^\s;|&]+\s+)?--(?=\s|$))/i;

const ANDROID_CLI_CMD_RE =
  /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:sudo|command|nohup|env(?:\s+[A-Za-z_][A-Za-z0-9_]*=[^\s]+)*|busybox|if|then|elif|else|do)\s+)*(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[a-zA-Z]+|\/[cC])\s+["']?\s*)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+\s+)*(?:["'](?:\\|(?:\/[^"'`/]+)+\/|[A-Za-z]:\/(?:[^"'`/]+\/)+)?android(?:\.exe|\.cmd|\.bat)?["']|(?:\\|(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?android(?:\.exe|\.cmd|\.bat)?)(?:\s+(?:--sdk(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)|-v|--verbose))*\s+(["']?[a-z-]+["']?)(?:\s+(.*))?$/i;

const OUTPUT_FLAG_RE = /(?:^|\s)(?:--output|-o)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s;|&><]+))/i;

const NON_GRADLE_PREFIX_RE = /^(?:\.\/)?(?:docs|tests|scripts|\.agents|\.claude|\.cursor|\.github)\//i;

function detectProvider(scriptFilename, payload) {
  const normalized = String(scriptFilename || "").replace(/\\/g, "/").toLowerCase();
  if (normalized.includes("/.claude/hooks/")) {
    return "claude";
  }
  if (normalized.includes("/.cursor/hooks/")) {
    return "cursor";
  }
  if (normalized.includes("/.agents/hooks/")) {
    return "antigravity";
  }

  if (payload && typeof payload === "object") {
    if (
      payload.hook_event_name === "preToolUse" ||
      (typeof payload.command === "string" && !payload.toolCall)
    ) {
      return "cursor";
    }
    if (
      payload.hook_event_name === "PreToolUse" ||
      typeof payload.tool_name === "string" ||
      (payload.tool_input && typeof payload.tool_input === "object")
    ) {
      return "claude";
    }
  }

  if (process.env.CLAUDE_PROJECT_DIR) {
    return "claude";
  }

  return "antigravity";
}

function buildResponse(provider, blockReason) {
  if (provider === "claude") {
    if (blockReason) {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: blockReason
        }
      };
    }
    return null;
  }

  if (provider === "cursor") {
    if (blockReason) {
      return {
        permission: "deny",
        user_message: blockReason,
        agent_message: blockReason
      };
    }
    return {
      permission: "allow"
    };
  }

  if (blockReason) {
    return {
      decision: "deny",
      reason: blockReason
    };
  }
  return {
    decision: "allow"
  };
}

function normalizePosix(inputPath) {
  const raw = String(inputPath || "").replace(/\\/g, "/");
  if (!raw) return "";

  const driveMatch = raw.match(/^([a-zA-Z]:)(\/.*)?$/);
  if (driveMatch) {
    const drive = driveMatch[1].toLowerCase();
    const rest = driveMatch[2] || "/";
    return drive + path.posix.normalize(rest);
  }

  return path.posix.normalize(raw);
}

function isAbsolutePosix(p) {
  return p.startsWith("/") || /^[a-zA-Z]:\//.test(p);
}

function buildWorktreeContext(rawWt) {
  const wtRoot = normalizePosix(rawWt.replace(/\/+$/, ""));
  const lowerWt = wtRoot.toLowerCase();
  const idx = lowerWt.lastIndexOf("/.worktrees/");
  let repoRoot = "";
  if (idx >= 0) {
    repoRoot = wtRoot.slice(0, idx) || "/";
  } else if (lowerWt.startsWith(".worktrees/")) {
    repoRoot = "";
  }
  return { worktreeRoot: wtRoot, repoRoot };
}

function findWorktreeContext(pathSources, commandLine) {
  for (const src of pathSources) {
    if (!src || typeof src !== "string") continue;
    const norm = src.replace(/\\/g, "/").trim();
    const match = norm.match(/^(.*(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/]+)(?:\/|$)/i);
    if (match) {
      return buildWorktreeContext(match[1]);
    }
  }

  if (commandLine && typeof commandLine === "string") {
    const normCmd = commandLine.replace(/\\/g, "/");
    const quotedMatch = normCmd.match(
      /["']([^"'`]*?(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/"'`]+)(?=\/|["'])/i
    );
    if (quotedMatch) {
      return buildWorktreeContext(quotedMatch[1]);
    }
    const tokenMatch = normCmd.match(
      /(?:^|[\s"'`(=;,])([^\s"'`(=;,]*\.worktrees\/(?:impl|val|doc|wt)-[^/\s"'`(=;,]+)(?=\/|[\s"'`);,|&><}]|$)/i
    );
    if (tokenMatch) {
      return buildWorktreeContext(tokenMatch[1]);
    }
  }

  return null;
}

function relativeToBase(base, target) {
  const normTarget = normalizePosix(target).replace(/\/+$/, "");
  const lowerTarget = normTarget.toLowerCase();

  if (base === "") {
    if (isAbsolutePosix(normTarget)) return null;
    return normTarget.replace(/^\.\/+/, "");
  }

  const normBase = normalizePosix(base).replace(/\/+$/, "");
  const lowerBase = normBase.toLowerCase();

  if (lowerBase === "/") {
    return lowerTarget.startsWith("/") ? normTarget.slice(1) : null;
  }

  if (lowerTarget === lowerBase) {
    return "";
  }
  if (lowerTarget.startsWith(lowerBase + "/")) {
    return normTarget.slice(normBase.length + 1);
  }
  return null;
}

function isProtectedRelativePath(rel) {
  if (rel === null || rel === undefined) return false;
  const clean = String(rel)
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (!clean) return false;

  return (
    clean === "agents.md" ||
    clean === "constraints.md" ||
    clean === ".agents" ||
    clean.startsWith(".agents/") ||
    clean === ".claude" ||
    clean.startsWith(".claude/") ||
    clean === ".cursor" ||
    clean.startsWith(".cursor/") ||
    clean === ".github/workflows" ||
    clean.startsWith(".github/workflows/")
  );
}

function isProtectedTargetPath(rawPath, cwd, ctx) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const normRaw = rawPath.replace(/\\/g, "/").trim();
  if (!normRaw) return false;

  let resolved;
  if (isAbsolutePosix(normRaw)) {
    resolved = normalizePosix(normRaw);
  } else if (cwd) {
    resolved = normalizePosix(`${normalizePosix(cwd)}/${normRaw}`);
  } else {
    resolved = normalizePosix(normRaw);
  }

  const relWt = relativeToBase(ctx.worktreeRoot, resolved);
  if (isProtectedRelativePath(relWt)) {
    return true;
  }

  const relRepo = relativeToBase(ctx.repoRoot, resolved);
  if (isProtectedRelativePath(relRepo)) {
    return true;
  }

  // Fallback when cwd is omitted and rawPath is a relative escape like ../../AGENTS.md
  if (!cwd && !isAbsolutePosix(normRaw)) {
    const stripped = normRaw.replace(/^(?:\.\.\/)+/, "");
    if (isProtectedRelativePath(stripped)) {
      return true;
    }
  }

  return false;
}

function segmentReferencesProtectedPath(segment, cwd, ctx) {
  const normSegment = segment.replace(/\\/g, "/");
  if (PROTECTED_PATH_TEXT_RE.test(normSegment)) {
    return true;
  }

  const tokens = normSegment.split(/[\s"'`(=<>:,;{}]+/).filter(Boolean);
  for (const token of tokens) {
    if (isProtectedTargetPath(token, cwd, ctx)) {
      return true;
    }
  }
  return false;
}

function hasOutputRedirection(segment) {
  const withoutNullRedir = segment.replace(/\b2>\s*\/dev\/null\b/gi, "");
  return /(?:^|[^<])(?:[0-9]*>>?)/.test(withoutNullRedir);
}

function unquoteToken(tok) {
  if (!tok || typeof tok !== "string") return "";
  return tok.replace(/^["']|["']$/g, "");
}

function splitPipesRespectingQuotes(str) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (ch === quote && str[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "|") {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function extractLeadingTokens(str, maxCount = 2) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(str)) !== null && tokens.length < maxCount) {
    tokens.push((m[1] ?? m[2] ?? m[3] ?? "").toLowerCase());
  }
  return tokens;
}

function isGitIgnoredInWorktree(rawOut, cwd, ctx) {
  const baseDir = ctx && ctx.worktreeRoot ? ctx.worktreeRoot : "";
  if (!baseDir || !fs.existsSync(path.join(baseDir, ".git"))) {
    return null; // Not a real git worktree on disk (e.g. synthetic test dir)
  }
  const runCwd = cwd && fs.existsSync(cwd) ? cwd : baseDir;
  try {
    execFileSync("git", ["check-ignore", "-q", rawOut], {
      cwd: runCwd,
      stdio: ["ignore", "ignore", "ignore"]
    });
    return true;
  } catch (_err) {
    return false;
  }
}

function isSafeArtifactOutputPath(rawOut, cwd, ctx) {
  if (!rawOut || typeof rawOut !== "string") return false;
  // Preserve exact shell argument: reject leading/trailing whitespace (e.g. " /tmp/previews")
  if (rawOut !== rawOut.trim() || rawOut.length === 0) return false;

  const slashNorm = rawOut.replace(/\\/g, "/");
  const lowerRaw = slashNorm.toLowerCase();

  // Check OS temp directories first (reject any '..' traversal inside temp paths)
  if (!lowerRaw.includes("..")) {
    const collapsedTemp = normalizePosix(slashNorm).toLowerCase();
    if (
      collapsedTemp.startsWith("/tmp/") ||
      collapsedTemp === "/tmp" ||
      collapsedTemp.startsWith("/var/tmp/") ||
      collapsedTemp.startsWith("/private/tmp/") ||
      collapsedTemp.startsWith("/var/folders/") ||
      collapsedTemp.startsWith("c:/windows/temp/") ||
      /^[a-z]:\/users\/[^/]+\/appdata\/local\/temp(?:\/|$)/.test(collapsedTemp) ||
      /^(?:\$env:(?:temp|tmp)|%(?:temp|tmp)%|\$\{?(?:tmpdir|temp|tmp)\}?)($|\/)/.test(lowerRaw)
    ) {
      return true;
    }
  }

  const collapsed = normalizePosix(slashNorm).toLowerCase();
  if (collapsed.startsWith("..")) return false;
  if (!/(?:^|\/)build\/outputs(?:\/|$)/.test(collapsed)) return false;

  // Reject non-Gradle tracked directories (e.g. docs/build/outputs/previews)
  const relFromWt = ctx && ctx.worktreeRoot ? relativeToBase(ctx.worktreeRoot, collapsed) : null;
  const checkRel = relFromWt !== null ? relFromWt : collapsed;
  if (NON_GRADLE_PREFIX_RE.test(checkRel)) return false;

  // When running inside a real git worktree on disk, verify Git actually ignores the destination
  const gitIgnored = isGitIgnoredInWorktree(rawOut, cwd, ctx);
  if (gitIgnored === false) return false;

  return true;
}

function checkAndroidCliPolicy(normSegment, cwd, ctx) {
  const match = normSegment.match(ANDROID_CLI_CMD_RE);
  if (!match) {
    return null;
  }

  const subcommand = unquoteToken(match[1]).toLowerCase();
  const rest = (match[2] || "").trim();
  const [action1 = "", action2 = ""] = extractLeadingTokens(rest, 2);

  // 1. Block production Crashlytics telemetry & Google auth inside subagent worktrees
  if (subcommand === "signals" || subcommand === "auth") {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android ${subcommand}'. ` +
      "Production Crashlytics telemetry and Google authentication are reserved for the main agent in the root workspace."
    );
  }

  // Allow help-only lookups cleanly
  if (/(?:^|\s)(?:-h|--help)(?=\s|$)/i.test(rest)) {
    return null;
  }

  // 2. Profiler policy: block standalone heapdump; require git-ignored/temp --output for leakcanary start & systemtrace
  if (subcommand === "profiler") {
    if (action1 === "heapdump") {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        "Standalone 'android profiler heapdump' is disabled in subagent worktrees to prevent large binary dumps. " +
        "Use 'android profiler leakcanary' with '--output=app/build/outputs/profiler/leakcanary' instead."
      );
    }

    const isLeakCanaryStart = action1 === "leakcanary" && action2 === "start";
    const isSystemTraceCapture = action1 === "systemtrace" && action2 !== "prepare";
    if (isLeakCanaryStart || isSystemTraceCapture) {
      const outMatch = rest.match(OUTPUT_FLAG_RE);
      const outVal = outMatch ? outMatch[1] || outMatch[2] || outMatch[3] || "" : "";
      if (!isSafeArtifactOutputPath(outVal, cwd, ctx)) {
        return (
          "Blocked by Android AI Workflow Foundation harness protection hook: " +
          "'android profiler' captures in subagent worktrees must specify '--output' / '-o' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
        );
      }
    }
    return null;
  }

  // 3. Preview render policy: omitting -o uses OS temp dir (safe); explicit -o must stay in git-ignored build/outputs/ or OS temp
  if (subcommand === "preview" && action1 === "render") {
    const outMatch = rest.match(OUTPUT_FLAG_RE);
    if (outMatch) {
      const outVal = outMatch[1] || outMatch[2] || outMatch[3] || "";
      if (!isSafeArtifactOutputPath(outVal, cwd, ctx)) {
        return (
          "Blocked by Android AI Workflow Foundation harness protection hook: " +
          "'android preview render' with '-o' / '--output' in subagent worktrees must target a git-ignored 'build/outputs/...' directory or OS temp directory (or omit '-o' to use the default temp dir)."
        );
      }
    }
    return null;
  }

  return null;
}

function checkProtectedCommand(commandLine, cwd, ctx) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const blockReason =
    "Blocked by Android AI Workflow Foundation harness protection hook: " +
    "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not mutate protected governance, hook, or CI workflow files " +
    "(.agents/, .claude/, .cursor/, .github/workflows/, AGENTS.md, CONSTRAINTS.md).";

  const segments = commandLine.split(/(?:;|\|\||&&|(?<!>)&(?!>)|\r?\n)/);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    const normSegment = segment.replace(/\\/g, "/");
    for (const pipedCmd of splitPipesRespectingQuotes(normSegment)) {
      const androidCliBlock = checkAndroidCliPolicy(pipedCmd, cwd, ctx);
      if (androidCliBlock) {
        return androidCliBlock;
      }
    }

    if (!segmentReferencesProtectedPath(segment, cwd, ctx)) {
      continue;
    }

    const helperMatch = normSegment.match(SAFE_HELPER_SCRIPT_RE);
    if (helperMatch && !hasOutputRedirection(normSegment) && !SINGLE_PIPE_RE.test(normSegment)) {
      const trailingArgs = (helperMatch[1] || "").trim();
      if (!trailingArgs || !segmentReferencesProtectedPath(trailingArgs, cwd, ctx)) {
        continue;
      }
    }

    if (
      hasOutputRedirection(normSegment) ||
      MUTATING_CMD_RE.test(normSegment) ||
      INPLACE_EDIT_CMD_RE.test(normSegment) ||
      GIT_MUTATE_RE.test(normSegment)
    ) {
      return blockReason;
    }
  }

  return null;
}

function evaluatePayload(payload) {
  const cwd =
    payload?.cwd ||
    payload?.workspace_root ||
    payload?.workspaceRoot ||
    payload?.tool_input?.cwd ||
    payload?.toolCall?.args?.Cwd ||
    "";

  const targetPaths = [
    payload?.tool_input?.file_path,
    payload?.tool_input?.path,
    payload?.tool_input?.target_file,
    payload?.toolCall?.args?.Path,
    payload?.toolCall?.args?.TargetFile,
    payload?.toolCall?.args?.path,
    payload?.toolCall?.args?.file_path,
    payload?.file_path,
    payload?.path
  ].filter((p) => typeof p === "string" && p.trim().length > 0);

  const commandLine =
    payload?.tool_input?.command ||
    payload?.tool_input?.CommandLine ||
    payload?.toolCall?.args?.CommandLine ||
    payload?.toolCall?.args?.command ||
    payload?.command ||
    "";

  const ctx = findWorktreeContext([cwd, ...targetPaths], commandLine);
  if (!ctx) {
    return null;
  }

  for (const targetPath of targetPaths) {
    if (isProtectedTargetPath(targetPath, cwd, ctx)) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not modify protected harness file '${targetPath}'. ` +
        "Harness, hook, CI workflow, AGENTS.md, and CONSTRAINTS.md edits are reserved for the root workspace or orchestrator."
      );
    }
  }

  if (commandLine) {
    return checkProtectedCommand(commandLine, cwd, ctx);
  }

  return null;
}

function main() {
  let rawInput = "";
  process.stdin.setEncoding("utf8");

  process.stdin.on("data", (chunk) => {
    rawInput += chunk;
  });

  process.stdin.on("end", () => {
    if (!rawInput.trim()) {
      const provider = detectProvider(__filename, null);
      const response = buildResponse(provider, null);
      if (response !== null) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
      process.exit(0);
    }

    let payload;
    try {
      payload = JSON.parse(rawInput);
      if (payload === null || typeof payload !== "object") {
        throw new Error("Hook payload must be a JSON object.");
      }
    } catch (_err) {
      const provider = detectProvider(__filename, null);
      const reason =
        "Blocked by Android AI Workflow Foundation harness protection hook (fail-closed): Malformed JSON payload received on stdin.";
      process.stderr.write(reason + "\n");
      const response = buildResponse(provider, reason);
      if (response !== null) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
      process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
    }

    const provider = detectProvider(__filename, payload);
    const blockReason = evaluatePayload(payload);
    const response = buildResponse(provider, blockReason);

    if (response !== null) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
    process.exit(0);
  });
}

main();
