#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - PROGRESS.md Compact Live-Board Size Guard Hook (JavaScript / Node.js)
 *
 * PURPOSE & PLATFORM COMPATIBILITY:
 * - Language: Node.js (JavaScript). Universal multi-platform implementation (macOS, Linux, Windows).
 * - Target Providers: Claude Code, Gemini / Antigravity, Cursor.
 * - Single Responsibility: Enforces the compact live-board budget (80 lines / 4 KB [4,096 bytes])
 *   on PROGRESS.md before allowing any git commit, preventing verbose session diaries from
 *   accumulating dead context across AI sessions.
 * - Uses a linear O(n) git argument scanner (zero ReDoS backtracking), resolves `git -C <dir>`
 *   strictly before the `commit` subcommand, inspects the staged index blob (`git show :PROGRESS.md`)
 *   for standard commits (or working tree on `-a`/explicit pathspec/non-git dirs), and fails closed
 *   on malformed JSON payloads.
 *
 * Materialized into the target project's hook directory:
 * - Claude Code: .claude/hooks/check-progress-size.js
 * - Gemini / Antigravity: .agents/hooks/check-progress-size.js
 * - Cursor: .cursor/hooks/check-progress-size.js
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const MAX_SIZE_BYTES = 4096; // 4 KB
const MAX_LINES = 80; // 80 lines hard cap (< 60 lines target)
const CANDIDATES = ["PROGRESS.md", "progress.md"];

const GIT_GLOBAL_VALUE_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path"
]);

const GIT_COMMIT_VALUE_FLAGS = new Set([
  "-m",
  "--message",
  "-F",
  "--file",
  "-c",
  "--reedit-message",
  "-C",
  "--reuse-message",
  "--fixup",
  "--squash",
  "-t",
  "--template",
  "--author",
  "--date",
  "--cleanup",
  "-u",
  "--untracked-files",
  "-S",
  "--gpg-sign",
  "--trailer",
  "--pathspec-from-file"
]);

const CMD_WRAPPERS = new Set(["sudo", "env", "command", "nohup", "busybox"]);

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
      payload.hook_event_name === "beforeShellExecution" ||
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

function tokenizeArgs(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  let inToken = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < segment.length && segment[i + 1] === '"') {
        i += 1;
        current += '"';
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (inToken) {
    tokens.push(current);
  }
  return tokens;
}

function isGitBinary(token) {
  const base = String(token || "").replace(/\\/g, "/").split("/").pop().toLowerCase();
  return base === "git" || base === "git.exe";
}

function parseGitCommitSegment(segment, baseCwd) {
  const tokens = tokenizeArgs(segment);
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      i += 1;
      continue;
    }
    const lower = tok.replace(/\\/g, "/").split("/").pop().toLowerCase().replace(/\.exe$/, "");
    if (CMD_WRAPPERS.has(lower)) {
      i += 1;
      continue;
    }
    break;
  }

  if (i >= tokens.length || !isGitBinary(tokens[i])) {
    return null;
  }
  i += 1;

  let targetDir = path.resolve(baseCwd);
  let subcommand = "";

  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok === "--") {
      i += 1;
      if (i < tokens.length) {
        subcommand = tokens[i].toLowerCase();
        i += 1;
      }
      break;
    }
    if (tok === "-C") {
      if (i + 1 < tokens.length) {
        targetDir = path.resolve(targetDir, tokens[i + 1]);
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (tok.startsWith("-C") && tok.length > 2) {
      targetDir = path.resolve(targetDir, tok.slice(2));
      i += 1;
      continue;
    }
    if (tok === "--work-tree" && i + 1 < tokens.length) {
      targetDir = path.resolve(targetDir, tokens[i + 1]);
      i += 2;
      continue;
    }
    if (tok.startsWith("--work-tree=")) {
      targetDir = path.resolve(targetDir, tok.slice("--work-tree=".length));
      i += 1;
      continue;
    }
    if (GIT_GLOBAL_VALUE_FLAGS.has(tok)) {
      i += i + 1 < tokens.length ? 2 : 1;
      continue;
    }
    if (tok.startsWith("-")) {
      i += 1;
      continue;
    }

    subcommand = tok.toLowerCase();
    i += 1;
    break;
  }

  if (subcommand !== "commit") {
    return null;
  }

  let useWorkingTree = false;
  let afterDoubleDash = false;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (afterDoubleDash) {
      const base = tok.replace(/\\/g, "/").split("/").pop().toLowerCase();
      if (base === "progress.md") {
        useWorkingTree = true;
      }
      i += 1;
      continue;
    }
    if (tok === "--") {
      afterDoubleDash = true;
      i += 1;
      continue;
    }
    if (tok === "--all" || tok === "--include" || tok === "--only") {
      useWorkingTree = true;
      i += 1;
      continue;
    }
    if (tok.startsWith("-") && !tok.startsWith("--")) {
      const flags = tok.slice(1);
      if (/[aio]/.test(flags)) {
        useWorkingTree = true;
      }
      if (GIT_COMMIT_VALUE_FLAGS.has(tok) && i + 1 < tokens.length) {
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (GIT_COMMIT_VALUE_FLAGS.has(tok)) {
      i += i + 1 < tokens.length ? 2 : 1;
      continue;
    }
    if (tok.startsWith("--")) {
      i += 1;
      continue;
    }
    const base = tok.replace(/\\/g, "/").split("/").pop().toLowerCase();
    if (base === "progress.md") {
      useWorkingTree = true;
    }
    i += 1;
  }

  return { targetDir, useWorkingTree };
}

function readEffectiveBuffer(targetDir, candidate, useWorkingTree) {
  if (!useWorkingTree) {
    try {
      return execFileSync("git", ["-C", targetDir, "show", `:${candidate}`], {
        stdio: ["ignore", "pipe", "ignore"]
      });
    } catch (_err) {
      // Fall back to working tree if not a git repo or file is not yet in the index
    }
  }

  const filePath = path.resolve(targetDir, candidate);
  if (fs.existsSync(filePath)) {
    try {
      return fs.readFileSync(filePath);
    } catch (_err) {
      return null;
    }
  }
  return null;
}

function checkProgressSizeOnCommit(commandLine, payloadCwd) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const baseCwd =
    payloadCwd && typeof payloadCwd === "string" && payloadCwd.trim().length > 0
      ? payloadCwd.trim()
      : process.cwd();

  const segments = commandLine.split(/(?:;|\|\||&&|\||&|\r?\n|`|\$\()/);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    const commitInfo = parseGitCommitSegment(segment, baseCwd);
    if (!commitInfo) continue;

    for (const candidate of CANDIDATES) {
      const buf = readEffectiveBuffer(commitInfo.targetDir, candidate, commitInfo.useWorkingTree);
      if (!buf) continue;

      const sizeBytes = buf.length;
      const content = buf.toString("utf8");
      const normalized = content.replace(/\r\n/g, "\n").replace(/\n$/, "");
      const lineCount = normalized.length === 0 ? 0 : normalized.split("\n").length;

      if (lineCount > MAX_LINES || sizeBytes > MAX_SIZE_BYTES) {
        return (
          `Blocked by Android AI Workflow Foundation progress size hook: '${candidate}' is ${lineCount} lines and ${sizeBytes} bytes (${(sizeBytes / 1024).toFixed(1)} KB), ` +
          `which exceeds the compact live-board hard cap of ${MAX_LINES} lines / 4 KB (4,096 bytes). ` +
          `Please compact '${candidate}' (keep Current State, Active Handoff, and the last 5 Recent Milestones; rely on git log and validation-report.md for history) before committing.`
        );
      }
      break;
    }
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
      if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("Hook payload must be a JSON object.");
      }
    } catch (_err) {
      const provider = detectProvider(__filename, null);
      const reason =
        "Blocked by Android AI Workflow Foundation progress size hook (fail-closed): Malformed JSON payload received on stdin.";
      process.stderr.write(reason + "\n");
      const response = buildResponse(provider, reason);
      if (response !== null) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
      process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
    }

    const commandLine =
      payload?.tool_input?.command ||
      payload?.tool_input?.CommandLine ||
      payload?.toolCall?.args?.CommandLine ||
      payload?.toolCall?.args?.command ||
      payload?.command ||
      "";

    const payloadCwd =
      payload?.cwd ||
      payload?.workspace_root ||
      payload?.workspaceRoot ||
      payload?.tool_input?.cwd ||
      payload?.toolCall?.args?.Cwd ||
      "";

    const provider = detectProvider(__filename, payload);
    const blockReason = checkProgressSizeOnCommit(commandLine, payloadCwd);
    const response = buildResponse(provider, blockReason);

    if (response !== null) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
    process.exit(0);
  });
}

main();
