# ChatBook Studio (Cloudflare Workers + R2 Edition)

Ready for direct deployment with `npx wrangler deploy` on Cloudflare Workers.

## Structure
- `wrangler.jsonc` — Cloudflare Worker & Static Assets configuration
- `worker.js` — Handles `/api/upload`, `/media/*`, and serves `public/index.html`
- `public/index.html` — Complete browser-based ChatBook Studio app
