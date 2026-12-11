#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - AGENTS.md Context Size Guard Hook (JavaScript / Node.js)
 *
 * PURPOSE & PLATFORM COMPATIBILITY:
 * - Language: Node.js (JavaScript). Universal multi-platform implementation (macOS, Linux, Windows).
 * - Target Providers: Claude Code, Gemini / Antigravity, Cursor.
 * - Single Responsibility: Enforces the strict instruction budget (120 lines / 6 KB [6,144 bytes])
 *   on AGENTS.md before allowing any git commit, preventing "lost in the middle" and context rot
 *   degradation in AI context windows.
 * - Resolves target directory from `git -C <dir>` or payload `cwd` / `workspace_root` before falling
 *   back to `process.cwd()`, and fails closed on malformed JSON payloads.
 *
 * Materialized into the target project's hook directory:
 * - Claude Code: .claude/hooks/check-agents-size.js
 * - Gemini / Antigravity: .agents/hooks/check-agents-size.js
 * - Cursor: .cursor/hooks/check-agents-size.js
 */

const fs = require("fs");
const path = require("path");

const MAX_SIZE_BYTES = 6144; // 6 KB
const MAX_LINES = 120; // 120 lines hard cap (< 100 lines target)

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

function resolveBaseDir(segment, payloadCwd) {
  const baseCwd =
    payloadCwd && typeof payloadCwd === "string" && payloadCwd.trim().length > 0
      ? payloadCwd.trim()
      : process.cwd();

  const gitCMatch = segment.match(/\bgit\s+(?:.*?\s+)?-C\s+(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/i);
  if (gitCMatch) {
    const targetDir = (gitCMatch[1] || gitCMatch[2] || gitCMatch[3] || "").trim();
    if (targetDir) {
      return path.resolve(baseCwd, targetDir);
    }
  }

  return path.resolve(baseCwd);
}

function checkAgentsSizeOnCommit(commandLine, payloadCwd) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const segments = commandLine.split(/(?:;|\|\||&&|\||&|\r?\n|`|\$\()/);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    if (/\bgit\b(?:\s+(?:-[A-Za-z](?:\s+(?:"[^"]+"|'[^']+'|\S+))?|--[a-z-]+(?:=(?:"[^"]+"|'[^']+'|\S+))?))*\s+commit\b/i.test(segment)) {
      const targetDir = resolveBaseDir(segment, payloadCwd);
      for (const candidate of ["AGENTS.md", "agents.md"]) {
        const filePath = path.resolve(targetDir, candidate);
        if (fs.existsSync(filePath)) {
          try {
            const stats = fs.statSync(filePath);
            const content = fs.readFileSync(filePath, "utf8");
            const normalized = content.replace(/\r\n/g, "\n").replace(/\n$/, "");
            const lineCount = normalized.length === 0 ? 0 : normalized.split("\n").length;

            if (lineCount > MAX_LINES || stats.size > MAX_SIZE_BYTES) {
              return (
                `Blocked by Android AI Workflow Foundation context size hook: '${candidate}' is ${lineCount} lines and ${stats.size} bytes (${(stats.size / 1024).toFixed(1)} KB), ` +
                `which exceeds the instruction budget hard cap of ${MAX_LINES} lines / 6 KB (6,144 bytes) to prevent 'lost in the middle' and context rot degradation. ` +
                `Please trim '${candidate}' (target < 100 lines) by moving detailed rules into CONSTRAINTS.md or references/ before committing.`
              );
            }
          } catch (_err) {
            // Ignore stat/read errors
          }
        }
      }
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
      if (payload === null || typeof payload !== "object") {
        throw new Error("Hook payload must be a JSON object.");
      }
    } catch (_err) {
      const provider = detectProvider(__filename, null);
      const reason =
        "Blocked by Android AI Workflow Foundation context size hook (fail-closed): Malformed JSON payload received on stdin.";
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
    const blockReason = checkAgentsSizeOnCommit(commandLine, payloadCwd);
    const response = buildResponse(provider, blockReason);

    if (response !== null) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
    process.exit(0);
  });
}

main();
