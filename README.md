# ZX Uploader

Local client-side MP4 container patcher and TikTok metadata checker built for the ZX ecosystem.

## Changelog
- **v1.8.2** — Removed `Aman` / `Sedang` / `Rawan` risk labels from engine cards and header; kept concise, neutral descriptions explaining how each engine works.
- **v1.8.1** — Refined `api/check.js` shadowban indicator: newly uploaded videos (< 24h) with `0` views are no longer flagged as `Shadowban = Yes`; they now display `Shadowban = No` with a `Baru Diunggah` / `Just Posted` chip.
- **v1.8.0** — Replaced native `<select>` engine dialog with custom matte in-page 2-column engine cards (no green active radio dot), added resolution & best-use explanations for all 6 engines, and added selectable `WebCodecs GPU` options (`1080p`/`720p`, `High`/`Crisp`/`Compact`, `Asli`/`-14 LUFS`/`-16 LUFS`).
- **v1.7.0** — Integrated multi-engine selector with 6 engines (`FastStart`, `WebCodecs GPU`, `Pro V4`, `V4 SLSR`, `Legacy Tail`, `ZX Classic`) and risk badges (`Aman` / `Sedang` / `Rawan`). Stripped all third-party watermarks, hooks, mentions, and branding tags. Kept our TikTok Checker (`v1.6.1`).
- **v1.6.1** — Removed `tikwm+mp4` source text from the Checker card, changed status label to `Shadowban = No` (green) / `Shadowban = Yes` (red) with shadowban explanation, added compact visibility chip and `Salin Ringkasan` action.
- **v1.6.0** — Added **TikTok Checker** (`api/check.js` serverless endpoint + `Checker` tab) with TikWM primary lookup, HTTP `Range` MP4 header inspection (FPS, codec, HDR), oEmbed fallback, short-URL resolution, edge/memory caching, and visibility indicator estimate. Preserved the clean single-column `v1.5.0` UI and MP4 patcher engine.
- **v1.5.0** — Clean single-column layout with white-to-silver hero gradient, ambient glow, clean subtitle, borderless cards, matte post-patch modal (no green dot), and cache-busting (`?v=1.5.0`).
