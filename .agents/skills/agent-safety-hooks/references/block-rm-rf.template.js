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
 * - Destructive deletions: rm -rf, rmdir /s /q, rmdir /s/q, rd /s /q, Remove-Item -Recurse -Force
 * - Destructive Git resets: git reset --hard (including git -C <dir> ... and quoted Windows binaries)
 * - Destructive Git cleans: git clean -f (including git -C <dir> ... and quoted Windows binaries)
 * - Autonomous PR merges & token extraction: gh pr merge, gh auth token, gcloud auth print-*, macOS security find-(generic|internet)-password/dump-keychain, gpg --export-secret-*
 * - Dangerous Git persistence/config execution: git -c core.{hooksPath,fsmonitor,sshCommand}=... and mutating git config on those keys or credential.helper
 * - Destructive pushes: git push --force / --force-with-lease / -f / --mirror / +refspec / deleting main|master|develop
 * - Project secret reads & exfiltration (default-deny): reading/printing/uploading local.properties, .env*
 *   (excluding .env.{example,sample,template}), keystore.properties, keystores (*.jks, *.keystore, *.p12, *.pfx),
 *   or service-account*.json — allowing ONLY non-piped local worktree hydration (cp/Copy-Item), existence checks
 *   (Test-Path / [ -f ]), git check-ignore, safe hydration loops, and safe git metadata commands.
 * - Developer machine ($HOME / %USERPROFILE% / %APPDATA%) credentials & shell profiles (zero copy exemption):
 *   ~/.gradle/gradle.properties, ~/.gradle/init.gradle*, ~/.gradle/init.d/* (preserving project-root gradle.properties),
 *   ~/.ssh/*, SSH private keys, ~/.aws/*, ~/.config/gh/*, GitHub CLI/hosts.yml, ~/.config/gcloud/*, %APPDATA%\gcloud\*,
 *   ~/.config/configstore/firebase-tools.json, ~/.android/adbkey & keystores, ~/.git-credentials, ~/.netrc, _netrc,
 *   ~/.npmrc, ~/.pypirc, ~/.docker/config.json, ~/.kube/config, and shell startup profiles (~/.bashrc, ~/.zshrc,
 *   ~/.bash_profile, ~/.zprofile, ~/.zshenv, ~/.profile, PowerShell $PROFILE).
 * - Fail-closed on malformed JSON or non-object/array payloads (exit 2 + stderr + deny JSON on Claude/Cursor;
 *   exit 0 + stderr + deny JSON on Antigravity).
 *
 * Materialized into the target project's hook directory:
 * - Claude Code: .claude/hooks/block-rm-rf.js
 * - Gemini / Antigravity: .agents/hooks/block-rm-rf.js
 * - Cursor: .cursor/hooks/block-rm-rf.js
 */

// Strictly linear O(n) wrapper prefix (no nested ambiguous quantifiers)
const WRAPPER_TOKENS_PATTERN =
  "(?:(?:[A-Za-z_][A-Za-z0-9_]*=[^\\s]+|\\\\?(?:(?:\\/[\\w.-]+)+\\/)?(?:sudo(?:\\s+-[EHnPpsv])?|command(?:\\s+-[pVv])?|nohup|env(?:\\s+-[i0]|\\s+-u\\s+\\S+)?|nice(?:\\s+-n\\s+-?\\d+)?|stdbuf(?:\\s+-[ioe]\\S+)?|timeout(?:\\s+\\d+[smhd]?)?|time(?:\\s+-p)?|builtin|exec|busybox|xargs)|if|then|elif|else|do|--)\\s+)*";

const SHELL_WRAPPER_PREFIX =
  `^[\\s({]*${WRAPPER_TOKENS_PATTERN}(?:(?:(?:\\/[\\w.-]+)+\\/|[A-Za-z]:[\\\\/](?:[\\w.-]+[\\\\/])+)?(?:sh|bash|zsh|cmd(?:\\.exe)?|powershell(?:\\.exe)?|pwsh(?:\\.exe)?)(?:\\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\\/[a-zA-Z])(?:\\s+(?:Bypass|RemoteSigned|Unrestricted))?)+\\s+["'\`]?[\\s({]*)*${WRAPPER_TOKENS_PATTERN}`;

const GIT_GLOBAL_OPTS_PATTERN =
  "(?:(?:-[Cc](?:\\s+|(?=\\S))(?:\"[^\"]*\"|'[^']*'|\\S+)|--(?:git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source|list-cmds)(?:=|\\s+)(?:\"[^\"]*\"|'[^']*'|\\S+)|--(?:no-pager|bare|literal-pathspecs|no-optional-locks|paginate|no-advice|no-replace-objects|no-lazy-fetch|exec-path|html-path|man-path|info-path)|-[pP])\\s+)*";

const BIN_PATH_PREFIX =
  "(?:[\"'](?:\\\\|(?:\\/[^\"'`/]+)+\\/|[A-Za-z]:[\\\\/](?:[^\"'`\\\\/]+[\\\\/])+)?|(?:\\\\|(?:\\/[\\w.-]+)+\\/|[A-Za-z]:[\\\\/](?:[\\w .-]+[\\\\/])+)?)";

const GIT_BIN_PREFIX = `${BIN_PATH_PREFIX}git(?:\\.exe)?["']?`;
const GH_BIN_PREFIX = `${BIN_PATH_PREFIX}gh(?:\\.exe)?["']?`;

const GIT_SAFE_METADATA_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}(${GIT_BIN_PREFIX}\\s+${GIT_GLOBAL_OPTS_PATTERN})(commit|tag|log|grep)\\b([\\s\\S]*)$`,
  "i"
);

const GIT_RESET_HARD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GIT_BIN_PREFIX}\\s+${GIT_GLOBAL_OPTS_PATTERN}reset\\b[^;|&\\n]*--hard\\b`,
  "i"
);

const GIT_CLEAN_FORCE_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GIT_BIN_PREFIX}\\s+${GIT_GLOBAL_OPTS_PATTERN}clean\\b[^;|&\\n]*(?:-[a-zA-Z]*f|--force\\b)`,
  "i"
);

const GH_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GH_BIN_PREFIX}(?:\\s+(.*))?$`,
  "i"
);

const GCLOUD_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${BIN_PATH_PREFIX}gcloud(?:\\.exe|\\.cmd|\\.bat)?["']?(?:\\s+(.*))?$`,
  "i"
);

const MACOS_SECURITY_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${BIN_PATH_PREFIX}security["']?(?:\\s+(.*))?$`,
  "i"
);

const GPG_EXPORT_SECRET_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${BIN_PATH_PREFIX}gpg2?(?:\\.exe)?["']?\\b[^;|&\\n]*--export-secret-(?:keys?|subkeys)\\b`,
  "i"
);

const GIT_PREFIX_AND_ARGS_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GIT_BIN_PREFIX}\\s+([\\s\\S]*)$`,
  "i"
);

const GIT_CONFIG_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GIT_BIN_PREFIX}\\s+${GIT_GLOBAL_OPTS_PATTERN}config\\b(.*)$`,
  "i"
);

const DANGEROUS_GIT_CONFIG_KEY_RE =
  /^(?:core\.(?:hookspath|fsmonitor|sshcommand)|credential(?:\.[^=\s"']+)?\.helper)$/i;

const GIT_PUSH_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${GIT_BIN_PREFIX}\\s+${GIT_GLOBAL_OPTS_PATTERN}push\\b(.*)$`,
  "i"
);

const RM_CMD_RE = new RegExp(
  `${SHELL_WRAPPER_PREFIX}${BIN_PATH_PREFIX}(?:rm|rmdir|rd|del|erase|remove-item|ri)(?:\\.exe)?["']?\\b(.*)$`,
  "i"
);

const PROTECTED_REMOTE_BRANCH_RE = /^(?:(?:refs\/)?heads\/)?(?:main|master|develop)$/i;

const SECRET_TARGET_PATTERN =
  "(?:local\\.properties|keystore\\.properties|\\.env(?:\\.(?!(?:example|sample|template)(?=$|[\\s\"'`);,|&><}\\]]))[a-z0-9_.-]+)?|[^\\s\"'`(=@<,:;{/\\\\]*\\.(?:jks|keystore|p12|pfx)|service-account[^\\s\"'`(=@<,:;{/\\\\]*\\.json)";

const SECRET_TARGET_RE = new RegExp(
  `(?:^|[\\s"'\`(=@<,:;{/\\\\])${SECRET_TARGET_PATTERN}(?=$|[\\s"'\`);,|&><}\\]]|$)`,
  "i"
);

const SECRET_INPUT_REDIR_RE = new RegExp(
  `<\\s*["']?[^\\s"'\`]*?${SECRET_TARGET_PATTERN}(?=$|[\\s"'\`);,|&><}\\]]|$)`,
  "i"
);

const HOME_ROOT_PREFIX =
  "(?:~|\\$home|\\$\\{home\\}|\\$\\{?env:home\\}?|%userprofile%|\\$\\{?env:userprofile\\}?|%appdata%|\\$\\{?env:appdata\\}?|\\/root|\\/users\\/[^\"'`/]+|\\/home\\/[^\"'`/]+|[a-z]:\\/users\\/[^\"'`/]+)";

const HOME_SENSITIVE_PATH_RE = new RegExp(
  [
    "(?:^|[\\s\"'`(=@<,:;{/])\\.gradle\\/(?:gradle\\.properties|init\\.gradle(?:\\.kts)?)(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.gradle\\/init\\.d(?:\\/|$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.ssh(?:\\/|$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?!\\.pub\\b)(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.aws(?:\\/|$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.config\\/(?:gh|gcloud)(?:\\/|$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.config\\/configstore\\/firebase-tools\\.json(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])(?:%appdata%|\\$\\{?env:appdata\\}?|appdata\\/roaming)\\/gcloud(?:\\/|$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])github\\s+cli\\/hosts\\.yml(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])\\.android\\/(?:adbkey|[^\\s\"'`/;,&|><]*\\.(?:jks|keystore|p12|pfx))(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])(?:\\.git-credentials|\\.netrc|_netrc|\\.pypirc|\\.docker\\/config\\.json|\\.kube\\/config)(?=$|[\\s\"'`);,|&><}\\]])",
    `(?:^|[\\s"'\`(=@<,:;{])${HOME_ROOT_PREFIX}\\/\\.npmrc(?=$|[\\s"'\`);,|&><}\\]])`,
    "(?:^|[\\s\"'`(=@<,:;{/])(?:\\.bashrc|\\.bash_profile|\\.zshrc|\\.zprofile|\\.zshenv|\\.profile)(?=$|[\\s\"'`);,|&><}\\]])",
    "(?:^|[\\s\"'`(=@<,:;{/])(?:microsoft\\.powershell_profile\\.ps1|(?:windows)?powershell\\/profile\\.ps1)(?=$|[\\s\"'`);,|&><}\\]])",
    "(?<![a-z0-9_])\\$(?:\\{profile\\}|profile(?:\\.[a-z0-9_]+)?)(?=$|[\\s\"'`);,|&><}\\]/])"
  ].join("|"),
  "i"
);

const SINGLE_PIPE_RE = /(?<!\|)\|(?!\|)/;

const SAFE_COPY_CMD_RE =
  /^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b/i;

const UNSAFE_COPY_DEST_RE =
  /(?:^|\s)["']?(?:\/dev\/(?:stdout|stderr|tty|fd\/\d+)|-)["']?(?=$|\s)/i;

const SAFE_CHECK_CMD_RE =
  /^\s*(?:(?:if|then|elif|else|do)\s+)*(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b)/i;

const PS_HYDRATION_IF_RE = /^\s*if\s*\(\s*([^)]+)\s*\)\s*\{\s*([\s\S]+?)(?:\s*\})?\s*$/i;

const SAFE_HYDRATION_LOOP_HEADER_RE =
  /^\s*for\s+[A-Za-z_][A-Za-z0-9_]*\s+in\s+[^{}()<>]+$/i;

const SAFE_PS_FOREACH_PREFIX_RE =
  /^\s*foreach\s*\(\s*\$[A-Za-z_][A-Za-z0-9_]*\s+in\s+@\([^)]+\)\s*\)\s*([\s\S]*)$/i;

const SAFE_PS_HYDRATION_IF_PREFIX_RE =
  /^\s*if\s*\(\s*(?:test-path\s+(?:["']?\$[a-z_][a-z0-9_]*["']?|"[a-z0-9_. /\\-]+"|'[a-z0-9_. /\\-]+'|[a-z0-9_./\\-]+)|\$lastexitcode\s+-eq\s+0)\s*\)\s*\{[\s\S]*$/i;

const SAFE_HYDRATION_STANDALONE_KW_RE = /^(?:fi|done|do|else|true)$/i;

const SAFE_PS_LOOP_IF_HEADER_RE =
  /^if\s*\(\s*(?:test-path\s+(?:["']?\$[a-z_][a-z0-9_]*["']?|"[a-z0-9_. /\\-]+"|'[a-z0-9_. /\\-]+'|[a-z0-9_./\\-]+)|\$lastexitcode\s+-eq\s+0)\s*\)$/i;

const SAFE_HYDRATION_CMD_RE =
  /^(?:test-path\b|(?:\[\[?|\btest)\s+-[a-zA-Z]+\s+|git\s+check-ignore\b|cp\b|copy-item\b)/i;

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

function tokenizeShellArgs(argsText) {
  const tokens = [];
  const re = /(?:"[^"]*"|'[^']*'|[^\s"']+)+/g;
  let match;
  while ((match = re.exec(argsText || "")) !== null) {
    const cleaned = match[0].replace(/^["'`]+|["'`]+$/g, "").replace(/["']/g, "");
    if (cleaned) {
      tokens.push(cleaned);
    }
  }
  return tokens;
}

function collapsePathNoise(text) {
  let out = String(text || "").replace(/\\/g, "/");
  out = out.replace(/(?<!:)\/{2,}/g, "/");
  for (let i = 0; i < 8; i += 1) {
    const next = out
      .replace(/\/\.\//g, "/")
      .replace(/\/(?!\.\.(?:\/|$))[^/\s"'`(=@<,:;{]+\/\.\.(?=\/|$|[\s"'`);,|&><}\]])/g, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

const SHELL_EXEC_PAYLOAD_RE = new RegExp(
  `^[\\s({]*${WRAPPER_TOKENS_PATTERN}(?:(?:(?:\\/[\\w.-]+)+\\/|[A-Za-z]:[\\\\/](?:[\\w.-]+[\\\\/])+)?(?:(?:sh|bash|zsh|cmd(?:\\.exe)?|powershell(?:\\.exe)?|pwsh(?:\\.exe)?)(?:\\s+(?:--?[a-zA-Z][a-zA-Z0-9-]*|\\/[a-zA-Z])(?:\\s+(?:Bypass|RemoteSigned|Unrestricted))?)+|(?:eval|invoke-expression|iex)))\\s+([\\s\\S]+)$`,
  "i"
);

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

function extractWrappedShellPayload(segment) {
  const m = String(segment || "").match(SHELL_EXEC_PAYLOAD_RE);
  if (!m) return null;
  let body = (m[1] || "").trim().replace(/[)}]+$/, "").trim();
  if (!body) return null;
  if (body.startsWith('"') && body.endsWith('"') && body.length >= 2) {
    return body.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
  }
  if (body.startsWith("'") && body.endsWith("'") && body.length >= 2) {
    return body.slice(1, -1).trim();
  }
  return null;
}

function hasShellRedirection(segment) {
  const cleaned = stripQuotedText(segment)
    .replace(/\b2>\s*\/dev\/null\b/gi, "")
    .replace(/\b[0-9]*>&[0-9]+\b/g, "");
  return /(?:^|[^<])(?:[0-9]*>>?)|</.test(cleaned);
}

function isGitSafeMetadataSegment(segment) {
  const norm = collapsePathNoise(segment);
  const match = norm.match(GIT_SAFE_METADATA_CMD_RE);
  if (!match || hasShellRedirection(norm)) {
    return false;
  }

  const gitPrefix = match[1] || "";
  const subcmd = (match[2] || "").toLowerCase();
  const trailingArgs = match[3] || "";

  if (HOME_SENSITIVE_PATH_RE.test(gitPrefix) || SECRET_TARGET_RE.test(gitPrefix)) {
    return false;
  }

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

function isDestructiveRm(segment) {
  const match = segment.match(RM_CMD_RE);
  if (!match) {
    return false;
  }

  const argsSegment = match[1] || "";
  const tokens = tokenizeShellArgs(argsSegment);

  let hasRecursive = false;
  let hasForce = false;

  for (const token of tokens) {
    if (!token || token === "--") {
      if (token === "--") break;
      continue;
    }

    if (/^-[fiIrRvdP]+$/.test(token)) {
      const flags = token.slice(1);
      if (/[rR]/.test(flags)) {
        hasRecursive = true;
      }
      if (/f/i.test(flags)) {
        hasForce = true;
      }
    } else if (/^(?:\/[a-zA-Z])+$/i.test(token)) {
      const lower = token.toLowerCase();
      if (lower.includes("/s")) {
        hasRecursive = true;
      }
      if (lower.includes("/q")) {
        hasForce = true;
      }
    } else if (
      /^--recursive$/i.test(token) ||
      /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::\$true)?$/i.test(token)
    ) {
      hasRecursive = true;
    } else if (
      /^--force$/i.test(token) ||
      /^-f(?:o(?:r(?:c(?:e)?)?)?)?(?::\$true)?$/i.test(token)
    ) {
      hasForce = true;
    }

    if (hasRecursive && hasForce) {
      return true;
    }
  }

  return false;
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

function checkBlockedExternalCliSegment(segment) {
  const ghMatch = segment.match(GH_CMD_RE);
  if (ghMatch) {
    const pos = extractCliPositionalTokens(
      ghMatch[1],
      /^(?:-R|--repo|-h|--hostname|-q|--jq|-t|--template|-F|--body-file|-b|--body|-f|--field)$/i,
      3
    );
    if (pos[0] === "pr" && pos[1] === "merge") {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Autonomous 'gh pr merge' is strictly prohibited. Merging a Pull Request is exclusively reserved for human review on GitHub."
      );
    }
    if (pos[0] === "auth" && pos[1] === "token") {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'gh auth token' is strictly prohibited to prevent printing GitHub authentication tokens into AI context."
      );
    }
  }

  const gcloudMatch = segment.match(GCLOUD_CMD_RE);
  if (gcloudMatch) {
    const pos = extractCliPositionalTokens(
      gcloudMatch[1],
      /^(?:--project|--account|--configuration|--billing-project|--impersonate-service-account|--format|--verbosity|--filter|--flatten|--sort-by|--limit|--page-size|--universe-domain)$/i,
      4
    );
    if (
      pos[0] === "auth" &&
      (pos[1] === "print-access-token" ||
        pos[1] === "print-identity-token" ||
        (pos[1] === "application-default" && pos[2] === "print-access-token"))
    ) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'gcloud auth print-access-token' / 'print-identity-token' is strictly prohibited to prevent leaking Google Cloud/Firebase tokens."
      );
    }
  }

  const secMatch = segment.match(MACOS_SECURITY_CMD_RE);
  if (secMatch) {
    const pos = extractCliPositionalTokens(secMatch[1], /^(?:-p)$/i, 2);
    if (pos[0] && /^(?:find-(?:generic|internet)-password|dump-keychain)$/i.test(pos[0])) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Extracting secrets from macOS Keychain via 'security' is strictly prohibited."
      );
    }
  }

  if (GPG_EXPORT_SECRET_RE.test(segment)) {
    return (
      "Blocked by Android AI Workflow Foundation safety hook: " +
      "Exporting GPG private keys via 'gpg --export-secret-*' is strictly prohibited."
    );
  }

  return null;
}

function checkDangerousGitConfig(segment) {
  const gitArgsMatch = segment.match(GIT_PREFIX_AND_ARGS_RE);
  if (gitArgsMatch) {
    const gTokens = tokenizeShellArgs(gitArgsMatch[1] || "");
    const gitGlobalValFlags =
      /^(?:-C|--git-dir|--work-tree|--namespace|--super-prefix|--exec-path|--attr-source|--list-cmds)$/;
    for (let gi = 0; gi < gTokens.length; gi += 1) {
      const gt = gTokens[gi];
      if (gt === "--") {
        break;
      }
      if (gt === "-c" || (gt.startsWith("-c") && gt.length > 2)) {
        const cfgSpec = gt === "-c" ? gTokens[gi + 1] || "" : gt.slice(2);
        if (gt === "-c") gi += 1;
        const eqIdx = cfgSpec.indexOf("=");
        const key = (eqIdx >= 0 ? cfgSpec.slice(0, eqIdx) : cfgSpec).trim();
        if (DANGEROUS_GIT_CONFIG_KEY_RE.test(key)) {
          return (
            "Blocked by Android AI Workflow Foundation safety hook: " +
            "Passing dangerous Git config overrides ('-c' / '--config-env' for 'core.hooksPath', 'core.fsmonitor', 'core.sshCommand', or 'credential*.helper') is strictly prohibited."
          );
        }
        continue;
      }
      if (gt === "--config-env" || gt.startsWith("--config-env=")) {
        const cfgSpec =
          gt === "--config-env" ? gTokens[gi + 1] || "" : gt.slice("--config-env=".length);
        if (gt === "--config-env") gi += 1;
        const eqIdx = cfgSpec.indexOf("=");
        const key = (eqIdx >= 0 ? cfgSpec.slice(0, eqIdx) : cfgSpec).trim();
        if (DANGEROUS_GIT_CONFIG_KEY_RE.test(key)) {
          return (
            "Blocked by Android AI Workflow Foundation safety hook: " +
            "Passing dangerous Git config overrides ('-c' / '--config-env' for 'core.hooksPath', 'core.fsmonitor', 'core.sshCommand', or 'credential*.helper') is strictly prohibited."
          );
        }
        continue;
      }
      if (gt.startsWith("-")) {
        if (!gt.includes("=") && gitGlobalValFlags.test(gt)) {
          gi += 1;
        }
        continue;
      }
      // First non-option token is the git subcommand; stop scanning global -c/--config-env flags
      break;
    }
  }

  const match = segment.match(GIT_CONFIG_CMD_RE);
  if (!match) {
    return null;
  }

  const tokens = tokenizeShellArgs(match[1] || "");
  let isReadOnly = false;
  let isExplicitWrite = false;
  let afterDoubleDash = false;
  let sawSubcmd = false;
  const positional = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith("-")) {
      if (/^(?:-l|--list|--get|--get-all|--get-regexp|--get-urlmatch|-h|--help)$/i.test(tok)) {
        isReadOnly = true;
      } else if (/^(?:--add|--replace-all|--unset|--unset-all)$/i.test(tok)) {
        isExplicitWrite = true;
      } else if (/^(?:-f|--file|--blob|--type|-t|--default|--comment|--value)$/i.test(tok)) {
        i += 1; // skip option argument
      }
      continue;
    }
    if (!afterDoubleDash && !sawSubcmd && positional.length === 0) {
      if (/^(?:get|list)$/i.test(tok)) {
        isReadOnly = true;
        sawSubcmd = true;
        continue;
      }
      if (/^(?:set|unset)$/i.test(tok)) {
        isExplicitWrite = true;
        sawSubcmd = true;
        continue;
      }
    }
    positional.push(tok);
  }

  if (isReadOnly && !isExplicitWrite) {
    return null;
  }

  for (let idx = 0; idx < positional.length; idx += 1) {
    const key = positional[idx];
    if (DANGEROUS_GIT_CONFIG_KEY_RE.test(key) && (isExplicitWrite || idx < positional.length - 1)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        `Modifying dangerous Git config key '${key}' is strictly prohibited to prevent persistent hook or credential-helper hijacking.`
      );
    }
  }

  return null;
}

function checkDestructiveGitPush(segment) {
  const match = segment.match(GIT_PUSH_CMD_RE);
  if (!match) {
    return null;
  }

  const tokens = tokenizeShellArgs(match[1] || "");
  const pushValueFlagRe = /^(?:--push-option|--repo|--receive-pack|--exec)$/i;
  let afterDoubleDash = false;
  let sawDeleteFlag = false;
  const refArgs = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!afterDoubleDash && token === "--") {
      afterDoubleDash = true;
      continue;
    }

    if (!afterDoubleDash) {
      if (pushValueFlagRe.test(token)) {
        i += 1;
        continue;
      }
      if (/^--force(?:-(?:with-lease|if-includes)(?:=.*)?)?$/i.test(token)) {
        return (
          "Blocked by Android AI Workflow Foundation safety hook: " +
          "Executing force push ('git push --force', '--force-with-lease', or '--force-if-includes') is strictly prohibited to prevent overwriting shared Git history."
        );
      }
      if (/^--mirror$/i.test(token)) {
        return (
          "Blocked by Android AI Workflow Foundation safety hook: " +
          "Executing 'git push --mirror' is strictly prohibited because it overwrites all remote refs."
        );
      }
      if (/^-[a-zA-Z0-9]/.test(token)) {
        const flags = token.slice(1);
        let consumesNext = false;
        for (let k = 0; k < flags.length; k += 1) {
          const ch = flags[k];
          if (ch === "f") {
            return (
              "Blocked by Android AI Workflow Foundation safety hook: " +
              "Executing force push ('git push -f') is strictly prohibited to prevent overwriting shared Git history."
            );
          }
          if (ch === "d") {
            sawDeleteFlag = true;
          }
          if (ch === "o") {
            consumesNext = k === flags.length - 1;
            break;
          }
          if (!/[a-zA-Z0-9]/.test(ch)) {
            break;
          }
        }
        if (consumesNext) {
          i += 1;
        }
        continue;
      }
      if (/^--delete$/i.test(token)) {
        sawDeleteFlag = true;
        continue;
      }
      if (token.startsWith("-")) {
        continue;
      }
    }

    if (/^\+\S+/.test(token)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        `Executing force-update refspec push ('${token}') is strictly prohibited to prevent overwriting shared Git history.`
      );
    }

    if (token.startsWith(":")) {
      const targetRef = token.slice(1).replace(/^["']+|["']+$/g, "");
      if (PROTECTED_REMOTE_BRANCH_RE.test(targetRef)) {
        return (
          "Blocked by Android AI Workflow Foundation safety hook: " +
          `Deleting protected remote branch ('${token}') is strictly prohibited.`
        );
      }
    }

    refArgs.push(token);
  }

  if (sawDeleteFlag) {
    const refsToCheck = refArgs.length >= 2 ? refArgs.slice(1) : refArgs;
    for (const ref of refsToCheck) {
      if (PROTECTED_REMOTE_BRANCH_RE.test(ref)) {
        return (
          "Blocked by Android AI Workflow Foundation safety hook: " +
          `Deleting protected remote branch ('${ref}') via 'git push --delete' is strictly prohibited.`
        );
      }
    }
  }

  return null;
}

function checkHomeCredentialAndProfileAccess(commandLine, depth = 0) {
  const segments = splitCommandSegmentsRespectingQuotes(commandLine);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    if (isGitSafeMetadataSegment(segment)) {
      continue;
    }

    if (depth < 2) {
      const inner = extractWrappedShellPayload(segment);
      if (inner) {
        const innerBlock = checkHomeCredentialAndProfileAccess(inner, depth + 1);
        if (innerBlock) return innerBlock;
      }
    }

    const normSegment = collapsePathNoise(segment);
    if (HOME_SENSITIVE_PATH_RE.test(normSegment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Accessing, copying, deleting, or modifying developer-machine ($HOME / %USERPROFILE% / %APPDATA%) credentials " +
        "(~/.gradle/gradle.properties, ~/.gradle/init.gradle*, ~/.gradle/init.d/*, ~/.ssh, ~/.aws, ~/.config/gh, " +
        "GitHub CLI/hosts.yml, ~/.config/gcloud, %APPDATA%\\gcloud, ~/.config/configstore/firebase-tools.json, " +
        "~/.android keystores/adbkey, ~/.git-credentials, ~/.netrc, ~/.npmrc, ~/.pypirc, ~/.docker/config.json, " +
        "~/.kube/config) or shell startup profiles (~/.bashrc, ~/.zshrc, ~/.profile, PowerShell $PROFILE) is strictly prohibited."
      );
    }
  }

  return null;
}

function hasUnsafeShellChars(text) {
  return /[{}()<>]/.test(text);
}

function isSafeHydrationDestination(rawDest) {
  if (!rawDest || typeof rawDest !== "string") return false;
  const cleaned = rawDest.trim().replace(/^["']|["']$/g, "");
  if (!cleaned || UNSAFE_COPY_DEST_RE.test(cleaned)) return false;
  if (cleaned.includes("..") || cleaned.includes(",")) return false;

  const norm = collapsePathNoise(cleaned);
  if (/(?:^|\/)\.\.(?:\/|$)/.test(norm)) return false;

  const wtMatch = norm.match(/(?:^|\/)\.worktrees\/([^/]+)(\/.*)?$/i);
  if (!wtMatch || /^\.\.?$/.test(wtMatch[1])) {
    return false;
  }

  const rest = wtMatch[2] || "";
  if (rest === "" || rest.endsWith("/")) {
    return true;
  }

  const basename = rest.slice(rest.lastIndexOf("/") + 1);
  return SECRET_TARGET_RE.test(basename);
}

function hasValidCopyDestination(strippedCmd, forceWorktreeDest = false) {
  const m = strippedCmd.match(
    /^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?(?:cp|copy-item)\b(.*)$/i
  );
  if (!m) return false;

  const tokens = tokenizeShellArgs(m[1] || "");
  const sources = [];
  let explicitDest = "";
  let afterDoubleDash = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith("-")) {
      const psDestMatch = tok.match(/^-des(?:t(?:i(?:n(?:a(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?(?::(.+))?$/i);
      const psPathMatch = tok.match(/^-p(?:a(?:t(?:h)?)?)?(?::(.+))?$/i);
      const psLitPathMatch = tok.match(/^-(?:lp|li(?:t(?:e(?:r(?:a(?:l(?:p(?:a(?:t(?:h)?)?)?)?)?)?)?)?)?)(?::(.+))?$/i);
      const psEaMatch = tok.match(/^-(?:ea|e(?:r(?:r(?:o(?:r(?:a(?:c(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?)?)?)(?::(.+))?$/i);

      if (psDestMatch) {
        if (psDestMatch[1] !== undefined) {
          explicitDest = psDestMatch[1];
        } else {
          explicitDest = tokens[i + 1] || "";
          i += 1;
        }
      } else if (/^(?:-t|--target-directory)$/i.test(tok)) {
        explicitDest = tokens[i + 1] || "";
        i += 1;
      } else if (/^--target-directory=(.+)$/i.test(tok)) {
        explicitDest = tok.slice("--target-directory=".length);
      } else if (/^-t(.+)$/.test(tok)) {
        explicitDest = tok.slice(2);
      } else if (psPathMatch) {
        if (psPathMatch[1] !== undefined) {
          sources.push(psPathMatch[1]);
        } else {
          if (tokens[i + 1]) sources.push(tokens[i + 1]);
          i += 1;
        }
      } else if (psLitPathMatch) {
        if (psLitPathMatch[1] !== undefined) {
          sources.push(psLitPathMatch[1]);
        } else {
          if (tokens[i + 1]) sources.push(tokens[i + 1]);
          i += 1;
        }
      } else if (psEaMatch) {
        if (psEaMatch[1] === undefined) {
          i += 1;
        }
      } else if (
        /^-[npfvRLHP]+$/.test(tok) ||
        /^--(?:no-clobber|force|preserve(?:=.*)?)$/i.test(tok) ||
        /^-f(?:o(?:r(?:c(?:e)?)?)?)?$/i.test(tok)
      ) {
        // Known safe hydration boolean flag
      } else {
        // Fail closed on unrecognized flags to prevent argument shifting
        return false;
      }
      continue;
    }
    sources.push(tok);
  }

  let dest = explicitDest;
  let actualSources = sources;
  if (!dest) {
    if (sources.length < 2) return false;
    dest = sources[sources.length - 1];
    actualSources = sources.slice(0, -1);
  } else if (actualSources.length < 1) {
    return false;
  }

  if (!dest || UNSAFE_COPY_DEST_RE.test(dest)) {
    return false;
  }

  const touchesSecretSource =
    forceWorktreeDest || actualSources.some((s) => SECRET_TARGET_RE.test(s));
  if (touchesSecretSource) {
    return isSafeHydrationDestination(dest);
  }
  return true;
}

function isSafeCopySegment(rawSeg, forceWorktreeDest = false) {
  const withoutNull = rawSeg
    .replace(/\b2>\s*\/dev\/null\b/gi, "")
    .replace(/\b[0-9]*>&[0-9]+\b/g, "")
    .trim();
  // Allow a single trailing '}' closing a PowerShell `if (...) { ...; Copy-Item ... }` block
  const stripped =
    !withoutNull.includes("{") && withoutNull.endsWith("}")
      ? withoutNull.slice(0, -1).trim()
      : withoutNull;
  if (hasUnsafeShellChars(stripped)) {
    return false;
  }
  return (
    SAFE_COPY_CMD_RE.test(stripped) &&
    !UNSAFE_COPY_DEST_RE.test(stripped) &&
    hasValidCopyDestination(stripped, forceWorktreeDest)
  );
}

function isSafeCheckSegment(rawSeg) {
  const withoutNull = rawSeg
    .replace(/\b2>\s*\/dev\/null\b/gi, "")
    .replace(/\b[0-9]*>&[0-9]+\b/g, "")
    .trim();
  const stripped =
    withoutNull.startsWith("(") && withoutNull.endsWith(")")
      ? withoutNull.slice(1, -1).trim()
      : withoutNull;
  if (hasUnsafeShellChars(stripped)) {
    return false;
  }
  return SAFE_CHECK_CMD_RE.test(stripped);
}

function isSafeHydrationWorktreeDir(rawDest) {
  if (!rawDest || typeof rawDest !== "string") return false;
  const cleaned = rawDest.trim().replace(/^["']|["']$/g, "");
  if (!cleaned || UNSAFE_COPY_DEST_RE.test(cleaned) || SECRET_TARGET_RE.test(cleaned)) {
    return false;
  }
  if (cleaned.includes("..") || cleaned.includes(",")) return false;
  const norm = collapsePathNoise(cleaned);
  if (/(?:^|\/)\.\.(?:\/|$)/.test(norm)) return false;
  const wtMatch = norm.match(/(?:^|\/)\.worktrees\/([^/]+)(\/.*)?$/i);
  return Boolean(wtMatch && !/^\.\.?$/.test(wtMatch[1]));
}

function isSafeHydrationDirCmd(strippedCmd) {
  const newItemMatch = strippedCmd.match(
    /^\s*(?:(?:if|then|elif|else|do)\s+)*new-item\b(.*)$/i
  );
  if (newItemMatch) {
    const tokens = tokenizeShellArgs(newItemMatch[1] || "");
    const paths = [];
    let sawItemTypeDir = false;
    let afterDoubleDash = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && tok.startsWith("-")) {
        const itemTypeMatch = tok.match(/^-(?:it(?:e(?:m(?:t(?:y(?:p(?:e)?)?)?)?)?)?|type)(?::(.+))?$/i);
        const psPathMatch = tok.match(/^-p(?:a(?:t(?:h)?)?)?(?::(.+))?$/i);
        const psEaMatch = tok.match(/^-(?:ea|e(?:r(?:r(?:o(?:r(?:a(?:c(?:t(?:i(?:o(?:n)?)?)?)?)?)?)?)?)?)?)(?::(.+))?$/i);
        if (itemTypeMatch) {
          const val = itemTypeMatch[1] !== undefined ? itemTypeMatch[1] : tokens[++i] || "";
          if (!/^dir(?:ectory)?$/i.test(val)) return false;
          sawItemTypeDir = true;
        } else if (psPathMatch) {
          const val = psPathMatch[1] !== undefined ? psPathMatch[1] : tokens[++i] || "";
          if (!val) return false;
          paths.push(val);
        } else if (psEaMatch) {
          if (psEaMatch[1] === undefined) i += 1;
        } else if (/^-f(?:o(?:r(?:c(?:e)?)?)?)?$/i.test(tok)) {
          // Known safe -Force flag
        } else {
          // Fail closed on -Value, -Target, or any unrecognized parameter
          return false;
        }
        continue;
      }
      paths.push(tok);
    }
    return sawItemTypeDir && paths.length > 0 && paths.every(isSafeHydrationWorktreeDir);
  }

  const mkdirMatch = strippedCmd.match(
    /^\s*(?:(?:if|then|elif|else|do)\s+)*(?:\\|(?:\/[\w.-]+)+\/)?mkdir\b(.*)$/i
  );
  if (mkdirMatch) {
    const tokens = tokenizeShellArgs(mkdirMatch[1] || "");
    const paths = [];
    let afterDoubleDash = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && tok.startsWith("-")) {
        if (/^-[pv]+$/.test(tok) || /^--(?:parents|verbose)$/i.test(tok)) {
          continue;
        }
        if (/^(?:-m|--mode)$/i.test(tok)) {
          i += 1;
          continue;
        }
        if (/^(?:-m\S+|--mode=\S+)$/i.test(tok)) {
          continue;
        }
        return false;
      }
      paths.push(tok);
    }
    return paths.length > 0 && paths.every(isSafeHydrationWorktreeDir);
  }

  return false;
}

function isSafeHydrationClause(rawClause) {
  const withoutNull = rawClause
    .replace(/\b2>\s*\/dev\/null\b/gi, "")
    .replace(/\b[0-9]*>&[0-9]+\b/g, "")
    .trim();
  if (!withoutNull) return true;

  if (SAFE_HYDRATION_STANDALONE_KW_RE.test(withoutNull)) {
    return true;
  }
  if (SAFE_PS_LOOP_IF_HEADER_RE.test(withoutNull)) {
    return true;
  }

  const stripped = withoutNull.replace(/^(?:\s*(?:if|then|elif|else|do)\s+)+/i, "").trim();
  if (!stripped) return true;
  if (SAFE_HYDRATION_STANDALONE_KW_RE.test(stripped)) {
    return true;
  }
  if (SAFE_PS_LOOP_IF_HEADER_RE.test(stripped)) {
    return true;
  }
  if (hasUnsafeShellChars(stripped) || UNSAFE_COPY_DEST_RE.test(stripped)) {
    return false;
  }
  if (SAFE_COPY_CMD_RE.test(stripped)) {
    return hasValidCopyDestination(stripped, true);
  }
  if (isSafeHydrationDirCmd(stripped)) {
    return true;
  }
  return SAFE_HYDRATION_CMD_RE.test(stripped);
}

function isSafeHydrationLoopSegment(seg) {
  return (
    SAFE_HYDRATION_LOOP_HEADER_RE.test(seg) ||
    SAFE_PS_FOREACH_PREFIX_RE.test(seg) ||
    SAFE_PS_HYDRATION_IF_PREFIX_RE.test(seg)
  );
}

function isSafeHydrationLoopCommand(segments) {
  for (const rawSeg of segments) {
    const seg = rawSeg.trim();
    if (!seg) continue;

    if (SAFE_HYDRATION_LOOP_HEADER_RE.test(seg)) {
      continue;
    }

    let bodyToCheck = seg;
    const psForeachMatch = seg.match(SAFE_PS_FOREACH_PREFIX_RE);
    if (psForeachMatch) {
      bodyToCheck = (psForeachMatch[1] || "").trim();
      if (!bodyToCheck) continue;
    }

    const clauses = bodyToCheck
      .split(/[{}]/)
      .map((c) => c.trim())
      .filter(Boolean);
    for (const clause of clauses) {
      if (!isSafeHydrationClause(clause)) {
        return false;
      }
    }
  }
  return true;
}

function checkSecretAccess(commandLine, depth = 0) {
  if (!SECRET_TARGET_RE.test(commandLine)) {
    return null;
  }

  const secretReason =
    "Blocked by Android AI Workflow Foundation safety hook: " +
    "Reading, inspecting, or exfiltrating protected secret files (local.properties, .env*, keystore.properties, keystores, service-account*.json) via shell commands is prohibited. " +
    "Only non-piped local worktree hydration (cp/Copy-Item), existence checks (Test-Path / [ -f ]), and git check-ignore are permitted.";

  const unquoted = stripQuotedText(commandLine);
  if (SINGLE_PIPE_RE.test(unquoted)) {
    return secretReason;
  }

  if (SECRET_INPUT_REDIR_RE.test(commandLine)) {
    return secretReason;
  }

  const segments = splitCommandSegmentsRespectingQuotes(commandLine);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment || !SECRET_TARGET_RE.test(segment)) {
      continue;
    }

    if (isGitSafeMetadataSegment(segment)) {
      continue;
    }

    if (depth < 2) {
      const inner = extractWrappedShellPayload(segment);
      if (inner) {
        const innerBlock = checkSecretAccess(inner, depth + 1);
        if (innerBlock) return innerBlock;
      }
    }

    const psIfMatch = segment.match(PS_HYDRATION_IF_RE);
    if (psIfMatch) {
      const cond = psIfMatch[1].trim();
      const body = psIfMatch[2].trim();
      const condSafe = !hasUnsafeShellChars(cond) && SAFE_CHECK_CMD_RE.test(cond);
      const bodyNoBracesOrParens = !hasUnsafeShellChars(body.replace(/\b2>\s*\/dev\/null\b/gi, ""));
      const bodyIsSafeCopy = bodyNoBracesOrParens && isSafeCopySegment(body);
      const bodyIsSafeNonSecret =
        bodyNoBracesOrParens &&
        !SECRET_TARGET_RE.test(body) &&
        (/^\s*true\b/i.test(body) || isSafeHydrationDirCmd(body));
      if (condSafe && (bodyIsSafeCopy || bodyIsSafeNonSecret)) {
        continue;
      }
      if (isSafeHydrationLoopSegment(segment) && isSafeHydrationLoopCommand(segments)) {
        continue;
      }
      return secretReason;
    }

    if (isSafeCopySegment(segment)) {
      continue;
    }

    if (isSafeCheckSegment(segment)) {
      continue;
    }

    if (isSafeHydrationLoopSegment(segment) && isSafeHydrationLoopCommand(segments)) {
      continue;
    }

    // Default-deny for any other command touching protected project secret files
    return secretReason;
  }

  return null;
}

function checkDestructiveCommand(commandLine, depth = 0) {
  if (!commandLine || typeof commandLine !== "string") {
    return null;
  }

  const segments = splitCommandSegmentsRespectingQuotes(commandLine);

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    // 4b. Dangerous Git config persistence/execution overrides (must run BEFORE safe-metadata skip
    // so `git -c core.hooksPath=/tmp/evil commit -m test` is denied while commit message text stays safe)
    const gitConfigBlock = checkDangerousGitConfig(segment);
    if (gitConfigBlock) {
      return gitConfigBlock;
    }

    if (isGitSafeMetadataSegment(segment)) {
      continue;
    }

    if (depth < 2) {
      const inner = extractWrappedShellPayload(segment);
      if (inner) {
        const innerBlock = checkDestructiveCommand(inner, depth + 1);
        if (innerBlock) return innerBlock;
      }
    }

    // 1. Destructive RM checks (rm -rf, rmdir /s /q, rmdir /s/q, rd /s /q, Remove-Item -Recurse -Force)
    if (isDestructiveRm(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing recursive forced deletion ('rm -rf', 'rmdir /s /q', 'Remove-Item -Recurse -Force') is strictly prohibited to prevent accidental data loss. " +
        "Please delete specific files safely using dedicated IDE tools or ask the user."
      );
    }

    // 2. Destructive Git Reset (git reset --hard, including git -C <dir> ... and quoted binaries)
    if (GIT_RESET_HARD_RE.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'git reset --hard' is strictly prohibited because it can permanently discard uncommitted changes " +
        "or subagent worktree work. Please manage Git state cleanly or ask the user."
      );
    }

    // 3. Destructive Git Clean (git clean -fd / -fdx / -fx, including git -C <dir> ... and quoted binaries)
    if (GIT_CLEAN_FORCE_RE.test(segment)) {
      return (
        "Blocked by Android AI Workflow Foundation safety hook: " +
        "Executing 'git clean -f' (forced untracked removal) is strictly prohibited to prevent losing local project files."
      );
    }

    // 4. Autonomous PR merge & explicit CLI credential/token extraction (flag-order agnostic)
    const externalCliBlock = checkBlockedExternalCliSegment(segment);
    if (externalCliBlock) {
      return externalCliBlock;
    }

    // 5. Destructive Git Push (--force, --force-with-lease, -f, --mirror, +refspec, deleting main|master|develop)
    const pushBlock = checkDestructiveGitPush(segment);
    if (pushBlock) {
      return pushBlock;
    }
  }

  // 6. Developer Machine ($HOME / %USERPROFILE% / %APPDATA%) Credential & Shell Profile Protection (zero copy exemption)
  const homeBlock = checkHomeCredentialAndProfileAccess(commandLine);
  if (homeBlock) {
    return homeBlock;
  }

  // 7. Project Secret-Read / Exfiltration Prevention (default-deny; preserves safe local worktree hydration)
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
      if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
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
