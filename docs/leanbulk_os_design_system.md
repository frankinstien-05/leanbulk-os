---
name: "LeanBulk OS — Swiss Editorial Performance Lab"
description: "Crisp archival paper and carbon ink surfaces, bold grotesque typography, hairline architectural borders, tactile hard-offset shadows, and tabular telemetry for an installable PWA fitness tracker."
---

## Overview

LeanBulk OS embodies a **Swiss Editorial Performance Lab** aesthetic: crisp archival paper and carbon ink surfaces, bold grotesque display headers, hairline architectural grids, tactile hard-offset shadows, and high-legibility tabular telemetry. Designed for dedicated athletes running a structured lean bulk alongside a 9–5 schedule, every interaction feels like a physical lab instrument—crisp, immediate, and rewarding, with zero generic purple/blue AI gradients, zero glassmorphism bloat, and zero decorative fluff.

## Colors

Dual-theme system pairing **Warm Archival Paper** in Light Mode with **Carbon Ink** in Dark Mode. Accent signals are reserved strictly for meaning: International Editorial Red for primary CTAs, streaks, and S-Rank stamps; Forest Green for completed habits and on-track targets; Amber for budget or weight pace warnings; and Danger Red for over-budget or missed critical blocks.

```yaml
colors:
  light:
    canvas: "#F5F3EE"
    on-canvas: "#141413"
    surface: "#FFFFFF"
    on-surface: "#141413"
    subtle: "#EDEAE2"
    on-subtle: "#141413"
    border-ink: "#1A1917"
    muted: "#5C5A54"
    primary: "#D9381E"
    on-primary: "#FFFFFF"
    success: "#1C6E42"
    on-success: "#FFFFFF"
    warn: "#B86B00"
    on-warn: "#141414"
    danger: "#C62828"
    on-danger: "#FFFFFF"
  dark:
    canvas: "#121210"
    on-canvas: "#F2EFE9"
    surface: "#1A1A17"
    on-surface: "#F2EFE9"
    subtle: "#24231F"
    on-subtle: "#F2EFE9"
    border-ink: "#3A3832"
    muted: "#A39F95"
    primary: "#FF5436"
    on-primary: "#121210"
    success: "#34D399"
    on-success: "#121210"
    warn: "#FBBF24"
    on-warn: "#121210"
    danger: "#F87171"
    on-danger: "#121210"
```

## Typography

Three-font Swiss editorial hierarchy: **Space Grotesk** for bold uppercase or tight-tracked display and section headers, **Inter** for clean UI copy and form cues, and **JetBrains Mono** with `tabular-nums` for all XP, weights, calories, macros, timers, and currency.

```yaml
typography:
  display-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 40px
    letterSpacing: -0.02em
    fontFeature: "'tnum' 1"
  display-lg-mobile:
    fontFamily: "JetBrains Mono"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: -0.02em
    fontFeature: "'tnum' 1"
  headline-lg:
    fontFamily: "Space Grotesk"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.025em
  headline-lg-mobile:
    fontFamily: "Space Grotesk"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.025em
  headline-md:
    fontFamily: "Space Grotesk"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 22px
    letterSpacing: -0.015em
  headline-md-mobile:
    fontFamily: "Space Grotesk"
    fontSize: 16px
    fontWeight: 700
    lineHeight: 20px
    letterSpacing: -0.015em
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  label-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.06em
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    fontFeature: "'tnum' 1"
```

## Layout & Spacing

Mobile-first **Fluid Grid** (`<768px`) with a maximum of 2 columns on KPI telemetry strips, expanding to a 4-column telemetry strip and left vertical Swiss editorial rail (`240px`) on desktop (`>=768px`). Generous `16px–20px` internal card padding on a strict `4px` base unit.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 20px
  section: 24px
  page-margin: 16px
```

## Elevation & Depth

Tactile **Bold Borders & Hard-Offset Shadows**: every card, input, and primary button carries a `1.5px solid` structural border (`#1A1917` light / `#3A3832` dark) paired with a crisp `3px 3px 0` hard-offset shadow (`#1A1917` light / `#000000` dark). Interactive buttons translate `(2px, 2px)` on `:active` while reducing shadow to `1px 1px 0`, mimicking a physical mechanical keycap. Never use blurry glassmorphism, `backdrop-blur`, or neon glow.

## Shapes

Sharp architectural corners (`2px` to `4px`). Avoid soft pill-shaped cards; reserve full rounding only for status indicator dots or circular completion rings.

```yaml
rounded:
  sm: 2px
  DEFAULT: 3px
  md: 4px
  full: 9999px
```

## Motion & Micro-interaction

Spring-driven physical feedback (`stiffness: 420, damping: 28` feel) for habit check-offs, floating `+XP` popups, animated SVG completion rings, geometric S-Rank rubber-stamp celebrations, and full-screen Editorial Level-Up poster overlays. Degrades gracefully to instant fades when `prefers-reduced-motion: reduce` is enabled.

```yaml
motion:
  keycap-press:
    duration: 90ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  habit-check:
    duration: 280ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  xp-float:
    duration: 650ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  sheet-enter:
    duration: 260ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  stamp-slam:
    duration: 320ms
    delay: 0ms
    timingFunction: cubic-bezier(0.18, 0.89, 0.32, 1.28)
```

## Voice & Content Strategy

Direct, telemetry-first performance lab copy. Micro-labels and section kickers use uppercase monospace (`S-RANK`, `SYNCED`, `UPPER B • INCLINE/LATS/ARMS`). Action labels use crisp verb phrases (`Finish Session`, `Confirm & Add to Today`, `Lock It In`). All numbers—XP, weights, calories, macros, timers, and currency—use tabular figures with explicit units.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`

## Do's and Don'ts

- **DO** use `1.5px solid` structural borders and `3px 3px 0` hard-offset shadows on primary cards and CTAs.
- **DO** use `tabular-nums` on all numeric telemetry, XP counters, weights, macros, and currency.
- **DON'T** use `backdrop-blur`, glassmorphism, soft ambient shadows, or purple/blue AI gradients anywhere.
- **DON'T** include any gym directory, gym shortlist, gym map links, or gym comparison table.
