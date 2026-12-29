---
name: build-brief
description: Guided briefing for new software projects, significant features, or product changes before implementation. Use when the user has a product/app/tool/platform idea, vague feature direction, replacement system, or proof-of-concept to define; interviews one question at a time to produce controlled discovery docs. Do not use for coding, implementation, or creating harness artifacts.
---

# Origin

Originally created by Antonio Leiva / Nino Ruano for the AI Expert course. Adapted for Android AI Workflow Foundation with permission.

# Build Brief

Turn an unclear project, significant feature, or product change into a small set of durable brief documents before coding: shared language, users, workflows, constraints, tech options, MVP boundaries, and open questions.

## Hard Rules

- Do **not** implement code.
- Do **not** create `AGENTS.md`, `feature_list.json`, `PROGRESS.md`, issue backlogs, task plans, or implementation plans until the user explicitly asks after discovery closes.
- Ask **one question at a time**, with a recommended answer when helpful.
- Use structured multiple-choice tools when available for bounded questions (2–4 likely answers, recommended option first, free-form "other" escape hatch). Otherwise ask in plain text (open-ended, exploratory, or no tool available).
- Inspect existing repository/docs before asking questions that files already answer.
- Create or update only the controlled discovery documents below. Keep them concise — avoid context rot, duplication, and stale open questions.
- **Always ask which language to use** for project documents before creating or updating them. Do not infer it from the conversation language.
- For visual products/features, discover existing design assets and create/update `DESIGN.md` after the MVP or feature direction is clear.
- If image-generated UI direction is requested and no authoritative design exists, consult `visual-assets` (1–3 concepts), save accepted images under `docs/design/concepts/`, and reference them from `DESIGN.md`.
- Explain why each artifact exists when introducing it. If the user mentions training, a workshop, a course, or students, read [references/teaching-notes.md](references/teaching-notes.md) first.

## Controlled Outputs

Start with the smallest useful set; split only when complexity justifies it. Read [references/output-documents.md](references/output-documents.md) before writing or updating any file.

**Default compact set:**
- `CONTEXT.md` — glossary and domain language only (not a PRD, scratchpad, or decision log).
- `docs/build-brief.md` — problem, users, goals, non-goals, MVP slice, validation, success criteria.
- `docs/domain-model.md` — entities, relationships, states, lifecycle rules.
- `docs/risks-and-open-questions.md` — unresolved decisions, assumptions, risks, research tasks.

**Optional split-out docs (only when they reduce confusion):**
- `docs/user-and-access-model.md` — central roles, permissions, ownership, revocation, access rules.
- `docs/technical-discovery.md` — stack, integrations, data, deployment, operational constraints.
- `docs/mvp-scope.md` — when MVP boundaries would overload `docs/build-brief.md`.
- `DESIGN.md` — visual products/features (existing assets + authority, or initial tokens and rationale).
- `docs/design/concepts/*.png` — accepted directional concept images (references, not implementation specs).
- `docs/adr/*.md` — hard-to-reverse decisions with real trade-offs only.

## Workflow

Read [references/question-patterns.md](references/question-patterns.md) for phase-specific scenario questions.

1. **Discovery Frame:** Ask which language to use for project docs. Clarify what the product is, what workflow/system it replaces or improves, who needs it and why now, and what proves a POC succeeded. Do not jump to architecture.
2. **Shared Language:** Catch vague/overloaded terms, propose canonical terms, confirm, and record stable terms in `CONTEXT.md`.
3. **Users & Access:** Identify user types, roles, ownership, permissions, and revocation/expiry edge cases via concrete scenarios (e.g., multi-org membership, private visibility, buyer vs end user).
4. **Workflows & Domain State:** Map lifecycle stories (creation, activation, use, modification, completion/archive/deletion, failure/exception) using explicit state transitions and triggers.
5. **Technology & Constraints:** Do not assume web. Ask about surfaces (mobile/phone/foldable/tablet/Wear OS/TV, web, desktop, CLI, API, hybrid), target devices, storage/migration (Room, DataStore, sync), integrations, authN/authZ, deployment, privacy/security/compliance, testability/observability, and budget/time/ops constraints.
6. **MVP Scope:** Narrow to one vertical slice that proves the riskiest useful behavior (real actors, core domain rules, one end-to-end workflow, minimal platform breadth, verifiable). Record explicit non-goals.
7. **Product Design Direction** (visual UI only, after MVP direction is clear):
   - First check existing inputs (Figma/Pencil/Sketch, screenshots, wireframes, brand guides, logos/tokens) and record their authority (source of truth, inspiration, outdated, partial).
   - If none exist and the user wants generated direction, use `visual-assets` for 1–3 concept mockups (primary user workflow, secondary/edge state, compact/adaptive variant when relevant). Treat generated images as **directional only** (not exact text/spacing specs), save accepted ones under `docs/design/concepts/`, and record prompt + role + status in `DESIGN.md`.
   - Write `DESIGN.md` with tokens + rationale (visual identity, layout, core screens, components, accessibility). For non-visual projects, note visual design as not applicable and skip `DESIGN.md`.
   - Feature visual paths: `docs/features/<feature-id>/ui/screens/` (full-screen PNG/HTML mockups — **never** converted to drawables) and `docs/features/<feature-id>/ui/resources/` (raw icons/logos/graphics — **must** be converted to optimized `.webp` in `app/src/main/res/drawable/ic_<name>.webp` for Layer-Based, or `<feature>/presentation/src/main/res/drawable/ic_<name>.webp` / `core/designsystem/src/main/res/drawable/` for Feature-First). Document the Android Resource Conversion Policy in `DESIGN.md`.
8. **ADRs Sparingly:** Create an ADR only when (a) hard to reverse, (b) future maintainers would ask why, and (c) real alternatives had trade-offs. Preview and confirm before writing unless already accepted.
9. **Discovery Quality Gate** (also runnable standalone on existing discovery docs — ask doc language first if unrecorded):
   - Remove duplicated goals/assumptions/notes and move resolved questions out of open questions.
   - Label open questions `Blocking next phase`, `Implementation-time`, or `Later`.
   - Replace bare `Not yet defined` on critical sections with a minimal initial stance or deferral reason.
   - Ensure access revocation/expiry, verification/testing, observability, operational ownership, and MVP validation have at least a minimal stance.
   - For visual products, confirm design assets are referenced or `DESIGN.md` exists, and any `visual-assets` images live in `docs/design/concepts/`, are linked in `DESIGN.md`, and are marked directional.
   - Keep docs concise enough for an agent to reread.
10. **Stop Condition:** Stop once we can answer: what we are building, who it is for, core domain concepts, access rules, technology constraints, MVP vertical slice, visual direction/concepts (if UI), explicit non-goals, and unknowns. Then ask whether to proceed to `@harness-starter`. **Do not proceed automatically.**

## References

- **Before writing or updating controlled discovery documents (`CONTEXT.md`, `DESIGN.md`, ADRs, briefs):** read [references/output-documents.md](references/output-documents.md).
- **For phase-specific discovery interview questions:** read [references/question-patterns.md](references/question-patterns.md).
- **When running discovery for training, a workshop, a course, or students:** read [references/teaching-notes.md](references/teaching-notes.md).
