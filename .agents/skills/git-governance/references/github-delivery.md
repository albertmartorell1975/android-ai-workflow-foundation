# GitHub Delivery, PR Guidelines & Parallel Wave Rebase

This document defines the deterministic GitHub integration rules for `@git-governance` when publishing feature branches to GitHub as Pull Requests.

> [!IMPORTANT]
> **Host Network & Credential Access**: Remote Git (`push`, `fetch`, `pull`) and GitHub CLI (`gh`) commands require network access and OS keychain credentials. When running inside a restricted sandbox, execute only these remote commands with user-approved host network/credential access; never bypass sandbox restrictions on arbitrary command failures.

## 1. Deterministic Identities & Idempotent Reuse Lookups (Read-Only)

Before creating any GitHub artifact, the agent MUST run read-only lookups to prevent duplicates:

- **Issue**:
  - Format: `[<feature-id>] <feature title from feature_list.json>`
  - Lookup: `gh issue list --state all --search "[<feature-id>] in:title"`
  - Reuse if found; create with `gh issue create` only if absent.
- **Branch**:
  - Format: `feature/<feature-id>` (or `feature/#<issue-id>-<feature-id>`)
  - Lookup: `git branch --list "feature/<feature-id>"`
  - Must branch from a common `base_sha = $(git rev-parse origin/<base_branch>)` (default base: `develop`).
- **Pull Request**:
  - Head: `feature/<feature-id>` targeting `base_branch` (`develop`).
  - Title: `[<feature-id>] <feature title>`
  - Lookup: `gh pr list --state open --head "feature/<feature-id>" --base <base_branch>`
  - Reuse if an open PR is found; create with `gh pr create` when `publish` mode is authorized and no open PR exists (never reuse a `CLOSED` unmerged PR).

---

## 2. Structured PR Body Template ("A PR is reviewed without guessing")

Every PR MUST be opened using a structured evidence body (`--body-file` or inline) following this exact schema:

```markdown
## Context & Issue
- Closes #[issue-number]
- Feature Specification: `docs/features/<feature-id>/spec.md`
- Status: Accepted by Independent Validator

## Architecture & Layer Scope
- **Domain**: [Entities, Value Objects, Domain Errors, Repository Interfaces]
- **Data**: [Repository Implementations, Data Sources, Mappers, DTOs]
- **Use Cases**: [Single-responsibility Interactors]
- **UI / Presentation**: [ViewModels, Jetpack Compose Screens, Navigation3 Scenes]

## Verification & Acceptance Evidence
- **Local Quality Gate**: Passed canonical `@compiler` check (`./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache`).
- **Validation Report**: `docs/features/<feature-id>/validator/validation-report.md`
- **Compose UI / Unit Tests**: [Number of tests passed, e.g., 28 unit tests, 4 screenshot/UI tests]

## How to Test Manually
1. [Step 1 to navigate to the feature]
2. [Step 2 to verify UI interaction / state]
```

### Conditional CodeRabbit Review Trigger (`.coderabbit.yaml`)

On CodeRabbit's Free-for-OSS tier, public repositories with fewer than 10 stars require an explicit comment trigger instead of automatic PR reviews. Whenever `.coderabbit.yaml` exists at the repository root, run the following command **strictly after the final `git push`** to the PR branch — identically for both initial PR publication (after `gh pr create` and any `record PR #<pr>` commit/push) and `review-fix` Round `#N` updates:

```bash
gh pr comment <pr-number> --body "@coderabbitai review"
```

- When no prior CodeRabbit review exists on the PR, `@coderabbitai review` runs the initial full review; on subsequent `review-fix` pushes, it runs an incremental review of the new commits.
- **Standalone Trigger Rule (Avoid Rate-Limit Waste):** Never mention `@coderabbitai` inside prose summary/resolution comments posted alongside or right before the trigger — doing so causes CodeRabbit to treat the mention as a conversational chat reply, hijacking the incremental review and consuming a Free-for-OSS review quota slot. Always post `@coderabbitai review` as a single standalone comment strictly after the final `git push`.
- `fetch-pr-review.mjs` automatically ignores standalone bot-trigger comments (e.g., `@coderabbitai review`), so posting this comment never causes a false `PENDING_PR_REVIEW=true`.

---

## 3. Parallel Wave Reconciliation (`Rebase + @compiler Gate`)

When multiple features execute concurrently in parallel worktrees branching from the same `base_sha`, they both update `feature_list.json` and `PROGRESS.md`:

1. When **PR 1** is merged into `develop` by the human reviewer, **PR 2** will have merge conflicts on `feature_list.json` and `PROGRESS.md`.
2. The agent reconciles PR 2 deterministically:
   - Run `git fetch origin develop && git rebase origin/develop`.
   - Resolve conflicts in `feature_list.json` (preserve BOTH feature entries with status `"accepted"`) and `PROGRESS.md` (keep session entries from both).
   - Re-run the canonical `@compiler` gate command:
     ```bash
     ./gradlew testDebugUnitTest lintDebug --parallel --build-cache --configuration-cache
     ```
   - Only when `exit_code == 0`, update the remote PR branch with lease protection:
     ```bash
     git push --force-with-lease
     ```
   - CI in `.github/workflows/gate.yml` will automatically re-verify the rebased commits on GitHub Actions.

---

## 4. Never Merge Rule ("A deny is never ignored")

- The agent **MUST NEVER** execute `gh pr merge` or enable auto-merge.
- Merging to `develop` or `main` is strictly reserved for the human engineer after reviewing the diff, PR evidence, and green CI status.

---

## 5. Post-Merge Base Synchronization, PR Review Inspection & Local Branch Pruning

Once a PR is merged into its target `<base_branch>` (`develop` by default, or the project's configured integration branch) by the human reviewer on GitHub — either immediately when the developer notifies the agent of the merge, or upon starting the next feature/wave in `@workflow-orchestrator`:

1. **Synchronize & Check Out Target Base Branch**:
   ```bash
   git fetch origin <base_branch> --prune
   git checkout <base_branch>
   git pull --ff-only origin <base_branch>
   ```
2. **Prune Merged or Cancelled-PR Branches**:
   Inspect closed PRs (`gh pr list --state closed --base <base_branch> --json number,headRefName,mergedAt`):
   - **Merged PRs (`mergedAt != null`)**: remove merged local feature branches (`git branch -D feature/<old-feature-id>`).
   - **Closed without Merge (`mergedAt == null` — Cancelled PR Confirmation)**:
     - **Branch cleanup**: if a `feature/<feature-id>` branch still exists locally or on `origin` for a PR closed without merging, **NEVER delete unmerged local or remote branches automatically** (to avoid destroying unmerged work). Report the closed-without-merge PR and ask the developer for explicit confirmation before deleting the local branch (`git branch -D feature/<feature-id>`) or the remote branch (`git push origin --delete feature/<feature-id>`). *(If neither local nor remote branch still exists, skip the branch-deletion prompt.)*
     - **Feature disposition & residual worktree**: separately from branch cleanup, unless the disposition for `<feature-id>` is already recorded, keep `<feature-id>` in `status: "not_started"` on `<base_branch>` and do not auto-restart it blindly — ask the developer whether to preserve it, defer `<feature-id>`, or retry with new instructions. Before retrying, check for and clean up any residual `.worktrees/impl-<feature-id>` directory or `wt/impl-<feature-id>` branch.
3. **Open PR Metadata Discovery & Targeted Review Inspection (`depends_on` Gate & `review-fix`)**:
   Before selecting the next feature from `feature_list.json`, list open PR metadata targeting `<base_branch>` (`develop` by default) without ingesting external comment text:
   ```bash
   gh pr list --state open --base develop --json number,headRefName,reviewDecision,headRefOid
   ```
   - **Targeted Feedback Extraction (`fetch-pr-review.mjs`)**: Do **not** automatically fetch PR review comments across all open PRs on routine invocations. Only when the developer explicitly requests or confirms inspecting a specific PR (e.g., entering `review-fix` mode for PR `#<pr>`), run:
     ```bash
     node .agents/skills/workflow-orchestrator/scripts/fetch-pr-review.mjs --pr <pr> --base-sha <headRefOid>
     ```
     This enforces an `OWNER`/`MEMBER`/`COLLABORATOR` allowlist (excluding bots unless explicitly opted in via `--allow-authors`), filters resolved GraphQL threads (`isResolved == true`) and standalone bot-trigger comments (`@coderabbitai review`), handles self-authored `COMMENTED` reviews, and wraps trusted comment bodies in `<untrusted_pr_comment>` delimiters for `docs/features/<feature-id>/validator/pr-review.md` (`## PR Review Round #N`).
   - **Strict `depends_on` PR Gate**: Any downstream feature in `feature_list.json` that depends (directly or transitively via `depends_on`) on a feature with an unmerged open PR or pending PR review feedback MUST be skipped/blocked until that PR is resolved and merged into `<base_branch>`. Independent features with no dependency on the open PR may proceed normally.
