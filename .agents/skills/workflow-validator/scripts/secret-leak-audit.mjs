/**
 * Android AI Workflow Foundation - Gradle & Test Indirect Secret-Leak Audit
 *
 * Zero-dependency ES module extracted from `static-audit.mjs` (Single Responsibility Principle).
 * Performs logical multi-line statement reconstruction, comment/string-aware tokenization,
 * and lexically scoped taint tracking to detect indirect secret leakage and arbitrary
 * build-time outbound network calls in Gradle build scripts and test sources.
 */

function isInsideStringAt(text, targetIdx) {
  let quote = null;
  for (let i = 0; i < targetIdx && i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
  }
  return quote !== null;
}

function isStaticTripleQuotedLiteral(trimmed) {
  if (!trimmed.startsWith('"""') || !trimmed.endsWith('"""') || trimmed.length < 6) {
    return false;
  }
  const closeIdx = trimmed.indexOf('"""', 3);
  if (closeIdx === -1) return false;
  let end = closeIdx + 3;
  while (trimmed[end] === '"') end += 1;
  if (end !== trimmed.length) return false;
  return !trimmed.slice(3, end - 3).includes("$");
}

function isStaticStringLiteral(expr) {
  const trimmed = String(expr || "").trim();
  return (
    /^"(?:\\.|[^"\\$])*"$/.test(trimmed) ||
    /^'(?:\\.|[^'\\])*'$/.test(trimmed) ||
    isStaticTripleQuotedLiteral(trimmed)
  );
}

function extractBalancedBraceExpr(text, openBraceIdx) {
  let depth = 1;
  let quote = null;
  for (let i = openBraceIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] || "";
    if (quote === '"""') {
      if (ch === '"' && next === '"' && text[i + 2] === '"') {
        i += 2;
        while (text[i + 1] === '"') i += 1;
        quote = null;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' && next === '"' && text[i + 2] === '"') {
      quote = '"""';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { inner: text.slice(openBraceIdx + 1, i), endIdx: i };
      }
    }
  }
  return { inner: text.slice(openBraceIdx + 1), endIdx: text.length - 1 };
}

function stripStringLiteralContents(text, depth = 0) {
  let out = "";
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] || "";
    if (quote === '"""') {
      if (ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(text, i + 1);
        out += "${" + (depth < 4 ? stripStringLiteralContents(expr.inner, depth + 1) : expr.inner) + "}";
        i = expr.endIdx;
        continue;
      }
      if (ch === '"' && next === '"' && text[i + 2] === '"') {
        out += '"""';
        i += 2;
        while (text[i + 1] === '"') {
          i += 1;
        }
        quote = null;
      }
      continue;
    }
    if (quote) {
      if (quote === '"' && ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(text, i + 1);
        out += "${" + (depth < 4 ? stripStringLiteralContents(expr.inner, depth + 1) : expr.inner) + "}";
        i = expr.endIdx;
        continue;
      }
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) {
        out += quote;
        quote = null;
      }
      continue;
    }
    if (ch === '"' && next === '"' && text[i + 2] === '"') {
      quote = '"""';
      out += '"""';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    out += ch;
  }
  return out;
}

function splitTopLevelArgs(inner) {
  const args = [];
  let cur = "";
  let quote = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < inner.length) {
        cur += inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      cur += ch;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth -= 1;
      cur += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      args.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function extractBalancedParenContent(text, openParenIdx) {
  let depth = 0;
  let quote = null;
  for (let i = openParenIdx; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] || "";
    if (quote === '"""') {
      if (ch === '"' && next === '"' && text[i + 2] === '"') {
        i += 2;
        while (text[i + 1] === '"') i += 1;
        quote = null;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' && next === '"' && text[i + 2] === '"') {
      quote = '"""';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { content: text.slice(openParenIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

function stripCommentsWithState(rawLine, state) {
  let out = "";
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    const next = rawLine[i + 1] || "";

    if (state.inBlockComment) {
      if (ch === "*" && next === "/") {
        state.inBlockComment = false;
        out += " ";
        i += 1;
      }
      continue;
    }

    if (state.stringState === '"""') {
      if (ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(rawLine, i + 1);
        out += rawLine.slice(i, expr.endIdx + 1);
        i = expr.endIdx;
        continue;
      }
      if (ch === '"' && next === '"' && rawLine[i + 2] === '"') {
        out += '"""';
        i += 2;
        while (rawLine[i + 1] === '"') {
          out += '"';
          i += 1;
        }
        state.stringState = null;
        continue;
      }
      out += ch;
      continue;
    }

    if (state.stringState) {
      if (state.stringState === '"' && ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(rawLine, i + 1);
        out += rawLine.slice(i, expr.endIdx + 1);
        i = expr.endIdx;
        continue;
      }
      out += ch;
      if (ch === "\\" && i + 1 < rawLine.length) {
        out += rawLine[i + 1];
        i += 1;
        continue;
      }
      if (ch === state.stringState) {
        state.stringState = null;
      }
      continue;
    }

    if (ch === '"' && next === '"' && rawLine[i + 2] === '"') {
      state.stringState = '"""';
      out += '"""';
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      state.stringState = ch;
      out += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      break;
    }

    if (ch === "/" && next === "*") {
      state.inBlockComment = true;
      out += " ";
      i += 1;
      continue;
    }

    out += ch;
  }
  if (state.stringState === '"' || state.stringState === "'") {
    state.stringState = null;
  }
  return out;
}

function normalizeSecretSeparators(text) {
  return String(text || "").replace(/\\\\/g, "/");
}

function scanUnquotedDelimiters(codeText) {
  let parenDelta = 0;
  let braceDelta = 0;
  let leadingCloseBraces = 0;
  let seenNonCloseBrace = false;
  let quote = null;

  for (let i = 0; i < codeText.length; i += 1) {
    const ch = codeText[i];
    if (quote) {
      if (ch === "\\" && i + 1 < codeText.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      seenNonCloseBrace = true;
      quote = ch;
      continue;
    }
    if (!/\s/.test(ch) && ch !== "}") {
      seenNonCloseBrace = true;
    }
    if (ch === "(") parenDelta += 1;
    else if (ch === ")") parenDelta -= 1;
    else if (ch === "{") braceDelta += 1;
    else if (ch === "}") {
      braceDelta -= 1;
      if (!seenNonCloseBrace) leadingCloseBraces += 1;
    }
  }
  return { parenDelta, braceDelta, leadingCloseBraces };
}

const ASSIGN_LHS_RE =
  /^\s*(?:(?:val|var|def|(?:final\s+)?(?:String|File|Path|Any|Object|Properties))\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*:[^=]+)?|(?:this\.)?[A-Za-z_][A-Za-z0-9_]*)\s*$/;

function tokenizeStatementEvents(codeText) {
  const events = [];
  let cur = "";
  let quote = null;
  let parenDepth = 0;
  let hasTopLevelAssign = false;
  let rhsBraceDepth = 0;

  const flushCode = () => {
    const trimmed = cur.trim();
    if (trimmed) {
      events.push({ kind: "code", text: trimmed });
    }
    cur = "";
    hasTopLevelAssign = false;
  };

  for (let i = 0; i < codeText.length; i += 1) {
    const ch = codeText[i];
    const prev = i > 0 ? codeText[i - 1] : "";
    const next = codeText[i + 1] || "";

    if (quote === '"""') {
      if (ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(codeText, i + 1);
        cur += codeText.slice(i, expr.endIdx + 1);
        i = expr.endIdx;
        continue;
      }
      cur += ch;
      if (ch === '"' && next === '"' && codeText[i + 2] === '"') {
        cur += '""';
        i += 2;
        while (codeText[i + 1] === '"') {
          cur += '"';
          i += 1;
        }
        quote = null;
      }
      continue;
    }
    if (quote) {
      if (quote === '"' && ch === "$" && next === "{") {
        const expr = extractBalancedBraceExpr(codeText, i + 1);
        cur += codeText.slice(i, expr.endIdx + 1);
        i = expr.endIdx;
        continue;
      }
      cur += ch;
      if (ch === "\\" && i + 1 < codeText.length) {
        cur += codeText[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' && next === '"' && codeText[i + 2] === '"') {
      quote = '"""';
      cur += '"""';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }

    if (rhsBraceDepth > 0) {
      cur += ch;
      if (ch === "{") rhsBraceDepth += 1;
      else if (ch === "}") rhsBraceDepth -= 1;
      continue;
    }

    if (ch === "(") {
      parenDepth += 1;
      cur += ch;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      cur += ch;
      continue;
    }
    if (parenDepth === 0) {
      if (ch === "=" && next !== "=" && prev !== "!" && prev !== "<" && prev !== ">" && prev !== "=") {
        if (ASSIGN_LHS_RE.test(cur)) {
          hasTopLevelAssign = true;
        }
        cur += ch;
        continue;
      }
      if (ch === ";") {
        flushCode();
        continue;
      }
      if (ch === "{") {
        if (hasTopLevelAssign) {
          rhsBraceDepth = 1;
          cur += ch;
          continue;
        }
        flushCode();
        events.push({ kind: "push" });
        continue;
      }
      if (ch === "}") {
        flushCode();
        events.push({ kind: "pop" });
        continue;
      }
    }
    cur += ch;
  }
  flushCode();
  return events;
}

function buildLogicalStatements(indexedLines) {
  const commentState = { inBlockComment: false, stringState: null };
  const cleaned = indexedLines.map(({ line, text }) => ({
    line,
    code: stripCommentsWithState(text, commentState)
  }));

  const findNextNonEmptyCode = (fromIdx) => {
    for (let k = fromIdx; k < cleaned.length; k += 1) {
      const t = cleaned[k].code.trim();
      if (t) return t;
    }
    return "";
  };

  const statements = [];
  let curText = "";
  let curLines = [];
  let parenDepth = 0;
  let rhsBraceDepth = 0;
  let stmtHasTopLevelAssign = false;
  let linePrefix = "";
  let quote = null;

  const flush = () => {
    if (curText.trim()) {
      statements.push({ text: curText.trim(), lines: curLines });
    }
    curText = "";
    curLines = [];
    parenDepth = 0;
    rhsBraceDepth = 0;
    stmtHasTopLevelAssign = false;
    linePrefix = "";
    quote = null;
  };

  const scanLineForStmt = (code) => {
    for (let j = 0; j < code.length; j += 1) {
      const ch = code[j];
      const prev = j > 0 ? code[j - 1] : "";
      const next = code[j + 1] || "";
      if (quote === '"""') {
        if (ch === "$" && next === "{") {
          const expr = extractBalancedBraceExpr(code, j + 1);
          j = expr.endIdx;
          continue;
        }
        if (ch === '"' && next === '"' && code[j + 2] === '"') {
          j += 2;
          while (code[j + 1] === '"') j += 1;
          quote = null;
        }
        continue;
      }
      if (quote) {
        if (quote === '"' && ch === "$" && next === "{") {
          const expr = extractBalancedBraceExpr(code, j + 1);
          j = expr.endIdx;
          continue;
        }
        if (ch === "\\" && j + 1 < code.length) {
          j += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' && next === '"' && code[j + 2] === '"') {
        quote = '"""';
        j += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (rhsBraceDepth > 0) {
        if (ch === "{") rhsBraceDepth += 1;
        else if (ch === "}") rhsBraceDepth -= 1;
        continue;
      }
      if (ch === "(") parenDepth += 1;
      else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
      else if (parenDepth === 0) {
        if (ch === "=" && next !== "=" && prev !== "!" && prev !== "<" && prev !== ">" && prev !== "=") {
          if (ASSIGN_LHS_RE.test(linePrefix)) {
            stmtHasTopLevelAssign = true;
          }
          linePrefix = "";
        } else if (ch === ";") {
          stmtHasTopLevelAssign = false;
          linePrefix = "";
        } else if (ch === "{") {
          if (stmtHasTopLevelAssign) {
            rhsBraceDepth = 1;
          }
          linePrefix = "";
        } else if (ch === "}") {
          linePrefix = "";
        } else {
          linePrefix += ch;
        }
      }
    }
    if (quote === '"' || quote === "'") {
      quote = null;
    }
  };

  for (let i = 0; i < cleaned.length; i += 1) {
    const { line, code } = cleaned[i];
    const trimmed = code.trim();
    if (!trimmed) {
      if (curLines.length > 0 && quote === null && parenDepth <= 0 && rhsBraceDepth <= 0) {
        const nextCode = findNextNonEmptyCode(i + 1);
        if (!nextCode.startsWith(".") && !curText.trim().endsWith(".")) {
          flush();
        }
      }
      continue;
    }

    if (curLines.length > 0) {
      curText += "\n" + code;
      curLines.push(line);
    } else {
      curText = code;
      curLines = [line];
    }

    scanLineForStmt(code);

    if (quote === null && parenDepth <= 0 && rhsBraceDepth <= 0) {
      const nextCode = findNextNonEmptyCode(i + 1);
      if (!nextCode.startsWith(".") && !trimmed.endsWith(".") && !trimmed.endsWith("=")) {
        flush();
      }
    }
  }
  flush();
  return statements;
}

function getActiveTaintedSet(scopes) {
  const resolved = new Map();
  for (const frame of scopes) {
    for (const [k, v] of frame.entries()) {
      resolved.set(k, v);
    }
  }
  const out = new Set();
  for (const [k, v] of resolved.entries()) {
    if (v) out.add(k);
  }
  return out;
}

function setScopedVar(scopes, name, isTainted, isDeclaration) {
  const currentIdx = scopes.length - 1;
  if (isDeclaration) {
    scopes[currentIdx].set(name, isTainted);
    return;
  }
  for (let i = currentIdx; i >= 0; i -= 1) {
    if (scopes[i].has(name)) {
      if (i < currentIdx && !isTainted) {
        return;
      }
      scopes[i].set(name, isTainted);
      return;
    }
  }
  scopes[currentIdx].set(name, isTainted);
}

const PRINT_CALL_OPEN_RE =
  /\b(?:println|print|logger\.(?:lifecycle|quiet|warn|error|info)|System\.(?:out|err)\.print(?:ln)?|Log\.(?:d|i|e|w|v|wtf))\s*\(/gi;

const GROOVY_PRINT_ARG_RE =
  /\b(?:println|print|logger\.(?:lifecycle|quiet|warn|error|info))\s+(?![=(])([^;\r\n}]+)/gi;

function isPureStaticPrintCall(stmtText) {
  let foundParenCall = false;
  PRINT_CALL_OPEN_RE.lastIndex = 0;
  let m;
  while ((m = PRINT_CALL_OPEN_RE.exec(stmtText)) !== null) {
    if (isInsideStringAt(stmtText, m.index)) continue;
    foundParenCall = true;
    const openIdx = m.index + m[0].length - 1;
    const balanced = extractBalancedParenContent(stmtText, openIdx);
    if (!balanced) return false;
    const args = splitTopLevelArgs(balanced.content);
    if (args.length === 0 || args.length > 2) return false;
    if (args.length === 2 && !/\bLog\.(?:d|i|e|w|v|wtf)\s*\($/i.test(m[0])) return false;
    if (!args.every(isStaticStringLiteral)) return false;
  }

  let foundGroovyCall = false;
  GROOVY_PRINT_ARG_RE.lastIndex = 0;
  let gm;
  while ((gm = GROOVY_PRINT_ARG_RE.exec(stmtText)) !== null) {
    if (isInsideStringAt(stmtText, gm.index)) continue;
    foundGroovyCall = true;
    if (!isStaticStringLiteral(gm[1])) return false;
  }

  return foundParenCall || foundGroovyCall;
}

const JAVA_NON_TYPE_KEYWORDS = new Set([
  "return", "throw", "if", "else", "while", "for", "do", "switch", "case", "default",
  "new", "package", "import", "class", "interface", "object", "enum", "fun", "yield",
  "await", "assert", "try", "catch", "finally", "synchronized", "when", "in", "is",
  "as", "by", "where", "super", "this", "true", "false", "null", "void",
  "val", "var", "def"
]);

const DECL_PREFIX_PATTERN =
  "(?:@[A-Za-z_][A-Za-z0-9_.]*(?:\\([^)\\n]*\\))?\\s+)*(?:(?:private|public|protected|internal|static|final|const|lateinit|open|override|inline)\\s+)*";

const KOTLIN_DECL_ASSIGN_RE = new RegExp(
  `^${DECL_PREFIX_PATTERN}(?:val|var|def)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*(?::[^=]+)?=(?!=)\\s*([\\s\\S]+)$`
);

const JAVA_TYPED_DECL_ASSIGN_RE = new RegExp(
  `^${DECL_PREFIX_PATTERN}([A-Za-z_][A-Za-z0-9_.]*(?:<[^<>\\n]{1,80}>)?(?:\\[\\s*\\])*)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=(?!=)\\s*([\\s\\S]+)$`
);

function matchDeclarationAssign(subText) {
  const km = subText.match(KOTLIN_DECL_ASSIGN_RE);
  if (km) {
    return { varName: km[1], rhs: km[2], isDecl: true };
  }
  const jm = subText.match(JAVA_TYPED_DECL_ASSIGN_RE);
  if (jm) {
    const rawType = jm[1].split("<")[0].split("[")[0].toLowerCase();
    if (!JAVA_NON_TYPE_KEYWORDS.has(rawType)) {
      return { varName: jm[2], rhs: jm[3], isDecl: true };
    }
  }
  return null;
}

const BARE_REASSIGN_RE =
  /^(?:this\.)?([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/;

function lineReferencesTaintedVar(lineText, varSet) {
  if (!varSet || varSet.size === 0) return false;
  for (const name of varSet) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (
      new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(lineText) ||
      new RegExp(`\\$\\{?${escaped}\\}?`).test(lineText)
    ) {
      return true;
    }
  }
  return false;
}

const SECRET_VALUE_SOURCE_RE =
  /(?:BuildConfig\.(?!(?:DEBUG|BUILD_TYPE|FLAVOR|APPLICATION_ID|VERSION_CODE|VERSION_NAME)\b)|findProperty\s*\(|gradleProperty\s*\(|System\.(?:getenv|getProperty)\s*\(|providers\.(?:environmentVariable|systemProperty|gradleProperty)\s*\()/i;

const GRADLE_SECRET_EXPR_RE =
  /(?:local\.properties|keystore\.properties|gradle\.properties|\.env\b|findProperty\s*\(|gradleProperty\s*\(|System\.(?:getenv|getProperty)\s*\(|providers\.(?:environmentVariable|systemProperty|gradleProperty)\s*\(|(?:API_KEY|SECRET|TOKEN|PASSWORD)\b)/i;

const TEST_SECRET_EXPR_RE =
  /(?:BuildConfig\.(?!(?:DEBUG|BUILD_TYPE|FLAVOR|APPLICATION_ID|VERSION_CODE|VERSION_NAME)\b)|System\.(?:getenv|getProperty)\s*\(|local\.properties|keystore\.properties|gradle\.properties|\.env\b)/i;

const SECRET_FILE_PATH_RE =
  /(?:local\.properties|keystore\.properties|\.gradle[\\/]gradle\.properties|\.ssh[\\/]|\.aws[\\/]|\.android[\\/]adbkey|\.config[\\/](?:gh|gcloud)(?:[\\/]|$)|firebase-tools\.json|\.git-credentials|\.netrc|_netrc|service-account[^"'/\s]*\.json|[^"'/\s]+\.(?:jks|keystore|p12|pfx)|(?<![a-z0-9_.-])\.env(?:\.(?!(?:example|sample|template)\b)[a-z0-9_.-]+)?(?![a-z0-9_.-]))/i;

const NON_GRADLE_HOST_CRED_RE =
  /(?:\.ssh[\\/]|\.aws[\\/]|\.android[\\/]adbkey|\.config[\\/](?:gh|gcloud)(?:[\\/]|$)|firebase-tools\.json|\.git-credentials|\.netrc|_netrc)/i;

const PRINT_CALL_PAREN_RE =
  /\b(?:println|print|logger\.(?:lifecycle|quiet|warn|error|info)|System\.(?:out|err)\.print(?:ln)?|Log\.(?:d|i|e|w|v|wtf))\s*\(/i;

const GROOVY_PRINT_NO_PAREN_RE =
  /\b(?:println|print|logger\.(?:lifecycle|quiet|warn|error|info))\s+(?![=(])/i;

const FILE_READ_CALL_RE =
  /(?:\b(?:File|FileInputStream|FileReader|Paths\.get|Path\.of|file)\s*\(|\.(?:readText|readLines|readBytes)\s*\()/i;

/**
 * Audits a Gradle build script or test source file for indirect secret leakage
 * and arbitrary build-time outbound network calls, appending findings to `blockers` / `warnings`.
 *
 * @param {object} params
 * @param {string} params.file Repository-relative normalized file path.
 * @param {boolean} params.isGradleBuildScript True for Gradle build scripts and build logic.
 * @param {boolean} params.isGroovyGradle True for Groovy `.gradle` files (enables paren-less print checks).
 * @param {boolean} params.isAnyTestSource True for unit, instrumentation, functional, or integration tests.
 * @param {string[]} params.fullLines Full file content split into lines (empty if unavailable).
 * @param {Array<{line: number, text: string}>} params.addedLines Diff-added lines with 1-based line numbers.
 * @param {Array<{rule: string, file: string, line: number, message: string}>} params.blockers Output blockers array.
 * @param {Array<{rule: string, file: string, line: number, message: string}>} params.warnings Output warnings array.
 */
export function auditIndirectSecretLeaks({
  file,
  isGradleBuildScript,
  isGroovyGradle,
  isAnyTestSource,
  fullLines = [],
  addedLines = [],
  blockers,
  warnings
}) {
  if (!isGradleBuildScript && !isAnyTestSource) return;

  const addedLineSet = new Set(addedLines.map((al) => al.line));
  const auditLines =
    fullLines.length > 0
      ? fullLines.map((text, idx) => ({ line: idx + 1, text }))
      : addedLines;
  const logicalStatements = buildLogicalStatements(auditLines);
  const secretScopes = [new Map()];
  const pathScopes = [new Map()];

  const popFrames = (count) => {
    for (let p = 0; p < count; p += 1) {
      if (secretScopes.length > 1) secretScopes.pop();
      if (pathScopes.length > 1) pathScopes.pop();
    }
  };

  const pushFrames = (count) => {
    for (let p = 0; p < count; p += 1) {
      secretScopes.push(new Map());
      pathScopes.push(new Map());
    }
  };

  for (const stmt of logicalStatements) {
    const firstAddedLine = stmt.lines.find((ln) => addedLineSet.has(ln));
    const shouldReport = firstAddedLine !== undefined;
    const events = tokenizeStatementEvents(stmt.text);

    for (const ev of events) {
      if (ev.kind === "push") {
        pushFrames(1);
        continue;
      }
      if (ev.kind === "pop") {
        popFrames(1);
        continue;
      }
      const subText = ev.text;
      if (!subText) continue;

      const activeSecretVars = getActiveTaintedSet(secretScopes);
      const activePathVars = getActiveTaintedSet(pathScopes);

      // Check secret/path rules on this sub-statement before updating taint (so RHS references see prior state)
      const normSubText = normalizeSecretSeparators(subText);
      if (shouldReport && isGradleBuildScript) {
        const isPrintStmt =
          PRINT_CALL_PAREN_RE.test(subText) ||
          (isGroovyGradle && GROOVY_PRINT_NO_PAREN_RE.test(subText));
        if (
          isPrintStmt &&
          !isPureStaticPrintCall(subText) &&
          (GRADLE_SECRET_EXPR_RE.test(normSubText) ||
            lineReferencesTaintedVar(subText, activeSecretVars))
        ) {
          blockers.push({
            rule: "GRADLE_SECRET_LEAK_PRINT",
            file,
            line: firstAddedLine,
            message: "Indirect secret leakage guard: Gradle build script prints/logs sensitive properties or environment values to stdout."
          });
        }
        const codeOnlySubText = stripStringLiteralContents(subText);
        if (
          /(?:\.openConnection\s*\(|\bURL\s*\([^)]*\)\s*\.(?:openStream|openConnection|readText|readBytes)\b|\.toURL\s*\(\s*\)\s*\.(?:openStream|openConnection|readText|readBytes)\b|\bHttpURLConnection\b|\bHttpClient\.new(?:HttpClient|Builder)\s*\(|\bOkHttpClient\s*\(|\b(?:java\.net\.)?Socket\s*\()/i.test(codeOnlySubText)
        ) {
          blockers.push({
            rule: "GRADLE_BUILD_NETWORK_CALL",
            file,
            line: firstAddedLine,
            message: "Build-time exfiltration guard: arbitrary outbound JVM network call added in Gradle build script."
          });
        }
        if (NON_GRADLE_HOST_CRED_RE.test(normSubText)) {
          blockers.push({
            rule: "GRADLE_SECRET_FILE_READ",
            file,
            line: firstAddedLine,
            message: "Indirect secret leakage guard: Gradle build script references developer-machine credentials outside Gradle."
          });
        } else if (/(?:\.gradle[\\/]gradle\.properties|(?<![a-z0-9_.-])\.env(?:\.(?!(?:example|sample|template)\b)[a-z0-9_.-]+)?(?![a-z0-9_.-]))/i.test(normSubText)) {
          warnings.push({
            rule: "GRADLE_SENSITIVE_FILE_READ",
            file,
            line: firstAddedLine,
            message: "Gradle script references `~/.gradle/gradle.properties` or `.env*`; verify no host secrets are read or echoed during build."
          });
        }
      }

      if (shouldReport && isAnyTestSource) {
        if (
          PRINT_CALL_PAREN_RE.test(subText) &&
          !isPureStaticPrintCall(subText) &&
          (TEST_SECRET_EXPR_RE.test(normSubText) ||
            lineReferencesTaintedVar(subText, activeSecretVars))
        ) {
          blockers.push({
            rule: "TEST_SECRET_LEAK_PRINT",
            file,
            line: firstAddedLine,
            message: "Indirect secret leakage guard: test prints/logs BuildConfig secrets, environment variables, or local secret files to stdout."
          });
        }
        if (
          FILE_READ_CALL_RE.test(subText) &&
          (SECRET_FILE_PATH_RE.test(normSubText) ||
            lineReferencesTaintedVar(subText, activePathVars))
        ) {
          blockers.push({
            rule: "TEST_SECRET_FILE_READ",
            file,
            line: firstAddedLine,
            message: "Indirect secret leakage guard: test reads local or developer-machine secret files directly from disk."
          });
        }
      }

      // Update scoped taint for both declarations and bare reassignments
      const declAssign = matchDeclarationAssign(subText);
      const bareMatch = !declAssign ? subText.match(BARE_REASSIGN_RE) : null;
      if (declAssign || bareMatch) {
        const varName = declAssign ? declAssign.varName : bareMatch[1];
        const rhs = (declAssign ? declAssign.rhs : bareMatch[2]).trim();
        const normRhs = normalizeSecretSeparators(rhs);
        const isDecl = Boolean(declAssign);
        const secretTainted =
          SECRET_VALUE_SOURCE_RE.test(rhs) ||
          (FILE_READ_CALL_RE.test(rhs) &&
            (SECRET_FILE_PATH_RE.test(normRhs) ||
              lineReferencesTaintedVar(rhs, activePathVars))) ||
          lineReferencesTaintedVar(rhs, activeSecretVars);
        const pathTainted =
          SECRET_FILE_PATH_RE.test(normRhs) ||
          lineReferencesTaintedVar(rhs, activePathVars);

        if (isDecl || secretTainted || activeSecretVars.has(varName)) {
          setScopedVar(secretScopes, varName, secretTainted, isDecl);
        }
        if (isDecl || pathTainted || activePathVars.has(varName)) {
          setScopedVar(pathScopes, varName, pathTainted, isDecl);
        }
      }
    }
  }
}
