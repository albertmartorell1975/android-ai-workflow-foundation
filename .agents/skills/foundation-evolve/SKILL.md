---
name: foundation-evolve
description: Promote new or modified project skills to the Android AI Workflow Foundation repository and govern skill pruning. Use when any file under .agents/skills/ is added, edited, or deleted, or when asked to evolve, sync, or prune Foundation skills and subagent templates.
metadata:
  author: Albert Martorell Garcia
  version: 1.3.1
  keywords:
  - automation
  - maintenance
  - foundation
  - synchronization
---
# Foundation Evolution Specialist

This skill automates the process of promoting locally developed skills to the official Foundation repository.

## Operational Workflow

### 1. Automatic Trigger (MANDATORY)
Agents MUST invoke this skill automatically before finishing any task if any file within the `.agents/skills/` directory of the working project has been created, modified, or deleted.

### 2. Manual Promotion
When the user asks to "evolve the foundation" with a specific skill:

1. **Target Identification**: Locate the developer's local Foundation repository clone in strict order: first check `FOUNDATION_REPO_PATH` (if set and pointing to a valid clone); only if unset or invalid, fall back to the sibling `../android-ai-workflow-foundation` directory; if neither is valid, ask the developer for the path (never hardcode personal filesystem paths).
2. **Integrity Lock**: Update the `skills-lock.json` file in the working project with the new/modified skill's SHA-256 hash.
3. **Skill Extraction**: Copy the requested skill folder from the current project's `.agents/skills/[skill-name]` to the Foundation's `.agents/skills/` directory.
4. **Manifest Update**: Update the Foundation's `package.json` to include the new skill in the `agent-skills.skills` object if it is a Core or Guardrail skill. Do NOT add optional plugins to the manifest.
5. **Content Generalization (MANDATORY)**: Before promotion, the agent MUST sanitize the skill's content and documentation (README.md) to remove project-specific branding (e.g., replacing "the project" with generic placeholders or removing it entirely) to ensure the Foundation remains agnostic.
6. **Index Update**: Update the Foundation's `.agents/skills/README.md` file to include the new skill description in the appropriate group.
7. **Template Synchronization (MANDATORY)**: If any Core Skill is added or modified, the agent MUST synchronize `workflow-initializer/references/SUBAGENT_SKILLS.json` and `workflow-initializer/references/subagents/{gemini,cursor,claude}.md` (and `workflow-initializer/SKILL.md` if needed) to ensure consistency between the project index and the initialization seeds.
8. **Commit & Push (Explicit Authorization Required)**:
   - Enter the Foundation directory and verify active branch (`git branch --show-current`, normally `develop`).
   - Execute `git add .`.
   - Execute `git commit -m "feat(skills): add/update [skill-name] expert skill via automation"`.
   - Execute `git push origin develop` (only with explicit user authorization per Foundation Git Policy).
9. **Final Notification & Action**:
   - Notify the user that the foundation has evolved and the changes are live on GitHub.
   - **MANDATORY**: Instruct the user to run `npx skills update` in their other projects to receive the new skill.

## Skill Pruning & Evolution Governance

- **Deterministic-First:** Whenever a recurring rule can be enforced mechanically (lint, compiler error, `static-audit.mjs`, or a `node:test` check), prefer a 0-token deterministic check over adding prose to a `SKILL.md`.
- **Pragmatic A/B Pruning:** Before adding or keeping verbose guidance in a skill, confirm it prevents a real observed failure mode on target models rather than theoretical noise. Keep `SKILL.md` concise within the KB size budget by moving examples and extended tables into `references/`. Retire redundant prose only when A/B evidence shows target models consistently follow the rule without it.
