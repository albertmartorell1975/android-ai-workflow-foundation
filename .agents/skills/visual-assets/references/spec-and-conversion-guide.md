# Visual Assets — Spec Template, Prompt Recipe & WebP Conversion

## 1. `spec.md` §4 Table Template (`workflow-planner`)

Include this block under `§4 UI/UX & Visual Assets` **only** when a feature introduces or modifies graphic assets:

```markdown
### Visual Assets Plan
| Asset | Role | Engine | Raw Path | Android Output | Background / Palette |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ic_offline_cloud` | Standard 24dp UI icon | Material / VectorDrawable XML | N/A | `Icons.Rounded.CloudOff` | Dynamic `onSurfaceVariant` tint |
| `img_offline_empty` | Empty-state illustration | Nano Banana (1K, Batch 1/1) | `docs/features/<id>/ui/resources/img_offline_empty.png` | `res/drawable/img_offline_empty.webp` | RGBA transparent · `DESIGN.md` primary `#4A627A` |
```

## 2. Prompt Recipe (Nano Banana & Manual Fallback)

Always inject exact tokens from `DESIGN.md` and pass existing brand references (`ImagePaths`) when available:

```text
Subject: [concise visual subject, single isolated object/illustration]
Style: [match DESIGN.md aesthetic, e.g., clean Material 3 flat/atmospheric illustration]
Palette: Primary [#HEX], Accent [#HEX], Neutral [#HEX] (strictly from DESIGN.md)
Background: Transparent RGBA PNG (no rectangular card, no text labels, no watermarks)
Output: 1K (1024x1024), centered with 10% safe margin for Android scaling
```

### Multi-Provider Manual Fallback Card (Cursor / Claude Code without image backend)

When no native or MCP image backend is available, pause cleanly and output:
- **Target path:** `docs/features/<feature-id>/ui/resources/<asset_name>.png`
- **Specs:** `1024x1024` (1K), transparent RGBA PNG
- **Ready-to-paste prompt:** *(filled recipe above)*
- **Resume action:** Reply *"assets ready"* once the PNG is saved so `workflow-implementer` can convert to `.webp` and execute Stage 2.

## 3. Android WebP Conversion (`workflow-implementer`)

Convert **only** approved files from `docs/features/<feature-id>/ui/resources/` (never `ui/screens/`):

- **Layer-Based target:** `app/src/main/res/drawable/<ic_|img_><name>.webp`
- **Feature-First target:** `<feature>/presentation/src/main/res/drawable/<ic_|img_><name>.webp` (or `core/designsystem/src/main/res/drawable/` if shared)

```bash
# Lossy WebP with alpha (recommended for rich illustrations, target < 150 KB)
cwebp -q 85 -alpha_q 95 docs/features/<id>/ui/resources/<name>.png -o app/src/main/res/drawable/<name>.webp

# Lossless WebP (recommended for crisp flat logos / sharp edges)
cwebp -lossless docs/features/<id>/ui/resources/<name>.png -o app/src/main/res/drawable/<name>.webp
```

If `cwebp` is not installed locally, use Android Studio (**Right-click PNG → Convert to WebP**) or an equivalent build-time/Node encoder (`sharp`), then verify file size is `< 150 KB` and clean up any temporary unreferenced raster duplicates in `res/drawable/`.
