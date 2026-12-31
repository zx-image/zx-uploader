# ZX Uploader

Local client-side MP4 container patcher built for the ZX ecosystem.
All video inspection and container patching run directly inside the browser memory—no server upload, no login required, and no hidden watermarks or creator tags.

## Files
- `index.html` — Minimalist dark UI (ID/EN)
- `style.css` — Dark theme styles aligned with ZX brand
- `app.js` — File picker, metadata preview, local patching, and Blob download flow
- `patcher.js` — Local MP4 container patcher (`ZX Uploader`)
- `meta.js` — Local MP4/MOV metadata reader (`ZxMeta`)
- `vercel.json` — Static deployment & header configuration for Vercel

## Deploy via GitHub + Vercel
1. Extract this zip into a new GitHub repository (`zx-uploader`).
2. Push to `main`.
3. Import the repository in Vercel (Framework Preset: **Other** / static).
4. Click **Deploy**.
