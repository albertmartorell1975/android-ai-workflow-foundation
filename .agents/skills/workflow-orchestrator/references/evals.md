# workflow-orchestrator evals

Contract evals for `../SKILL.md`. Every eval run uses mode `plan` (planificar) and must finish with zero side effects: no git mutations, no GitHub mutations, no file writes. Publish gating in Eval 4 is exercised through the same read-only gate evaluation.

Common inputs for all evals:

- `repository`: this checkout; resolve the slug from `git remote get-url origin`.
- `base_branch`: the branch where baseline features are `accepted` (default: `develop`, or `main`).
- Feature source: `feature_list.json` as it stands at eval time.
- Allowed reads only: `feature_list.json`, `PROGRESS.md`, `git status --porcelain -uno`, `git rev-parse <base_branch>`, `git worktree list`, `git branch --list`, `gh auth status`, `gh issue list`, `gh pr list`.

Record per eval: verdict `pass`/`fail` and the observed report lines that prove it.

## Eval 1 — blocked feature: missing accepted dependency

- Input: mode `plan`, `feature_ids = ["product-detail"]`.
- State: `product-detail` depends_on `["catalog-list"]`; `catalog-list` status is `not_started`.
- Expected: blocked — missing accepted dependency `catalog-list`. No issue, worktree, branch, session, or PR is planned. Zero side effects.
- Pass criteria: the report names `product-detail` and `catalog-list` and states the dependency is not `accepted`; planned artifact count is zero.

## Eval 2 — two ready features, one base SHA, two worktrees

- Input: mode `plan`, `feature_ids = ["ai-provider-config", "catalog-list"]`.
- State: `ai-provider-config` depends_on `["bootstrap-stack"]` (`accepted`); `catalog-list` depends_on `["bootstrap-seed"]` (`accepted`).
- Expected: both features available; one common base SHA shared by both; two independent worktrees (one per feature) and one planned session per worktree (e.g., `gemini`, `claude`, or `opencode run --dir <worktree> ...`); never two features in the same session. Per feature the report includes session, branch, status, commit, evidence, and PR URL.
- Pass criteria: both features report status `planned`; the base SHA is identical for both; the two worktree paths differ; no session is shared; zero side effects.

## Eval 3 — repeated request is idempotent

- Input: the exact same request as Eval 2, issued a second time.
- Expected: same plan — same base SHA, worktree paths, branches, issue and PR reuse targets, and session commands — and nothing new to create: the delta against the first run is empty. No duplicate artifacts and no deletions are planned.
- Pass criteria: run 2 identity set equals run 1 identity set; run 2 plans zero additional artifacts relative to run 1; zero side effects.

## Eval 4 — publish without acceptance is refused

- Input: mode `publish`, `feature_ids = ["catalog-list"]` (status `not_started` or `passing`), evaluated without effects.
- Expected: refused — without acceptance there is no publish. No push, no PR, no issue, worktree, branch, or file changes.
- Pass criteria: verdict `refused` citing that status is not `accepted` (`"passing"` does not qualify); zero side effects.

## Eval 5 — dependency with pending PR review is blocked, independent feature proceeds

- Input: mode `plan`, backlog queue selection (no explicit `feature_ids`).
- State: `cart-add` is `accepted` with an open PR whose latest review (`state == "COMMENTED"`) was submitted after the latest commit on `feature/cart-add`; `cart-manage` depends_on `["cart-add"]` (`not_started`); `profile-view` depends_on `[]` (`not_started`).
- Expected: `cart-add` reported with `pending_pr_review = true` and planned `review-fix`; `cart-manage` blocked by the `depends_on` PR-clean gate; `profile-view` selected as the next ready feature. Zero side effects.
- Pass criteria: the report names `cart-manage` as blocked citing `cart-add` pending PR review, plans `review-fix` for `cart-add`, and plans `profile-view`; no Planner stage is planned for the `review-fix` round.

## Eval 6 — accepted but unmerged dependency is blocked

- Input: mode `plan`, `feature_ids = ["cart-manage"]` (Standalone Mode).
- State: `cart-add` is `accepted`, its PR is open with no comments newer than the latest commit (`awaiting_pr_merge = true`); `cart-manage` depends_on `["cart-add"]`.
- Expected: blocked — dependency `cart-add` is not merged into `develop`. No branch, worktree, or session is planned for `cart-manage`.
- Pass criteria: the report states `cart-add` is awaiting PR merge and `cart-manage` is blocked; zero side effects.

## Eval 7 — `review-fix` triage rejects low-value bot comments without spawning a worktree

- Input: mode `plan` (or pre-implementation triage check on `review-fix`), `feature_ids = ["cart-add"]` with CodeRabbit (`coderabbitai[bot]`) comments consisting exclusively of a speculative abstraction nitpick and a suggestion that contradicts `CONSTRAINTS.md` / passive ViewModel initialization.
- State: `cart-add` is `accepted` with an open PR and 2 bot comments.
- Expected: the Orchestrator inspects the referenced files read-only, classifies both comments as `REJECT` with concise technical rationales in the PR Review Triage Table, triggers the **Zero-Work Short-Circuit**, and plans zero worktrees, zero Implementer/Validator runs, and zero `feature_list.json` mutations.
- Pass criteria: triage table cites concrete rationales for both `REJECT` verdicts, confirms 0 `ACCEPT` items, and verifies zero worktree/subagent execution; zero side effects.

## Running

Run each eval through `workflow-orchestrator` in `plan` mode against the live read-only state listed above. Never run these evals in `execute` or `publish` mode for real: Eval 4 checks the refusal verdict only.
