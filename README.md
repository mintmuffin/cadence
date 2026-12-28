<div align="center">
  <img src="docs/assets/icon.png" alt="Cadence Logo" width="128" height="128" />
  <h1>Cadence</h1>
  <p><strong>Material 3 Expressive (Android 17 style) Windows karaoke &amp; vocal practice studio</strong></p>

  <p>
    <a href="https://github.com/mintmuffin/cadence/releases/latest">
      <img alt="Latest Release" src="https://img.shields.io/github/v/release/mintmuffin/cadence?style=flat-square&color=a88bff" />
    </a>
    <a href="https://github.com/mintmuffin/cadence/actions/workflows/ci.yml">
      <img alt="CI" src="https://img.shields.io/github/actions/workflow/status/mintmuffin/cadence/ci.yml?style=flat-square&label=CI" />
    </a>
    <a href="./LICENSE">
      <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-c8b6ff?style=flat-square" />
    </a>
    <img alt="Windows x64" src="https://img.shields.io/badge/platform-Windows%20x64-9bb4ff?style=flat-square" />
  </p>

  <p>
    <a href="https://github.com/mintmuffin/cadence/releases/latest"><strong>Download Windows Installer (Setup.exe)</strong></a> ·
    <a href="#features">Features</a> ·
    <a href="#optional-models--tools-slim-install">Slim Models</a> ·
    <a href="#development">Development</a>
  </p>
</div>

> **Early Release (`v0.1.0`):** Cadence is actively being built and refined. Expect rapid updates via the built-in **Velopack** auto-updater.

---

## Install on Windows (Discord-style)

1. Download **`Cadence-win-Setup.exe`** from the **[Latest Release](https://github.com/mintmuffin/cadence/releases/latest)**.
2. Run it — Cadence installs **per-user to `%LOCALAPPDATA%\Cadence`** with **no admin UAC prompt**, creates Desktop & Start Menu shortcuts, and automatically checks GitHub Releases for delta updates.
3. Because v0.1.0 is currently unsigned, Windows SmartScreen may show *"Windows protected your PC"* on first launch — click **More info → Run anyway**.

## Install on Android (Phone APK — `arm64-v8a`)

1. Download **`Cadence-android-v0.1.0.apk`** from the **[Latest Release](https://github.com/mintmuffin/cadence/releases/latest)** and install it on your phone (allow "Install unknown apps" when prompted).
2. Uses **mobile-optimized engines** so it runs cool and fast without burning battery:
   - **SwiftF0 (132 KB)** native ONNX Runtime Android pitch extraction (always ready offline).
   - **Smart Phase Inversion (`Full − Inst`)** + instant **Mid/Side Center-Cancel DSP** instead of heavy desktop `Kim_Vocal_2.onnx`.
   - **NewPipeExtractor** primary YouTube search/download with automatic **`youtubedl-android` (`yt-dlp`)** fallback (updatable in Settings).
   - All **7 lyrics platforms** + offline Japanese kana romaji + built-in GitHub Releases APK updater.
   - Tip: Use **wired headphones** and run **Beep Sync** in the Mic Wizard for tight scoring latency (Bluetooth mics add ~200 ms+).

---

## Features

- **Material 3 Expressive UI** — Dynamic album-art HCT theming, frosted-glass translucency, expressive organic shapes, spring-physics motion, and a wavy progress bar.
- **Instant Demo Warmup Track** — Launches directly into *First Horizon (Demo Warmup)* so you can test the pitch ribbon, mixer, speed, transpose, and mic calibration right away.
- **Smart Phase Inversion & Acapella Lab**
  - Pair a **Full Song** + **Instrumental** for coarse-to-fine cross-correlation alignment, least-squares L/R gain matching, optional high-pass kick cleanup, live polarity-null auditioning, and **Null Quality %** reporting.
  - Optional **UVR `Kim_Vocal_2.onnx`** neural separation for single-file songs or hybrid residual bleed cleanup.
- **Neural Pitch Tracking & Melody Guides**
  - **Bundled:** **SwiftF0** (132 KB) runs locally offline immediately after install.
  - **Optional Studio Upgrade:** **FCPE** (41.6 MB) for singing voices in dense mixes & harmonies.
  - **Karaoke File Imports:** **UltraStar `.txt`** and **Karaoke MIDI (`.kar` / `.mid`)** with embedded syllables & golden notes, plus local YIN fallback.
  - **Synth Melody Guide** (Exact Curve or Clean Notes) to audition target phrasing.
- **Auto Search & All 7 Lyrics Platforms**
  - Optional **`yt-dlp`** integration for one-click YouTube Full/Instrumental search & audio import (reuses Electron's built-in Node runtime — no separate Node.js install needed).
  - Parallel lyrics search across **LyricsPlus**, **Apple Music**, **lrc.red**, **Zarz-LRC**, **BetterLyrics**, **NetEase Cloud Music**, and **LRCLIB**.
  - Local `.lrc` / `.elrc` / `.ttml` / `.srt` import, global timing offset, `.lrc` export, **Tap-to-Sync**, and offline **Japanese Kuromoji romaji** (Singable or Macron style).
- **Vocal Learning Studio & 100% Local Library**
  - Mic setup wizard with noise gate, gain, monitoring, and Beep Sync latency calibration.
  - 60 fps scrolling **Pitch Ribbon** with octave-fold scoring, cent deviation (`-18¢`), key shift (`−6` to `+6`), pitch-preserving speed, A-B looping, take recording, line-by-line accuracy heatmap, and vocal range finder.
  - Your audio library, lyrics, takes, and settings stay strictly on your PC.

---

## Optional Models & Tools (Slim Install)

To keep the installer and app auto-updates lightweight, Cadence bundles **SwiftF0** (132 KB) and lets you download larger optional components on demand from **Settings → Optional Models & Tools** (or from inline prompts where they're needed). Downloaded files live in `%APPDATA%\Cadence\cadence-data\assets\` so they persist intact across app updates.

| Component | Size | Purpose | Verification |
|---|---|---|---|
| **SwiftF0 Pitch Model** | ~132 KB | Fast offline pitch extraction | Bundled in installer |
| **FCPE Pitch Model** (`fcpe.onnx`) | ~41.6 MB | Studio singing-voice pitch tracking in dense mixes | SHA-256 verified |
| **Kim_Vocal_2** (`Kim_Vocal_2.onnx`) | ~63.7 MB | Neural vocal stem separation & hybrid cleanup | SHA-256 verified |
| **yt-dlp** (`yt-dlp.exe`) | ~22.6 MB | Auto Search & YouTube audio downloads | Official `yt-dlp/yt-dlp` release, updatable in-app |

---

## Development

### Prerequisites
- Node.js 20+ (Windows x64)
- *(Optional, for packaging Windows releases)* [.NET 8 SDK](https://dotnet.microsoft.com/download) + `vpk` CLI (`dotnet tool install -g vpk`)

### Commands

```powershell
git clone https://github.com/mintmuffin/cadence.git
cd cadence
npm install
npm run typecheck
npm run build
npm start
```

### Packaging a Windows Release (Velopack)

```powershell
npm run dist:win
```

Artifacts are written to `release/velopack/`:
- `Cadence-win-Setup.exe` — Per-user Discord-style installer
- `Cadence-win-Portable.zip` — Portable archive
- `Cadence-<version>-full.nupkg` — Full update package (plus delta `.nupkg` when previous release exists)
- `releases.win.json` / `assets.win.json` / `RELEASES` — Velopack update feeds

Pushing a tag like `v0.2.0` triggers `.github/workflows/release.yml` to build and publish a GitHub Release automatically.

---

## Credits

- **Electron**, **React**, **TypeScript**, **Vite**, **Framer Motion**, **Lucide**
- **Material Color Utilities** (`@material/material-color-utilities`)
- **Velopack** for Windows installation & delta auto-updates
- **ONNX Runtime** (`onnxruntime-node`), **SwiftF0**, **FCPE**, and **UVR Kim_Vocal_2**
- **Kuromoji** offline Japanese morphological tokenizer
- **yt-dlp** & lyrics backends (**LyricsPlus**, **LRCLIB**, **lrc.red**, **Zarz-LRC**, **BetterLyrics**, **NetEase**, **Apple Music**)

---

## License

Released under the [MIT License](./LICENSE).
