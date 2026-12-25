---
name: CoachRunner web
description: Warm light canvas, one strong pink, big numbers, built for a phone outdoors.
colors:
  primary: "oklch(60% 0.211 8)"
  primary-foreground: "oklch(98% 0.01 85)"
  background: "oklch(98% 0.008 85)"
  foreground: "oklch(22% 0.02 255)"
  card: "oklch(99% 0.006 85)"
  secondary: "oklch(94% 0.01 85)"
  muted-foreground: "oklch(52% 0.03 255)"
  accent: "oklch(94% 0.03 8)"
  destructive: "oklch(62% 0.2 30)"
  success: "oklch(60% 0.16 150)"
  warning: "oklch(80% 0.12 90)"
  info: "oklch(60% 0.14 220)"
  border: "oklch(88% 0.01 85)"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "clamp(2rem, 4.2vw, 3rem)"
    fontWeight: 700
    lineHeight: 1.15
  headline:
    fontSize: "clamp(1.4rem, 2.4vw, 1.9rem)"
    fontWeight: 650
    lineHeight: 1.3
  body:
    fontFamily: "Inter, system-ui, sans-serif"
  body-rtl:
    fontFamily: "Heebo, system-ui, sans-serif"
  label:
    fontSize: "0.85rem"
    fontWeight: 600
    letterSpacing: "0.08em"
rounded:
  athletic-sm: "0.6rem"
  lg: "0.85rem"
  athletic-md: "1rem"
  athletic-lg: "1.6rem"
  athletic-xl: "2.2rem"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "2.5rem"
  2xl: "4rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    padding: "8px 16px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
---

# Design System: CoachRunner web

Last updated: 2026-12-25. Taken from `v0/app/globals.css`, `v0/tailwind.config.ts` and `v0/components/ui/`. If this page and the code disagree, the code is right: fix this page in the same PR. The iPhone app has its own `DESIGN.md` in its own repo; do not copy values between them.

## Overview

A warm, light screen with one strong color and large, readable numbers. It should feel like a coach who gives you one clear instruction. Phone first: design at 390 px wide, then let desktop breathe. A dark theme exists behind the `.dark` class; both themes use the same token names.

## Colors

- **CoachRunner pink** (`--primary`, brand value `#E03068`): the start button, the selected tab, progress. It measures about 4.4:1 against white, so use it for fills, icons and text of 19 px bold or larger, not for small text. The default button still puts smaller white text on pink; do not copy that into new pieces.
- **Warm paper** (`--background`, `--card`): the canvas. Tinted, never pure white or black.
- **Ink** (`--foreground`): titles, numbers, body. `--muted-foreground` for help text; nothing lighter for words.
- **Status**: `--success`, `--warning`, `--error`, `--info`. These have no Tailwind class; write `oklch(var(--success))`. Always with a word or an icon. Easy and recovery days are not warnings.
- The gradient, glow and `neon` utilities are old accents. Do not add new uses.

Use token classes (`bg-primary`, `text-muted-foreground`). No new hex values in components.

## Typography

Inter for English, Heebo for Hebrew; the language switches the font. One large number or title leads a screen. Use the `text-display-*`, `text-heading-*` and `text-label-*` utilities. Uppercase is for short labels only, never sentences, and does nothing in Hebrew.

## Elevation

Nearly flat: a thin border and a small shadow on cards. Space and size show what matters, not depth.

## Components

- **Buttons** (`ui/button.tsx`): the default is 40 px high, so give main actions on a phone at least 44 px. Start, pause and finish are much larger. Finishing or discarding a run takes a deliberate step.
- **Cards** (`ui/card.tsx`): one idea each. Never a card inside a card.
- **Charts and maps**: load only when needed, with one sentence that says what they show.
- **States**: loading, empty, offline and error are designed, not left over. "No runs yet" says what to do next.
- **Motion**: 120 to 520 ms, eased out, no bounce. Reduced motion is already handled in `globals.css`; keep it.

## Do's and Don'ts

- **Do** put today's workout and its action at the top.
- **Do** check every change at phone size (`verify` skill).
- **Do** give units with every number, in the runner's own units.
- **Don't** add a metric because the data exists.
- **Don't** use red for a slow or short run.
- **Don't** copy a screen from another product.
