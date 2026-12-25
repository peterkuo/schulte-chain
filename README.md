# Schulte Chain

Live site: https://peterkuo.github.io/schulte-chain/
Public directory: https://peterkuo.github.io/webApps/

A minimalist offline Schulte table and 60-second endless number chain trainer designed for zero-jitter visual focus and millisecond PB tracking.

## Features

- **Classic Schulte Grid (`3×3`, `4×4`, `5×5`)**: tap `1` through `N` in order. The millisecond timer starts the instant you tap `1`, with error counting and an inline SVG PB history curve.
- **Endless Chain (`4×4 · 60s`)**: tapping `1` immediately refills that exact cell with `17`, tapping `2` refills with `18`, and so on. Race 60 seconds to reach the highest number possible.
- **Zero-jitter monospace typography**: tabular monospace digits prevent shifting during millisecond updates and number transitions.
- **18 languages & offline-first**: automatic primary browser language detection, RTL layout support for Arabic, full Service Worker caching, and a single portable `offline.html` download (`Ctrl+S` / `⌘S`).
- **Privacy by default**: scores, PB curves, and preferences are stored only in your browser. Zero accounts, zero ads, zero runtime external CDNs.

## Platforms & Add to Home Screen

Works on phones, tablets, and desktops (touch, mouse, and keyboard `R` to reshuffle / `Enter` or `Space` to replay / `?` for help).

- **iPhone / iPad (Safari)**: open the live URL → tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome)**: open the live URL → tap **⋮** → **Install** or **Add to Home screen**.

## Updates & Offline Use

- **Browser**: checks for updates automatically when opened online.
- **Installed Home Screen app**: updates only when you open **?** and tap **Check for updates and install**, taking effect on next launch.
- **Offline HTML file**: fixed snapshot that never updates itself even online. Download a fresh copy from **?** after updating.

## Limitations & Privacy

- Switching apps or locking your screen pauses rendering and may affect timed runs or audio playback.
- Only online visits to `https://peterkuo.github.io/schulte-chain/` send one cookieless page view to `https://taione.goatcounter.com/count` with a fixed path and title (no query params, scores, or inputs). Local, offline, and downloaded HTML copies never send analytics.
- The **Report issue / suggestion / wish** link inside **?** opens only when clicked and passes no personal data or scores.

## Author & License

Written under the pen name **TaiOne**, which sounds like Taiwan. I hope these little tools make your day a bit easier and bring Taiwan a little closer to your heart.

Released under the [MIT License](./LICENSE).

## Local Development

```sh
node tools/icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/preview.mjs
node tools/smoke.mjs
```
