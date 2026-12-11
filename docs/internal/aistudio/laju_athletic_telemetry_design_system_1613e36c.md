---
name: "LAJU — Athletic Telemetry"
description: "Dark-first athletic telemetry design system for LAJU, an Indonesian running analytics and adaptive 80:20 training coach PWA."
---

## Overview

LAJU is a mobile-first running analytics and adaptive 80:20 training coach built for runners who train by heart rate and objective physiological telemetry. The interface pairs a deep obsidian canvas with crisp 1px structural borders, Electric Lime highlights for optimal aerobic work, and strictly tabular monospace numerals for every pace, heart-rate, and workload metric.

## Colors

The palette is dark-first and engineered for high-glare outdoor legibility and late-night post-run analysis. Surface hierarchy relies on subtle step-ups from Deep Obsidian Slate (`#0B0F17`) to Elevated Dark Navy (`#141B29`) and Nested Inset (`#1B2436`) bounded by crisp 1px `#1E293B` hairlines.

- **Primary (Electric Lime / Volt):** Brand anchor, primary CTAs, active navigation, and the 80% Easy / Optimal training zone.
- **Secondary (Warm Amber):** 20% Quality intensity sessions, caution states, and shoe mileage warnings.
- **Recovery / Info (Sky Cyan):** Sleep readiness, recovery cues, and backup reminders.
- **Danger (Coral Red):** Deload alerts, high ACWR fatigue, and low-readiness warnings.

```yaml
colors:
  surface: "#0B0F17"
  on-surface: "#F8FAFC"
  surface-card: "#141B29"
  on-surface-card: "#F8FAFC"
  surface-inset: "#1B2436"
  on-surface-inset: "#F8FAFC"
  border-subtle: "#1E293B"
  text-secondary: "#94A3B8"
  text-muted: "#64748B"

  primary: "#A3E635"
  on-primary: "#0B0F17"
  primary-tint: "#121F00"
  on-primary-tint: "#D4FF93"
  primary-border: "#334F00"

  secondary: "#F59E0B"
  on-secondary: "#0B0F17"
  secondary-tint: "#2A1700"
  on-secondary-tint: "#FFDDB8"
  secondary-border: "#653E00"

  info: "#38BDF8"
  on-info: "#0B0F17"
  info-tint: "#001E2C"
  on-info-tint: "#C4E7FF"
  info-border: "#004C69"

  danger: "#FF5449"
  on-danger: "#0B0F17"
  danger-tint: "#410002"
  on-danger-tint: "#FFDAD6"

  zone-1: "#64748B"
  zone-2: "#38BDF8"
  zone-3: "#10B981"
  zone-4: "#F59E0B"
  zone-5: "#F43F5E"
```

## Typography

**Plus Jakarta Sans** (400, 600, 700) handles all Indonesian UI copy, headings, and navigation labels with clean geometric clarity. **JetBrains Mono** handles every telemetry numeral—pace (`MM:SS /km`), heart rate (`bpm`), distance (`km`), Sleep Score, Efficiency Factor (EF), and ACWR—always rendered with `tabular-nums` so columns and live metrics never jitter.

```yaml
typography:
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: -0.2px
  title-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-xs:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-xl:
    fontFamily: "JetBrains Mono"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: -0.5px
    fontFeature: "tnum"
  mono-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: -0.3px
    fontFeature: "tnum"
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
    fontFeature: "tnum"
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0px
    fontFeature: "tnum"
```

## Layout & Spacing

Mobile-first `390px` fluid container with `16px` horizontal page padding, a `56px` sticky top header (`bg-surface/90 backdrop-blur-md border-b border-border-subtle`), and a `72px` fixed bottom navigation bar (`bg-surface-card border-t border-border-subtle`) with 3 primary tabs: **Hari Ini**, **Jadwal**, and **Statistik**. Cards use `16px` internal padding and `12px`–`16px` vertical rhythm.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
```

## Elevation & Depth

No drop shadows or ambient glow blobs. Depth is strictly structural: `#0B0F17` canvas → `#141B29` elevated cards → `#1B2436` nested inset subcards, each separated by a crisp `1px` `#1E293B` border. Active or semantic states use low-luminance tinted fills (`primary-tint`, `secondary-tint`, `info-tint`, `danger-tint`) paired with matching semantic borders.

## Shapes

Cards use `16px` (`rounded-lg`), nested inset subcards and inputs use `12px` (`rounded-md`), chips and badges use `9999px` (`rounded-full`) or `8px` (`rounded-sm`).

```yaml
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Fast, mechanical telemetry transitions (`120ms` ease-out for button taps, tab switches, and completion checkboxes; `220ms` cubic-bezier for bottom sheets and modals). Nothing bounces or loops decoratively.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

All UI text, labels, dates, and coaching copy are strictly in concise, natural Indonesian.

- **Tone:** Direct, data-grounded, encouraging without fluff.
- **Action Labels:** Clear verb phrases (`Upload .FIT / Catat Lari`, `Atur / Lihat Jadwal`, `Terima & Naikkan Volume`).
- **Telemetry Formatting:** Pace in `MM:SS /km`, heart rate in `bpm`, distance in `km`, Indonesian date abbreviations (`Sen`, `Sel`, `Rab`, `Kam`, `Jum`, `Sab`, `Min`; `6 Des`, `17 Jan 2027`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
