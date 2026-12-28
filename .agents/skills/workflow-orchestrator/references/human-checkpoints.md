# Human Checkpoints & Human Decision Gate

This reference defines the two Human-in-the-Loop mechanisms of `@workflow-orchestrator`: proactive checkpoints (`require_review_after`) and the reactive Human Decision Gate (`needs_human_review`).

---

## 1. Proactive Checkpoints (`require_review_after`)

Configured per feature in `feature_list.json` or requested ad-hoc in the prompt:

- `null` / omitted: fully autonomous.
- `"planner"`: pause after `spec.md` is written.
- `"implementer"`: pause after `status: passing`, before validation.
- `"validator"`: pause after `accept`, before final git consolidation.
- Array (e.g. `["planner", "validator"]`): pause at several stages for critical features.
- Unrecognized values are treated permissively as `null`.

**Recommended patterns**:
- `"require_review_after": "planner"` to approve `spec.md`, let the core loop run autonomously (keeping `High` for `medium` Room/UI/contract features or `high`), then review the resulting GitHub Pull Request (see [PR Review Loop](pr-review-loop.md)).
- `"require_review_after": ["planner", "implementer"]` (**3-Block Model Split** on Antigravity): approve `spec.md` on `High`, optionally switch chat model to `Medium` for `workflow-implementer`, then switch back to `High` at the `"implementer"` checkpoint before launching `workflow-validator` with `Model: "inherit"`.

**Mandatory Parity Across Initial Loop & `review-fix` Rounds**:
- `"implementer"` and `"validator"` checkpoints apply **identically** to both the initial feature loop (`execute`) and every **`review-fix` Round `#N`**. In `review-fix`, once `workflow-implementer` completes Round `#N`, the orchestrator **MUST** set `feature_list.json` status to `"passing"` and **MUST STOP** when `require_review_after` includes `"implementer"` — **never** auto-chaining `workflow-validator` unless the developer explicitly waives the checkpoint in that turn. The same stop applies after Validator `ACCEPT` when `"validator"` is configured.

When a checkpointed stage completes, pause, show the stage summary with clickable artifact links, and offer:

- **Extra payload for `"planner"` checkpoint**: Always include the feature's code-verified **`complexity`** (`low` | `medium` | `high`, defaulting permissively to `medium` if omitted on a legacy spec) and **`Execution Model Guidance (Stages 2–5)`** from `spec.md` Section 1 so the developer can keep or switch the active chat model before resuming the autonomous `Implementer ⇄ Validator` loop (Block 2).

1. **`[Approve & Proceed]`** — continue to the next stage.
2. **`[Human Guidance / Hint]`** — re-run the stage or pass guidance to the next one.
3. **`[Manual Worktree Edits]`** — the developer edits/tests in the active worktree, then signals resume. *(If invoked at a `"validator"` checkpoint after `ACCEPT`, the orchestrator MUST re-verify `HEAD == VALIDATED_SHA` and clean status before consolidation; any new code edits invalidate the prior `VALIDATED_SHA`, require rebuilding the APK before Level 4 if `UI Involved: yes`, and trigger re-validation before merging.)*
4. **`[Abort / Defer]`** — suspend the feature, preserving worktree state.

---

## 2. Reactive Human Decision Gate (`needs_human_review`)

The Implementer ⇄ Validator repair loop is bounded by `MAX_REPAIR_ATTEMPTS = 2`. If still unresolved, stop autonomous looping, preserve `.worktrees/impl-<feature-id>`, set status to `needs_human_review`, and offer:

1. **Override** — commit any manual edits as `OVERRIDE_SHA`, record an explicit `Human Override` entry in `validation-report.md` distinguishing `OVERRIDE_SHA`, human authorization, and unvalidated delta from prior `VALIDATED_SHA` evidence (never attributing old verification evidence or a Validator `ACCEPT` to an override), and proceed to Stage 4 Consolidation (verifying parity against `OVERRIDE_SHA` and recording `status: "accepted_override"` with `last_verified_sha: null` in `feature_list.json`).
2. **Human Hint** — reset `repair_attempts = 1` and re-run the Implementer with the hint.
3. **Re-plan** — discard the implementer worktree and return to Stage 1 (`workflow-planner`).
4. **Cancel** — discard the implementer worktree and keep `needs_human_review`.

See [Worktree Lifecycle](worktree-lifecycle.md), Step C, for the exact commands of each pathway.
