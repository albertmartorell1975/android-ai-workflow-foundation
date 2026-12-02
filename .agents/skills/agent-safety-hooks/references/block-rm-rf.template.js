#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - Agent Safety Hook Template (JavaScript / Node.js)
 *
 * PURPOSE & PLATFORM COMPATIBILITY:
 * - Language: Node.js (JavaScript). Universal multi-platform implementation (macOS, Linux, Windows).
 * - Target Providers: Claude Code, Gemini / Antigravity, Cursor.
 * - Primary Choice: This is the default multi-provider hook implementation in the Foundation.
 *   (For a Windows-native PowerShell alternative without Node.js runtime requirement, see block-rm-rf.template.ps1).
 *
 * Intercepts shell execution before it runs to strictly block:
 * - Destructive deletions: rm -rf, rmdir /s /q
 * - Destructive Git resets: git reset --hard
 * - Destructive Git cleans: git clean -f
 * - Autonomous PR merges: gh pr merge (must always be human-approved)
 * - Destructive force pushes: git push --force / -f
 * - Secret reads & exfiltration: reading/printing/uploading local.properties, .env*, keystore.properties,
 *   keystores (*.jks, *.keystore, *.p12, *.pfx), or service-account*.json (while preserving safe
 *   worktree hydration via cp/Copy-Item, existence checks, git check-ignore, and .env.{example,sample,template}).
 * - Fail-closed on malformed JSON payloads (exit 2 + stderr + deny JSON on Claude/Cursor; exit 0 + stderr + deny JSON on Antigravity).
 *
 * Materialized into the target project's hook directory:
 * - Claude Code: .claude/hooks/block-rm-rf.js
 * - Gemini / Antigravity: .agents/hooks/block-rm-rf.js
 * - Cursor: .cursor/hooks/block-rm-rf.js
 */

const SECRET_TARGET_PATTERN =
  "(?:local\\.properties|keystore\\.properties|\\.env(?:\\.(?:local|development|staging|production|[a-z0-9_-]+\\.local))?|[^\\s\"'`(=@<,:;{/\\\\]*\\.(?:jks|keystore|p12|pfx)|service-account[^\\s\"'`(=@<,:;{/\\\\]*\\.json)";

const SECRET_TARGET_RE = new RegExp(
  `(?:^|[\\s"'\`(=@<,:;{/\\\\])${SECRET_TARGET_PATTERN}(?=$|[\\s"'\`);,|&><}\\]]|$)`,
  "i"
);

const SECRET_INPUT_REDIR_RE = new RegExp(
  `<\\s*["']?[^\\s"'\`]*?${SECRET_TARGET_PATTERN}(?=$|[\\s"'\`);,|&><}\\]]|$)`,
  "i"
);

const SINGLE_PIPE_RE = /(?<!\|)\|(?!\|)/;

const BLOCKED_SECRET_VERBS =
  "cat|tac|nl|od|xxd|hexdump|strings|type|get-content|gc|head|tail|less|more|bat|grep|egrep|fgrep|rg|ag|findstr|select-string|sls|awk|gawk|sed|cut|sort|uniq|tr|base64|certutil|curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|scp|rsync|nc|ncat|gh|node|python|python3|py|perl|ruby|pwsh|powershell|sh|bash|zsh|cmd|source";

const BLOCKED_SECRET_CMD_RE = new RegExp(
  `^\\s*(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+\\s+)*(?:sudo|command|nohup|env(?:\\s+[A-Za-z_][A-Za-z0-9_]*=[^\\s]+)*|busybox|if|then|elif|else|do)\\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+\\s+)*\\(?\\s*(?:["'](?:\\\\|(?:\\/[^"'\`/]+)+\\/|[A-Za-z]:[\\\\/](?:[^"'\`\\\\/]+[\\\\/])+)?(?:${BLOCKED_SECRET_VERBS})(?:\\.exe)?["'](?=$|[\\s"'\`(/])|(?:\\\\|(?:\\/[\\w.-]+)+\\/|[A-Za-z]:[\\\\/](?:[\\w .-]+[\\\\/])+)?(?:${BLOCKED_SECRET_VERBS})(?:\\.exe)?(?=$|[\\s"'\`(/])|\\.(?=\\s))`,
  "i"
);

const SAFE_COPY_CMD_RE =
  /^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b/i;

const UNSAFE_COPY_DEST_RE =
  /(?:^|\s)["']?(?:\/dev\/(?:stdout|stderr|tty|fd\/\d+)|-)["']?(?=$|\s)/i;

const SAFE_CHECK_CMD_RE =
  /^\s*(?:(?:if|then|elif|else|do)\s+)*\(?\s*(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b)/i;

const PS_HYDRATION_IF_RE = /^\s*if\s*\(\s*([^)]+)\s*\)\s*\{\s*([\s\S]+?)(?:\s*\})?\s*$/i;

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

function isDestructiveRm(segment) {
  const rmPrefixRegex =
    /^\s*(?:(?:sudo|command|nohup|env|busybox)\s+)*(?:(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[a-zA-Z]+|\/[cC])\s+["']?\s*)*(?:\\|(?:\/[\w.-]+)+\/)?(?:rm|rmdir|del)\b(.*)$/i;

  const match = segment.match(rmPrefixRegex);
  if (!match) {
    return false;
  }

  const argsSegment = match[1] || "";
  const tokens = argsSegment
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/^["']|["']$/g, ""));

  let hasRecursive = false;
  let hasForce = false;

  for (const token of tokens) {
    if (!token || token === "--") {
      if (token === "--") break;
      continue;
    }

    if (/^-[a-zA-Z]+$/.test(token)) {
      const flags = token.slice(1);
      if (/[rR]/.test(flags)) {
        hasRecursive = true;
      }
      if (/f/i.test(flags)) {
        hasForce = true;
      }
    } else if (token === "--recursive" || /^\/[sS]$/.test(token)) {
      hasRecursive = true;
    } else if (token === "--force" || /^-fo(?:rce)?$/i.test(token) || /^\/[qQ]$/.test(token)) {
      hasForce = true;
    }

    if (hasRecursive && hasForce) {
      return true;
    }
  }

  return false;
}

function checkSecretAccess(commandLine) {
  if (!SECRET_TARGET_RE.test(commandLine)) {
    return null;
  }

  const secretReason =
    "Blocked by Android AI Workflow Foundation safety hook: " +
    "Reading, inspecting, or exfiltrating protected secret files (local.properties, .env*, keystore.properties, keystores, service-account*.json) via shell commands is prohibited. " +
    "Only non-piped local worktree hydration (cp/Copy-Item), existence checks (Test-Path / [ -f ]), and git check-ignore are permitted.";

  if (SINGLE_PIPE_RE.test(commandLine)) {
    return secretReason;
  }

  if (SECRET_INPUT_REDIR_RE.test(commandLine)) {
    return secretReason;
  }

  const segments = commandLine.split(/(?:;|\|\||&&|(?<!>)&(?!>)|\r?\n|`|\$\()/);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment || !SECRET_TARGET_RE.test(segment)) {
      continue;
    }

    const psIfMatch = segment.match(PS_HYDRATION_IF_RE);
    if (psIfMatch) {
      const cond = psIfMatch[1].trim();
      const body = psIfMatch[2].trim();
      const condSafe = SAFE_CHECK_CMD_RE.test(cond) && !cond.includes("{") && !SINGLE_PIPE_RE.test(cond);
      const bodyIsSafeCopy =
        !SINGLE_PIPE_RE.test(body) &&
        SAFE_COPY_CMD_RE.test(body) &&
        !UNSAFE_COPY_DEST_RE.test(body);
      const bodyIsNonSecretSafe =
        !SINGLE_PIPE_RE.test(body) &&
        !SECRET_TARGET_RE.test(body) &&
        !BLOCKED_SECRET_CMD_RE.test(body);
      if (condSafe && (bodyIsSafeCopy || bodyIsNonSecretSafe)) {
        continue;
      }
      return secretReason;
    }

    if (SAFE_COPY_CMD_RE.test(segment)) {
      if (UNSAFE_COPY_DEST_RE.test(segment)) {
        return secretReason;
      }
      continue;
    }

    if (!segment.includes("{") && SAFE_CHECK_CMD_RE.test(segment)) {
      continue;
    }

    if (BLOCKED_SECRET_CMD_RE.test(segment)) {
      return secretReason;
    }
  }

  return null;
}

function checkDestructiveCommand(commandLine) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const segments = commandLine.split(/(?:;|\|\||&&|\||&|\r?\n|`|\$\()/);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    // 1. Destructive RM checks (rm -rf, rmdir /s /q)
    if (isDestructiveRm(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'rm -rf' (recursive forced deletion) is strictly prohibited to prevent accidental data loss. " +
        "Please delete specific files safely using dedicated IDE tools or ask the user."
      );
    }

    // 2. Destructive Git Reset (git reset --hard)
    if (/\bgit\s+reset\s+--hard\b/i.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'git reset --hard' is strictly prohibited because it can permanently discard uncommitted changes " +
        "or subagent worktree work. Please manage Git state cleanly or ask the user."
      );
    }

    // 3. Destructive Git Clean (git clean -fd / -fdx / -fx)
    if (/\bgit\s+clean\s+-[a-zA-Z]*f/i.test(segment) || /\bgit\s+clean\s+.*--force\b/i.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'git clean -f' (forced untracked removal) is strictly prohibited to prevent losing local project files."
      );
    }

    // 4. Autonomous PR Merge (gh pr merge)
    if (/\bgh\s+pr\s+merge\b/i.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Autonomous 'gh pr merge' is strictly prohibited. Merging a Pull Request is exclusively reserved for human review on GitHub."
      );
    }

    // 5. Destructive Force Push (git push --force / -f)
    if (/\bgit\s+push\s+.*(?:--force\b|-f\b)/i.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing force push ('git push --force' or '-f') is strictly prohibited to prevent overwriting shared Git history."
      );
    }
  }

  // 6. Secret-Read / Exfiltration Prevention
  return checkSecretAccess(commandLine);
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
        "Blocked by Android AI Workflow Foundation safety hook (fail-closed): Malformed JSON payload received on stdin.";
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

    const provider = detectProvider(__filename, payload);
    const blockReason = checkDestructiveCommand(commandLine);
    const response = buildResponse(provider, blockReason);

    if (response !== null) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
    process.exit(0);
  });
}

main();
