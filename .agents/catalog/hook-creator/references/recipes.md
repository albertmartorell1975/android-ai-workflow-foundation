# Complete Lifecycle Hook Recipes & Templates

This reference contains production-ready hook recipes for the Foundation across Claude Code, Gemini (Antigravity), and Cursor.

---

## Recipe 1: Conventional Commits Linter

**Goal**: Block `git commit` commands that do not adhere to Conventional Commits: `<type>(<scope>): <subject>`.

### Universal Handler Script (`check-commit.js`)
```javascript
#!/usr/bin/env node

const CONVENTIONAL_COMMIT_REGEX =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([a-zA-Z0-9_.-]+\))?:\s.+/;

function extractCommand(payload) {
  return (
    payload?.tool_input?.command ||
    payload?.toolCall?.args?.CommandLine ||
    payload?.command ||
    ""
  );
}

function parseCommitMessage(cmd) {
  const match = cmd.match(/git\s+commit\b.*?-m\s+["']([^"']+)["']/i);
  return match ? match[1] : null;
}

function detectProvider(scriptFilename, payload) {
  const norm = String(scriptFilename || "").replace(/\\/g, "/").toLowerCase();
  if (norm.includes("/.claude/hooks/")) return "claude";
  if (norm.includes("/.cursor/hooks/")) return "cursor";
  if (norm.includes("/.agents/hooks/")) return "antigravity";
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (
      payload.hook_event_name === "beforeShellExecution" ||
      payload.hook_event_name === "preToolUse" ||
      (typeof payload.command === "string" && !payload.toolCall)
    ) {
      return "cursor";
    }
    if (payload.hook_event_name === "BeforeTool" || payload.toolCall) return "antigravity";
    if (payload.tool_name || payload.hook_event_name) return "claude";
  }
  return "antigravity";
}

function buildResponse(provider, blocked, reason) {
  if (provider === "claude") {
    return blocked
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason
          }
        }
      : null;
  }
  if (provider === "cursor") {
    return blocked
      ? { permission: "deny", user_message: reason, agent_message: reason }
      : { permission: "allow" };
  }
  return blocked ? { decision: "deny", reason: reason } : { decision: "allow" };
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  if (!raw.trim()) {
    const provider = detectProvider(__filename, null);
    const resp = buildResponse(provider, false, "");
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(0);
  }

  let payload;
  try {
    payload = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Payload must be a JSON object.");
    }
  } catch (_e) {
    const provider = detectProvider(__filename, null);
    const reason = "Blocked by commit guard hook (fail-closed): Malformed JSON payload received on stdin.";
    process.stderr.write(reason + "\n");
    const resp = buildResponse(provider, true, reason);
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
  }

  const provider = detectProvider(__filename, payload);
  const command = extractCommand(payload);

  if (/\bgit\s+commit\b/i.test(command)) {
    const message = parseCommitMessage(command);
    if (message && !CONVENTIONAL_COMMIT_REGEX.test(message)) {
      const reason =
        "Commit message violates Conventional Commits: '<type>(<scope>): <description>'. Allowed types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.";
      process.stdout.write(JSON.stringify(buildResponse(provider, true, reason)) + "\n");
      process.exit(0);
    }
  }

  const resp = buildResponse(provider, false, "");
  if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
  process.exit(0);
});
```

---

## Recipe 2: Block Force Pushes

**Goal**: Hard-block any `git push --force` or `git push -f` command to prevent overwriting shared remote branches.

### Universal Handler Script (`block-force-push.js`)
```javascript
#!/usr/bin/env node

function extractCommand(payload) {
  return (
    payload?.tool_input?.command ||
    payload?.toolCall?.args?.CommandLine ||
    payload?.command ||
    ""
  );
}

const REASON =
  "Force pushing (git push --force / --force-with-lease / -f / +refspec) is strictly prohibited by project governance to prevent remote history loss.";

function detectProvider(scriptFilename, payload) {
  const norm = String(scriptFilename || "").replace(/\\/g, "/").toLowerCase();
  if (norm.includes("/.claude/hooks/")) return "claude";
  if (norm.includes("/.cursor/hooks/")) return "cursor";
  if (norm.includes("/.agents/hooks/")) return "antigravity";
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (
      payload.hook_event_name === "beforeShellExecution" ||
      payload.hook_event_name === "preToolUse" ||
      (typeof payload.command === "string" && !payload.toolCall)
    ) {
      return "cursor";
    }
    if (payload.hook_event_name === "BeforeTool" || payload.toolCall) return "antigravity";
    if (payload.tool_name || payload.hook_event_name) return "claude";
  }
  return "antigravity";
}

function buildResponse(provider, blocked, reason) {
  if (provider === "claude") {
    return blocked
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason
          }
        }
      : null;
  }
  if (provider === "cursor") {
    return blocked
      ? { permission: "deny", user_message: reason, agent_message: reason }
      : { permission: "allow" };
  }
  return blocked ? { decision: "deny", reason: reason } : { decision: "allow" };
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  if (!raw.trim()) {
    const provider = detectProvider(__filename, null);
    const resp = buildResponse(provider, false, "");
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(0);
  }

  let payload;
  try {
    payload = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Payload must be a JSON object.");
    }
  } catch (_e) {
    const provider = detectProvider(__filename, null);
    const reason = "Blocked by force-push guard hook (fail-closed): Malformed JSON payload received on stdin.";
    process.stderr.write(reason + "\n");
    const resp = buildResponse(provider, true, reason);
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
  }

  const provider = detectProvider(__filename, payload);
  const command = extractCommand(payload);

  function tokenizeArgs(argsText) {
    const tokens = [];
    const re = /(?:"[^"]*"|'[^']*'|[^\s"']+)+/g;
    let match;
    while ((match = re.exec(argsText || "")) !== null) {
      const cleaned = match[0]
        .replace(/^["'`]+|["'`]+$/g, "")
        .replace(/["']/g, "")
        .replace(/[)}]+$/, "");
      if (cleaned) tokens.push(cleaned);
    }
    return tokens;
  }

  const WRAPPER_PREFIX_RE =
    /^[\s({]*(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+|(?:(?:\/[\w.-]+)+\/)?(?:sudo(?:\s+-[EHnPpsv])?|command(?:\s+-[pVv])?|nohup|env(?:\s+(?:-[i0]|-u\s+\S+))?))\s+)*\\?/;
  const GIT_PUSH_RE =
    /^(?:"[^"]*git(?:\.exe)?"|'[^']*git(?:\.exe)?'|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w .-]+[\\/])+)?git(?:\.exe)?)(?:\s+-[Cc](?:\s+|(?=\S))(?:"[^"]*"|'[^']*'|\S+))*\s+push\b(.*)$/i;

  const VALUE_FLAG_RE = /^(?:--push-option|--repo|--receive-pack|--exec)$/i;
  const segments = command.split(/(?:;|\|\||&&|\||&|\r?\n|`|\$\()/);
  const isForcePush = segments.some((rawSeg) => {
    const normalized = rawSeg.trim().replace(WRAPPER_PREFIX_RE, "");
    const pushMatch = normalized.match(GIT_PUSH_RE);
    if (!pushMatch) return false;
    const tokens = tokenizeArgs(pushMatch[1]);
    let afterDoubleDash = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!afterDoubleDash && token === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash) {
        if (/^--(?:force(?:-(?:with-lease|if-includes)(?:=.*)?)?|mirror)$/i.test(token)) {
          return true;
        }
        if (/^-[a-zA-Z0-9]*f[a-zA-Z0-9]*$/.test(token)) {
          return true;
        }
        if (VALUE_FLAG_RE.test(token) || /^-[a-zA-Z0-9]*o$/.test(token)) {
          i += 1;
          continue;
        }
        if (token.startsWith("-")) continue;
      }
      if (/^\+\S+/.test(token)) {
        return true;
      }
    }
    return false;
  });

  const resp = buildResponse(provider, isForcePush, isForcePush ? REASON : "");
  if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
  process.exit(0);
});
```

---

## Recipe 3: Audit Trail / File Modification Logger

**Goal**: Asynchronously log every file created or modified by the agent to `.agents/audit-log.txt`.

### Universal Handler Script (`log-edits.js`)
```javascript
#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  try {
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const tool = payload?.tool_name || payload?.toolCall?.name || "edit";
    const file =
      payload?.tool_input?.file_path ||
      payload?.tool_input?.path ||
      payload?.toolCall?.args?.TargetFile ||
      "unknown";

    const timestamp = new Date().toISOString();
    const logEntry = `${timestamp} | TOOL: ${tool} | FILE: ${file}\n`;

    const logPath = path.resolve(process.cwd(), ".agents", "audit-log.txt");
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, logEntry, "utf8");

    process.stdout.write("{}\n");
    process.exit(0);
  } catch (_e) {
    process.exit(0);
  }
});
```

* Configured with `"async": true` in Claude Code / Gemini so it does not block the agent's turn.

---

## Recipe 4: Desktop Notification on Completion

**Goal**: Trigger a system notification when the agent finishes responding (`Stop` event).

### Handler Script (`notify-done.js`)
```javascript
#!/usr/bin/env node
const { exec } = require("child_process");
const os = require("os");

const title = "AI Workflow Foundation";
const message = "Agent finished feature work. Ready for review.";

if (os.platform() === "darwin") {
  exec(`osascript -e 'display notification "${message}" with title "${title}"'`);
} else if (os.platform() === "win32") {
  exec(
    `powershell -NoProfile -Command "[reflection.assembly]::loadwithpartialname('System.Windows.Forms'); [System.Windows.Forms.MessageBox]::Show('${message}', '${title}')"`
  );
} else {
  exec(`notify-send "${title}" "${message}"`);
}

process.stdout.write("{}\n");
process.exit(0);
```
