import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const WORKFLOW_PATH = path.join(REPO_ROOT, ".github/workflows/auto-tag.yml");

describe("Foundation Deterministic Auto-Tag Workflow", () => {
  test("auto-tag.yml exists and enforces least-privilege permissions and non-cancelling concurrency", () => {
    assert.ok(fs.existsSync(WORKFLOW_PATH), ".github/workflows/auto-tag.yml must exist");
    const yml = fs.readFileSync(WORKFLOW_PATH, "utf8");

    assert.match(yml, /^permissions:\s*\{\}\s*$/m, "Top-level permissions must be empty ({})");
    assert.match(yml, /contents:\s*write/, "Job must request contents: write to push tags");
    assert.match(yml, /pull-requests:\s*read/, "Job must request pull-requests: read to resolve PR numbers");
    assert.match(yml, /cancel-in-progress:\s*false/, "Auto-tag concurrency must never cancel in-progress runs");
    assert.match(yml, /branches:\r?\n\s+-\s+main\r?\n\s+-\s+develop/, "Workflow must trigger on main and develop pushes");
    assert.match(yml, /workflow_dispatch:/, "Workflow must support manual workflow_dispatch");
  });

  test("auto-tag.yml avoids direct GitHub context interpolation inside shell run blocks", () => {
    const yml = fs.readFileSync(WORKFLOW_PATH, "utf8");
    const runIndex = yml.indexOf("run: |");
    assert.ok(runIndex !== -1, "Workflow must contain a bash run block");
    const runBlock = yml.slice(runIndex);

    assert.ok(
      !runBlock.includes("${{"),
      "Shell run block must bind GitHub expressions via env: instead of inline ${{ ... }} interpolation"
    );
  });

  test("auto-tag.yml implements distinct deterministic tags for main and develop with idempotency", () => {
    const yml = fs.readFileSync(WORKFLOW_PATH, "utf8");

    assert.match(yml, /TAG_NAME="v\$\{VERSION\}"/, "main must create canonical v<version> tags");
    assert.match(
      yml,
      /TAG_NAME="dev\/v\$\{VERSION\}-pr\$\{PR_NUM\}"/,
      "develop PR merges must create dev/v<version>-pr<num> checkpoint tags"
    );
    assert.match(
      yml,
      /TAG_NAME="dev\/v\$\{VERSION\}-\$\{SHORT_SHA\}"/,
      "develop direct pushes must fall back to dev/v<version>-<short-sha> checkpoint tags"
    );
    assert.match(yml, /git ls-remote --tags origin "refs\/tags\/\$\{TAG_NAME\}"/, "Tag check must be idempotent against origin");
    assert.match(yml, /git tag -a "\$\{TAG_NAME\}"/, "Workflow must create annotated tags");
    assert.match(yml, /git push origin "refs\/tags\/\$\{TAG_NAME\}"/, "Workflow must push only the exact tag ref");
  });

  test("auto-tag.yml passes basic YAML indentation and trailing whitespace hygiene", () => {
    const yml = fs.readFileSync(WORKFLOW_PATH, "utf8");
    const lines = yml.split(/\r?\n/);

    lines.forEach((line, idx) => {
      assert.ok(!/\t/.test(line), `Tab character found at line ${idx + 1}`);
      assert.ok(!/[ ]+$/.test(line), `Trailing whitespace found at line ${idx + 1}`);
    });
  });
});
