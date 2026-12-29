---
name: compose-modifier-and-layout-style
description: Use when writing or reviewing Jetpack Compose layout APIs, modifier parameters, modifier chain construction, hardcoded root layout decisions, or layout wrappers around a single conditional.
---

# Compose modifier and layout style

## Core Principle

A composable that emits layout describes **structure** (what's inside); its **parent** owns placement (position, size, alignment, padding).

## When to Use

- A `@Composable` emitting layout (`Box`, `Column`, `Row`, `LazyColumn`, `Text`, `Image`, `Surface`, `Card`, `Layout`, etc.) lacks a `modifier` parameter, ignores it, applies it to a child, or hardcodes `.fillMaxWidth()` / `.padding(...)` on its root.
- Stepwise `var m = Modifier; m = m.padding(...)` reassignments.
- A `modifier = ...` argument with 3+ chained calls on one line.
- A layout whose only content is a single `if`.

## Rules & Invariants

1. **Declare `modifier` (§1):** For composables emitting layout, declare `modifier: Modifier = Modifier` after required parameters and before content/lambda parameters. Name it exactly `modifier` (not `mod`, `m`, or `wrapperModifier`).
2. **Apply to root, first (§2):** Apply the caller's `modifier` to the outermost layout node's `modifier` parameter, **before** any intrinsic modifiers (`modifier = modifier.clip(CircleShape).size(48.dp)`, never `Modifier.x().then(modifier)`). Earlier segments wrap outer, so callers can override defaults.
3. **No hardcoded root layout decisions (§3):** Do not put `.fillMaxWidth()`, `.padding(...)`, or `.height(...)` on the root. **Identity carve-out:** keep modifiers that define what the component *is* (e.g., `Avatar`'s `.clip(CircleShape).size(48.dp)`). Test: could a caller want it without that modifier? If yes, push it out. If no, keep it *after* the caller's `modifier`.
4. **One fluent `val` chain (§4):** Never mutate `var m = Modifier` step-by-step (with or without `.then()`). Build one fluent chain on `val`, or inline for 1–2 calls. Splice conditions inline with `.then(if (selected) Modifier.background(...) else Modifier)` (`Modifier` is the identity element).
5. **Multiline at 3+ calls (§5):** For a parameter named `modifier`, chains with **3 or more** chained calls use one call per line, indented beneath the value. 1–2 calls stay on one line (threshold is call count, not character length). Other fluent arguments are out of scope.
6. **Hoist single conditionals (§6):** When a layout's *only* content is one `if`, move the `if` outside the layout. **Carve-outs (leave as-is):**
   - Container passes visual/layout semantics (`modifier`, `contentAlignment`, `horizontalArrangement`, `verticalAlignment`).
   - The `if` has sibling composables inside the layout.
   - `if ... else ...` where both branches emit composables.
7. **Measure-phase constraint decoration (§7):** When composable B must match composable A's measured size, do **not** read the captured size in B's composable body (`Modifier.height(state.dp)`). Capture on A via `onSizeChanged` and apply on B inside `Modifier.layout` (clamped with `.constrain(incoming)`), so only layout invalidates. Use a fixed-height composition fallback only while the captured value is `0`.

## Quick Reference

| Symptom | Fix |
|---|---|
| Layout composable has no `modifier` param (§1) | Add `modifier: Modifier = Modifier`; pass to root |
| Wrong name (`mod`, `wrapperModifier`) (§1) | Rename to `modifier` |
| `modifier` unused or passed to a child (§2) | Move to outermost layout node |
| `Modifier.x().y().then(modifier)` (§2) | Reorder: `modifier = modifier.x().y()` |
| Hardcoded `.fillMaxWidth()` / `.padding(...)` on root (§3) | Move to callers (unless intrinsic identity) |
| `var m = Modifier; m = m.xxx()` or `.then(Modifier.xxx())` (§4) | Single fluent `val` chain or inline |
| Conditional modifier forcing `var` (§4) | `.then(if (c) Modifier.x() else Modifier)` |
| `modifier = modifier.a().b().c()` on one line (§5) | One call per line, indented under value |
| `Layout { if (cond) X() }` with no container args/siblings (§6) | Hoist `if` outside layout |
| `Box(modifier = ...) { if (cond) X() }` or `if/else` both emitting (§6) | Leave as-is |
| Sibling reads `Modifier.height(state.dp)` from another row's measurement (§7) | Capture via `onSizeChanged`; apply via `Modifier.layout` |

## When NOT to Apply

- Non-layout composables (e.g., `@Composable fun computeColor(): Color` or `@ReadOnlyComposable` accessors).
- `@Preview` functions and test-only composables (`*Test` sources called only from `setContent`).
- Rare framework-level internal layout primitives with required leading `modifier`.
- Imperatively assembled animation modifiers (e.g., `Animatable`) where a chain hurts readability.
- Slot APIs storing modifiers in a data class or builder.
- Test composables pinning specific recomposition shapes.

Do **not** skip §1–§3 because a composable is `internal`, currently single-use, small, or because sibling functions lack `modifier` (fix opportunistically).

## Red Flags During Review

| Thought | Reality |
|---|---|
| "Internal / single-use / tiny — skip `modifier`" | Adding `modifier: Modifier = Modifier` is cheap once; retrofitting callers costs per caller. |
| "Matching siblings without `modifier`" | Don't spread an anti-pattern. |
| "Parent always wants `.fillMaxWidth()`" | Then the parent passes it; don't lock out future callers. |
| "Need `var` for conditional modifiers" | Use `.then(if (c) Modifier.x() else Modifier)`. |
| "3 calls fits on one line" | 3 calls is the multiline threshold. |
| "Keep `Column { if (cond) ... }` for symmetry" | Hoist the `if` so the container doesn't exist when false. |

## References

- **For before/after Kotlin examples of rules §1–§7 and `decorateMeasureConstraints`:** read [references/modifier-examples.md](references/modifier-examples.md).

## Related

- [`compose-slot-api-pattern`](../../catalog/compose-slot-api-pattern/SKILL.md) — slot parameters for reusable composables.
- [`compose-state-deferred-reads`](../../catalog/compose-state-deferred-reads/SKILL.md) — cross-phase back-writes and deferred measurement reads.
