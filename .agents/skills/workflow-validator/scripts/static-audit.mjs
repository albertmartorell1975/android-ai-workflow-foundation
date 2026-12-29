#!/usr/bin/env node

/**
 * Android AI Workflow Foundation - Deterministic Diff-Scoped Static Audit (Zero Tokens)
 *
 * Replaces repetitive manual `git grep` sweeps in `workflow-implementer` and `workflow-validator`
 * with a single cross-platform, zero-dependency Node.js audit scoped to `<base>..HEAD` (or working tree).
 *
 * Severity Model:
 * - BLOCKERS (exit code 1): Strictly deterministic violations introduced on ADDED/MODIFIED diff lines
 *   (or full-file `@Test` total when a new `@Test` is added in the diff, plus Lint XML issues on new
 *   files or modified hunks). Never blocks on untouched pre-existing legacy code.
 * - WARNINGS (exit code 0): Context-sensitive cues (public Impl/object, default params, plain remember,
 *   Memory Leak / Compose perf cues, broad catch in suspend) surfaced for Validator judgment.
 * - PRE-EXISTING INFO (exit code 0): Pre-existing issues in touched legacy files outside modified hunks.
 *
 * Usage:
 *   node .agents/skills/workflow-validator/scripts/static-audit.mjs --base feature/<id>
 *   node .agents/skills/workflow-validator/scripts/static-audit.mjs --base develop --cwd .worktrees/impl-<id> --json
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_MAX_TESTS_PER_CLASS = 3;
const DEFAULT_MAX_ADDED_TESTS = 6;

export function normalizePath(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");
}

function unquoteGitPath(raw) {
  if (!raw || typeof raw !== "string") return "";
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1);
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === "\\" && i + 1 < s.length) {
        const oct = s.slice(i + 1, i + 4).match(/^[0-7]{3}/);
        if (oct) {
          bytes.push(Number.parseInt(oct[0], 8));
          i += 3;
          continue;
        }
        const esc = s[i + 1];
        const map = { n: 10, r: 13, t: 9, '"': 34, "\\": 92 };
        if (esc in map) {
          bytes.push(map[esc]);
          i += 1;
          continue;
        }
      }
      const chunk = Buffer.from(s[i], "utf8");
      for (const b of chunk) bytes.push(b);
    }
    s = Buffer.from(bytes).toString("utf8");
  }
  return normalizePath(s.replace(/^[ab]\//, ""));
}

function parseDiffHeaderTarget(rawLine) {
  const body = rawLine.slice("diff --git ".length).trim();
  if (!body) return "";
  // Handle quoted or unquoted paths: "a/..." "b/..." or a/... b/...
  if (body.endsWith('"')) {
    let i = body.length - 2;
    while (i >= 0) {
      if (body[i] === '"' && body[i - 1] !== "\\") {
        return unquoteGitPath(body.slice(i));
      }
      i -= 1;
    }
  }
  const m = body.match(/^a\/(.+?) b\/(.+)$/);
  return m ? normalizePath(m[2]) : "";
}

export function parseUnifiedDiff(diffText) {
  const entries = [];
  if (!diffText || typeof diffText !== "string") {
    return entries;
  }

  const lines = diffText.split(/\r?\n/);
  let current = null;
  let newLineNum = 0;

  for (const rawLine of lines) {
    if (rawLine.startsWith("diff --git ")) {
      current = {
        file: parseDiffHeaderTarget(rawLine),
        status: "M",
        addedLines: [],
        hunkRanges: [],
        deletionLines: []
      };
      entries.push(current);
      newLineNum = 0;
      continue;
    }

    if (!current) continue;

    if (rawLine.startsWith("new file mode ")) {
      current.status = "A";
      continue;
    }
    if (rawLine.startsWith("deleted file mode ")) {
      current.status = "D";
      continue;
    }
    if (rawLine.startsWith("+++ ")) {
      const target = rawLine.slice(4).trim();
      if (target !== "/dev/null") {
        current.file = unquoteGitPath(target);
      }
      continue;
    }
    if (rawLine.startsWith("@@ ")) {
      const hm = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
      if (hm) {
        const start = Number.parseInt(hm[1], 10);
        const count = hm[2] !== undefined ? Number.parseInt(hm[2], 10) : 1;
        newLineNum = start;
        if (count > 0) {
          current.hunkRanges.push({ start, end: start + count - 1 });
        } else {
          current.deletionLines.push(start);
        }
      }
      continue;
    }

    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      current.addedLines.push({ line: newLineNum, text: rawLine.slice(1) });
      newLineNum += 1;
    } else if (rawLine.startsWith(" ")) {
      newLineNum += 1;
    }
  }

  return entries.filter((e) => e.file && e.status !== "D");
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function readAttr(tagText, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, "i");
  const m = tagText.match(re);
  return m ? decodeXmlEntities(m[1]) : "";
}

export function parseLintXml(xmlText, repoRoot = "") {
  const issues = [];
  if (!xmlText || typeof xmlText !== "string") {
    return issues;
  }

  const normRoot = normalizePath(repoRoot).replace(/\/+$/, "").toLowerCase();
  const issueRe = /<issue\b([^>]*)>([\s\S]*?)<\/issue>/gi;

  for (const match of xmlText.matchAll(issueRe)) {
    const attrs = match[1];
    const body = match[2];
    const id = readAttr(attrs, "id");
    const severity = readAttr(attrs, "severity");
    const message = readAttr(attrs, "message");

    const locRe = /<location\b([^>]*)\/?>/gi;
    for (const locMatch of body.matchAll(locRe)) {
      const locAttrs = locMatch[1];
      let file = normalizePath(readAttr(locAttrs, "file"));
      if (normRoot && file.toLowerCase().startsWith(normRoot + "/")) {
        file = file.slice(normRoot.length + 1);
      }
      const lineStr = readAttr(locAttrs, "line");
      const line = lineStr ? Number.parseInt(lineStr, 10) : null;
      issues.push({
        id,
        severity,
        message,
        file,
        line: Number.isFinite(line) ? line : null
      });
    }
  }

  return issues;
}

function isLineInRanges(line, ranges) {
  if (!Number.isFinite(line) || !Array.isArray(ranges)) return false;
  return ranges.some((r) => line >= r.start && line <= r.end);
}

function countNonCommentTestAnnotations(content) {
  if (!content) return 0;
  let count = 0;
  let inBlockComment = false;
  for (const raw of content.split(/\r?\n/)) {
    let line = raw;
    if (inBlockComment) {
      const endIdx = line.indexOf("*/");
      if (endIdx === -1) continue;
      line = line.slice(endIdx + 2);
      inBlockComment = false;
    }
    const blockStart = line.indexOf("/*");
    if (blockStart !== -1) {
      const blockEnd = line.indexOf("*/", blockStart + 2);
      if (blockEnd === -1) {
        line = line.slice(0, blockStart);
        inBlockComment = true;
      } else {
        line = line.slice(0, blockStart) + line.slice(blockEnd + 2);
      }
    }
    const slashIdx = line.indexOf("//");
    if (slashIdx !== -1) {
      line = line.slice(0, slashIdx);
    }
    const matches = line.match(/(?:^|\s)@Test(?:\b|\()/g);
    if (matches) {
      count += matches.length;
    }
  }
  return count;
}

function isPreviewKdoc(fullLines, kdocLine1Based) {
  if (!Array.isArray(fullLines) || fullLines.length === 0) return false;
  let idx = kdocLine1Based - 1;
  // Advance to the end of the KDoc block (within 15 lines)
  let endIdx = idx;
  for (let i = idx; i < Math.min(fullLines.length, idx + 15); i += 1) {
    if (fullLines[i].includes("*/")) {
      endIdx = i;
      break;
    }
  }
  // Check the next 5 non-empty lines for a Preview annotation
  let checked = 0;
  for (let i = endIdx + 1; i < fullLines.length && checked < 5; i += 1) {
    const trimmed = fullLines[i].trim();
    if (!trimmed) continue;
    checked += 1;
    if (/^@(?:[A-Za-z0-9_]*Preview)\b/.test(trimmed)) {
      return true;
    }
    if (/^(?:public|internal|private|fun|class|interface|object|val|var)\b/.test(trimmed)) {
      return false;
    }
  }
  return false;
}

function hasPrecedingComment(fullLines, line1Based, maxLookback = 4) {
  if (!Array.isArray(fullLines) || fullLines.length === 0) return false;
  let checked = 0;
  for (let i = line1Based - 2; i >= 0 && checked < maxLookback; i -= 1) {
    const trimmed = fullLines[i].trim();
    if (!trimmed) continue;
    checked += 1;
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/**") || trimmed.endsWith("*/")) {
      return true;
    }
    if (!trimmed.startsWith("@")) {
      return false;
    }
  }
  return false;
}

function readPitestEnabled(repoDir) {
  if (!repoDir) return false;
  const propsPath = path.join(repoDir, "gradle.properties");
  if (!fs.existsSync(propsPath)) return true;
  try {
    const content = fs.readFileSync(propsPath, "utf8");
    return !/^\s*pitest\.enabled\s*[:=]\s*false\s*$/im.test(content);
  } catch {
    return true;
  }
}

const KOTLIN_PRIMITIVES = new Set([
  "Int",
  "Long",
  "Double",
  "Float",
  "Boolean",
  "Short",
  "Byte",
  "Char"
]);

export function hasNonNullableReferenceField(text) {
  if (!text || typeof text !== "string") return false;
  const re = /\bval\s+\w+\s*:\s*/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    let idx = match.index + match[0].length;
    const baseMatch = text.slice(idx).match(/^([A-Z][A-Za-z0-9_.]*)/);
    if (!baseMatch) continue;
    const baseType = baseMatch[1].split(".").pop();
    idx += baseMatch[0].length;

    // Consume balanced generic type arguments (e.g. List<String>, Map<String, List<Int>>)
    if (text[idx] === "<") {
      let depth = 0;
      while (idx < text.length) {
        const ch = text[idx];
        if (ch === "<") depth += 1;
        else if (ch === ">") {
          depth -= 1;
          idx += 1;
          if (depth === 0) break;
          continue;
        }
        idx += 1;
      }
    }

    while (idx < text.length && /\s/.test(text[idx])) idx += 1;
    const isNullable = text[idx] === "?";
    if (!isNullable && !KOTLIN_PRIMITIVES.has(baseType)) {
      return true;
    }
  }
  return false;
}

export function findRoomMigrationRanges(fullLines) {
  if (!Array.isArray(fullLines) || fullLines.length === 0) return [];
  const ranges = [];
  for (let i = 0; i < fullLines.length; i += 1) {
    if (!/\bMigration\s*\(\s*\d+\s*,\s*\d+\s*\)/.test(fullLines[i])) continue;
    let depth = 0;
    let opened = false;
    let endIdx = i;
    for (let j = i; j < fullLines.length; j += 1) {
      const lineStr = fullLines[j];
      let inString = false;
      for (let k = 0; k < lineStr.length; k += 1) {
        const ch = lineStr[k];
        if (!inString && ch === "/" && lineStr[k + 1] === "/") break;
        if (ch === '"' && lineStr[k - 1] !== "\\") {
          inString = !inString;
          continue;
        }
        if (inString) continue;
        if (ch === "{") {
          depth += 1;
          opened = true;
        } else if (ch === "}") {
          depth -= 1;
        }
      }
      endIdx = j;
      if (opened && depth <= 0) break;
      if (!opened && j - i >= 3) break;
    }
    ranges.push({ start: i + 1, end: endIdx + 1 });
    i = endIdx;
  }
  return ranges;
}

function rangesOverlap(a, b) {
  return a.start <= b.end && b.start <= a.end;
}

function stripGradleComments(content) {
  if (!content) return "";
  return content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\r\n]*/g, "");
}

function isPureJvmPitestModule(repoDir, moduleRoot) {
  if (!repoDir || !moduleRoot) return false;
  const candidates = [
    path.join(repoDir, moduleRoot, "build.gradle.kts"),
    path.join(repoDir, moduleRoot, "build.gradle")
  ];
  for (const buildFile of candidates) {
    if (!fs.existsSync(buildFile)) continue;
    try {
      const code = stripGradleComments(fs.readFileSync(buildFile, "utf8"));
      const isAndroid = /com\.android\.|android\.application|android\.library/i.test(code);
      const hasAppliedPitestPlugin =
        /\b(?:alias\s*\([^)]*pitest[^)]*\)|id\s*(?:\(\s*["'][^"']*pitest[^"']*["']\s*\)|\s+["'][^"']*pitest[^"']*["'])|apply\s*\(\s*plugin\s*=\s*["'][^"']*pitest[^"']*["']\s*\)|apply\s+plugin\s*:\s*["'][^"']*pitest[^"']*["'])/i.test(
          code
        );
      return !isAndroid && hasAppliedPitestPlugin;
    } catch {
      return false;
    }
  }
  return false;
}

export function extractTopLevelKotlinTypes(content) {
  if (!content || typeof content !== "string") return [];
  const names = new Set();
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  let depth = 0;
  for (const rawLine of stripped.split(/\r?\n/)) {
    const codeLine = rawLine.replace(/\/\/.*$/, "");
    if (depth === 0) {
      const m = codeLine.match(
        /^\s*(?:(?:public|internal|private|abstract|open|final|sealed|data|enum|value|inline|annotation|expect|actual)\s+)*(?:class|object|interface)\s+([A-Za-z_][A-Za-z0-9_]*)\b/
      );
      if (m) {
        names.add(m[1]);
      }
    }
    let inString = false;
    for (let i = 0; i < codeLine.length; i += 1) {
      const ch = codeLine[i];
      if (ch === '"' && codeLine[i - 1] !== "\\") {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") depth += 1;
      else if (ch === "}" && depth > 0) depth -= 1;
    }
  }
  return Array.from(names);
}

function computePitestTargets(entries, readFile, repoDir) {
  if (!readPitestEnabled(repoDir)) return [];
  const moduleCache = new Map();
  const targetsByModule = new Map();

  for (const entry of entries) {
    const lower = entry.file.toLowerCase();
    if (!lower.endsWith(".kt") || !/(?:^|\/)src\/main\//.test(lower)) continue;
    const srcIdx = entry.file.toLowerCase().indexOf("/src/main/");
    if (srcIdx <= 0) continue;
    const moduleRoot = entry.file.slice(0, srcIdx);
    const gradleModule = ":" + moduleRoot.replace(/\//g, ":");

    if (!moduleCache.has(moduleRoot)) {
      moduleCache.set(moduleRoot, isPureJvmPitestModule(repoDir, moduleRoot));
    }
    if (!moduleCache.get(moduleRoot)) continue;

    const fullContent = readFile(entry.file);
    if (typeof fullContent !== "string") continue;
    const pkgMatch = fullContent.match(/^\s*package\s+([\w.]+)/m);
    const pkgPrefix = pkgMatch ? `${pkgMatch[1]}.` : "";
    const fileBase = path.basename(entry.file, ".kt");

    if (!targetsByModule.has(gradleModule)) {
      targetsByModule.set(gradleModule, new Set());
    }
    const targetSet = targetsByModule.get(gradleModule);
    targetSet.add(`${pkgPrefix}${fileBase}*`);
    for (const typeName of extractTopLevelKotlinTypes(fullContent)) {
      targetSet.add(`${pkgPrefix}${typeName}*`);
    }
  }

  return Array.from(targetsByModule.entries()).map(([module, globs]) => ({
    module,
    targets: Array.from(globs).sort()
  }));
}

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

export function auditDiff({
  entries,
  readFile = () => null,
  lintIssues = [],
  repoDir = "",
  maxTestsPerClass = DEFAULT_MAX_TESTS_PER_CLASS,
  maxAddedTests = DEFAULT_MAX_ADDED_TESTS
}) {
  const blockers = [];
  const warnings = [];
  const preExistingInfo = [];

  let totalAddedLines = 0;
  let totalAddedTests = 0;
  const entryMap = new Map();
  const changedSnapshots = [];
  let roomMigrationChanged = false;

  for (const entry of entries) {
    entryMap.set(entry.file.toLowerCase(), entry);
    totalAddedLines += entry.addedLines.length;

    const file = entry.file;
    const lower = file.toLowerCase();
    const isKotlin = lower.endsWith(".kt");
    const isJava = lower.endsWith(".java");
    const isCode = isKotlin || isJava;
    const isMainSource = /(?:^|\/)src\/main\//.test(lower);
    const isTestSource =
      /(?:^|\/)src\/test\//.test(lower) || (!isMainSource && lower.endsWith("test.kt"));
    const isAnyTestSource =
      isTestSource ||
      /(?:^|\/)src\/(?:test|androidtest|functionaltest|integrationtest)[a-z0-9_]*\//.test(lower) ||
      (!isMainSource && /test\.(?:kt|java)$/.test(lower));
    const isGroovyGradle = lower.endsWith(".gradle");
    const isGradleBuildScript =
      isGroovyGradle ||
      lower.endsWith(".gradle.kts") ||
      (/(?:^|\/)(?:buildsrc|build-logic|gradle\/plugins)\/.*\.(?:kt|java)$/.test(lower) && !isAnyTestSource);
    const isDomainOrUseCases =
      /(?:^|\/)(?:domain|usecases)\/src\/main\//.test(lower);
    const isDataMain = /(?:^|\/)data\/src\/main\//.test(lower);
    const isViewModel = /viewmodel\.kt$/i.test(file);
    const isDataSourceOrRoom =
      /(?:room|dao|datasource|repositoryimpl)\.kt$/i.test(file);
    const isModelFile =
      /(?:model|entity|dto)\.kt$/i.test(file) && !/uistate\.kt$/i.test(file);
    const isScreenFile = /screen\.kt$/i.test(file);
    const isDesignSystemFile = /(?:^|\/)designsystem\//.test(lower);
    const isPreviewTester = /(?:previewtester|roborazzi).*\.kt$/i.test(file);
    const isManifest = lower.endsWith("androidmanifest.xml");
    const isSnapshotPng = /(?:^|\/)snapshots\/.*\.png$/.test(lower);
    const isResponseDtoFile = /(?:^|\/)response\/.*\.kt$/.test(lower);
    const isProfilerArtifact =
      lower.endsWith(".perfetto-trace") || lower.endsWith(".hprof");

    if (isSnapshotPng) {
      changedSnapshots.push(file);
    }

    if (isProfilerArtifact && entry.status !== "D") {
      blockers.push({
        rule: "PROFILER_ARTIFACT_COMMIT",
        file,
        line: 1,
        message:
          "Binary profiler artifact (`*.perfetto-trace` / `*.hprof`) must not be committed; write captures strictly to git-ignored `app/build/outputs/profiler/` or OS temp and delete after analysis."
      });
    }

    const fullContent = isCode || isGradleBuildScript ? readFile(file) : null;
    const fullLines = typeof fullContent === "string" ? fullContent.split(/\r?\n/) : [];
    const fileHasSuspend = typeof fullContent === "string" && /\bsuspend\s+fun\b/.test(fullContent);
    const fileHasSingleton = typeof fullContent === "string" && /@Singleton\b/.test(fullContent);
    const fileHasSerializedName = typeof fullContent === "string" && /@SerializedName\b/.test(fullContent);
    const migrationRanges = isKotlin && isMainSource ? findRoomMigrationRanges(fullLines) : [];
    let flaggedGsonNullRiskInFile = false;
    let flaggedMigrationSemanticInFile = false;

    const deletionLines = Array.isArray(entry.deletionLines) ? entry.deletionLines : [];
    const migrationTouchedByHunk =
      migrationRanges.length > 0 &&
      (entry.hunkRanges.some((h) => migrationRanges.some((m) => rangesOverlap(h, m))) ||
        deletionLines.some((dl) => migrationRanges.some((m) => dl >= m.start && dl < m.end)));

    if (migrationTouchedByHunk) {
      flaggedMigrationSemanticInFile = true;
      roomMigrationChanged = true;
      const hitLine =
        entry.addedLines.find((al) => migrationRanges.some((m) => al.line >= m.start && al.line <= m.end))?.line ||
        deletionLines.find((dl) => migrationRanges.some((m) => dl >= m.start && dl < m.end)) ||
        entry.hunkRanges.find((h) => migrationRanges.some((m) => rangesOverlap(h, m)))?.start ||
        migrationRanges[0].start;
      warnings.push({
        rule: "ROOM_MIGRATION_SEMANTIC_CHECK",
        file,
        line: hitLine,
        message: "Room `Migration` added/modified; verify not only SQL schema parity, but also semantic/unit compatibility of legacy pre-migration rows."
      });
    }

    let addedTestsInFile = 0;

    // Indirect child-process secret leakage & build-time network guards (logical multi-line statements + scoped taint tracking)
    if (isGradleBuildScript || isAnyTestSource) {
      const addedLineSet = new Set(entry.addedLines.map((al) => al.line));
      const auditLines =
        fullLines.length > 0
          ? fullLines.map((text, idx) => ({ line: idx + 1, text }))
          : entry.addedLines;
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

    for (const { line, text } of entry.addedLines) {
      const trimmed = text.trim();

      // Skip single-line comments for code-pattern checks
      const isLineComment = trimmed.startsWith("//");

      // --- BLOCKERS (strictly on added/modified diff lines) ---

      if (isCode && isDomainOrUseCases && !isLineComment) {
        if (/^\s*import\s+(?:android\.|androidx\.|retrofit2\.)/.test(text)) {
          blockers.push({
            rule: "DOMAIN_PURITY",
            file,
            line,
            message: `Framework import added in pure :domain/:usecases module: '${trimmed}'`
          });
        }
      }

      if (isKotlin && isMainSource && isViewModel && !isLineComment) {
        if (/\binit\s*\{/.test(text)) {
          blockers.push({
            rule: "VM_INIT_BLOCK",
            file,
            line,
            message: "Passive ViewModel violation: `init {` block added in ViewModel."
          });
        }
        if (/^\s*import\s+[\w.]+\.R(?:\.|$)/.test(text) || /\bR\.string\./.test(text)) {
          blockers.push({
            rule: "VM_RESOURCE_IMPORT",
            file,
            line,
            message: "Zero Resource Coupling violation: Android `R` / `R.string` added in ViewModel."
          });
        }
        if (/\b_?\w*state\.value\s*=/.test(text)) {
          blockers.push({
            rule: "VM_STATE_VALUE_ASSIGN",
            file,
            line,
            message: "Atomic UI State violation: direct `.value =` assignment in ViewModel (use `.update { ... }`)."
          });
        }
      }

      if (isCode && isMainSource && !isLineComment) {
        if (/@Suppress(?:Lint)?\s*\(/.test(text)) {
          blockers.push({
            rule: "NEW_SUPPRESSION",
            file,
            line,
            message: `New suppression annotation added ('${trimmed}'); fix root cause or verify explicit justification in spec.md/pr-review.md.`
          });
        }
        if (/\bSystem\.(?:getenv|getProperty)\s*\(/.test(text)) {
          blockers.push({
            rule: "ANDROID_RUNTIME_ENV",
            file,
            line,
            message: "Android Runtime Guard: `System.getenv`/`System.getProperty` added in production source (use `BuildConfig.*`)."
          });
        }
        if (/\.fallbackToDestructiveMigration\s*\(/.test(text)) {
          blockers.push({
            rule: "DESTRUCTIVE_ROOM_MIGRATION",
            file,
            line,
            message: "Room Schema Governance violation: `.fallbackToDestructiveMigration(...)` added."
          });
        }
      }

      if (isKotlin && isMainSource && isDataSourceOrRoom && !isLineComment) {
        if (/\bwithContext\s*\(\s*Dispatchers\.IO\b/.test(text)) {
          blockers.push({
            rule: "REDUNDANT_IO_DISPATCHER",
            file,
            line,
            message: "Main-safe Room/Retrofit violation: redundant `withContext(Dispatchers.IO)` added."
          });
        }
      }

      if (isKotlin && isTestSource) {
        if (!isLineComment && /^\s*import\s+io\.mockk\./.test(text)) {
          blockers.push({
            rule: "FORBIDDEN_MOCKK",
            file,
            line,
            message: "Testing discipline violation: `io.mockk` import added (use Manual Fakes)."
          });
        }
        if (!isLineComment && !isPreviewTester && /\bRobolectricTestRunner\b/.test(text)) {
          blockers.push({
            rule: "FORBIDDEN_ROBOLECTRIC",
            file,
            line,
            message: "Testing discipline violation: `RobolectricTestRunner` added in unit test (reserved strictly for Roborazzi Design System previews)."
          });
        }
        if (!isLineComment) {
          const testMatches = text.match(/(?:^|\s)@Test(?:\b|\()/g);
          if (testMatches) {
            addedTestsInFile += testMatches.length;
            totalAddedTests += testMatches.length;
          }
        }
        if (/^\s*\/\*\*/.test(text)) {
          blockers.push({
            rule: "FORBIDDEN_KDOC_TEST",
            file,
            line,
            message: "KDoc anti-bloat violation: KDoc comment added inside `*Test.kt`."
          });
        }
      }

      if (isKotlin && isMainSource && /^\s*\/\*\*/.test(text) && isPreviewKdoc(fullLines, line)) {
        blockers.push({
          rule: "FORBIDDEN_KDOC_PREVIEW",
          file,
          line,
          message: "KDoc anti-bloat violation: KDoc comment added on a `@Preview` composable."
        });
      }

      // --- WARNINGS (informational cues for Validator judgment) ---

      if (isKotlin && isDataMain && !isLineComment) {
        if (/^\s*(?:public\s+)?(?:final\s+)?class\s+\w+Impl\b/.test(text)) {
          warnings.push({
            rule: "PUBLIC_IMPL_IN_DATA",
            file,
            line,
            message: "Implementation class `*Impl` in `:data` is public; verify whether it should be `internal`."
          });
        }
      }

      if (isKotlin && isMainSource && !isLineComment) {
        if (/^\s*(?:public\s+)?object\s+\w+/.test(text)) {
          warnings.push({
            rule: "PUBLIC_OBJECT",
            file,
            line,
            message: "New public `object` added; verify it is used across multiple files (otherwise make `private`/`internal`)."
          });
        }
        if (isModelFile && /=\s*(?:null|""|0(?:\.0)?)\b/.test(text) && !/@ColumnInfo\s*\(/.test(text)) {
          warnings.push({
            rule: "MODEL_DEFAULT_PARAM",
            file,
            line,
            message: "Default parameter value added in Model/Entity/DTO; verify Model Hygiene (default-free unless explicit rule)."
          });
        }
        if (isScreenFile && /\bremember\s*\{\s*mutableStateOf\b/.test(text)) {
          warnings.push({
            rule: "SCREEN_PLAIN_REMEMBER",
            file,
            line,
            message: "Plain `remember { mutableStateOf(...) }` added in Screen; verify whether state must survive Process Death (`rememberSaveable` / `SavedStateHandle`)."
          });
        }
        if (/\boverride\s+fun\s+onCleared\s*\(/.test(text)) {
          warnings.push({
            rule: "ON_CLEARED_OVERRIDE",
            file,
            line,
            message: "`onCleared()` added; verify zero critical state persistence occurs here (not called on LMK kill)."
          });
        }
        if (/\bvar\s+\w+\s*[:=].*MutableStateFlow\b/.test(text)) {
          warnings.push({
            rule: "MUTABLE_STATEFLOW_VAR",
            file,
            line,
            message: "Mutable `var` holding `MutableStateFlow` added; verify no mutable RAM state holder leaks across Process Death."
          });
        }
        if (fileHasSuspend && /\bcatch\s*\([^)]*:\s*(?:Exception|Throwable)\b/.test(text)) {
          warnings.push({
            rule: "BROAD_CATCH_IN_SUSPEND",
            file,
            line,
            message: "Broad `catch (Exception/Throwable)` added in file with `suspend fun`; verify `CancellationException` is immediately rethrown."
          });
        }
        if (
          (isViewModel || fileHasSingleton) &&
          !/^\s*import\s+/.test(text) &&
          !/@(?:param:)?ApplicationContext\b/.test(text) &&
          /\b(?:Activity|Context)\b/.test(text)
        ) {
          warnings.push({
            rule: "MEMORY_LEAK_CONTEXT_CUE",
            file,
            line,
            message: "`Context`/`Activity` reference added in ViewModel or `@Singleton`; audit for potential memory leak."
          });
        }
        if (/\bGlobalScope\b/.test(text)) {
          warnings.push({
            rule: "GLOBAL_SCOPE_USAGE",
            file,
            line,
            message: "`GlobalScope` added; breaks structured concurrency and risks memory leaks."
          });
        }
        if (/^\s*internal\s+interface\s+\w+/.test(text) && !hasPrecedingComment(fullLines, line, 5)) {
          warnings.push({
            rule: "INTERNAL_CONTRACT_KDOC_MISSING",
            file,
            line,
            message: "New/modified `internal interface` lacks concise KDoc explaining its contract."
          });
        }
        if (
          /\bconst\s+val\s+[A-Z0-9_]*(?:_MS|_TIMEOUT\w*|_DELAY\w*|_AGE_MS)\b/.test(text) &&
          !text.includes("//") &&
          !hasPrecedingComment(fullLines, line, 3)
        ) {
          warnings.push({
            rule: "UNEXPLAINED_TIMING_CONSTANT",
            file,
            line,
            message: "Timing/timeout constant added without a brief inline or preceding rationale comment."
          });
        }
        if (
          (isResponseDtoFile || fileHasSerializedName) &&
          !flaggedGsonNullRiskInFile &&
          hasNonNullableReferenceField(text)
        ) {
          flaggedGsonNullRiskInFile = true;
          warnings.push({
            rule: "DTO_NON_NULL_GSON_RISK",
            file,
            line,
            message: "Gson DTO declares non-nullable reference field(s); verify runtime null-safety when backend omits optional JSON keys."
          });
        }
        if (!flaggedMigrationSemanticInFile && /\bMigration\s*\(\s*\d+\s*,\s*\d+\s*\)/.test(text)) {
          flaggedMigrationSemanticInFile = true;
          roomMigrationChanged = true;
          warnings.push({
            rule: "ROOM_MIGRATION_SEMANTIC_CHECK",
            file,
            line,
            message: "Room `Migration` added/modified; verify not only SQL schema parity, but also semantic/unit compatibility of legacy pre-migration rows."
          });
        }
        if (isDesignSystemFile) {
          if (/\b(?:[1-9]|1[01])\.sp\b/.test(text)) {
            warnings.push({
              rule: "FONT_SIZE_BELOW_12SP",
              file,
              line,
              message: "Typography below `12.sp` detected in Design System."
            });
          }
          if (/\.fillMaxSize\s*\(/.test(text)) {
            warnings.push({
              rule: "DS_ROOT_FILL_MAX_SIZE",
              file,
              line,
              message: "`.fillMaxSize()` added in Design System component; verify reusable root modifier hygiene."
            });
          }
        }
      }

      if (isManifest && !isLineComment && /android:exported\s*=\s*"true"/.test(text)) {
        warnings.push({
          rule: "MANIFEST_EXPORTED_TRUE",
          file,
          line,
          message: '`android:exported="true"` added in AndroidManifest.xml; verify Intent security and permission guards.'
        });
      }
    }

    // Full-file @Test budget check ONLY when this test file gained >= 1 new @Test in the diff
    if (isKotlin && isTestSource && addedTestsInFile > 0 && typeof fullContent === "string") {
      const totalInFile = countNonCommentTestAnnotations(fullContent);
      if (totalInFile > maxTestsPerClass) {
        blockers.push({
          rule: "TEST_BUDGET_CLASS",
          file,
          line: 1,
          message: `Test class has ${totalInFile} @Test methods after adding ${addedTestsInFile} (strict cap: <= ${maxTestsPerClass} per class).`
        });
      }
    }

    // Pre-existing legacy info (outside modified hunks — never blocking)
    if (isKotlin && isMainSource && entry.status !== "A" && fullLines.length > 0) {
      for (let i = 0; i < fullLines.length; i += 1) {
        const lineNum = i + 1;
        if (isLineInRanges(lineNum, entry.hunkRanges)) continue;
        const lineText = fullLines[i];
        const trimmed = lineText.trim();
        if (trimmed.startsWith("//")) continue;

        if (isViewModel && /\b_?\w*state\.value\s*=/.test(lineText)) {
          preExistingInfo.push({
            rule: "PRE_EXISTING_VM_STATE_VALUE",
            file,
            line: lineNum,
            message: "Pre-existing `.value =` outside modified diff hunks (non-blocking; respect strict scope)."
          });
        } else if (isDataSourceOrRoom && /\bwithContext\s*\(\s*Dispatchers\.IO\b/.test(lineText)) {
          preExistingInfo.push({
            rule: "PRE_EXISTING_IO_DISPATCHER",
            file,
            line: lineNum,
            message: "Pre-existing `withContext(Dispatchers.IO)` outside modified diff hunks (non-blocking; respect strict scope)."
          });
        }
      }
    }
  }

  if (totalAddedTests > maxAddedTests) {
    blockers.push({
      rule: "TEST_BUDGET_FEATURE",
      file: "(feature diff)",
      line: 1,
      message: `Feature diff adds ${totalAddedTests} new @Test methods (strict cap: <= ${maxAddedTests} per feature slice).`
    });
  }

  // Lint XML inspection scoped strictly to new files or modified hunk ranges
  for (const issue of lintIssues) {
    const sev = String(issue.severity || "").toLowerCase();
    if (sev !== "error" && sev !== "warning" && sev !== "fatal") continue;
    const entry = entryMap.get(normalizePath(issue.file).toLowerCase());
    if (!entry) continue;

    if (entry.status === "A" || isLineInRanges(issue.line, entry.hunkRanges)) {
      blockers.push({
        rule: `LINT_${issue.id || "ISSUE"}`,
        file: entry.file,
        line: issue.line || 1,
        message: `Android Lint [${issue.severity}] (${issue.id}): ${issue.message}`
      });
    } else {
      preExistingInfo.push({
        rule: `PRE_EXISTING_LINT_${issue.id || "ISSUE"}`,
        file: entry.file,
        line: issue.line || 1,
        message: `Pre-existing Android Lint [${issue.severity}] (${issue.id}) outside modified hunks: ${issue.message}`
      });
    }
  }

  const pitestTargets = computePitestTargets(entries, readFile, repoDir);
  const manifest = {
    pitestRequired: pitestTargets.length > 0,
    pitestTargets,
    snapshotVisualAuditRequired: changedSnapshots.sort(),
    roomMigrationChanged
  };

  return {
    blockers,
    warnings,
    preExistingInfo,
    manifest,
    stats: {
      filesAudited: entries.length,
      addedLines: totalAddedLines,
      addedTestsTotal: totalAddedTests
    }
  };
}

function findLintXmlFiles(repoDir) {
  const results = [];
  const walk = (dir, depth = 0) => {
    if (depth > 4 || !fs.existsSync(dir)) return;
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.name === ".git" || item.name === ".gradle" || item.name === ".worktrees" || item.name === "node_modules") {
        continue;
      }
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full, depth + 1);
      } else if (item.isFile() && /^lint-results-.*\.xml$/i.test(item.name)) {
        results.push(full);
      }
    }
  };
  walk(repoDir, 0);
  return results;
}

function parseCliArgs(argv) {
  const args = {
    base: "",
    cwd: process.cwd(),
    lintXml: [],
    json: false,
    maxTestsPerClass: DEFAULT_MAX_TESTS_PER_CLASS,
    maxAddedTests: DEFAULT_MAX_ADDED_TESTS
  };

  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === "--base" && argv[i + 1]) {
      args.base = argv[++i];
    } else if (tok.startsWith("--base=")) {
      args.base = tok.slice("--base=".length);
    } else if (tok === "--cwd" && argv[i + 1]) {
      args.cwd = path.resolve(argv[++i]);
    } else if (tok.startsWith("--cwd=")) {
      args.cwd = path.resolve(tok.slice("--cwd=".length));
    } else if (tok === "--lint-xml" && argv[i + 1]) {
      args.lintXml.push(path.resolve(argv[++i]));
    } else if (tok.startsWith("--lint-xml=")) {
      args.lintXml.push(path.resolve(tok.slice("--lint-xml=".length)));
    } else if (tok === "--json") {
      args.json = true;
    } else if (tok.startsWith("--max-tests-per-class=")) {
      args.maxTestsPerClass = Number.parseInt(tok.slice("--max-tests-per-class=".length), 10) || DEFAULT_MAX_TESTS_PER_CLASS;
    } else if (tok.startsWith("--max-added-tests=")) {
      args.maxAddedTests = Number.parseInt(tok.slice("--max-added-tests=".length), 10) || DEFAULT_MAX_ADDED_TESTS;
    }
  }
  return args;
}

function formatTextReport(result, sha, baseRef) {
  const out = [];
  out.push(`STATIC_AUDIT_STATUS=${result.blockers.length === 0 ? "PASS" : "FAIL"}`);
  out.push(`HEAD_SHA=${sha}`);
  out.push(`BASE_REF=${baseRef}`);
  out.push(`FILES_AUDITED=${result.stats.filesAudited}`);
  out.push(`ADDED_LINES=${result.stats.addedLines}`);
  out.push(`ADDED_TESTS=${result.stats.addedTestsTotal}`);
  out.push(`BLOCKERS=${result.blockers.length}`);
  out.push(`WARNINGS=${result.warnings.length}`);
  out.push(`PRE_EXISTING_INFO=${result.preExistingInfo.length}`);
  if (result.manifest) {
    out.push(`PITEST_REQUIRED=${result.manifest.pitestRequired}`);
    if (result.manifest.pitestRequired) {
      const targetSummary = result.manifest.pitestTargets
        .map((t) => `${t.module}::${t.targets.join(",")}`)
        .join(" ; ");
      out.push(`PITEST_TARGETS=${targetSummary}`);
    }
    out.push(`SNAPSHOT_VISUAL_AUDIT_REQUIRED=${result.manifest.snapshotVisualAuditRequired.length}`);
    out.push(`ROOM_MIGRATION_CHANGED=${result.manifest.roomMigrationChanged}`);
  }

  if (result.manifest && result.manifest.snapshotVisualAuditRequired.length > 0) {
    out.push("\n[SNAPSHOT VISUAL AUDIT REQUIRED]");
    for (const png of result.manifest.snapshotVisualAuditRequired) {
      out.push(`- ${png}`);
    }
  }

  if (result.blockers.length > 0) {
    out.push("\n[BLOCKERS]");
    for (const b of result.blockers) {
      out.push(`- ${b.rule} | ${b.file}:${b.line} | ${b.message}`);
    }
  }
  if (result.warnings.length > 0) {
    out.push("\n[WARNINGS]");
    for (const w of result.warnings) {
      out.push(`- ${w.rule} | ${w.file}:${w.line} | ${w.message}`);
    }
  }
  if (result.preExistingInfo.length > 0) {
    out.push("\n[PRE-EXISTING INFO]");
    for (const info of result.preExistingInfo) {
      out.push(`- ${info.rule} | ${info.file}:${info.line} | ${info.message}`);
    }
  }
  return out.join("\n");
}

function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  const cwd = args.cwd;

  const git = (gitArgs) =>
    execFileSync("git", gitArgs, {
      cwd,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"]
    });

  let sha = "unknown";
  try {
    sha = git(["rev-parse", "--short", "HEAD"]).trim();
  } catch {
    sha = "uncommitted";
  }

  const baseRef = args.base || "HEAD~1";
  let diffText = "";
  try {
    // Compare baseRef against working tree (force canonical a/b prefixes and unquoted UTF-8 paths)
    diffText = git([
      "-c",
      "core.quotepath=false",
      "-c",
      "diff.noprefix=false",
      "diff",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--unified=0",
      "--no-color",
      baseRef
    ]);
  } catch (err) {
    process.stderr.write(`static-audit.mjs error: failed to compute git diff against '${baseRef}': ${err.message}\n`);
    process.exit(2);
  }

  const entries = parseUnifiedDiff(diffText);

  const lintFiles = args.lintXml.length > 0 ? args.lintXml : findLintXmlFiles(cwd);
  const lintIssues = [];
  for (const xmlPath of lintFiles) {
    if (!fs.existsSync(xmlPath)) continue;
    try {
      const xmlText = fs.readFileSync(xmlPath, "utf8");
      lintIssues.push(...parseLintXml(xmlText, cwd));
    } catch {
      // Ignore unreadable lint XML
    }
  }

  const result = auditDiff({
    entries,
    readFile: (relPath) => {
      const abs = path.resolve(cwd, relPath);
      if (!fs.existsSync(abs)) return null;
      try {
        return fs.readFileSync(abs, "utf8");
      } catch {
        return null;
      }
    },
    lintIssues,
    repoDir: cwd,
    maxTestsPerClass: args.maxTestsPerClass,
    maxAddedTests: args.maxAddedTests
  });

  if (args.json) {
    process.stdout.write(JSON.stringify({ sha, baseRef, ...result }, null, 2) + "\n");
  } else {
    process.stdout.write(formatTextReport(result, sha, baseRef) + "\n");
  }

  process.exit(result.blockers.length === 0 ? 0 : 1);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isMain) {
  runCli();
}
