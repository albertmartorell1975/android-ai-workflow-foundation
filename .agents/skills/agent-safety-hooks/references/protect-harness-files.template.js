#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - Protected Harness Files Guard Hook (JavaScript / Node.js)
 *
 * PURPOSE & PLATFORM COMPATIBILITY:
 * - Language: Node.js (JavaScript). Universal multi-platform implementation (macOS, Linux, Windows).
 * - Target Providers: Claude Code, Gemini / Antigravity, Cursor.
 * - Single Responsibility:
 *   1. Unconditionally blocks file-edit tools (root workspace and worktrees) from mutating sensitive
 *      developer-machine ($HOME / %USERPROFILE% / %APPDATA%) credentials and shell profiles
 *      (~/.gradle/gradle.properties, ~/.gradle/init.gradle*, ~/.gradle/init.d/*, ~/.ssh/*, ~/.aws/*,
 *      ~/.config/gh/*, GitHub CLI/hosts.yml, ~/.config/gcloud/*, %APPDATA%\gcloud\*,
 *      ~/.config/configstore/firebase-tools.json, ~/.android/adbkey & keystores, ~/.git-credentials,
 *      ~/.netrc, _netrc, ~/.npmrc, ~/.pypirc, ~/.docker/config.json, ~/.kube/config,
 *      ~/.bashrc, ~/.zshrc, ~/.bash_profile, ~/.zprofile, ~/.zshenv, ~/.profile, PowerShell profiles).
 *   2. Inside subagent worktrees (.worktrees/{impl,val,doc,wt}-*), prevents mutating Foundation harness,
 *      hook, CI workflow, or governance files (.agents/, .claude/, .cursor/, .github/workflows/, AGENTS.md,
 *      CONSTRAINTS.md) via file-edit tools or shell commands (including ../../ escapes), enforces Android CLI
 *      worktree boundaries (signals/auth/skills/update, sdk install/update/remove, emulator remove/delete,
 *      profiler heapdump, and profiler/preview/screen capture outputs outside git-ignored build/outputs/ or OS temp),
 *      and blocks raw outbound network/transfer tools (curl, wget, Invoke-WebRequest/iwr, Invoke-RestMethod/irm,
 *      certutil, bitsadmin, nc/ncat/netcat/socat, scp, sftp, rsync, ftp, tftp, ssh), remote publishing & external
 *      CLIs (gh, git push, git config --global/--system, firebase deploy/delete/auth:export, gcloud, aws, az, op,
 *      security, cmdkey, npx/npm install|publish/pnpm/yarn/pip/brew/winget/choco), and full environment dumps
 *      (bare env, bare printenv, Get-ChildItem Env:).
 *
 * GUARANTEED NON-INTERFERENCE:
 * - Never relies on process.cwd() (reads payload cwd, workspacePaths/workspace_roots, file paths, and commandLine).
 * - Always allows root repository edits (including AGENTS.md, gradle.properties, .agents/) and Parallel Wave
 *   orchestrator worktrees (.worktrees/<feature-id>), as well as Root Orchestrator cleanup/publish commands
 *   mentioning `.worktrees/impl-*` (e.g. `git worktree remove .worktrees/impl-auth --force && git push ...`).
 * - Always allows non-protected files inside subagent worktrees (PROGRESS.md, feature_list.json,
 *   docs/features/**, Kotlin/Gradle/test files) and local git/Gradle/Android CLI verification.
 * - Allows read-only execution of Foundation helper scripts (node .agents/skills/<skill>/scripts/<name>.mjs).
 * - Fail-closed on malformed JSON or non-object/array payloads (exit 2 + stderr + deny JSON on Claude/Cursor;
 *   exit 0 + stderr + deny JSON on Antigravity).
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

const HOME_ROOT_PREFIX =
  "(?:~|\\$home|\\$\\{home\\}|\\$\\{?env:home\\}?|%userprofile%|\\$\\{?env:userprofile\\}?|%appdata%|\\$\\{?env:appdata\\}?|\\/root|\\/users\\/[^\"'`/]+|\\/home\\/[^\"'`/]+|[a-z]:\\/users\\/[^\"'`/]+)";

const SENSITIVE_HOST_FILE_RE = new RegExp(
  [
    "(?:^|\\/)\\.gradle\\/(?:gradle\\.properties|init\\.gradle(?:\\.kts)?)$",
    "(?:^|\\/)\\.gradle\\/init\\.d(?:\\/|$)",
    "(?:^|\\/)\\.ssh(?:\\/|$)",
    "(?:^|\\/)(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)$",
    "(?:^|\\/)\\.aws(?:\\/|$)",
    "(?:^|\\/)\\.config\\/(?:gh|gcloud)(?:\\/|$)",
    "(?:^|\\/)\\.config\\/configstore\\/firebase-tools\\.json$",
    "(?:^|\\/)\\.config\\/git\\/config$",
    "(?:^|\\/)(?:%appdata%|\\$\\{?env:appdata\\}?|appdata\\/roaming)\\/gcloud(?:\\/|$)",
    "(?:^|\\/)github\\s+cli\\/hosts\\.yml$",
    "(?:^|\\/)\\.android\\/(?:adbkey|[^/]+\\.(?:jks|keystore|p12|pfx))$",
    "(?:^|\\/)(?:\\.gitconfig|\\.git-credentials|\\.netrc|_netrc|\\.pypirc|\\.docker\\/config\\.json|\\.kube\\/config)$",
    `^${HOME_ROOT_PREFIX}\\/\\.npmrc$`,
    "(?:^|\\/)(?:\\.bashrc|\\.bash_profile|\\.zshrc|\\.zprofile|\\.zshenv|\\.profile)$",
    "(?:^|\\/)(?:microsoft\\.powershell_profile\\.ps1|(?:windows)?powershell\\/profile\\.ps1)$",
    "^\\$(?:\\{profile\\}|profile(?:\\.[a-z0-9_]+)?)$"
  ].join("|"),
  "i"
);

// Strictly linear O(n) wrapper prefix (no nested ambiguous quantifiers)
const WRAPPER_TOKENS_PATTERN =
  "(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+|\\\\?(?:(?:\\/[\\w.-]+)+\\/)?(?:sudo(?:\\s+-[EHnPpsv])?|command(?:\\s+-[pVv])?|nohup|env(?:\\s+-[i0]|\\s+-u\\s+\\S+)?|nice(?:\\s+-n\\s+-?\\d+)?|stdbuf(?:\\s+-[ioe]\\S+)?|timeout(?:\\s+\\d+[smhd]?)?|time(?:\\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do|--)\\s+)*";

const NON_ENV_WRAPPER_TOKENS_PATTERN =
  "(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+|\\\\?(?:(?:\\/[\\w.-]+)+\\/)?(?:sudo(?:\\s+-[EHnPpsv])?|command(?:\\s+-[pVv])?|nohup|nice(?:\\s+-n\\s+-?\\d+)?|stdbuf(?:\\s+-[ioe]\\S+)?|timeout(?:\\s+\\d+[smhd]?)?|time(?:\\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do)\\s+)*";

const SUBAGENT_WRAPPER_PREFIX =
  `^[\\s({]*${WRAPPER_TOKENS_PATTERN}(?:(?:(?:\\/[\\w.-]+)+\\/|[A-Za-z]:\\/(?:[\\w.-]+\\/)+)?(?:sh|bash|zsh|cmd(?:\\.exe)?|powershell(?:\\.exe)?|pwsh(?:\\.exe)?)(?:\\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\\/[a-zA-Z])(?:\\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\\s+["'\`]?[\\s({]*)*${WRAPPER_TOKENS_PATTERN}`;

const NON_ENV_SUBAGENT_WRAPPER_PREFIX =
  `^[\\s({]*${NON_ENV_WRAPPER_TOKENS_PATTERN}(?:(?:(?:\\/[\\w.-]+)+\\/|[A-Za-z]:\\/(?:[\\w.-]+\\/)+)?(?:sh|bash|zsh|cmd(?:\\.exe)?|powershell(?:\\.exe)?|pwsh(?:\\.exe)?)(?:\\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\\/[a-zA-Z])(?:\\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\\s+["'\`]?[\\s({]*)*${NON_ENV_WRAPPER_TOKENS_PATTERN}`;

const BIN_PATH_PREFIX =
  "(?:[\"'](?:\\\\|(?:\\/[^\"'`/]+)+\\/|[A-Za-z]:\\/(?:[^\"'`/]+\\/)+)?|(?:\\\\|(?:\\/[\\w.-]+)+\\/|[A-Za-z]:\\/(?:[\\w .-]+\\/)+)?)";

const GIT_GLOBAL_OPTS_PATTERN =
  "(?:(?:-[Cc](?:\\s+|(?=\\S))(?:\"[^\"]*\"|'[^']*'|\\S+)|--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source|list-cmds)(?:=|\\s+)(?:\"[^\"]*\"|'[^']*'|\\S+)|--(?:no-pager|bare|literal-pathspecs|no-optional-locks|paginate|no-advice|no-replace-objects|no-lazy-fetch|exec-path|html-path|man-path|info-path)|-[pP])\\s+)*";

const GIT_SAFE_METADATA_CMD_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}git(?:\\.exe)?["']?\\s+${GIT_GLOBAL_OPTS_PATTERN}(commit|tag|log|grep)\\b([\\s\\S]*)$`,
  "i"
);

const SUBAGENT_NETWORK_TOOL_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|certutil|bitsadmin|nc|ncat|netcat|socat|scp|sftp|rsync|ftp|tftp|ssh)(?:\\.exe)?["']?(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_CLOUD_OR_SECRET_CLI_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}(gcloud|aws|az|op|security|cmdkey)(?:\\.exe|\\.cmd|\\.bat)?["']?(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_FIREBASE_CMD_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}firebase(?:-tools)?(?:\\.exe|\\.cmd|\\.bat)?["']?(?:\\s+(.*))?$`,
  "i"
);

const SUBAGENT_PKG_INSTALLER_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}(npx|pnpm|yarn|pip|pip3|brew|winget|choco)(?:\\.exe|\\.cmd|\\.bat)?["']?(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_NPM_CMD_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}npm(?:\\.exe|\\.cmd|\\.bat)?["']?(?:\\s+(.*))?$`,
  "i"
);

const SUBAGENT_GH_CLI_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}gh(?:\\.exe)?["']?(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_GIT_PUSH_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}git(?:\\.exe)?["']?\\s+${GIT_GLOBAL_OPTS_PATTERN}push(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_GIT_GLOBAL_CONFIG_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}git(?:\\.exe)?["']?\\s+${GIT_GLOBAL_OPTS_PATTERN}config\\b[^;|&\\n]*(?:--global|--system|(?:--file|-f)(?:=|\\s+)[^\\s;|&]*(?:\\.gitconfig|\\.config\\/git\\/config))(?=$|[\\s"'\`()])`,
  "i"
);

const SUBAGENT_ENV_CMD_RE = new RegExp(
  `${NON_ENV_SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}(env|printenv)(?:\\.exe)?["']?(?:\\s+(.*))?$`,
  "i"
);

const SUBAGENT_PS_ENV_DUMP_RE = new RegExp(
  `${NON_ENV_SUBAGENT_WRAPPER_PREFIX}(?:get-childitem|gci|ls|dir|get-item|gi)(?:\\.exe)?\\s+(?:(?:-path|-literalpath)\\s+)?["']?env:(?:[\\/\\\\]?\\*|[\\/\\\\])?["']?(?=$|[\\s"'\`()}])`,
  "i"
);

const SAFE_HELPER_SCRIPT_RE =
  /^\s*(?:["'](?:(?:\/[^"'`/]+)+\/|[A-Za-z]:\/(?:[^"'`/]+\/)+)?node(?:\.exe)?["']|(?:(?:\/[\w.-]+)+\/|[A-Za-z]:\/(?:[\w .-]+\/)+)?node(?:\.exe)?)\s+(?:["'](?:[^"'`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs["']|(?:[^\s"'`]*\/)?\.agents\/skills\/[a-z0-9_-]+\/scripts\/[a-z0-9_-]+\.mjs)(?=$|\s)(.*)$/i;

const MUTATING_VERBS =
  "tee|rm|mv|cp|copy|xcopy|robocopy|move|ren|rename|install|chmod|touch|truncate|dd|ln|patch|del|erase|rd|rmdir|cmd|set-content|add-content|out-file|remove-item|move-item|copy-item|new-item|clear-content|rename-item|set-item|sc|ac|ri|mi|ni|cpi|clc|rni|si|node|python|python3|py|ruby|perl|pwsh|powershell|bash|sh|zsh";

const MUTATING_CMD_RE = new RegExp(
  `(?:^|[|({]\\s*)${WRAPPER_TOKENS_PATTERN}${BIN_PATH_PREFIX}(?:${MUTATING_VERBS})(?:\\.exe)?["']?(?=$|[\\s"'\`()])`,
  "i"
);

const INPLACE_EDIT_CMD_RE = new RegExp(
  `(?:^|[|({]\\s*)${WRAPPER_TOKENS_PATTERN}${BIN_PATH_PREFIX}(?:sed|perl)(?:\\.exe)?["']?(?:\\s+.*?)?\\s+(?:-[a-zA-Z]*i|--in-place(?:=|\\b))`,
  "i"
);

const GIT_MUTATE_RE = new RegExp(
  `(?:^|[|({]\\s*)${WRAPPER_TOKENS_PATTERN}${BIN_PATH_PREFIX}git(?:\\.exe)?["']?\\s+${GIT_GLOBAL_OPTS_PATTERN}(?:apply|restore|rm|mv|reset|checkout)\\b`,
  "i"
);

const ANDROID_CLI_BASE_RE = new RegExp(
  `${SUBAGENT_WRAPPER_PREFIX}${BIN_PATH_PREFIX}android(?:\\.exe|\\.cmd|\\.bat)?["']?(?:\\s+(.*))?$`,
  "i"
);

const OUTPUT_FLAG_GLOBAL_RE =
  /(?:^|\s)(?:--output(?:=|\s+)|-o(?:=|\s+|(?=\S)))(?:"([^"]+)"|'([^']+)'|([^\s;|&><]+))/gi;

const SHELL_EXEC_PAYLOAD_RE = new RegExp(
  `^[\\s({]*${WRAPPER_TOKENS_PATTERN}(?:(?:(?:\\/[\\w.-]+)+\\/|[A-Za-z]:[\\\\/](?:[\\w.-]+[\\\\/])+)?(?:(?:sh|bash|zsh|cmd(?:\\.exe)?|powershell(?:\\.exe)?|pwsh(?:\\.exe)?)(?:\\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\\/[a-zA-Z])(?:\\s+(?:Bypass|RemoteSigned|Unrestricted))?)+|(?:eval|invoke-expression|iex)))\\s+([\\s\\S]+)$`,
  "i"
);

const NON_GRADLE_PREFIX_RE = /^(?:\.\/)?(?:docs|tests|scripts|\.agents|\.claude|\.cursor|\.github)\//i;

const ENTER_WORKTREE_RE =
  /^[\s({]*(?:cd|pushd|set-location|sl|push-location)\b[^\r\n;|&]*(?:["']([^"'`]*?(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/"'`]+)(?:\/[^"'`]*)?["']|([^\s"'`(=;,]*\.worktrees\/(?:impl|val|doc|wt)-[^/\s"'`(=;,]+)(?:\/[^\s"'`(=;,]*)?)/i;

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

  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (
      payload.hook_event_name === "beforeShellExecution" ||
      payload.hook_event_name === "preToolUse" ||
      (typeof payload.command === "string" && !payload.toolCall)
    ) {
      return "cursor";
    }
    if (payload.hook_event_name === "BeforeTool" || payload.toolCall) {
      return "antigravity";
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

function findWorktreeContextInCommand(commandLine, depth = 0) {
  if (!commandLine || typeof commandLine !== "string") return null;
  const segments = splitCommandSegmentsRespectingQuotes(commandLine);
  for (const rawSeg of segments) {
    const seg = rawSeg.trim();
    if (!seg) continue;
    const normSeg = stripPosixCommandEscapes(seg).replace(/\\/g, "/");
    const enterMatch = normSeg.match(ENTER_WORKTREE_RE);
    if (enterMatch) {
      return buildWorktreeContext(enterMatch[1] || enterMatch[2]);
    }
    if (depth < 2) {
      const inner = extractWrappedShellPayload(stripPosixCommandEscapes(seg));
      if (inner) {
        const innerCtx = findWorktreeContextInCommand(inner, depth + 1);
        if (innerCtx) return innerCtx;
      }
    }
  }
  return null;
}

function findWorktreeContext(pathSources, commandLine, hasExplicitWorkspace) {
  for (const src of pathSources) {
    if (!src || typeof src !== "string") continue;
    const norm = src.replace(/\\/g, "/").trim();
    const match = norm.match(/^(.*(?:^|\/)\.worktrees\/(?:impl|val|doc|wt)-[^/]+)(?:\/|$)/i);
    if (match) {
      return buildWorktreeContext(match[1]);
    }
  }

  if (commandLine && typeof commandLine === "string") {
    if (hasExplicitWorkspace) {
      // When cwd/workspace is explicitly outside a subagent worktree (e.g. Root Orchestrator in /repo),
      // only enter subagent worktree mode if a command (including inside wrapped shells) explicitly
      // cd/pushd/Set-Location's into `.worktrees/{impl,val,doc,wt}-*`.
      return findWorktreeContextInCommand(commandLine, 0);
    }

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

function stripPosixCommandEscapes(str) {
  return String(str || "").replace(/(^|[\s({])\\(?=[A-Za-z])/g, "$1");
}

function countPrecedingChars(str, idx, target) {
  let count = 0;
  for (let k = idx - 1; k >= 0 && str[k] === target; k -= 1) {
    count += 1;
  }
  return count;
}

function findClosedBacktickEnd(str, startIdx) {
  let innerQuote = null;
  for (let k = startIdx + 1; k < str.length; k += 1) {
    const c = str[k];
    if (c === "`" && countPrecedingChars(str, k, "\\") % 2 === 0) {
      return innerQuote === null ? k : -1;
    }
    if (innerQuote === "'") {
      if (c === "'") innerQuote = null;
      continue;
    }
    if (innerQuote === '"') {
      if (c === '"' && countPrecedingChars(str, k, "\\") % 2 === 0) {
        innerQuote = null;
      }
      continue;
    }
    if ((c === '"' || c === "'") && countPrecedingChars(str, k, "\\") % 2 === 0) {
      innerQuote = c;
    }
  }
  return -1;
}

function extractBalancedCommandSub(str, startIdx, subDepth = 0) {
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
      if (c === "`") {
        const bs = countPrecedingChars(str, j, "\\");
        const bt = countPrecedingChars(str, j, "`");
        if (bs % 2 === 0 && bt % 2 === 0 && (nxt === '"' || nxt === "`")) {
          j += 1;
        }
        continue;
      }
      if (c === '"') {
        if (countPrecedingChars(str, j, "\\") % 2 === 0) innerQuote = null;
        continue;
      }
      if (c === "$" && nxt === "(") {
        if (subDepth < 16) {
          const nested = extractBalancedCommandSub(str, j, subDepth + 1);
          j = nested.endIdx;
        } else {
          depth += 1;
          j += 1;
        }
        continue;
      }
      continue;
    }

    if (c === "`") {
      const bs = countPrecedingChars(str, j, "\\");
      const bt = countPrecedingChars(str, j, "`");
      if (bs % 2 === 0 && bt % 2 === 0 && (nxt === '"' || nxt === "'" || nxt === "`")) {
        j += 1;
      }
      continue;
    }

    if ((c === '"' || c === "'") && countPrecedingChars(str, j, "\\") % 2 === 0) {
      innerQuote = c;
      continue;
    }
    if (c === "$" && nxt === "(") {
      if (subDepth < 16) {
        const nested = extractBalancedCommandSub(str, j, subDepth + 1);
        j = nested.endIdx;
      } else {
        depth += 1;
        j += 1;
      }
      continue;
    }
    if (c === "(" && countPrecedingChars(str, j, "\\") % 2 === 0) {
      depth += 1;
      continue;
    }
    if (c === ")" && countPrecedingChars(str, j, "\\") % 2 === 0) {
      depth -= 1;
      if (depth === 0) {
        return { inner: str.slice(startIdx + 2, j), endIdx: j };
      }
    }
  }
  return { inner: str.slice(startIdx + 2), endIdx: str.length - 1 };
}

function stripQuotedText(str) {
  let out = "";
  let quote = null;
  let inBacktick = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    const next = str[i + 1] || "";

    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }

    if (quote === '"') {
      if (ch === "`") {
        const bs = countPrecedingChars(str, i, "\\");
        const bt = countPrecedingChars(str, i, "`");
        if (bs % 2 === 1) {
          continue;
        }
        if (inBacktick) {
          inBacktick = false;
          continue;
        }
        if (bt % 2 === 0 && (next === '"' || next === "`")) {
          i += 1;
          continue;
        }
        inBacktick = true;
        continue;
      }
      if (ch === "$" && next === "(") {
        const sub = extractBalancedCommandSub(str, i, 0);
        i = sub.endIdx;
        continue;
      }
      if (ch === '"' && countPrecedingChars(str, i, "\\") % 2 === 0) {
        quote = null;
        inBacktick = false;
      }
      continue;
    }

    if (ch === "`") {
      const bs = countPrecedingChars(str, i, "\\");
      const bt = countPrecedingChars(str, i, "`");
      if (bs % 2 === 0) {
        const closeIdx = findClosedBacktickEnd(str, i);
        if (closeIdx >= 0) {
          i = closeIdx;
          continue;
        }
        if (bt % 2 === 0 && (next === '"' || next === "'" || next === "`")) {
          out += ch + next;
          i += 1;
          continue;
        }
      }
    }

    if (ch === '"' || ch === "'") {
      if (countPrecedingChars(str, i, "\\") % 2 === 1) {
        out += ch;
        continue;
      }
      quote = ch;
      out += " ";
    } else {
      out += ch;
    }
  }
  return out;
}

function hasOutputRedirection(segment) {
  const unquoted = stripQuotedText(segment)
    .replace(/\b2>\s*\/dev\/null\b/gi, "")
    .replace(/\b[0-9]*>&[0-9]+\b/g, "");
  return /(?:^|[^<])(?:[0-9]*>>?)/.test(unquoted);
}

function splitCommandSegmentsRespectingQuotes(str, depth = 0) {
  const parts = [];
  let cur = "";
  let quote = null;
  let inBacktick = false;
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
      if (ch === "`") {
        const bs = countPrecedingChars(str, i, "\\");
        const bt = countPrecedingChars(str, i, "`");
        if (bs % 2 === 1) {
          cur += ch;
          continue;
        }
        if (inBacktick) {
          inBacktick = false;
          flush();
          continue;
        }
        if (bt % 2 === 0 && (next === '"' || next === "`")) {
          cur += ch + next;
          i += 1;
          continue;
        }
        inBacktick = true;
        flush();
        continue;
      }
      if (ch === '"') {
        const bs = countPrecedingChars(str, i, "\\");
        cur += ch;
        if (bs % 2 === 0) {
          quote = null;
          inBacktick = false;
        }
        continue;
      }
      if (ch === "$" && next === "(") {
        const sub = extractBalancedCommandSub(str, i, 0);
        if (sub.inner.trim()) {
          if (depth < 8) {
            parts.push(...splitCommandSegmentsRespectingQuotes(sub.inner, depth + 1));
          } else {
            parts.push(sub.inner.trim());
          }
        }
        i = sub.endIdx;
        continue;
      }
      cur += ch;
      continue;
    }

    if (ch === "`") {
      const bs = countPrecedingChars(str, i, "\\");
      const bt = countPrecedingChars(str, i, "`");
      if (bs % 2 === 1) {
        cur += ch;
        continue;
      }
      const closeIdx = findClosedBacktickEnd(str, i);
      if (closeIdx >= 0) {
        flush();
        const inner = str.slice(i + 1, closeIdx);
        if (inner.trim()) {
          if (depth < 8) {
            parts.push(...splitCommandSegmentsRespectingQuotes(inner, depth + 1));
          } else {
            parts.push(inner.trim());
          }
        }
        i = closeIdx;
        continue;
      }
      if (bt % 2 === 0 && (next === '"' || next === "'" || next === "`")) {
        cur += ch + next;
        i += 1;
        continue;
      }
      flush();
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (countPrecedingChars(str, i, "\\") % 2 === 1) {
        cur += ch;
        continue;
      }
      quote = ch;
      cur += ch;
      continue;
    }

    if (ch === ";" || ch === "\n" || ch === "\r") {
      flush();
      continue;
    }
    if (ch === "$" && next === "(") {
      const sub = extractBalancedCommandSub(str, i, 0);
      if (sub.inner.trim()) {
        if (depth < 8) {
          parts.push(...splitCommandSegmentsRespectingQuotes(sub.inner, depth + 1));
        } else {
          parts.push(sub.inner.trim());
        }
      }
      i = sub.endIdx;
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flush();
      i += 1;
      continue;
    }
    if (ch === "|") {
      flush();
      continue;
    }
    if (ch === "&") {
      const prev = i > 0 ? str[i - 1] : "";
      if (prev !== ">" && next !== ">") {
        flush();
        continue;
      }
    }
    cur += ch;
  }

  flush();
  return parts;
}

function tokenizeShellArgs(str) {
  const tokens = [];
  const re = /(?:"[^"]*"|'[^']*'|[^\s"']+)+/g;
  let m;
  while ((m = re.exec(str || "")) !== null) {
    const cleaned = m[0].replace(/^["'`]+|["'`]+$/g, "").replace(/["']/g, "");
    if (cleaned) tokens.push(cleaned);
  }
  return tokens;
}

function isGitSafeMetadataSegment(rawSegment) {
  const norm = stripPosixCommandEscapes(rawSegment).replace(/\\/g, "/");
  const match = norm.match(GIT_SAFE_METADATA_CMD_RE);
  if (!match || hasOutputRedirection(rawSegment)) {
    return false;
  }
  const subcmd = (match[1] || "").toLowerCase();
  const trailingArgs = match[2] || "";
  const tokens = tokenizeShellArgs(trailingArgs);
  for (const tok of tokens) {
    if (
      /^--(?:no-index|untracked|no-exclude-standard)$/i.test(tok) ||
      /^--(?:file|template|pathspec-from-file|output)(?:=|$)/i.test(tok)
    ) {
      return false;
    }
    if ((subcmd === "commit" || subcmd === "tag") && /^-[a-zA-Z]*[Ft]/.test(tok)) {
      return false;
    }
    if (subcmd === "grep" && /^-[a-zA-Z]*[uf]/.test(tok)) {
      return false;
    }
  }
  return true;
}

function extractCliPositionalTokens(argsText, valueFlagRe, maxCount = 3) {
  const tokens = tokenizeShellArgs(argsText || "");
  const positional = [];
  let afterDoubleDash = false;
  for (let i = 0; i < tokens.length && positional.length < maxCount; i += 1) {
    const tok = tokens[i];
    if (tok === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith("-")) {
      if (!tok.includes("=") && valueFlagRe && valueFlagRe.test(tok)) {
        i += 1;
      }
      continue;
    }
    positional.push(tok.toLowerCase());
  }
  return positional;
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
      if (ch === quote) {
        if (quote === "'") {
          quote = null;
        } else {
          let bs = 0;
          for (let k = i - 1; k >= 0 && str[k] === "\\"; k -= 1) bs += 1;
          if (bs % 2 === 0) quote = null;
        }
      }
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
    return null;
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
  if (rawOut !== rawOut.trim() || rawOut.length === 0) return false;

  const slashNorm = rawOut.replace(/\\/g, "/");
  const lowerRaw = slashNorm.toLowerCase();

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
      /^(?:\$\{?env:(?:temp|tmp)\}?|%(?:temp|tmp)%|\$\{?(?:tmpdir|temp|tmp)\}?)($|\/)/.test(lowerRaw)
    ) {
      return true;
    }
  }

  const collapsed = normalizePosix(slashNorm).toLowerCase();
  if (collapsed.startsWith("..")) return false;
  if (!/(?:^|\/)build\/outputs(?:\/|$)/.test(collapsed)) return false;

  const relFromWt = ctx && ctx.worktreeRoot ? relativeToBase(ctx.worktreeRoot, collapsed) : null;
  if (
    isAbsolutePosix(collapsed) &&
    ctx &&
    ctx.worktreeRoot &&
    isAbsolutePosix(ctx.worktreeRoot) &&
    relFromWt === null
  ) {
    return false;
  }
  const checkRel = relFromWt !== null ? relFromWt : collapsed;
  if (NON_GRADLE_PREFIX_RE.test(checkRel)) return false;

  const gitIgnored = isGitIgnoredInWorktree(rawOut, cwd, ctx);
  if (gitIgnored === false) return false;

  return true;
}

function extractAllOutputFlagValues(rest) {
  const values = [];
  for (const m of rest.matchAll(OUTPUT_FLAG_GLOBAL_RE)) {
    values.push(m[1] || m[2] || m[3] || "");
  }
  return values;
}

function checkAndroidCliPolicy(normSegment, cwd, ctx) {
  const match = normSegment.match(ANDROID_CLI_BASE_RE);
  if (!match) {
    return null;
  }

  const rawArgs = (match[1] || "").trim();
  if (!rawArgs) {
    return null;
  }

  const tokens = tokenizeShellArgs(rawArgs).map((t) => t.replace(/[)}]+$/, "")).filter(Boolean);
  const androidValueFlagRe =
    /^(?:--sdk|--device|-d|-s|--serial|--package|--apk|--apks|--channel|--output|-o|--screenshot|--string|--format|--firebase-app|--avd|--profile|--duration)$/i;

  let subcommand = "";
  let subIdx = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === "--") continue;
    if (tok.startsWith("-")) {
      if (!tok.includes("=") && androidValueFlagRe.test(tok)) {
        i += 1;
      }
      continue;
    }
    if (/^[a-z][a-z0-9-]*$/i.test(tok)) {
      subcommand = tok.toLowerCase();
      subIdx = i;
      break;
    }
  }

  if (!subcommand) {
    return null;
  }

  const remainingTokens = tokens.slice(subIdx + 1);
  const actions = [];
  for (let i = 0; i < remainingTokens.length && actions.length < 2; i += 1) {
    const tok = remainingTokens[i];
    if (tok === "--") continue;
    if (tok.startsWith("-")) {
      if (!tok.includes("=") && androidValueFlagRe.test(tok)) {
        i += 1;
      }
      continue;
    }
    actions.push(tok.toLowerCase());
  }
  const [action1 = "", action2 = ""] = actions;
  const rest = rawArgs;

  if (subcommand === "signals" || subcommand === "auth") {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android ${subcommand}'. ` +
      "Production Crashlytics telemetry and Google authentication are reserved for the main agent in the root workspace."
    );
  }

  if (/(?:^|\s)(?:-h|--help)(?=\s|$)/i.test(rest)) {
    return null;
  }

  if (subcommand === "skills" || subcommand === "update") {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'android ${subcommand}'. ` +
      "Skill management and global Android CLI updates are reserved for the main agent in the root workspace."
    );
  }

  if (subcommand === "sdk" && /^(?:install|update|remove|uninstall)$/.test(action1)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not mutate global Android SDK packages via 'android sdk ${action1}'. ` +
      "Read-only inspection ('android sdk list') remains allowed."
    );
  }

  if (subcommand === "emulator" && /^(?:remove|delete)$/.test(action1)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not delete developer AVDs via 'android emulator ${action1}'.`
    );
  }

  if (subcommand === "screen" && action1 === "capture") {
    const outValues = extractAllOutputFlagValues(rest);
    if (outValues.length === 0 || outValues.some((v) => !isSafeArtifactOutputPath(v, cwd, ctx))) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        "'android screen capture' in subagent worktrees must specify '-o' / '--output' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
      );
    }
    return null;
  }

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
      const outValues = extractAllOutputFlagValues(rest);
      if (outValues.length === 0 || outValues.some((v) => !isSafeArtifactOutputPath(v, cwd, ctx))) {
        return (
          "Blocked by Android AI Workflow Foundation harness protection hook: " +
          "'android profiler' captures in subagent worktrees must specify '--output' / '-o' inside a git-ignored 'build/outputs/...' directory or OS temp directory (never the tracked worktree)."
        );
      }
    }
    return null;
  }

  if (subcommand === "preview" && action1 === "render") {
    const outValues = extractAllOutputFlagValues(rest);
    if (outValues.some((v) => !isSafeArtifactOutputPath(v, cwd, ctx))) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        "'android preview render' with '-o' / '--output' in subagent worktrees must target a git-ignored 'build/outputs/...' directory or OS temp directory (or omit '-o' to use the default temp dir)."
      );
    }
    return null;
  }

  return null;
}

function isSensitiveHostFilePath(rawPath, cwd) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const slashRaw = rawPath.replace(/\\/g, "/").trim().replace(/\/+$/, "");
  if (!slashRaw) return false;

  const candidates = [slashRaw, normalizePosix(slashRaw).replace(/\/+$/, "")];
  if (
    cwd &&
    !isAbsolutePosix(slashRaw) &&
    !/^(?:~|\$home|\$\{home\}|\$\{?env:(?:home|userprofile|appdata)\}?|%userprofile%|%appdata%|\$profile|\$\{profile\})/i.test(
      slashRaw
    )
  ) {
    const joined = normalizePosix(`${normalizePosix(cwd)}/${slashRaw}`).replace(/\/+$/, "");
    candidates.push(joined);
  }

  for (const candidate of candidates) {
    if (SENSITIVE_HOST_FILE_RE.test(candidate)) {
      return true;
    }
  }
  return false;
}

function isFullEnvDumpCommand(pipedCmd) {
  if (SUBAGENT_PS_ENV_DUMP_RE.test(pipedCmd)) {
    return true;
  }

  const m = pipedCmd.match(SUBAGENT_ENV_CMD_RE);
  if (!m) {
    return false;
  }

  const bin = m[1].toLowerCase();
  const rawArgs = (m[2] || "").replace(/["')}\s]+$/g, "").trim();
  if (!rawArgs) {
    return true;
  }

  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let tm;
  while ((tm = re.exec(rawArgs)) !== null) {
    const t = (tm[1] ?? tm[2] ?? tm[3] ?? "").trim();
    if (t) tokens.push(t);
  }

  if (bin === "printenv") {
    // Bare `printenv` or `printenv -0` dumps all env vars; `printenv JAVA_HOME` names a specific var (allowed)
    let afterDoubleDash = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && tok.startsWith("-")) {
        continue;
      }
      if (/^[0-9]*(?:>>?|<)$/.test(tok)) {
        i += 1; // skip redirection target filename (e.g. `printenv > /tmp/leak.txt`)
        continue;
      }
      if (/^[0-9]*(?:>>?|<)/.test(tok)) {
        continue;
      }
      return false;
    }
    return true;
  }

  // `env` with no executable command after flags/assignments dumps the entire environment
  let afterDoubleDash = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith("-")) {
      if (/^(?:-u|--unset|-C|--chdir|-S|--split-string)$/i.test(tok)) {
        i += 1;
      }
      continue;
    }
    if (!afterDoubleDash && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      continue;
    }
    if (/^[0-9]*(?:>>?|<)$/.test(tok)) {
      i += 1; // skip redirection target filename (e.g. `env > /tmp/leak.txt`)
      continue;
    }
    if (/^[0-9]*(?:>>?|<)/.test(tok)) {
      continue;
    }
    return false; // Found a real command to execute (e.g. `env CI=true ./gradlew test`)
  }
  return true;
}

function checkSubagentNetworkAndRemotePolicy(pipedCmd) {
  const netMatch = pipedCmd.match(SUBAGENT_NETWORK_TOOL_RE);
  if (netMatch) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run outbound network/transfer command '${netMatch[1]}'. ` +
      "Subagents perform local verification only (Gradle, JUnit, static-audit, local emulator ADB)."
    );
  }

  const cloudMatch = pipedCmd.match(SUBAGENT_CLOUD_OR_SECRET_CLI_RE);
  if (cloudMatch) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run cloud or OS secret-manager CLI '${cloudMatch[1]}'.`
    );
  }

  const fbMatch = pipedCmd.match(SUBAGENT_FIREBASE_CMD_RE);
  if (fbMatch) {
    const pos = extractCliPositionalTokens(
      fbMatch[1],
      /^(?:-P|--project|--config|--token|--account|--only|--except|-m|--message)$/i,
      2
    );
    if (
      pos[0] &&
      /^(?:deploy|firestore:delete|database:remove|functions:delete|hosting:disable|auth:export|login|logout|apps:sdkconfig)$/i.test(
        pos[0]
      )
    ) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run remote or destructive Firebase CLI operations (deploy, delete, auth:export, login/logout)."
      );
    }
  }

  const pkgMatch = pipedCmd.match(SUBAGENT_PKG_INSTALLER_RE);
  if (pkgMatch) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      `Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run external package installer or remote runner '${pkgMatch[1]}'. ` +
      "Use Gradle/libs.versions.toml for Android dependencies and 'node .agents/skills/<skill>/scripts/<name>.mjs' for Foundation helper scripts."
    );
  }

  const npmMatch = pipedCmd.match(SUBAGENT_NPM_CMD_RE);
  if (npmMatch) {
    const pos = extractCliPositionalTokens(
      npmMatch[1],
      /^(?:--prefix|-C|--registry|--loglevel|--cache|--userconfig|--globalconfig|--workspace|-w)$/i,
      2
    );
    if (
      pos[0] &&
      /^(?:install|i|ci|add|publish|exec|x|update|up|upgrade|uninstall|rm|remove|login|adduser|token)$/i.test(
        pos[0]
      )
    ) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run mutating or remote 'npm' commands (install, publish, exec/x, token)."
      );
    }
  }

  if (SUBAGENT_GH_CLI_RE.test(pipedCmd)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run GitHub CLI ('gh'). " +
      "PR inspection, comments, and publishing are reserved for workflow-orchestrator in the root workspace."
    );
  }

  if (SUBAGENT_GIT_PUSH_RE.test(pipedCmd)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not run 'git push'. " +
      "Subagents commit locally to wt/impl-<id>; remote pushing is reserved for workflow-orchestrator."
    );
  }

  if (SUBAGENT_GIT_GLOBAL_CONFIG_RE.test(pipedCmd)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not modify global or system Git configuration ('git config --global/--system')."
    );
  }

  if (isFullEnvDumpCommand(pipedCmd)) {
    return (
      "Blocked by Android AI Workflow Foundation harness protection hook: " +
      "Dumping the entire process environment ('env', 'printenv', 'Get-ChildItem Env:') inside subagent worktrees is prohibited to prevent leaking exported shell tokens. " +
      "Query specific non-secret variables (e.g. ANDROID_HOME, JAVA_HOME) instead."
    );
  }

  return null;
}

function extractWrappedShellPayload(segment) {
  const m = String(segment || "").match(SHELL_EXEC_PAYLOAD_RE);
  if (!m) return null;
  const body = (m[1] || "").trim().replace(/[)}]+$/, "").trim();
  if (!body) return null;
  if (body.startsWith('"') && body.endsWith('"') && body.length >= 2) {
    return body.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
  }
  if (body.startsWith("'") && body.endsWith("'") && body.length >= 2) {
    return body.slice(1, -1).trim();
  }
  return null;
}

function checkProtectedCommand(commandLine, cwd, ctx, depth = 0) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const blockReason =
    "Blocked by Android AI Workflow Foundation harness protection hook: " +
    "Subagent worktrees (.worktrees/{impl,val,doc,wt}-*) must not mutate protected governance, hook, or CI workflow files " +
    "(.agents/, .claude/, .cursor/, .github/workflows/, AGENTS.md, CONSTRAINTS.md).";

  const segments = splitCommandSegmentsRespectingQuotes(commandLine);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    // Split pipes on RAW segment BEFORE normalizing backslashes so escaped quotes (\") stay intact
    const rawPipedList = splitPipesRespectingQuotes(segment);
    for (const rawPipedCmd of rawPipedList) {
      if (isGitSafeMetadataSegment(rawPipedCmd)) {
        continue;
      }
      if (depth < 2) {
        const innerPayload = extractWrappedShellPayload(stripPosixCommandEscapes(rawPipedCmd));
        if (innerPayload) {
          const innerBlock = checkProtectedCommand(innerPayload, cwd, ctx, depth + 1);
          if (innerBlock) return innerBlock;
        }
      }
      const pipedCmd = stripPosixCommandEscapes(rawPipedCmd).replace(/\\/g, "/");
      const androidCliBlock = checkAndroidCliPolicy(pipedCmd, cwd, ctx);
      if (androidCliBlock) {
        return androidCliBlock;
      }

      const networkOrRemoteBlock = checkSubagentNetworkAndRemotePolicy(pipedCmd);
      if (networkOrRemoteBlock) {
        return networkOrRemoteBlock;
      }
    }

    if (rawPipedList.length === 1 && isGitSafeMetadataSegment(segment)) {
      continue;
    }

    const normSegment = stripPosixCommandEscapes(segment).replace(/\\/g, "/");
    if (!segmentReferencesProtectedPath(segment, cwd, ctx)) {
      continue;
    }

    const helperMatch = normSegment.match(SAFE_HELPER_SCRIPT_RE);
    if (helperMatch && !hasOutputRedirection(segment) && rawPipedList.length === 1) {
      const trailingArgs = (helperMatch[1] || "").trim();
      if (!trailingArgs || !segmentReferencesProtectedPath(trailingArgs, cwd, ctx)) {
        continue;
      }
    }

    if (
      hasOutputRedirection(segment) ||
      MUTATING_CMD_RE.test(normSegment) ||
      INPLACE_EDIT_CMD_RE.test(normSegment) ||
      GIT_MUTATE_RE.test(normSegment)
    ) {
      return blockReason;
    }
  }

  return null;
}

function extractStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val.filter((item) => typeof item === "string" && item.trim().length > 0);
}

function evaluatePayload(payload) {
  const workspaceArrayPaths = [
    ...extractStringArray(payload?.workspacePaths),
    ...extractStringArray(payload?.workspace_roots),
    ...extractStringArray(payload?.workspaceRoots)
  ];

  const cwd =
    payload?.cwd ||
    payload?.workspace_root ||
    payload?.workspaceRoot ||
    payload?.tool_input?.cwd ||
    payload?.toolCall?.args?.Cwd ||
    workspaceArrayPaths[0] ||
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

  // Unconditional host protection: never allow file-edit tools to mutate $HOME credentials or shell profiles
  for (const targetPath of targetPaths) {
    if (isSensitiveHostFilePath(targetPath, cwd)) {
      return (
        "Blocked by Android AI Workflow Foundation harness protection hook: " +
        `Modifying developer-machine credential or shell startup file '${targetPath}' via AI file-edit tools is strictly prohibited.`
      );
    }
  }

  const hasExplicitWorkspace = Boolean(cwd || workspaceArrayPaths.length > 0);
  const ctx = findWorktreeContext(
    [cwd, ...workspaceArrayPaths, ...targetPaths],
    commandLine,
    hasExplicitWorkspace
  );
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
      if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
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
