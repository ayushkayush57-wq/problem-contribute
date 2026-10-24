# Fincaploan UI design system

Source of truth for tokens: `web/src/styles/index.css` (CSS variables + Tailwind `@theme`). Components: `web/src/components/ui`, `web/src/components/admin/kit.tsx`.

## Brand
Logo assets were cut from the supplied banner (`Fincaploan.com Fintech Logo Banner`) by luminance-to-alpha conversion, with no redrawing or distortion:
`web/src/assets/logos/fincaploan-logo-full.png` (symbol + wordmark + tagline), `fincaploan-symbol.png` (F + chart + arrow), `fincaploan-wordmark.png` (text only). Favicon / apple-touch / 512px icons in `web/public`. Use the wordmark at ≥ 20px height; use the symbol alone below that. A dark-background variant was not supplied; on dark surfaces place the logo on a white chip rather than recolouring it.

## Colour tokens (initial palette, sampled from the logo)
| Token | Value | Use |
|---|---|---|
| `brand` | #0866D9 | primary actions, links, focus ring |
| `brand-deep` | #123B78 | gradient end, active nav |
| `navy` | #102747 | headings |
| `accent` / `accent-deep` | #20C77A / #079B64 | success CTAs, "loan" half of the wordmark |
| `surface`, `surface-blue`, `surface-green` | #FFF, #F2F7FF, #EDFBF3 | page, subtle panels, positive panels |
| `ink` / `muted` | #344054 / #667085 | body / secondary text |
| `line` | #E4EAF2 | borders |
| `success` #067647, `warning` #B54708, `danger` #B42318 | | status text (AA on white) |
A `data-theme="dark"` override exists for surfaces/text; dark mode is not exposed in the UI yet.

Gradients are reserved for primary CTA buttons and hero accents. Cards, tables and forms are flat with a hairline border and a soft shadow (`shadow-card`).

## Typography
Headings: Plus Jakarta Sans (700–800). Body/UI: Inter. Financial figures use tabular numerals where aligned. Minimum body size 14px (admin tables) / 16px (customer pages).

## Components
Button (primary, accent, outline, ghost, danger, link; `loading` sets `aria-busy`), Card, Badge (tone + text, never colour-only), Skeleton (shimmer; disabled under reduced motion), TextField/TextAreaField/SelectField (label, hint, `aria-invalid`, `role=alert` errors), Modal/side drawer (Radix Dialog: focus trap, ESC, labelled), EmptyState, ErrorState (shows correlation id), DataTable (server pagination, skeleton rows, keyboard-activatable rows), ConfirmDialog (optional required reason), StatusBadge, PageHeader (sets `noindex` on admin pages).

## Motion
Library: `motion`. Allowed properties: opacity and transform. Durations 150–400 ms, staggered reveals ≤ 60 ms/step. Global `prefers-reduced-motion` rule collapses all CSS animation/transition; JS-driven animations (counters, reveals) must check `matchMedia('(prefers-reduced-motion: reduce)')` and render the final value immediately. No scroll-jacking, no looping decoration, nothing delays submission.

## Layout
Mobile-first. Public container max 1200px; admin max 1400px with a fixed 288px sidebar ≥ lg and a drawer below. Tables scroll horizontally inside their card (`min-w-[640px]`). Touch targets ≥ 40px.

## Accessibility rules
Skip link on every layout, visible focus ring (2px brand), semantic landmarks, labelled form controls, errors announced via `role=alert`, status conveyed in text, charts always paired with a table or text summary, AA contrast for text tokens.
