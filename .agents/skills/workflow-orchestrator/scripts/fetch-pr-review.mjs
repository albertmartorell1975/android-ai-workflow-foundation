#!/usr/bin/env node
/**
 * Deterministic GitHub PR Review Feedback Fetcher for workflow-orchestrator (Shared Step 0 & Stage 7).
 * Zero external dependencies, zero shell interpolation, strictly read-only on the repository.
 *
 * Defends against indirect prompt injection in Pull Request feedback by:
 *  1. Filtering out resolved review threads and comments older than or equal to the base commit timestamp.
 *  2. Enforcing an author-association allowlist (OWNER, MEMBER, COLLABORATOR) and excluding Bot accounts
 *     unless explicitly opted in by the developer via `--allow-authors=<login>`.
 *  3. Never printing untrusted comment bodies or diff hunks to stdout (emitting metadata-only SKIPPED_UNTRUSTED lines).
 *  4. Wrapping trusted comment bodies in `<untrusted_pr_comment ...>...</untrusted_pr_comment>` delimiters
 *     with closing-tag escaping and per-comment length capping.
 *
 * Usage:
 *   node fetch-pr-review.mjs --pr <num> [--owner <owner>] [--repo <repo>]
 *                            [--base-sha <sha>] [--head-date <iso>]
 *                            [--allow-authors <csv>] [--max-chars <n>]
 *   node fetch-pr-review.mjs --from-fixture <path> [--head-date <iso>]
 *                            [--allow-authors <csv>] [--max-chars <n>]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const DEFAULT_MAX_BODY_CHARS = 4000;
const BOT_COMMAND_LINE_RE =
  /^@coderabbitai\s+(?:(?:full\s+)?review|summary|pause|resume|resolve|help|configuration|plan)(?:\s+--[a-z0-9-]+(?:=\S+)?)*$/i;
const REVIEW_THREADS_QUERY =
  "query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){reviewThreads(first:100){nodes{isResolved comments(first:50){nodes{databaseId}}}}}}}";

/**
 * Returns true when a PR conversation comment consists exclusively of standalone bot-trigger
 * command lines (e.g. `@coderabbitai review`), which must not be treated as human review feedback.
 *
 * @param {string} text Raw issue comment body text.
 * @returns {boolean} True if every non-empty line is a recognized standalone bot command.
 */
export function isBotCommandComment(text) {
  const lines = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((line) => BOT_COMMAND_LINE_RE.test(line));
}

/**
 * Sanitizes and truncates a PR comment body so it cannot break out of `<untrusted_pr_comment>` delimiters.
 *
 * @param {string} text Raw comment body text.
 * @param {number} [maxBodyChars=4000] Maximum character length before truncation.
 * @returns {string} Sanitized and bounded comment text.
 */
export function sanitizeCommentBody(text, maxBodyChars = DEFAULT_MAX_BODY_CHARS) {
  const limit = Number.isInteger(maxBodyChars) && maxBodyChars > 0 ? maxBodyChars : DEFAULT_MAX_BODY_CHARS;
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  const escaped = normalized.replace(/<\/untrusted_pr_comment\b[^>]*>/gi, "&lt;/untrusted_pr_comment&gt;");

  if (escaped.length <= limit) {
    return escaped;
  }
  return `${escaped.slice(0, limit)}\n...[TRUNCATED]`;
}

function sanitizeAttr(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/"/g, "&quot;")
    .trim();
}

function sanitizeMetaToken(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}

function extractResolvedCommentIds(reviewThreads) {
  const resolvedIds = new Set();
  if (!reviewThreads) {
    return resolvedIds;
  }

  let nodes = [];
  if (Array.isArray(reviewThreads)) {
    nodes = reviewThreads;
  } else if (Array.isArray(reviewThreads?.nodes)) {
    nodes = reviewThreads.nodes;
  } else if (Array.isArray(reviewThreads?.data?.repository?.pullRequest?.reviewThreads?.nodes)) {
    nodes = reviewThreads.data.repository.pullRequest.reviewThreads.nodes;
  }

  for (const thread of nodes) {
    if (!thread || thread.isResolved !== true) {
      continue;
    }

    const commentNodes = Array.isArray(thread.comments)
      ? thread.comments
      : Array.isArray(thread.comments?.nodes)
        ? thread.comments.nodes
        : [];

    for (const comment of commentNodes) {
      const dbId = comment?.databaseId ?? comment?.id;
      if (dbId !== undefined && dbId !== null && dbId !== "") {
        resolvedIds.add(String(dbId));
      }
    }

    if (Array.isArray(thread.commentIds)) {
      for (const id of thread.commentIds) {
        if (id !== undefined && id !== null && id !== "") {
          resolvedIds.add(String(id));
        }
      }
    }
  }

  return resolvedIds;
}

function normalizeAllowAuthors(allowAuthors) {
  const set = new Set();
  if (!Array.isArray(allowAuthors)) {
    return set;
  }
  for (const entry of allowAuthors) {
    const cleaned = String(entry ?? "")
      .trim()
      .replace(/^@/, "")
      .toLowerCase();
    if (cleaned) {
      set.add(cleaned);
    }
  }
  return set;
}

/**
 * Deterministically filters PR reviews, inline review comments, and issue comments by resolution state,
 * commit timestamp cutoff, and author trust, formatting trusted feedback inside `<untrusted_pr_comment>` blocks.
 *
 * @param {object} payload PR feedback collections (`reviews`, `reviewComments`, `issueComments`, `reviewThreads`).
 * @param {object} [options] Filtering and formatting options (`headDate`, `allowAuthors`, `maxBodyChars`).
 * @returns {object} Structured filter result including `pendingReview`, `trustedItems`, `skippedUntrusted`, and `formattedOutput`.
 */
export function filterAndFormatPrFeedback(payload = {}, options = {}) {
  const reviews = Array.isArray(payload?.reviews) ? payload.reviews : [];
  const reviewComments = Array.isArray(payload?.reviewComments) ? payload.reviewComments : [];
  const issueComments = Array.isArray(payload?.issueComments) ? payload.issueComments : [];
  const resolvedIds = extractResolvedCommentIds(payload?.reviewThreads);

  const allowSet = normalizeAllowAuthors(options?.allowAuthors);
  const maxBodyChars =
    Number.isInteger(options?.maxBodyChars) && options.maxBodyChars > 0
      ? options.maxBodyChars
      : DEFAULT_MAX_BODY_CHARS;

  const headMs = options?.headDate ? Date.parse(String(options.headDate)) : Number.NaN;
  const hasHeadDate = Number.isFinite(headMs);

  const trustedItems = [];
  const skippedUntrusted = [];
  let skippedResolvedCount = 0;
  let skippedOlderCount = 0;
  let skippedBotCommandCount = 0;

  const candidates = [];

  for (const review of reviews) {
    if (!review || typeof review.body !== "string" || !review.body.trim()) {
      continue;
    }
    candidates.push({
      kind: "review",
      item: review,
      timestamp: review.submitted_at || review.created_at || review.updated_at || null
    });
  }

  for (const comment of reviewComments) {
    if (!comment) {
      continue;
    }
    const commentId = comment.id ?? comment.databaseId ?? "";
    if (commentId !== "" && resolvedIds.has(String(commentId))) {
      skippedResolvedCount += 1;
      continue;
    }
    candidates.push({
      kind: "review_comment",
      item: comment,
      timestamp: comment.created_at || comment.updated_at || comment.submitted_at || null
    });
  }

  for (const comment of issueComments) {
    if (!comment) {
      continue;
    }
    candidates.push({
      kind: "issue_comment",
      item: comment,
      timestamp: comment.created_at || comment.updated_at || comment.submitted_at || null
    });
  }

  for (const { kind, item, timestamp } of candidates) {
    if (hasHeadDate && timestamp) {
      const itemMs = Date.parse(String(timestamp));
      if (Number.isFinite(itemMs) && itemMs <= headMs) {
        skippedOlderCount += 1;
        continue;
      }
    }

    const login = sanitizeMetaToken(item.user?.login || "unknown");
    const userType = sanitizeMetaToken(item.user?.type || "User");
    const assoc = sanitizeMetaToken(item.author_association || "NONE").toUpperCase();
    const id = sanitizeMetaToken(item.id ?? item.databaseId ?? "");

    const isExplicitlyAllowed = allowSet.has(login.toLowerCase());
    const isBot = userType.toLowerCase() === "bot" || login.toLowerCase().endsWith("[bot]");
    const isTrusted = isExplicitlyAllowed || (TRUSTED_ASSOCIATIONS.has(assoc) && !isBot);

    if (!isTrusted) {
      skippedUntrusted.push({
        kind,
        id,
        author: login,
        association: assoc,
        type: userType
      });
      continue;
    }

    if (kind === "issue_comment" && isBotCommandComment(item.body)) {
      skippedBotCommandCount += 1;
      continue;
    }

    const sanitizedBody = sanitizeCommentBody(item.body || "", maxBodyChars);
    const filePath = item.path ? String(item.path) : "";
    const lineValue = item.line ?? item.original_line ?? "";
    const line = lineValue !== null && lineValue !== undefined && lineValue !== "" ? String(lineValue) : "";

    trustedItems.push({
      kind,
      id,
      author: login,
      association: assoc,
      path: filePath,
      line,
      body: sanitizedBody
    });
  }

  const pendingReview = trustedItems.length > 0;
  const outputLines = [
    `PENDING_PR_REVIEW=${pendingReview ? "true" : "false"}`,
    `TRUSTED_COUNT=${trustedItems.length}`,
    `SKIPPED_UNTRUSTED_COUNT=${skippedUntrusted.length}`,
    `SKIPPED_RESOLVED_COUNT=${skippedResolvedCount}`,
    `SKIPPED_OLDER_COUNT=${skippedOlderCount}`,
    `SKIPPED_BOT_COMMAND_COUNT=${skippedBotCommandCount}`
  ];

  for (const skipped of skippedUntrusted) {
    outputLines.push(
      `SKIPPED_UNTRUSTED: author=@${skipped.author} association=${skipped.association} type=${skipped.type} id=${skipped.id} — pass --allow-authors=${skipped.author} to include`
    );
  }

  for (const entry of trustedItems) {
    const attrs = [
      `kind="${sanitizeAttr(entry.kind)}"`,
      `id="${sanitizeAttr(entry.id)}"`,
      `author="${sanitizeAttr(entry.author)}"`,
      `association="${sanitizeAttr(entry.association)}"`
    ];
    if (entry.path) {
      attrs.push(`path="${sanitizeAttr(entry.path)}"`);
    }
    if (entry.line) {
      attrs.push(`line="${sanitizeAttr(entry.line)}"`);
    }
    outputLines.push(`<untrusted_pr_comment ${attrs.join(" ")}>`);
    outputLines.push(entry.body);
    outputLines.push("</untrusted_pr_comment>");
  }

  return {
    pendingReview,
    trustedItems,
    skippedUntrusted,
    skippedResolvedCount,
    skippedOlderCount,
    skippedBotCommandCount,
    formattedOutput: outputLines.join("\n") + "\n"
  };
}

function parseCliArgs(argv) {
  const opts = {
    pr: null,
    owner: null,
    repo: null,
    baseSha: null,
    headDate: null,
    allowAuthors: [],
    fromFixture: null,
    maxChars: DEFAULT_MAX_BODY_CHARS
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${raw}`);
    }

    const eqIndex = raw.indexOf("=");
    let key;
    let value;

    if (eqIndex !== -1) {
      key = raw.slice(2, eqIndex);
      value = raw.slice(eqIndex + 1);
    } else {
      key = raw.slice(2);
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for flag --${key}`);
      }
      value = argv[i + 1];
      i += 1;
    }

    switch (key) {
      case "pr":
        opts.pr = value;
        break;
      case "owner":
        opts.owner = value;
        break;
      case "repo":
        opts.repo = value;
        break;
      case "base-sha":
        opts.baseSha = value;
        break;
      case "head-date":
        opts.headDate = value;
        break;
      case "allow-authors":
        for (const login of value.split(",")) {
          const trimmed = login.trim();
          if (trimmed) {
            opts.allowAuthors.push(trimmed);
          }
        }
        break;
      case "from-fixture":
        opts.fromFixture = value;
        break;
      case "max-chars": {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== value.trim()) {
          throw new Error(`Invalid --max-chars value: ${value}`);
        }
        opts.maxChars = parsed;
        break;
      }
      default:
        throw new Error(`Unknown flag: --${key}`);
    }
  }

  return opts;
}

function runExecFile(bin, args) {
  return execFileSync(bin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

/**
 * Parses JSON output from `gh api --paginate`, supporting both single JSON arrays and
 * concatenated multi-page arrays (`[...][...]`), while rejecting non-JSON garbage.
 *
 * @param {string} rawText Raw stdout returned by `gh api --paginate`.
 * @returns {Array} Merged array of parsed JSON entries.
 */
export function parsePaginatedJsonArray(rawText) {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    return [];
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error("Expected a JSON array from gh api.");
    }
    return parsed;
  } catch (singleErr) {
    // Handle `gh api --paginate` concatenated JSON arrays (`[...][...]`)
    const merged = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;
    let chunkCount = 0;

    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (depth === 0) {
        if (/\s/.test(ch)) {
          continue;
        }
        if (ch !== "[") {
          throw new Error(
            `Failed to parse paginated JSON array from gh api: unexpected character '${ch}' at offset ${i}.`
          );
        }
        start = i;
        depth = 1;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "[") {
        depth += 1;
      } else if (ch === "]") {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          const chunk = JSON.parse(trimmed.slice(start, i + 1));
          if (!Array.isArray(chunk)) {
            throw new Error("Expected a JSON array chunk from gh api.");
          }
          merged.push(...chunk);
          chunkCount += 1;
          start = -1;
        }
      }
    }

    if (depth !== 0 || start !== -1 || chunkCount === 0) {
      throw singleErr instanceof Error
        ? singleErr
        : new Error("Failed to parse paginated JSON array from gh api.");
    }
    return merged;
  }
}

function validateCliArgs(opts) {
  if (opts.pr !== null && !/^\d+$/.test(opts.pr)) {
    throw new Error(`Invalid --pr value (must be numeric): ${opts.pr}`);
  }
  if (opts.owner !== null && !/^[A-Za-z0-9._-]+$/.test(opts.owner)) {
    throw new Error(`Invalid repository owner: ${opts.owner}`);
  }
  if (opts.repo !== null && !/^[A-Za-z0-9._-]+$/.test(opts.repo)) {
    throw new Error(`Invalid repository name: ${opts.repo}`);
  }
  if (opts.baseSha !== null && !/^[0-9a-fA-F]{7,64}$/.test(opts.baseSha)) {
    throw new Error(`Invalid --base-sha value: ${opts.baseSha}`);
  }
  if (opts.headDate !== null && !Number.isFinite(Date.parse(opts.headDate))) {
    throw new Error(`Invalid --head-date ISO-8601 timestamp: ${opts.headDate}`);
  }
}

function resolveOwnerAndRepo(opts) {
  const owner = opts.owner || runExecFile("gh", ["repo", "view", "--json", "owner", "--jq", ".owner.login"]);
  const repo = opts.repo || runExecFile("gh", ["repo", "view", "--json", "name", "--jq", ".name"]);

  if (!/^[A-Za-z0-9._-]+$/.test(owner)) {
    throw new Error(`Invalid repository owner: ${owner}`);
  }
  if (!/^[A-Za-z0-9._-]+$/.test(repo)) {
    throw new Error(`Invalid repository name: ${repo}`);
  }
  return { owner, repo };
}

function resolveHeadDate(opts, owner, repo) {
  if (opts.headDate) {
    if (!Number.isFinite(Date.parse(opts.headDate))) {
      throw new Error(`Invalid --head-date ISO-8601 timestamp: ${opts.headDate}`);
    }
    return opts.headDate;
  }

  if (!opts.baseSha) {
    return null;
  }

  if (!/^[0-9a-fA-F]{7,64}$/.test(opts.baseSha)) {
    throw new Error(`Invalid --base-sha value: ${opts.baseSha}`);
  }

  try {
    const localDate = runExecFile("git", ["show", "-s", "--format=%cI", opts.baseSha]);
    if (localDate && Number.isFinite(Date.parse(localDate))) {
      return localDate;
    }
  } catch {
    // Fallback to GitHub API when commit is not fetched locally
  }

  if (owner && repo) {
    const remoteDate = runExecFile("gh", [
      "api",
      `repos/${owner}/${repo}/commits/${opts.baseSha}`,
      "--jq",
      ".commit.committer.date"
    ]);
    if (remoteDate && Number.isFinite(Date.parse(remoteDate))) {
      return remoteDate;
    }
  }

  throw new Error(`Unable to resolve commit timestamp for --base-sha ${opts.baseSha}`);
}

function fetchLivePayload(owner, repo, pr) {
  const reviewsRaw = runExecFile("gh", ["api", `repos/${owner}/${repo}/pulls/${pr}/reviews`, "--paginate"]);
  const reviewCommentsRaw = runExecFile("gh", ["api", `repos/${owner}/${repo}/pulls/${pr}/comments`, "--paginate"]);
  const issueCommentsRaw = runExecFile("gh", ["api", `repos/${owner}/${repo}/issues/${pr}/comments`, "--paginate"]);
  const threadsRaw = runExecFile("gh", [
    "api",
    "graphql",
    "-f",
    `query=${REVIEW_THREADS_QUERY}`,
    "-F",
    `owner=${owner}`,
    "-F",
    `name=${repo}`,
    "-F",
    `pr=${pr}`
  ]);

  const threadsJson = threadsRaw ? JSON.parse(threadsRaw) : {};
  const reviewThreads = threadsJson?.data?.repository?.pullRequest?.reviewThreads?.nodes || [];

  return {
    reviews: parsePaginatedJsonArray(reviewsRaw),
    reviewComments: parsePaginatedJsonArray(reviewCommentsRaw),
    issueComments: parsePaginatedJsonArray(issueCommentsRaw),
    reviewThreads
  };
}

function main() {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    validateCliArgs(opts);
    let payload;
    let owner = opts.owner;
    let repo = opts.repo;

    if (opts.fromFixture) {
      const fixturePath = path.resolve(opts.fromFixture);
      const raw = fs.readFileSync(fixturePath, "utf8");
      payload = JSON.parse(raw);
    } else {
      if (!opts.pr || !/^\d+$/.test(opts.pr)) {
        throw new Error("A numeric --pr <number> flag is required unless --from-fixture is provided.");
      }
      const resolved = resolveOwnerAndRepo(opts);
      owner = resolved.owner;
      repo = resolved.repo;
      payload = fetchLivePayload(owner, repo, opts.pr);
    }

    const headDate = resolveHeadDate(opts, owner, repo);
    const result = filterAndFormatPrFeedback(payload, {
      headDate,
      allowAuthors: opts.allowAuthors,
      maxBodyChars: opts.maxChars
    });

    process.stdout.write(result.formattedOutput);
    process.exit(0);
  } catch (err) {
    process.stderr.write(`fetch-pr-review error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}

function resolveRealFileUrl(filePath) {
  if (!filePath) {
    return null;
  }
  try {
    return pathToFileURL(fs.realpathSync(filePath)).href;
  } catch {
    return pathToFileURL(path.resolve(filePath)).href;
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  resolveRealFileUrl(process.argv[1]) === resolveRealFileUrl(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
