---
name: foundation-evolve
description: Promote new or modified project skills to the Android AI Workflow Foundation repository on explicit developer request and govern skill pruning. Use when the developer explicitly asks to evolve, promote, sync, or prune Foundation skills and subagent templates.
metadata:
  author: Albert Martorell Garcia
  version: 1.3.2
  keywords:
  - maintenance
  - foundation
  - synchronization
  - skill-governance
---
# Foundation Evolution Specialist

This skill governs promoting locally refined skills to the Android AI Workflow Foundation repository with explicit developer approval.

## Operational Workflow

### 1. Opt-In Trigger Only (Explicit User Consent Required)
- **Never run automatically** and **never access or modify another repository on the user's behalf** without explicit approval.
- If a task created, edited, or deleted files under the current project's `.agents/skills/`, simply note the change in your summary and ask whether the developer wants to promote it to the Foundation repository. Proceed to Section 2 **only** after the developer explicitly confirms.

### 2. Controlled Skill Promotion
When the developer explicitly asks to promote a specific skill to the Foundation repository:

1. **Target Identification & Clean-Tree Check**: Locate the developer's local Foundation repository clone in strict order: first check `FOUNDATION_REPO_PATH` (if set and pointing to a valid clone); only if unset or invalid, ask the developer to confirm the path (e.g., a sibling `../android-ai-workflow-foundation` clone; never hardcode personal filesystem paths). Verify the Foundation clone is on `develop` or a dedicated `feature/*` branch and has a clean `git status` before modifying any file—if unrelated uncommitted changes exist, stop and ask the developer how to proceed.
2. **Integrity Lock**: Update `skills-lock.json` in the working project with the new or modified skill's SHA-256 hash when that lockfile is used.
3. **Skill Extraction**: Copy only the requested skill folder from `.agents/skills/<skill-name>` into the Foundation clone's `.agents/skills/<skill-name>`.
4. **Manifest Update**: Register the skill in the Foundation's `package.json` under `agent-skills.skills` only if it is a Core Active Skill. Do **not** register optional catalog plugins in `package.json`.
5. **Content Generalization**: Remove project-specific names, identifiers, or paths from the promoted skill and its references so the Foundation remains project-agnostic.
6. **Index & Template Synchronization**: Update `.agents/skills/README.md`, and synchronize `workflow-initializer/references/SUBAGENT_SKILLS.json`, `workflow-initializer/references/subagents/{gemini,cursor,claude}.md`, and `workflow-initializer/SKILL.md` whenever core roles or preload templates are affected.
7. **Scoped Staging, Review & Explicit Authorization**:
   - Inspect `git status` and `git diff` inside the Foundation clone and run `npm test` to confirm all hygiene and security gates pass.
   - Stage **only** the exact promoted skill path and synchronized manifest/index files explicitly (e.g., `git add .agents/skills/<skill-name> package.json .agents/skills/README.md`). **NEVER** run blanket `git add .` (prevents sweeping in unrelated changes).
   - Present the exact diff and proposed Conventional Commit (`feat(skills): add/update <skill-name>`) to the developer. Execute `git commit` or `git push` **only** after explicit user authorization per Foundation Git Policy.
8. **Post-Merge Rollout Reminder**: Once the Foundation change is reviewed and merged, remind the developer they can run `npx skills update` in other projects to pull the updated skill.

## Skill Pruning & Evolution Governance

- **Deterministic-First:** Whenever a recurring rule can be enforced mechanically (lint, compiler error, `static-audit.mjs`, or a `node:test` check), prefer a 0-token deterministic check over adding prose to a `SKILL.md`.
- **Pragmatic A/B Pruning:** Before adding or keeping verbose guidance in a skill, confirm it prevents a real observed failure mode on target models rather than theoretical noise. Keep `SKILL.md` concise within the KB size budget by moving examples and extended tables into `references/`. Retire redundant prose only when A/B evidence shows target models consistently follow the rule without it.
