import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const ORCHESTRATOR_SKILL = path.join(REPO_ROOT, ".agents/skills/workflow-orchestrator/SKILL.md");
const PR_REVIEW_LOOP = path.join(REPO_ROOT, ".agents/skills/workflow-orchestrator/references/pr-review-loop.md");
const WORKTREE_LIFECYCLE = path.join(
  REPO_ROOT,
  ".agents/skills/workflow-orchestrator/references/worktree-lifecycle.md"
);
const OPERATIONAL_MODES = path.join(
  REPO_ROOT,
  ".agents/skills/workflow-orchestrator/references/operational-modes.md"
);
const EVALS = path.join(REPO_ROOT, ".agents/skills/workflow-orchestrator/references/evals.md");
const IMPLEMENTER_SKILL = path.join(REPO_ROOT, ".agents/skills/workflow-implementer/SKILL.md");

describe("PR Review Mandatory Pre-Implementation Triage Gate Contract", () => {
  test("workflow-orchestrator SKILL.md enforces Triage Gate, 3 verdicts, and Zero-Work Short-Circuit", () => {
    const text = fs.readFileSync(ORCHESTRATOR_SKILL, "utf8");

    assert.match(text, /Triage Gate \(ACCEPT\/TRADE-OFF\/REJECT\)/);
    assert.match(text, /Pre-Implementation PR Review Triage Gate \(MANDATORY\)/);
    assert.match(text, /coderabbitai\[bot\]/);
    assert.match(text, /`ACCEPT`/);
    assert.match(text, /`TRADE-OFF \/ DISCUSS`/);
    assert.match(text, /`REJECT`/);
    assert.match(text, /Zero-Work Short-Circuit/);
    assert.match(text, /### Approved Action Items \(ACCEPT\)/);
    assert.match(text, /### Rejected \/ Deferred Items \(DO NOT IMPLEMENT\)/);
  });

  test("pr-review-loop.md defines 4-point evaluation criteria, bot vs human posture, and isolated brief sections", () => {
    const text = fs.readFileSync(PR_REVIEW_LOOP, "utf8");

    assert.match(text, /### Mandatory Pre-Implementation Triage Gate \(Anti-Blind-Acceptance\)/);
    assert.match(text, /\*\*Real Value\*\*/);
    assert.match(text, /\*\*Trade-Off Analysis\*\*/);
    assert.match(text, /\*\*Spec & Guardrail Alignment\*\*/);
    assert.match(text, /\*\*Proportionality \(KISS \/ YAGNI\)\*\*/);
    assert.match(text, /Bot vs\. Human Reviewer Posture/);
    assert.match(text, /Zero-Work Short-Circuit/);
    assert.match(text, /### Approved Action Items \(ACCEPT\)/);
    assert.match(text, /### Rejected \/ Deferred Items \(DO NOT IMPLEMENT\)/);
  });

  test("worktree-lifecycle.md, operational-modes.md, evals.md, and workflow-implementer stay synchronized", () => {
    const lifecycle = fs.readFileSync(WORKTREE_LIFECYCLE, "utf8");
    const modes = fs.readFileSync(OPERATIONAL_MODES, "utf8");
    const evals = fs.readFileSync(EVALS, "utf8");
    const implementer = fs.readFileSync(IMPLEMENTER_SKILL, "utf8");

    assert.match(lifecycle, /Mandatory Pre-Implementation Triage Gate/);
    assert.match(lifecycle, /Zero-Work Short-Circuit/);
    assert.match(lifecycle, /Approved Action Items \(ACCEPT\)/);

    assert.match(modes, /Mandatory Triage Gate/);
    assert.match(modes, /Zero-Work Short-Circuit/);

    assert.match(evals, /## Eval 7 — `review-fix` triage rejects low-value bot comments without spawning a worktree/);

    assert.match(implementer, /### Approved Action Items \(ACCEPT\)/);
    assert.match(implementer, /### Rejected \/ Deferred Items \(DO NOT IMPLEMENT\)/);
  });
});
