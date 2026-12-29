import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const SKILLS_DIR = path.join(REPO_ROOT, ".agents/skills");
const PACKAGE_JSON_PATH = path.join(REPO_ROOT, "package.json");
const SUBAGENT_SKILLS_PATH = path.join(
  SKILLS_DIR,
  "workflow-initializer/references/SUBAGENT_SKILLS.json"
);
const AGENTS_TEMPLATE_PATH = path.join(
  SKILLS_DIR,
  "workflow-initializer/references/AGENTS_TEMPLATE.md"
);

const ORCHESTRATION_TIER = new Set([
  "workflow-orchestrator",
  "workflow-validator",
  "workflow-initializer"
]);

const ORCHESTRATION_MAX_BYTES = 24 * 1024;
const SKILL_MAX_BYTES = 12 * 1024;
const DESCRIPTION_MIN_CHARS = 60;
const DESCRIPTION_MAX_CHARS = 600;
const PRELOAD_MAX_SKILLS = 4;
const PRELOAD_MAX_BYTES = 32 * 1024;
const AGENTS_TEMPLATE_MAX_LINES = 120;
const AGENTS_TEMPLATE_MAX_BYTES = 6 * 1024;

function countLines(text) {
  return text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
}

function getActiveSkillDirs() {
  return fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function parseFrontmatter(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return null;
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    return null;
  }
  const yamlBlock = normalized.slice(4, endIdx);
  const lines = yamlBlock.split("\n");
  const fields = {};
  const errors = [];

  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let rawVal = m[2].trim();

    if (rawVal === "|" || rawVal === ">" || rawVal === "|-" || rawVal === ">-") {
      const folded = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^[ \t]+/.test(lines[j])) {
          folded.push(lines[j].trim());
          i = j;
        } else if (!lines[j].trim()) {
          folded.push("");
          i = j;
        } else {
          break;
        }
      }
      rawVal = folded.join(rawVal.startsWith(">") ? " " : "\n").replace(/\s+/g, " ").trim();
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2)
    ) {
      rawVal = rawVal.slice(1, -1).trim();
    } else if (rawVal.startsWith('"') || rawVal.startsWith("'")) {
      errors.push(`unclosed quoted YAML value for '${key}'`);
    } else if (key === "description" && /:\s/.test(rawVal)) {
      errors.push("unquoted ': ' in single-line YAML description");
    }
    fields[key] = rawVal;
  }

  return { fields, errors };
}

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function extractRelativeRefs(markdownText, sourceFile) {
  const targets = new Set();
  const baseDir = path.dirname(sourceFile);

  // Markdown links: [label](target "optional title") or [label](<target with spaces>)
  for (const m of markdownText.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    let rawTarget = m[1].trim();
    if (!rawTarget) continue;
    if (rawTarget.startsWith("<")) {
      const closeAngle = rawTarget.indexOf(">");
      if (closeAngle !== -1) {
        rawTarget = rawTarget.slice(1, closeAngle).trim();
      }
    } else {
      rawTarget = rawTarget.replace(/\s+(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/, "").trim();
    }
    const target = rawTarget.split("#")[0].split("?")[0];
    if (!target || /^(?:https?:|mailto:|#)/i.test(target)) continue;
    targets.add(path.resolve(baseDir, target));
  }

  // Inline backtick paths or bare references inside references/...
  for (const m of markdownText.matchAll(/`([^`\r\n]*references\/[^`\r\n]+)`/g)) {
    let raw = m[1].trim().split("#")[0].split("?")[0];
    if (!raw || raw.includes("<") || raw.includes("*")) continue;
    const relFromSource = path.resolve(baseDir, raw);
    targets.add(relFromSource);
    const idx = raw.indexOf("references/");
    if (idx !== -1) {
      targets.add(path.resolve(baseDir, raw.slice(idx)));
    }
  }

  // Also match plain relative filenames mentioned inside backticks when inside references/
  for (const m of markdownText.matchAll(/`([A-Za-z0-9_.-]+\.(?:md|js|mjs|ps1|json|yaml|yml|template|txt))`/g)) {
    targets.add(path.resolve(baseDir, m[1]));
  }

  return targets;
}

describe("Skills Hygiene, Progressive Disclosure & Preload Ceiling (S4b)", () => {
  test("Active skills under .agents/skills/ match package.json agent-skills.skills bidirectionally", () => {
    const activeDirs = getActiveSkillDirs();
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
    const pkgSkills = pkg["agent-skills"].skills;

    assert.equal(activeDirs.length, 33, `Expected 33 active skills, found ${activeDirs.length}`);

    for (const dir of activeDirs) {
      const skillMd = path.join(SKILLS_DIR, dir, "SKILL.md");
      assert.ok(fs.existsSync(skillMd), `Missing SKILL.md for active skill '${dir}'`);
      assert.ok(dir in pkgSkills, `Active skill '${dir}' missing from package.json agent-skills.skills`);
      assert.equal(
        pkgSkills[dir].replace(/\\/g, "/"),
        `.agents/skills/${dir}/SKILL.md`,
        `package.json path mismatch for '${dir}'`
      );
    }

    for (const [name, relPath] of Object.entries(pkgSkills)) {
      if (name === "skills-index") {
        assert.equal(relPath.replace(/\\/g, "/"), ".agents/skills/README.md");
        continue;
      }
      assert.ok(activeDirs.includes(name), `package.json registers unknown/inactive skill '${name}'`);
    }
  });

  test("All active SKILL.md files obey KB progressive disclosure budgets", () => {
    const violations = [];
    for (const dir of getActiveSkillDirs()) {
      const skillMd = path.join(SKILLS_DIR, dir, "SKILL.md");
      const text = fs.readFileSync(skillMd, "utf8");
      const bytes = Buffer.byteLength(text, "utf8");
      const isOrchestration = ORCHESTRATION_TIER.has(dir);
      const maxBytes = isOrchestration ? ORCHESTRATION_MAX_BYTES : SKILL_MAX_BYTES;

      if (bytes > maxBytes) {
        violations.push(`${dir}: ${bytes} B (cap: ${maxBytes} B)`);
      }
    }
    assert.deepEqual(violations, [], `SKILL.md budget violations:\n${violations.join("\n")}`);
  });

  test("All active SKILL.md files have valid YAML frontmatter (matching name and 60-600 char description)", () => {
    const violations = [];
    for (const dir of getActiveSkillDirs()) {
      const skillMd = path.join(SKILLS_DIR, dir, "SKILL.md");
      const text = fs.readFileSync(skillMd, "utf8");
      const parsed = parseFrontmatter(text);
      if (!parsed) {
        violations.push(`${dir}: missing or malformed YAML frontmatter`);
        continue;
      }
      for (const err of parsed.errors) {
        violations.push(`${dir}: ${err}`);
      }
      const fm = parsed.fields;
      if (fm.name !== dir) {
        violations.push(`${dir}: frontmatter name '${fm.name}' does not match directory '${dir}'`);
      }
      const desc = fm.description || "";
      if (desc.length < DESCRIPTION_MIN_CHARS || desc.length > DESCRIPTION_MAX_CHARS) {
        violations.push(
          `${dir}: description length ${desc.length} outside [${DESCRIPTION_MIN_CHARS}, ${DESCRIPTION_MAX_CHARS}]`
        );
      }
    }
    assert.deepEqual(violations, [], `Frontmatter hygiene violations:\n${violations.join("\n")}`);
  });

  test("SUBAGENT_SKILLS.json respects minimal preload ceiling (<= 4 skills and <= 32 KB per role)", () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
    const pkgSkills = pkg["agent-skills"].skills;
    const subagentSkills = JSON.parse(fs.readFileSync(SUBAGENT_SKILLS_PATH, "utf8"));

    for (const [role, skills] of Object.entries(subagentSkills)) {
      assert.ok(
        skills.length <= PRELOAD_MAX_SKILLS,
        `Role '${role}' preloads ${skills.length} skills (max ${PRELOAD_MAX_SKILLS})`
      );
      let totalBytes = 0;
      for (const skill of skills) {
        const skillMd = path.join(SKILLS_DIR, skill, "SKILL.md");
        assert.ok(fs.existsSync(skillMd), `Role '${role}' references missing skill '${skill}'`);
        assert.ok(skill in pkgSkills, `Role '${role}' references skill '${skill}' missing from package.json`);
        totalBytes += fs.statSync(skillMd).size;
      }
      assert.ok(
        totalBytes <= PRELOAD_MAX_BYTES,
        `Role '${role}' preload size ${totalBytes} B exceeds ${PRELOAD_MAX_BYTES} B`
      );
    }
  });

  test("Every file under .agents/skills/*/references/ is reachable from SKILL.md or another reference", () => {
    const orphans = [];

    for (const dir of getActiveSkillDirs()) {
      const skillRoot = path.join(SKILLS_DIR, dir);
      const refsDir = path.join(skillRoot, "references");
      if (!fs.existsSync(refsDir)) continue;

      const allRefFiles = walkFiles(refsDir).map((p) => path.resolve(p));
      if (allRefFiles.length === 0) continue;

      const entryMd = path.join(skillRoot, "SKILL.md");
      const visited = new Set([path.resolve(entryMd)]);
      const reachable = new Set();
      const queue = [path.resolve(entryMd)];

      while (queue.length > 0) {
        const current = queue.shift();
        if (!current.endsWith(".md") || !fs.existsSync(current)) continue;
        const content = fs.readFileSync(current, "utf8");
        const refs = extractRelativeRefs(content, current);

        for (const target of refs) {
          const normTarget = path.resolve(target);
          if (!normTarget.startsWith(refsDir + path.sep)) continue;
          if (!fs.existsSync(normTarget) || !fs.statSync(normTarget).isFile()) continue;
          reachable.add(normTarget);
          if (normTarget.endsWith(".md") && !visited.has(normTarget)) {
            visited.add(normTarget);
            queue.push(normTarget);
          }
        }
      }

      for (const refFile of allRefFiles) {
        if (!reachable.has(refFile)) {
          orphans.push(path.relative(REPO_ROOT, refFile).replace(/\\/g, "/"));
        }
      }
    }

    assert.deepEqual(orphans, [], `Orphan reference files found:\n${orphans.join("\n")}`);
  });

  test("AGENTS_TEMPLATE.md stays strictly below 120 lines and 6 KB", () => {
    const text = fs.readFileSync(AGENTS_TEMPLATE_PATH, "utf8");
    const lines = countLines(text);
    const bytes = Buffer.byteLength(text, "utf8");

    assert.ok(lines < AGENTS_TEMPLATE_MAX_LINES, `AGENTS_TEMPLATE.md has ${lines} lines (must be < ${AGENTS_TEMPLATE_MAX_LINES})`);
    assert.ok(bytes < AGENTS_TEMPLATE_MAX_BYTES, `AGENTS_TEMPLATE.md has ${bytes} B (must be < ${AGENTS_TEMPLATE_MAX_BYTES})`);
  });

  test("parseFrontmatter rejects unclosed quotes and extractRelativeRefs strips optional link titles", () => {
    const unclosedDouble = parseFrontmatter('---\nname: demo\ndescription: "Adaptive layout helper\n---\n');
    assert.ok(
      unclosedDouble.errors.some((e) => e.includes("unclosed quoted YAML value")),
      `Expected unclosed double-quote error, got: ${JSON.stringify(unclosedDouble.errors)}`
    );

    const unclosedSingle = parseFrontmatter("---\nname: demo\ndescription: 'Adaptive layout helper\n---\n");
    assert.ok(
      unclosedSingle.errors.some((e) => e.includes("unclosed quoted YAML value")),
      `Expected unclosed single-quote error, got: ${JSON.stringify(unclosedSingle.errors)}`
    );

    const source = path.join(SKILLS_DIR, "adaptive/SKILL.md");
    const refs = extractRelativeRefs(
      [
        '[Examples](references/adaptive-code-examples.md "Kotlin examples")',
        "[Single](references/single.md 'Single title')",
        "[Angle](<references/angle path.md>)"
      ].join("\n"),
      source
    );
    assert.ok(refs.has(path.resolve(path.dirname(source), "references/adaptive-code-examples.md")));
    assert.ok(refs.has(path.resolve(path.dirname(source), "references/single.md")));
    assert.ok(refs.has(path.resolve(path.dirname(source), "references/angle path.md")));
  });
});
