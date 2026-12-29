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
 *   node .agents/skills/workflow-validator/scripts/static-audit.mjs --base develop --cwd .worktrees/impl-<id> --spec docs/features/<id>/spec.md --json
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { auditIndirectSecretLeaks } from "./secret-leak-audit.mjs";

const DEFAULT_MAX_TESTS_PER_CLASS = 3;
const DEFAULT_MAX_ADDED_TESTS = 6;
const CORE_PRELOAD_SKILLS = new Set([
  "compiler",
  "kotlin-style",
  "workflow-planner",
  "workflow-implementer",
  "workflow-validator"
]);

const DIFF_SKILL_RULES = [
  {
    skill: "room-schema-governance",
    pathRe: /(?:^|\/)schemas\/[^/]+\.json$/i,
    codeRe: /@(?:Entity|Dao|Database|TypeConverter)\b|\bRoomDatabase\b|\bMigration\s*\(\s*\d+\s*,\s*\d+\s*\)/
  },
  {
    skill: "hilt",
    codeRe: /@(?:HiltViewModel|AndroidEntryPoint|InstallIn|Provides|Binds|HiltAndroidApp)\b|\bSingletonComponent\b/
  },
  {
    skill: "viewmodel-architecture-governance",
    codeRe: /:\s*(?:Android)?ViewModel\s*\(|\bAndroidViewModel\b|\bviewModelScope\b/
  },
  {
    skill: "repository-pattern-governance",
    pathRe: /(?:repository|datasource)[^/]*\.kt$/i,
    codeRe: /\binterface\s+\w*Repository\b/
  },
  {
    skill: "dependency-manager",
    pathRe: /(?:^|\/)gradle\/libs\.versions\.toml$/i
  },
  {
    skill: "compose-side-effects",
    codeRe: /\b(?:LaunchedEffect|DisposableEffect|SideEffect|rememberCoroutineScope|rememberUpdatedState|snapshotFlow)\b/
  },
  {
    skill: "compose-state-authoring",
    codeRe: /\bmutableState(?:Of|ListOf|MapOf)\s*(?:<[^>\r\n]+>)?\s*\(|\bderivedStateOf\s*\(|@ReadOnlyComposable\b/
  },
  {
    skill: "compose-state-hoisting",
    requireComposable: true,
    codeRe: /\b(?:remember|rememberSaveable|collectAsStateWithLifecycle|hiltViewModel)\s*[\({<]/
  },
  {
    skill: "compose-modifier-and-layout-style",
    requireComposable: true,
    codeRe: /\bmodifier\s*:\s*Modifier\b|\bModifier\.|\b(?:Box|Column|Row)\s*[({]/
  },
  {
    skill: "compose-navigation-architecture",
    codeRe: /\b(?:NavHost|rememberNavController)\s*\(|\b(?:NavController|NavHostController)\b|\b(?:composable|navigation)\s*</
  },
  {
    skill: "edge-to-edge",
    codeRe: /\b(?:enableEdgeToEdge|WindowInsets|WindowInsetsRulers|statusBarsPadding|navigationBarsPadding|imePadding|safeDrawingPadding|systemBarsPadding)\b|\bfitInside\s*\(/
  },
  {
    skill: "adaptive",
    codeRe: /\b(?:WindowSizeClass|currentWindowAdaptiveInfo|NavigationSuiteScaffold|ListDetailPaneScaffold|SupportingPaneScaffold|ListDetailSceneStrategy|SupportingPaneSceneStrategy|GridCells\.Adaptive|StaggeredGridCells\.Adaptive|MediaQuery)\b/
  },
  {
    skill: "kotlin-coroutines-structured-concurrency",
    codeRe: /\b(?:CoroutineScope|withContext)\s*\(|\b(?:SupervisorJob|runBlocking|GlobalScope)\b|\bDispatchers\./
  },
  {
    skill: "kotlin-flow-state-event-modeling",
    codeRe: /\b(?:StateFlow|MutableStateFlow|SharedFlow|MutableSharedFlow|SharingStarted|receiveAsFlow)\b|\b(?:Channel|stateIn)\s*[\(<]/
  },
  {
    skill: "android-intent-security",
    pathRe: /(?:^|\/)AndroidManifest\.xml$/i,
    codeRe: /\b(?:getIntent|startActivity)\s*\(|\b(?:getParcelableExtra|PendingIntent)\b|\bIntent\s*\(|android:exported\b/
  },
  {
    skill: "testing-setup",
    pathRe: /(?:^|\/)src\/(?:test|androidtest)\/|test\.kt$/i
  },
  {
    skill: "design-system-governance",
    pathRe: /(?:^|\/)(?:Theme|Color|Type)\.kt$/i,
    codeRe: /\bMaterialTheme\.|\bsemantics\s*\{|\bcontentDescription\b/
  },
  {
    skill: "module-architecture-governance",
    pathRe: /(?:^|\/)(?:settings|build)\.gradle\.kts$/i,
    codeRe: /\binclude\s*\(|\bproject\s*\(\s*["']:/,
    requireBoth: true
  }
];

export function parseRequiredSkillsFromSpec(specContent) {
  if (!specContent || typeof specContent !== "string") {
    return [];
  }
  const lines = specContent.split(/\r?\n/);
  let inSection = false;
  const found = new Set();

  for (const rawLine of lines) {
    if (!inSection) {
      if (/^##\s+(?:\d+\.\s*)?Required\s+Skills\b/i.test(rawLine.trim())) {
        inSection = true;
      }
      continue;
    }
    if (/^##\s+/.test(rawLine.trim())) {
      break;
    }

    const bulletMatch = rawLine.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
    if (!bulletMatch) continue;
    let body = bulletMatch[1].trim();
    if (!body) continue;

    let candidate = "";
    const linkMatch = body.match(/^(?:\*\*|__)?\[([a-z][a-z0-9-]*)\]\([^)]*\)/i);
    const leadPathMatch = body.match(
      /^(?:\*\*|__)?`?(?:\.agents\/)?skills\/([a-z][a-z0-9-]*)(?:\/SKILL\.md)?`?(?:\*\*|__)?(?:\s|$|[:(—–,\-])/i
    );
    const backtickMatch = body.match(/^(?:\*\*|__)?`([^`]+)`/);

    if (linkMatch) {
      candidate = linkMatch[1].trim();
    } else if (leadPathMatch) {
      candidate = leadPathMatch[1].trim();
    } else if (backtickMatch) {
      const bt = backtickMatch[1].trim();
      const btPath = bt.match(/(?:\.agents\/)?skills\/([a-z][a-z0-9-]*)(?:\/SKILL\.md)?/i);
      candidate = btPath ? btPath[1] : bt;
    } else {
      const strippedLead = body.replace(/^(?:\*\*|__)/, "");
      const leadMatch = strippedLead.match(/^([a-z][a-z0-9-]*)(?:\*\*|__)?(?:\s|$|[:(—–,])/i);
      if (leadMatch) {
        candidate = leadMatch[1];
      }
    }

    const normalized = candidate.toLowerCase().trim();
    if (
      !normalized ||
      normalized === "none" ||
      normalized === "n/a" ||
      normalized === "na" ||
      !/^[a-z][a-z0-9-]+$/.test(normalized)
    ) {
      continue;
    }
    found.add(normalized);
  }

  return Array.from(found).sort();
}

function stripCommentsForSkillDetection(file, addedLines) {
  const isXml = /\.xml$/i.test(file);
  const rawJoined = addedLines.map((item) => String(item?.text ?? "")).join("\n");
  if (!rawJoined) return "";

  if (isXml) {
    return rawJoined.replace(/<!--[\s\S]*?-->/g, "");
  }

  return rawJoined
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (
        trimmed.startsWith("//") ||
        trimmed.startsWith("/**") ||
        trimmed.startsWith("/*") ||
        trimmed === "*" ||
        trimmed === "*/" ||
        /^\*\s/.test(trimmed) ||
        /^\*\//.test(trimmed)
      ) {
        return "";
      }
      return line.replace(/(?<!:)\/\/.*$/, "");
    })
    .filter(Boolean)
    .join("\n");
}

export function detectTriggeredSkillsFromDiff(entries, readFile = () => null) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }
  const triggered = new Set();

  for (const entry of entries) {
    if (!entry || !entry.file || entry.status === "D") continue;
    const file = normalizePath(entry.file);
    const isCodeFile = /\.(?:kt|java|xml|kts)$/i.test(file);
    const addedLines = Array.isArray(entry.addedLines) ? entry.addedLines : [];
    const joinedCode = isCodeFile ? stripCommentsForSkillDetection(file, addedLines) : "";

    let hasComposable = null;
    const fileHasComposable = () => {
      if (hasComposable !== null) return hasComposable;
      if (/@Composable\b/.test(joinedCode)) {
        hasComposable = true;
        return true;
      }
      const full = readFile(file);
      hasComposable = typeof full === "string" && /@Composable\b/.test(full);
      return hasComposable;
    };

    for (const rule of DIFF_SKILL_RULES) {
      if (triggered.has(rule.skill)) continue;

      const pathHit = rule.pathRe ? rule.pathRe.test(file) : false;
      if (rule.requireBoth) {
        if (pathHit && rule.codeRe && joinedCode && rule.codeRe.test(joinedCode)) {
          triggered.add(rule.skill);
        }
        continue;
      }

      if (pathHit) {
        triggered.add(rule.skill);
        continue;
      }

      if (rule.codeRe && joinedCode && rule.codeRe.test(joinedCode)) {
        if (rule.requireComposable && !fileHasComposable()) {
          continue;
        }
        triggered.add(rule.skill);
      }
    }
  }

  return Array.from(triggered).sort();
}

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

export function auditDiff({
  entries,
  readFile = () => null,
  lintIssues = [],
  repoDir = "",
  requiredSkills = null,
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
      auditIndirectSecretLeaks({
        file,
        isGradleBuildScript,
        isGroovyGradle,
        isAnyTestSource,
        fullLines,
        addedLines: entry.addedLines,
        blockers,
        warnings
      });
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
  const triggeredSkills = detectTriggeredSkillsFromDiff(entries, readFile);
  if (roomMigrationChanged && !triggeredSkills.includes("room-schema-governance")) {
    triggeredSkills.push("room-schema-governance");
    triggeredSkills.sort();
  }
  const declaredSet = Array.isArray(requiredSkills)
    ? new Set(requiredSkills.map((s) => String(s).toLowerCase().trim()))
    : null;
  const undeclaredSkills = declaredSet
    ? triggeredSkills.filter((skill) => !declaredSet.has(skill) && !CORE_PRELOAD_SKILLS.has(skill))
    : [];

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
    triggeredSkills,
    undeclaredSkills,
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
    spec: "",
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
    } else if (tok === "--spec" && argv[i + 1]) {
      args.spec = argv[++i];
    } else if (tok.startsWith("--spec=")) {
      args.spec = tok.slice("--spec=".length);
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
  if (Array.isArray(result.triggeredSkills) && result.triggeredSkills.length > 0) {
    out.push(`TRIGGERED_DIFF_SKILLS=${result.triggeredSkills.join(",")}`);
  }
  if (Array.isArray(result.undeclaredSkills) && result.undeclaredSkills.length > 0) {
    out.push(`UNDECLARED_DIFF_SKILLS=${result.undeclaredSkills.join(",")}`);
  }

  if (result.manifest && result.manifest.snapshotVisualAuditRequired.length > 0) {
    out.push("\n[SNAPSHOT VISUAL AUDIT REQUIRED]");
    for (const png of result.manifest.snapshotVisualAuditRequired) {
      out.push(`- ${png}`);
    }
  }
  if (Array.isArray(result.undeclaredSkills) && result.undeclaredSkills.length > 0) {
    out.push("\n[UNDECLARED DIFF SKILLS (WARN — NON-BLOCKING)]");
    for (const skill of result.undeclaredSkills) {
      out.push(`- ${skill} (load .agents/skills/${skill}/SKILL.md and audit affected files)`);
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

  let requiredSkills = null;
  if (args.spec) {
    let specPath = path.isAbsolute(args.spec) ? args.spec : path.resolve(cwd, args.spec);
    if (!path.isAbsolute(args.spec) && !fs.existsSync(specPath)) {
      const fallbackPath = path.resolve(process.cwd(), args.spec);
      if (fs.existsSync(fallbackPath)) {
        specPath = fallbackPath;
      }
    }
    if (fs.existsSync(specPath)) {
      try {
        requiredSkills = parseRequiredSkillsFromSpec(fs.readFileSync(specPath, "utf8"));
      } catch {
        requiredSkills = null;
      }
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
    requiredSkills,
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
