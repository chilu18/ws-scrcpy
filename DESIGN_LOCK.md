# DESIGN LOCK

Last updated: 2026-03-16
Project: `ws-scrcpy` Sally Lab custom UI

This file locks the current stable UI state so future edits do not break layout, theme parity, or the Samsung device shell integration.

## Scope

This design lock covers:
- the 3-column Sally Lab UI shell
- the device panel and Samsung phone overlay integration
- theme-specific device assets and geometry
- the composer/model selector presentation

This file does **not** define server logic, ADB protocol behavior, or ws-scrcpy transport internals.

## Stable UI Architecture

The application must remain a 3-column layout:
1. left sidebar
2. center chat/composer panel
3. right device panel

Do not collapse these into a different structure without explicit approval.

## Critical DOM Contract

The device column currently relies on this contract:

```html
<aside id="device-panel" class="device-panel right-panel">
  <div class="device-meta-hidden" aria-hidden="true"></div>
  <div class="device-mirror-panel">
    <div id="lab-device-stage" class="device-body lab-device-stage"></div>
  </div>
  <div class="device-panel-meta"></div>
  <div class="metadata-grid device-info-strip device-meta-grid"></div>
</aside>
```

Inside the wrapped device view, the stable shell contract is:

```html
<div class="phone-frame-wrap device-frame-wrap">
  <div id="phone-frame">
    <div id="phone-screen" class="phone-screen-area"></div>
    <img class="phone-frame-overlay" />
  </div>
</div>
```

## Non-Negotiable Rules

### 1. Stream Mount
- `#lab-device-stage` is the **stream mount only**.
- Do not style `#lab-device-stage` as hardware.
- Do not add borders, fake bezels, hardware shadows, or camera pseudo-elements to `#lab-device-stage`.

### 2. Screen Clipping
- `.phone-screen-area` is the **only** clipping mask for the live stream.
- The stream children may fill this area, but they must not define separate shell chrome.

### 3. Decorative Overlay
- `.phone-frame-overlay` is decorative only.
- It must remain `pointer-events: none`.
- The overlay must never block touch/click input to the stream.

### 4. No Double Shells
- Do not render a CSS frame under the Samsung PNG overlay in any theme.
- If the overlay is active, the frame wrapper must be transparent and borderless.

### 5. No Root Asset Guesses
- Device overlay assets must be bundled through webpack imports in TypeScript.
- Do **not** hardcode root-relative image URLs like `/device-kits/...`.

## Device Assets

Bundled Samsung overlay assets:
- Light mode: `src/public/device-kits/samsung-galaxy-s10-plus/Device/Samsung Galaxy S10+ Prism White.png`
- Dark mode: `src/public/device-kits/samsung-galaxy-s10-plus/Device/Samsung Galaxy S10+ Prism Black.png`

These are the active shell assets. Do not replace them casually.

## Theme Lock

### Light Mode
- Background token family remains warm, light, and neutral.
- The Samsung device shell must use the **Prism White** PNG overlay.
- The old CSS frame must be fully neutralized in light mode.

### Dark Mode
- The Samsung device shell must use the **Prism Black** PNG overlay.
- Legacy pseudo-elements that draw fake punch holes or rim overlays must remain disabled.

## Current Screen Geometry Lock

These values are now the stable baseline.

### Light Mode Device Fit
- `#phone-frame` width: `280px`
- aspect ratio: `1640 / 3340`
- `.phone-screen-area`:
  - `top: 4.30%`
  - `right: 5.90%`
  - `bottom: 4.10%`
  - `left: 5.90%`
  - `border-radius: 18px`

### Dark Mode Device Fit
- `#phone-frame` width: `280px`
- aspect ratio: `1640 / 3340`
- `.phone-screen-area`:
  - `top: 4.49%`
  - `right: 6.10%`
  - `bottom: 4.49%`
  - `left: 6.10%`
  - `border-radius: 20px`

Do not change these values unless you are intentionally tuning overlay alignment.

## Device Panel Geometry Lock

The device module should remain visually aligned between themes.

Stable geometry:
- `#device-panel` top/bottom padding: `20px`
- device panel gap: `10px`
- `.phone-frame-wrap` / `.device-frame-wrap` max width: `320px`
- metadata max width: `300px`

## Sidebar / Composer Lock

### Model Selector
Current stable presentation:
- visible OpenAI labels:
  - `GPT-5.4`
  - `GPT-4.5`
  - `GPT-4o`
- the selector uses a **brain** icon
- underlying model values remain unchanged for logic

### Composer
- do not break the current card structure
- do not reintroduce light/dark contrast regressions
- do not change send/model selector behavior unless explicitly requested

## Forbidden Selectors / Patterns

Do not reintroduce any of the following on the stream mount or stage:
- `#lab-device-stage::before`
- `#lab-device-stage::after`
- `.device-body::before`
- `.device-body::after`
- borders on `#lab-device-stage`
- box-shadows on `#lab-device-stage`
- fake camera circles or punch-hole simulation on stage nodes

Do not use:
- PNG wrapped in fake SVG as a production shell path
- root-relative unbundled device asset URLs
- simultaneous CSS shell + PNG shell in the same theme

## Change Protocol For Future Agents

If changing the device shell:
1. change one theme at a time
2. do not touch column proportions
3. do not touch ws-scrcpy logic
4. verify overlay asset loads from the bundled build
5. verify `#lab-device-stage` remains stream-only
6. compare against both full UI and close-up phone screenshots

If changing layout:
1. do not touch device shell selectors
2. do not mix composer/sidebar/device changes in one pass

## Verification Checklist

Before shipping UI changes, verify:
- light mode full-page screenshot
- dark mode full-page screenshot
- light mode phone close-up
- dark mode phone close-up
- stream remains interactive
- no broken image icon
- no double shell
- no fake hardware layered on top of the real PNG
- model selector still shows `GPT-5.4` with brain icon

## Build / Deploy

Current remote project path:
- `/home/hs-chilu/android-lab/ws-scrcpy`

Standard build command:
```bash
npm run dist
```

Standard restart command:
```bash
systemctl --user restart ws-scrcpy
```

## Final Rule

If the Samsung shell path is working, do not rewrite it experimentally in place.
Use additive, isolated changes and keep a clean rollback path.
