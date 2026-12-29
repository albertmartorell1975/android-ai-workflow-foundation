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
  const scriptPath = process.argv[1] || "";
  if (!raw.trim()) {
    const provider = detectProvider(scriptPath, null);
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
    const provider = detectProvider(scriptPath, null);
    const reason = "Blocked by commit guard hook (fail-closed): Malformed JSON payload received on stdin.";
    process.stderr.write(reason + "\n");
    const resp = buildResponse(provider, true, reason);
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
  }

  const provider = detectProvider(scriptPath, payload);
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
  const scriptPath = process.argv[1] || "";
  if (!raw.trim()) {
    const provider = detectProvider(scriptPath, null);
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
    const provider = detectProvider(scriptPath, null);
    const reason = "Blocked by force-push guard hook (fail-closed): Malformed JSON payload received on stdin.";
    process.stderr.write(reason + "\n");
    const resp = buildResponse(provider, true, reason);
    if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    process.exit(provider === "claude" || provider === "cursor" ? 2 : 0);
  }

  const provider = detectProvider(scriptPath, payload);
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

  function extractBalancedCommandSub(str, startIdx) {
    let depth = 1;
    let innerQuote = null;
    for (let j = startIdx + 2; j < str.length; j += 1) {
      const c = str[j];
      const nxt = str[j + 1] || "";
      if (innerQuote === "'") {
        if (c === "'") innerQuote = null;
        continue;
      }
      if (innerQuote === '"') {
        if (c === "\\" && j + 1 < str.length) {
          j += 1;
          continue;
        }
        if (c === '"') innerQuote = null;
        continue;
      }
      if (c === "\\" && j + 1 < str.length) {
        j += 1;
        continue;
      }
      if (c === "'" || c === '"') {
        innerQuote = c;
        continue;
      }
      if (c === "$" && nxt === "(") {
        depth += 1;
        j += 1;
        continue;
      }
      if (c === "(") {
        depth += 1;
        continue;
      }
      if (c === ")") {
        depth -= 1;
        if (depth === 0) {
          return { inner: str.slice(startIdx + 2, j), endIdx: j };
        }
      }
    }
    return { inner: str.slice(startIdx + 2), endIdx: str.length - 1 };
  }

  function findClosedBacktick(str, startIdx) {
    let innerQuote = null;
    for (let j = startIdx + 1; j < str.length; j += 1) {
      const c = str[j];
      if (innerQuote === "'") {
        if (c === "'") innerQuote = null;
        continue;
      }
      if (innerQuote === '"') {
        if (c === "\\" && j + 1 < str.length) {
          j += 1;
          continue;
        }
        if (c === '"') innerQuote = null;
        continue;
      }
      if (c === "\\" && j + 1 < str.length) {
        j += 1;
        continue;
      }
      if (c === "'" || c === '"') {
        innerQuote = c;
        continue;
      }
      if (c === "`") {
        return j;
      }
    }
    return -1;
  }

  function splitSegmentsRespectingQuotes(str, depth = 0) {
    const parts = [];
    let cur = "";
    let quote = null;
    const flush = () => {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    };
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      const next = str[i + 1] || "";
      if (quote === "'") {
        cur += ch;
        if (ch === "'") quote = null;
        continue;
      }
      if (quote === '"') {
        if (ch === "\\" && i + 1 < str.length) {
          cur += ch + str[i + 1];
          i += 1;
          continue;
        }
        if (ch === "$" && next === "(") {
          const sub = extractBalancedCommandSub(str, i);
          if (sub.inner.trim()) {
            if (depth < 4) {
              parts.push(...splitSegmentsRespectingQuotes(sub.inner, depth + 1));
            } else {
              parts.push(sub.inner.trim());
            }
          }
          i = sub.endIdx;
          continue;
        }
        if (ch === "`") {
          const endIdx = findClosedBacktick(str, i);
          if (endIdx >= 0) {
            const inner = str.slice(i + 1, endIdx);
            if (inner.trim()) {
              if (depth < 4) {
                parts.push(...splitSegmentsRespectingQuotes(inner, depth + 1));
              } else {
                parts.push(inner.trim());
              }
            }
            i = endIdx;
            continue;
          }
          flush();
          continue;
        }
        cur += ch;
        if (ch === '"') quote = null;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "$" && next === "(") {
        flush();
        const sub = extractBalancedCommandSub(str, i);
        if (sub.inner.trim()) {
          if (depth < 4) {
            parts.push(...splitSegmentsRespectingQuotes(sub.inner, depth + 1));
          } else {
            parts.push(sub.inner.trim());
          }
        }
        i = sub.endIdx;
        continue;
      }
      if (ch === "`") {
        flush();
        const endIdx = findClosedBacktick(str, i);
        if (endIdx >= 0) {
          const inner = str.slice(i + 1, endIdx);
          if (inner.trim()) {
            if (depth < 4) {
              parts.push(...splitSegmentsRespectingQuotes(inner, depth + 1));
            } else {
              parts.push(inner.trim());
            }
          }
          i = endIdx;
          continue;
        }
        continue;
      }
      if (ch === ";" || ch === "\n" || ch === "\r" || ch === "|" || ch === "&") {
        flush();
        if ((ch === "|" && next === "|") || (ch === "&" && next === "&")) i += 1;
        continue;
      }
      cur += ch;
    }
    flush();
    return parts;
  }

  const SHELL_C_WRAPPER_RE =
    /^[\s({]*(?:(?:\/[\w.-]+)+\/)?(?:sh|bash|zsh)(?:\s+-[a-zA-Z]*c[a-zA-Z]*)\s+([\s\S]+)$/i;

  function extractWrappedShellPayload(seg) {
    const m = seg.match(SHELL_C_WRAPPER_RE);
    if (!m) return null;
    const body = m[1].trim().replace(/[)}]+$/, "").trim();
    if (body.length >= 2 && body.startsWith("'") && body.endsWith("'")) {
      return body.slice(1, -1).trim();
    }
    if (body.length >= 2 && body.startsWith('"') && body.endsWith('"')) {
      return body.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
    }
    return null;
  }

  const WRAPPER_PREFIX_RE =
    /^[\s({]*(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\s]+|(?:(?:\/[\w.-]+)+\/)?(?:sudo(?:\s+-[EHnPpsv])?|command(?:\s+-[pVv])?|nohup|env(?:\s+(?:-[i0]|-u\s+\S+))?|time(?:\s+-p)?)|--)\s+)*\\?/;
  const GIT_PUSH_RE =
    /^(?:"[^"]*git(?:\.exe)?"|'[^']*git(?:\.exe)?'|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:[\\/](?:[\w .-]+[\\/])+)?git(?:\.exe)?)(?:\s+-[Cc](?:\s+|(?=\S))(?:"[^"]*"|'[^']*'|\S+))*\s+push\b(.*)$/i;

  const VALUE_FLAG_RE = /^(?:--push-option|--repo|--receive-pack|--exec)$/i;

  function hasForcePush(cmd, depth = 0) {
    const segments = splitSegmentsRespectingQuotes(cmd);
    return segments.some((rawSeg) => {
      const trimmed = rawSeg.trim();
      if (!trimmed) return false;
      if (depth < 2) {
        const inner = extractWrappedShellPayload(trimmed);
        if (inner && hasForcePush(inner, depth + 1)) return true;
      }
      const normalized = trimmed.replace(WRAPPER_PREFIX_RE, "");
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
          if (/^-[a-zA-Z0-9]/.test(token)) {
            const flags = token.slice(1);
            let consumesNext = false;
            for (let k = 0; k < flags.length; k += 1) {
              const ch = flags[k];
              if (ch === "f") return true;
              if (ch === "o") {
                consumesNext = k === flags.length - 1;
                break;
              }
              if (!/[a-zA-Z0-9]/.test(ch)) {
                break;
              }
            }
            if (consumesNext) i += 1;
            continue;
          }
          if (VALUE_FLAG_RE.test(token)) {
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
  }

  const isForcePush = hasForcePush(command);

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
