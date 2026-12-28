---
name: visual-assets
description: Just-In-Time (JIT) governance for generating, editing, and converting Android visual assets (VectorDrawable vs. Nano Banana image-generator, Stitch alignment, multi-provider fallbacks, batch caps, and WebP conversion). Load ONLY when a feature or discovery creates or modifies visual concepts, illustrations, logos, or custom icons.
metadata:
  author: Albert Martorell Garcia
  version: 1.0.0
  keywords:
    - visual-assets
    - image-generation
    - nano-banana
    - image-generator
    - vector-drawable
    - webp
    - stitch
    - design-system
---

# Visual Assets Governance (`visual-assets`)

> **JIT Rule (Zero Idle Context):** Load this skill **only** when Discovery (`@build-brief`) or a feature `spec.md` explicitly requires generating, editing, or converting visual assets. Never load it for logic, i18n, data, or non-visual features.

## 1. Decision Tree: Vector vs. Nano Banana

```mermaid
flowchart LR
    A["Visual Need"] --> B{"Standard UI icon?"}
    B -- "Yes (search, back, menu)" --> C["Material Symbols / Icons.Rounded"]
    B -- "No" --> D{"Simple geometric / 1-2 colors?"}
    D -- "Yes (badge, marker, flat icon)" --> E["VectorDrawable XML / SVG (Code model)"]
    D -- "No (rich art, logo, mockup)" --> F{"Asset Role?"}
    F -- "Full screen layout" --> G["Stitch (preferred) or Nano Banana -> docs/.../ui/screens/"]
    F -- "App graphic asset" --> H["Nano Banana (1K RGBA) -> ui/resources/ -> .webp in res/drawable/"]
```

- **Stitch vs. Nano Banana:** Use **Stitch** for full-screen layouts (`screen.png` + `code.html`); use **Nano Banana** for isolated art, logos, empty/error illustrations, transparent RGBA graphics, or 1–2 early moodboards before Stitch.

## 2. Pipeline Ownership & Single Human Checkpoint

```mermaid
flowchart TD
    P0["Discovery (build-brief) - Main Agent"] -->|"1-3 concepts"| D0["docs/design/concepts/ + DESIGN.md"]
    P1["Stage 1: Planner"] -->|"Declares Visual Assets Plan in spec.md"| ORCH["Orchestrator (Pre-Checkpoint)"]
    ORCH -->|"Generates Lot 1 (1-3 PNGs) via Nano Banana"| CP{"Single Human Checkpoint (spec.md + PNGs)"}
    CP -->|"Approved"| P2["Stage 2: Implementer (Worktree)"]
    P2 -->|"Converts PNG -> .webp + VectorDrawable XML"| P3["Stage 3: Validator (Read-Only)"]
    P3 -->|"Audits .webp, size, A11y, zero screens in res/"| OK["ACCEPT / REVISE"]
```

| Role | Calls `image-generator`? | Exact Responsibility |
| :--- | :---: | :--- |
| **Main Agent (`build-brief`)** | **Yes** | Generates 1–3 directional concepts into `docs/design/concepts/` before locking `DESIGN.md`. |
| **Planner (`workflow-planner`)** | **No** | Declares `Visual Assets Plan` table in `spec.md` §4 (file, role, engine, palette, transparency). |
| **Orchestrator** *(pre-checkpoint)* | **Yes** *(Primary)* | Generates Lot 1 (1–3 PNGs) into `docs/features/<id>/ui/resources/` **before** pausing so human approves `spec.md` + visuals in **one checkpoint**. |
| **Implementer** | **Exception only** | Converts approved PNGs to `.webp` and authors `VectorDrawable` XML. Calls `image-generator` only in fully autonomous mode when explicitly authorized in `spec.md`. |
| **Validator** | **Never** | Strictly read-only: audits zero `ui/screens/` in `res/drawable/`, `.webp` format & size (`< 150 KB`), no rasterized simple UI icons, and proper A11y `contentDescription`. |

## 3. Multi-Provider Backend & Fail-Safe Protocol

```mermaid
flowchart LR
    REQ["visual-assets"] --> ENV{"Active Provider?"}
    ENV -- "Antigravity" --> AGY["Native subagent: image-generator (Nano Banana)"]
    ENV -- "Cursor / Claude + MCP or CLI" --> MCP["Configured image MCP / local script (GEMINI_API_KEY)"]
    ENV -- "Cursor / Claude (base)" --> MAN["Graceful fallback: output exact prompt + hex + path -> dev drops PNG"]
```

- **Fail-Safe on Quota / `429` / Tool Error:**
  1. Retry at most **once** reducing batch size to `1` image (never loop).
  2. If quota is exhausted or errors persist, stop cleanly before Stage 2 (leaving the worktree untouched) and offer: **(A)** manual fallback prompt + hex tokens, **(B)** temporary `VectorDrawable`/existing drawable to unblock code, or **(C)** wait for quota refresh.

## 4. Folder Policy, Batch Caps & Android Quality Gates

| Folder | Content | Convert to `res/drawable/`? |
| :--- | :--- | :---: |
| `docs/design/concepts/` | Project-wide directional concepts (`build-brief`) | **NO** *(reference in `DESIGN.md`)* |
| `docs/features/<id>/ui/screens/` | Full-screen layout mockups / Stitch exports | **NO** *(forbidden in `res/`)* |
| `docs/features/<id>/ui/resources/` | Raw PNG/JPEG art (1K RGBA transparent) | **YES** → optimized `.webp` |
| `<ui-module>/src/main/res/drawable/` | `ic_<name>.webp`, `img_<name>.webp`, `ic_<name>.xml` | **Final APK output** |

| Guardrail | Hard Rule | Rationale |
| :--- | :--- | :--- |
| **Batch size** | **1–3 images per batch** *(not per feature)* | Prevents `429` throttling; a 6-asset feature runs as 2 sequential batches of 3. |
| **Iterations per asset** | **1 generation + max 1 refinement** | Protects rolling 5h/weekly quota from runaway loops. |
| **Resolution** | **Max `1K` (1024px)** | Exceeds Android `xxxhdpi` needs without 4K token overhead. |
| **Transparency & Brand** | **RGBA transparent** + **`DESIGN.md` hex tokens** | Safe across light/dark/alert palettes; zero off-brand improvisation. |
| **Output size & A11y** | **`.webp` < 150 KB**; `contentDescription` reviewed | Lean APK; `null` for decorative art, `stringResource` for meaningful visuals. |

> **Templates & Commands:** Read [references/spec-and-conversion-guide.md](references/spec-and-conversion-guide.md) when drafting a `Visual Assets Plan`, building a fallback prompt, or converting PNGs to `.webp`.
