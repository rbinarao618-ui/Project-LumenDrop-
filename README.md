<div align="center">

# LUMENDROP

**Drop a track. Crank the shaders. Export the clip.**

An **open-source (MIT)** MilkDrop WebGL2 / WebGPU music visualizer with FSR-style upscaling, 2×/3× frame generation, synced shader lyrics, custom GLSL text FX, TV PeerJS casting, and zero-friction video exports — built for desktops, phones, and couch setups.

</div>

---

## Why This Exists

Most browser music visualizers feel like a 2009 tech demo running at 24fps in a tiny box. **LumenDrop** treats your audio player like a mini rendering rig: Butterchurn's **1,754 MilkDrop presets** feed straight into a modern GPU compositor with WebGPU render/compute support (and rock-solid WebGL2 fallback), AMD FSR-inspired upscaling, frame interpolation, batched GPU particles, and live on-shader lyrics that physically melt into the MilkDrop feedback loop when a bar finishes.



but you have to be careful with this, FSR is heavy. Gemini is absolutely lying to y'all 😭
AND DONT BLAME ME I DIDNT DO IT ✋💀🤚

---

## The Loadout

### Graphics Engine & Frame Pacing
* **Auto API Selection (`WebGPU` → `WebGL2`)** — Runs on WebGPU where supported (including Vulkan-backed browser adapters) and drops cleanly to WebGL2 everywhere else. *(Standard browser JS — no fake native Vulkan claims.)*
* **Hybrid CPU + GPU Split** — Offloads FFT spectral analysis, beat detection, and dynamic resolution math to a dedicated Web Worker so the render thread doesn't hitch.
* **FSR-Inspired Upscaling (`FSR 1` & `FSR 2-style Temporal`)** — Edge-adaptive spatial upscaling + RCAS contrast sharpening across **Native**, **Quality**, **Balanced**, **Performance**, and **Ultra Performance** presets, plus dynamic resolution scaling and a live **Before / After** split compare.
* **Frame Generation (`Off` / `2×` / `3×`)** — Optical-flow-assisted GPU frame interpolation to push smooth **60 / 90 / 120 FPS** output pacing without messing up simulation timing or audio sync.
* **GPU Batching & Instanced Particles** — Groups compatible particle draws by shader, material, texture atlas, and blend state with Transform Feedback / Compute updates and a live telemetry HUD (Draw Calls, Batch Efficiency, CPU/GPU frame time, Internal Res).
* **Post-FX Stack** — Separable Bloom, Chromatic Aberration, Distortion, Motion Blur, and Blur Strength.

### Shader Lyrics, Text Animations & GLSL Effect Runner
* **4 Multi-Provider Lyrics Sources** — Pulls word-synced & line-synced lyrics from **[lrc.red](https://lrc.red)**, **LRCLIB**, **Netease**, and **Kugou** (or drop your own `.lrc` / Enhanced `.lrc` file right onto the canvas).
* **Text Animation Modes**:
  * **Classic** — Cumulative word-by-word glow that releases straight into Butterchurn's warp shaders.
  * **Brat** — Acid-lime `#8ACE00` card, compressed lowercase black type, snappy beat squish, and low-res halation softness.
  * **Karaoke** — Full-line read-ahead with pixel-accurate horizontal sweep fills, a bouncing cue dot, and next-line preview.
  * **Shaking** — Per-letter kinetic tremor and micro-rotation driven by live bass hits.
  * **Custom (Animator + GLSL)** — Per-character motion presets (`Wave`, `Bounce`, `Pop In`, `Orbit`, `Brat Pulse`, `Quake`) or live math formulas (`t, i, n, wp, lp, bass, mid, treble, beat`).
* **GLSL Text Effect Runner (Desktop & GLES)** — Write or tweak fragment shaders live (`Brat Acid`, `Karaoke Neon`, `RGB Shake`, `Liquid Prism`, `CRT Scan`, or `Custom GLSL`). Supports both **Desktop GLSL (`#version 330 core` / `#version 120`)** and **GLES (`#version 300 es` / `#version 100`)** with one-click dialect conversion and live compiler error logs.

### Recording, Casting & Controller Modes
* **In-Browser Video Exporter** — Record live jams or click **Export Full** to auto-seek to `0:00` and render a full-track clip at **720p**, **1080p**, **Vertical 9:16**, or **Native Screen** (`30fps` / `60fps`).
* **PeerJS Cast to TV** — Spin up a 4-digit room code (`lumendrop-XXXX`) and stream the 720p H.264 canvas + audio straight to an external TV receiver with Wake Lock enabled.
* **Controller Keybind Profiles** — Switch instantly between **PC**, **Mobile**, **HaierRCRemote** (Smart TV D-pad, OK, Ch+/−, and color keys), or bind **Custom** keys to every control.
* **Custom Fonts & Winamp-Style Title Stamp** — Upload `.ttf` / `.otf` / `.woff` / `.woff2` fonts separately for Lyrics, UI, Title Stamp, and the Shader FPS HUD.

---

## Default PC Controls

| Action | Key |
| :--- | :--- |
| Play / Pause | `Space` |
| Previous / Next Preset | `←` / `→` |
| Volume Up / Down | `↑` / `↓` or Mouse Wheel on canvas |
| Double-Click Canvas | Fullscreen Toggle |
| Seek `-10s` / `+10s` | `[` / `]` |
| Mute / Unmute | `M` |
| Stamp Artist & Title | `T` |
| Toggle Lyrics Drawer | `L` |
| Hide / Show UI | `H` |
| Toggle Fullscreen | `F` |

*(Switch to **Mobile**, **HaierRCRemote**, or **Custom** inside **Settings** anytime.)*

---

## Desktop, Ubuntu & Mobile

### Mobile (Android & iOS)
* **Installable Mobile App (PWA)** — Tap **Install App** in Chrome/Edge on Android or use Safari **Share → Add to Home Screen** on iPhone/iPad for a full-screen standalone app with notch/home-bar safe-area padding and offline preset caching.
* **Lock-Screen & Headphone Media Controls** — Integrated `MediaSession` controls put Play/Pause, Seek, and Preset Switching right on your Android notification shade, iOS Control Center, and Bluetooth headphones.
* **Touch Swipe Presets** — Swipe left or right directly across the visualizer canvas to jump between Butterchurn presets, even with the HUD hidden.

### Ubuntu & Linux Desktop
* **Ubuntu `.deb` + `AppImage` Packaging** — Ready-made `electron-builder.json` targeting `.deb` (compatible with Ubuntu 22.04 LTS & 24.04 Noble) and `.AppImage`, with native OS file associations for `.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`, and `.lrc`.
* **Wayland + X11 + MPRIS** — Automatically enables native Wayland (`--ozone-platform-hint=auto` + `WaylandWindowDecorations`), VA-API video acceleration, Ubuntu 24.04 AppImage sandbox handling, and GNOME/KDE MPRIS media controls.
* **Source Launcher for Ubuntu**:

```bash
# Build Ubuntu .deb & AppImage packages into release/
npm run desktop:ubuntu

# Or add LumenDrop straight to your Ubuntu GNOME/KDE app launcher from source
npm run build && ./scripts/ubuntu-desktop-entry.sh

# Optional: enable Linux Vulkan WebGPU backend
LUMENDROP_VULKAN=1 npm run desktop:run
```

### Windows & macOS Desktop
* **1-Click Desktop PWA** — Open LumenDrop in Chrome, Edge, or Brave and click **Install App** in the top bar for standalone window mode + double-click OS audio/`.lrc` file handling.
* **Standalone Electron Build** — Run `npm run desktop:run` locally or `npm run desktop:pack` to build `.exe` (`nsis`/portable) and `.dmg` installers.

---

## Quick Start (Local Rig)

**Requirements:** Node.js 20+ (22 recommended)

```bash
# 1. Install packages
npm install

# 2. Boot the full-stack dev server (Vite + Express on port 3000)
npm run dev
```

Open **`http://localhost:3000`**, drop an `.mp3`, `.wav`, `.ogg`, `.m4a`, `.flac`, or `.lrc` file onto the screen, and hit Play.  
*(Want to test text animations & GLSL shaders right away without a track? Open **Lyrics** → hit **Demo**.)*

### Useful Scripts

```bash
npm run dev             # Run dev server (tsx server.ts) on port 3000
npm run build           # Build production static bundle + 1,754 static preset JSONs into dist/
npm run lint            # Type-check with tsc --noEmit
npm start               # Serve production build via Express (node server.ts)
npm run desktop:run     # Build & launch LumenDrop inside an Electron desktop window
npm run desktop:ubuntu  # Package Ubuntu .deb + AppImage installers into release/
npm run desktop:pack    # Package Windows/macOS/Linux installers into release/
```

---

## Deploying to GitHub Pages (Zero Backend Needed)

LumenDrop builds cleanly into a 100% static site:
- Relative asset paths (`./`) work on both root domains (`user.github.io`) and project subpaths (`user.github.io/LumenDrop/`).
- `npm run build` automatically exports all **1,754 MilkDrop presets** into `dist/presets/`, along with `.nojekyll` and `404.html`.
- When Express `/api/*` routes aren't present, lyrics search automatically switches to direct browser CORS queries against **[lrc.red](https://lrc.red)** and **LRCLIB**.

Push to `main` and enable **Settings → Pages → Source: GitHub Actions** — the included workflow (`.github/workflows/deploy-pages.yml`) handles the build and deploy automatically.

---

## Note to all

LumenDrop has specific bugs wandering around.
if you find a bug, contact me on my email but don't spam me.

---

## Open Source & License

LumenDrop is **100% open source** under the **[MIT License](./LICENSE)** — fork it, mod the shaders, host your own static build on GitHub Pages, or ship new features via pull requests.  
Check out **[CONTRIBUTING.md](./CONTRIBUTING.md)** for dev setup and where each subsystem lives.
if someone uses this website's video feature as a background for a commercial, ain't blaming them ¯\_(ツ)_/¯

---

## Credits

* Lyrics timing & Enhanced LRC word-sync data powered in part by **[lrc.red](https://lrc.red)** and **LRCLIB**.
* Built on **[Butterchurn](https://github.com/jberg/butterchurn)** & **butterchurn-presets**.
