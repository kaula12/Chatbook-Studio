# Hyperframes Composition Brief: ChatBook Studio

## Objective
Create a 20-second, polished launch video for **ChatBook Studio** showing how an Instagram/WhatsApp `.zip` export becomes a printable, full-bleed keepsake book with custom covers, floral borders, scannable Cloudflare R2 video/voice-note QR codes, and scattered Polaroid memories pages.

## Output
- Composition directory: `brag-output/composition/`
- Rendered video: `brag-output/brag.mp4`
- Poster frame: `brag-output/brag.jpg` (target settled timestamp: `14.60s`)
- Format: landscape — `1920x1080` at 30fps
- Duration: `20s`

## Source Material
- Project root: `.`
- Primary files read: `public/index.html`, `worker.js`, `wrangler.jsonc`, `README.md`
- Product name: `ChatBook Studio`
- Tagline / strongest claim: `Turn your chats into a book you can hold.`
- Key UI / visual moments to recreate:
  - Top bar (`CB` badge, `ChatBook Studio`, `Cloudflare R2 Ready` pill, `Saved ✓` pill, workspace tabs `Cover`, `Dedication & Blank Page`, `Chat`, `Memories`, `Import ZIP / Chat`, `Print / Save A5 PDF`)
  - 2-page A5 chat spread with Maya & Marcus's built-in sample messages, date pills, compact Shared Reel QR card, and Voice Note QR card (`Scan QR to play`)
  - Real SVG edge patterns (`Botanical Vines`, `Rose Gold Frame`, `Lavender Daisies`), Lined Dedication page with Dedication Video QR card, and Memories Scrapbook page with scattered washi-taped Polaroids
- Grounded copy that must appear verbatim:
  - `ChatBook Studio`
  - `Cloudflare R2 Ready`
  - `Import ZIP / Chat`
  - `Print / Save A5 PDF`
  - `Our Chat Story`
  - `Instagram Memories • 2026`
  - `For every late-night laugh, voice note, and memory we never want to lose.`
  - `Our Favorite Memories`
  - `Scan QR to play`
- Privacy rule: Use ONLY the fictional sample characters `Maya` & `Marcus` from `loadSampleChat()`. Never include real user names or exports.

## Creative Direction
- Tone preset: `polished`
- Creative direction: warm editorial keepsake film
- Interpretation: Calm, tactile editorial pacing. Fast-in entrances followed by generous settled holds so every line and UI detail is effortlessly readable. No generic SaaS buzzwords or flashy gimmicks.
- Angle: Turn years of late-night chats trapped in a ZIP archive into a real full-bleed book with scannable video & voice-note QR codes.
- Hook: `"Thousands of late-night texts."` / `"Trapped in a ZIP file."`
- Outro / punchline: `ChatBook Studio` — `"Turn your chats into a book you can hold."`
- Avoid:
  - Generic SaaS language ("streamline your workflow", etc.)
  - Abstract filler visuals or equalizer bars
  - Unrelated visual redesign

## Visual Identity
- Workspace background: `#efece8`
- Book paper background: `#faf6f0` (Warm Ivory) & `#ffffff`
- Primary text: `#1f1d1b`
- Muted text (WCAG AA compliant): `#57514c`
- Brand accent: `#6d1b7b` (plum), `#4a0e54` (deep plum), `#f5e6f8` (blush tint)
- Cloud ready badge: `#ecfdf5` bg / `#065f46` text / `#a7f3d0` border
- Display font: `'Playfair Display', Georgia, serif`
- Body/UI font: `'DM Sans', system-ui, sans-serif`
- Polaroid caption font: `'Caveat', cursive`
- All colors expressed as sRGB hex / `rgba()` (no `oklch()`) so WCAG contrast auditing in `hyperframes check` inspects every text node accurately.

## Storyboard
Use `brag-output/brag-plan.md` as the creative contract.

Scene summary:
1. **Hook** (`0.00s → 3.82s`, `3.82s`) — Warm Ivory + Botanical Vines frame; `"Thousands of late-night texts."` → `"Trapped in a ZIP file."` → `instagram-archive.zip` chip at `2.19s`.
2. **Live App Flow** (`3.82s → 8.74s`, `4.92s`) — ChatBook Studio window; cursor clicks `Import ZIP / Chat` at `4.91s`, progress fills, 2-page A5 spread opens at `6.00s` with Maya & Marcus chat bubbles, Shared Reel QR card, and Voice Note QR card.
3. **Keepsake Trio** (`8.74s → 15.84s`, `7.10s`) — `"More than chat logs. A keepsake book."` above 3 tactile A5 book pages arriving on beats: Front Cover (`8.74s`), Lined Dedication + Video QR (`10.93s`), Memories Scrapbook Polaroids (`13.11s`).
4. **Outro** (`15.84s → 20.00s`, `4.16s`) — Lavender Daisies full-bleed frame; `CB` + `ChatBook Studio`, tagline `"Turn your chats into a book you can hold."` at `17.47s`, capability line at `18.02s`.

## Audio
- Audio role: warm bed with sparse, motion-matched tactile accents
- Music: `assets/music/happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` (109.96 BPM, `data-volume="0.32"`, `data-track-index="10"`, smooth fade-out `18.50s → 20.00s`)
- Music cue source: `<skill-dir>/assets/music/cues/happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.json`
- Strong cue locks: `8.74s` (Cover reveal), `13.11s` (Memories Polaroids arrival), `17.47s` (Final tagline payoff)
- Beat-grid hits: `2.19s` (ZIP chip), `4.91s` (Import click), `6.00s` (Spread reveal), `10.93s` (Dedication page), `18.02s` (Capability line)
- SFX selected (all low/medium HF risk per `sfx-analysis.md`):
  - `assets/sfx/interface/click_003.ogg` at `4.91s` (`data-track-index="11"`, `data-volume="0.65"`)
  - `assets/sfx/impact/impactSoft_medium_001.ogg` at `8.70s` (`data-track-index="12"`, `data-volume="0.65"`)
  - `assets/sfx/casino/card-slide-1.ogg` at `13.06s` (`data-track-index="13"`, `data-volume="0.62"`)
  - `assets/sfx/impact/impactBell_heavy_000.ogg` at `17.42s` (`data-track-index="14"`, `data-volume="0.68"`)
- Audio-reactive treatment: gentle editorial card-glow / warmth modulation driven cleanly by the beat pulse (no waveform/equalizer visuals; if Python extraction is unavailable, deterministic beat-phase warmth breathing keeps the visual layer alive without blocking render).
