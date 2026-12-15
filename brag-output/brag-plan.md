# Brag Plan: ChatBook Studio

## What is this app?
ChatBook Studio turns Instagram, WhatsApp, and CSV chat exports into printable, full-bleed keepsake books—complete with custom front & back covers, floral edge patterns, scannable Cloudflare R2 QR codes for videos and voice notes, and scattered Polaroid memories pages.

## The angle
People have years of their favorite conversations, voice notes, and Reels trapped inside unreadable `.zip` data exports. ChatBook Studio turns that messy archive into a real book you can hold—and scan with your phone to play back the videos and voice notes right off the printed page.

## Hook (first 2–3 seconds)
Warm editorial ivory canvas framed by real botanical ink vines from the app:
- `"Thousands of late-night texts."`
- `"Trapped in a ZIP file."`
- A clean `instagram-archive.zip` chip lands underneath before transforming straight into the live studio.

## Key moments (the middle)
- **Live Import → 2-Column A5 Spread:** Simulated click on `Import ZIP / Chat`, progress bar fills, and a real 2-page spread of Maya & Marcus's conversation appears with tinted bubbles, date pills, compact Shared Reel QR cards, and a Voice Note QR card (`Scan QR to play`).
- **Tactile Printed Keepsake Trio:** Three finished A5 book pages fan in side-by-side—the **Front Cover** with the Rose Gold Botanical border, a **Lined Dedication Page** with a scannable **Dedication Video QR card**, and a **Memories Scrapbook Page** with scattered washi-taped Polaroids and a Video Memory QR.

## Outro / punchline
The Lavender Daisies frame surrounds the `CB` badge and **`ChatBook Studio`** wordmark:
- `"Turn your chats into a book you can hold."`
- `"Instagram · WhatsApp · Cloudflare R2 QR Playback · Full-Bleed A5 PDF"`

## User flow worth showing
1. **Entry:** Drop an Instagram `.zip` export into `Import ZIP / Chat` (with `Cloudflare R2 Ready` active).
2. **Key Action:** Progress bar parses the archive & uploads voice notes/videos automatically.
3. **Result:** A crisp 2-page A5 book spread, custom front & back covers, lined dedication with video QR, and scattered Polaroid memories pages ready for full-bleed PDF print.

*(Privacy note: All on-screen chat bubbles use the app's built-in fictional sample characters Maya & Marcus from `loadSampleChat()`. No real user names, messages, or exports are used.)*

## Tone
- Preset: `polished`
- Creative direction: warm editorial keepsake film
- Interpretation: Confident, tactile, book-craft pacing with crisp typography, generous holds for reading, subtle physical card motion, and restrained sound design.

## Format: landscape — 1920x1080 (30fps)
## Duration: 20s

## Visual identity (from the project)
- Background: `#efece8` (workspace linen) & `#faf6f0` (Warm Ivory book paper)
- Accent: `#6d1b7b` (brand plum), `#f5e6f8` (blush tint), `#4a0e54` (deep plum)
- Text: `#1f1d1b` (primary ink), `#57514c` (WCAG-compliant muted text)
- Display font: `Playfair Display`
- Body font: `DM Sans` (plus `Caveat` for Polaroid captions)
- Strongest visual element: Side-by-side A5 book spreads, custom floral SVG edge patterns (`Botanical Vines`, `Rose Gold Frame`, `Lavender Daisies`), scannable QR cards, and washi-taped Memories Polaroids.

## Share copy (draft)
Built ChatBook Studio: drop your Instagram or WhatsApp chat export and turn years of texts, voice notes, and Reels into a printable book with scannable QR codes that actually play the videos.

## Audio direction
- Role: warm bed with sparse, motion-matched tactile accents
- Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` (109.96 BPM, steady and clean)
- Music treatment: starts at 0.00s at `0.32` volume, holds steady through the book reveals, fades out smoothly over the final 1.5s (`18.50s → 20.00s`) so the final bell rings cleanly.
- Music cue guidance: bundled preset read (`happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.md`, 109.96 BPM). Target strong cues: `8.74s` (3-page keepsake reveal), `13.11s` (Memories Polaroid page arrival), `17.47s` (final tagline & logo payoff). Beat-grid windows for sequential arrivals: `2.19s`, `4.91s`, `6.00s`, `10.93s`, `18.02s`.
- Audio-reactive treatment: subtle; gentle editorial warmth/card elevation breathing synced to musical pulse (no equalizers or waveform bars).
- SFX posture: sparse & polished (low/medium high-frequency risk only from `sfx-analysis.md`).
- Audio-coupled moments: button click on `Import ZIP / Chat` (`4.91s`), soft reveal hit on keepsake trio (`8.74s`), card slide on Memories Polaroids (`13.11s`), resonant bell on final payoff (`17.47s`).
- Restraint rule: never use harsh clicks, rapid staccato ticks, or chaotic glitches.

## Storyboard

### Scene 1 — Hook — 3.82s (0.00s → 3.82s)
Warm Ivory editorial page with subtle Botanical Vines corner artwork.
Line 1 (`0.25s`): `"Thousands of late-night texts."`
Line 2 (`1.50s`): `"Trapped in a ZIP file."` (in `#6d1b7b`).
Below (`2.19s`, beat-grid): Clean archive file chip `instagram-archive.zip — 14,820 messages · photos · voice notes`.
Holds cleanly until `3.55s` for full reading time.
Sequential/interaction: yes — two headline beats followed by the archive chip landing on beat `2.19s`.
Audio intent: calm curiosity building into transformation.
Audio-coupled idea: subtle archive chip land at `2.19s`.
Music: `happy-beats-business-moves-vol-12-by-ende-dot-app.mp3`
Transition mood: soft crossfade → Scene 2

### Scene 2 — Live App Flow (Import → A5 Spread) — 4.92s (3.82s → 8.74s)
Full ChatBook Studio window framed cleanly on `#efece8` linen workspace: top bar (`CB` ChatBook Studio, green `Cloudflare R2 Ready` pill, `Saved ✓` pill, `Cover | Dedication | Chat | Memories` tabs, `Import ZIP / Chat`, `Print / Save A5 PDF`).
At `4.50s` an animated cursor glides to `Import ZIP / Chat` and clicks at `4.91s` (`// beat-grid`, SFX: `interface/click_003.ogg`).
Progress toast fills `0% → 100%` (`5.05s → 5.90s`).
At `6.00s` (`// beat-grid`), the real 2-page A5 spread opens showing Maya & Marcus's sample chat (`2026-04-19`) in 2 columns with date pills, tinted bubbles, a compact **Shared Reel QR card**, and a **Voice Note QR card** (`Scan QR to play`).
Caption pill holds at bottom (`6.30s → 8.45s`): `"2-column A5 spreads · Scannable R2 QR codes · Auto-saved locally"`.
Sequential/interaction: yes — simulated cursor click → progress fill → 2-page spread reveal.
Audio intent: crisp, satisfying sense of instant transformation.
Audio-coupled idea: button click SFX at `4.91s`.
Music: continues
Transition mood: clean slide/crossfade → Scene 3

### Scene 3 — The Keepsake Trio (Cover, Dedication Video QR & Memories) — 7.10s (8.74s → 15.84s)
Header at top (`8.80s`): `"More than chat logs. A keepsake book."`
Three crisp physical A5 pages arrive sequentially on the beat grid and hold together as a full showcase:
1. **Front Cover** (`8.74s`, `// beat-locked: 8.74s`, SFX: `impact/impactSoft_medium_001.ogg`): `"Our Chat Story"` / `"Instagram Memories • 2026"` with the real Rose Gold Botanical frame.
2. **Dedication Page** (`10.93s`, `// beat-grid`): Lined notebook paper with `"For every late-night laugh, voice note, and memory we never want to lose."` + the **Dedication Video QR Card** (`Scan to watch a special message for you`).
3. **Memories Page** (`13.11s`, `// beat-locked: 13.11s`, SFX: `casino/card-slide-1.ogg`): `"Our Favorite Memories"` with 4 scattered washi-taped Polaroids including a `▶ VIDEO` thumbnail + `Scan to Watch` QR code.
All three pages settle and hold cleanly (`13.60s → 15.55s`) — ideal poster frame at **`14.60s`**.
Sequential/interaction: yes — 3 book pages arrive one by one on musical beats and hold together.
Audio intent: warm pride and tangible craftsmanship.
Audio-coupled idea: soft impact on Cover (`8.74s`), card slide on Memories (`13.11s`).
Music: continues
Transition mood: soft crossfade → Scene 4

### Scene 4 — Payoff & Outro — 4.16s (15.84s → 20.00s)
Warm Ivory full-bleed frame adorned with the real **Lavender Daisies** SVG border.
`CB` badge + **`ChatBook Studio`** enters cleanly (`16.10s`).
Tagline lands at **`17.47s`** (`// beat-locked: 17.47s`, SFX: `impact/impactBell_heavy_000.ogg`):
`"Turn your chats into a book you can hold."`
Capability bar enters at `18.02s` (`// beat-grid`):
`"Instagram · WhatsApp · Cloudflare R2 QR Playback · Full-Bleed A5 PDF"`
Holds completely settled through `20.00s` as music fades gently out.
Sequential/interaction: yes — logo mark → beat-locked tagline → capability strip.
Audio intent: warm, confident, memorable landing.
Audio-coupled idea: resonant bell at `17.47s`, smooth music fade `18.50s → 20.00s`.
Music: fades out smoothly at `20.00s`
Transition mood: clean hold to end

**Music mood for this video:** polished
**Audio summary:** A steady, warm 110 BPM bed underpins four restrained, motion-matched cues—a crisp UI click on import, a soft reveal hit for the cover, a card slide for the Polaroid memories, and a resonant bell on the final brand payoff.
