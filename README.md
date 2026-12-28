<div align="center">
  <img src="docs/assets/icon.png" alt="Cadence Logo" width="128" height="128" />
  <h1>Cadence</h1>
  <p><strong>Material 3 Expressive (Android 17 style) karaoke &amp; vocal practice studio for Windows &amp; Android</strong></p>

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
    <img alt="Android arm64" src="https://img.shields.io/badge/platform-Android%20arm64--v8a-6ef2b4?style=flat-square" />
  </p>

  <p>
    <a href="https://github.com/mintmuffin/cadence/releases/latest"><strong>Download Latest Release (`v0.1.2`)</strong></a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#optional-models--tools-slim-install">Slim Models</a> ·
    <a href="#development">Development</a>
  </p>
</div>

> **Early Release (`v0.1.2`):** Cadence is actively being built and refined. Windows updates automatically via **Velopack**, and Android checks GitHub Releases for new APKs.

---

## Screenshots

### Desktop (Windows x64)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-stage.png" alt="Cadence Desktop Practice Stage" />
      <br /><sub><strong>Practice Stage</strong> — 60 fps Pitch Ribbon, CueTicker &amp; word-synced lyrics</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-library.png" alt="Cadence Desktop Song Library" />
      <br /><sub><strong>Song Library</strong> — Dynamic cover palettes, Null %, FCPE &amp; UltraStar badges</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-lab.png" alt="Cadence Desktop Acapella Maker" />
      <br /><sub><strong>Acapella Maker</strong> — YouTube (yt-dlp), Phase Invert H(f) &amp; Hybrid AI</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-warmup.png" alt="Cadence Desktop Warmup & Range Finder" />
      <br /><sub><strong>Warmup &amp; Range Finder</strong> — Pitch-Match drill &amp; vocal comfort zone</sub>
    </td>
  </tr>
</table>

### Android (Phone — `arm64-v8a`)

<table>
  <tr>
    <td align="center" width="25%">
      <img src="docs/screenshots/mobile-stage.png" alt="Cadence Android Practice Stage" />
      <br /><sub><strong>Stage</strong> — Compact header, inline tuner &amp; spacious lyrics</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/mobile-library.png" alt="Cadence Android Song Library" />
      <br /><sub><strong>Library</strong> — Auto Search, filter bar &amp; SwiftF0 / Center-Cancel</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/mobile-add-modal.png" alt="Cadence Android Add Song Modal" />
      <br /><sub><strong>Add Song Sheet</strong> — Portaled modal with sticky Save button</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/screenshots/mobile-warmup.png" alt="Cadence Android Warmup" />
      <br /><sub><strong>Warmup</strong> — Range presets &amp; tactile pitch-match drill</sub>
    </td>
  </tr>
</table>

<sub>*Screenshots rendered directly from the production build with the built-in <em>First Horizon (Demo Warmup)</em> track and illustrative sample library entries.*</sub>

---

## Install on Windows (Discord-style)

1. Download **`Cadence-win-Setup.exe`** from the **[Latest Release](https://github.com/mintmuffin/cadence/releases/latest)**.
2. Run it — Cadence installs **per-user to `%LOCALAPPDATA%\Cadence`** with **no admin UAC prompt**, creates Desktop & Start Menu shortcuts, and automatically checks GitHub Releases for delta updates.
3. Because early releases are currently unsigned, Windows SmartScreen may show *"Windows protected your PC"* on first launch — click **More info → Run anyway**.

## Install on Android (Phone APK — `arm64-v8a`)

1. Download **`Cadence-android-v0.1.2.apk`** from the **[Latest Release](https://github.com/mintmuffin/cadence/releases/latest)** and install it on your phone (allow "Install unknown apps" when prompted).
2. Built with **mobile-optimized native engines** so it stays cool and responsive:
   - **SwiftF0 (132 KB)** native ONNX Runtime Android pitch extraction (always ready offline).
   - **Smart Phase Inversion (`Full − Inst`)** + instant **Mid/Side Center-Cancel DSP** instead of heavy desktop `Kim_Vocal_2.onnx`.
   - **`youtubedl-android` (`yt-dlp`)** native YouTube search & audio download engine with **QuickJS EJS**, multi-client fallback ladder, **Stable / Nightly** updater in Settings, and optional **`cookies.txt`** import.
   - All **7 lyrics platforms** (with synced **translations**), built-in **Kuromoji IPADIC** kanji romanization + **Korean Hangul** Revised Romanization, thumb-friendly **Tap-to-Sync**, Android **Share menu integration** (share YouTube links or audio files straight into Cadence), haptic feedback, keep-screen-on, headset-unplug & **AudioFocus** auto-pause, and built-in GitHub Releases APK updater.
   - Tip: Use **wired headphones** and run **Beep Sync** (or pick the Wired / Speaker / BT latency presets) in the Mic Wizard for tight scoring alignment.

---

## Features

- **Material 3 Expressive UI** — Dynamic album-art HCT theming, frosted-glass translucency, expressive organic shapes, spring-physics motion, selectable **Lite / Balanced / Ultra** graphics tiers, and a CSS-animated wavy progress bar.
- **Instant Demo Warmup Track** — Launches directly into *First Horizon (Demo Warmup)* so you can test the pitch ribbon, mixer, speed, transpose, and mic calibration right away.
- **Smart Phase Inversion & Acapella Lab**
  - Pair a **Full Song** + **Instrumental** for coarse-to-fine cross-correlation alignment, least-squares L/R gain matching, optional high-pass kick cleanup, live polarity-null auditioning, and **Null Quality %** reporting.
  - Optional **UVR `Kim_Vocal_2.onnx`** neural separation on Windows for single-file songs or hybrid residual bleed cleanup; instant **Center-Cancel DSP** on Android.
- **Neural Pitch Tracking & Melody Guides**
  - **Bundled:** **SwiftF0** (132 KB) runs locally offline on both Windows and Android.
  - **Optional Studio Upgrade (Windows):** **FCPE** (41.6 MB) for singing voices in dense mixes & harmonies.
  - **Karaoke File Imports:** **UltraStar `.txt`** and **Karaoke MIDI (`.kar` / `.mid`)** with embedded syllables & golden notes, plus local YIN fallback.
  - **Synth Melody Guide** (Exact Curve or Clean Notes) to audition target phrasing.
- **Auto Search & All 7 Lyrics Platforms**
  - One-click YouTube Full/Instrumental search & audio import (`yt-dlp` on Windows; **`youtubedl-android` (`yt-dlp` with QuickJS EJS)** on Android with Stable/Nightly updates & optional `cookies.txt`).
  - Parallel lyrics search across **LyricsPlus**, **Apple Music**, **lrc.red**, **Zarz-LRC**, **BetterLyrics**, **NetEase Cloud Music**, and **LRCLIB**, including **lyric translations** (`tlyric` timestamp matching + `Trans` toggle).
  - Local `.lrc` / `.elrc` / `.ttml` / `.srt` import, global timing offset, `.lrc` export, **Tap-to-Sync** (keyboard Spacebar or mobile thumb button), built-in **Kuromoji IPADIC** Japanese kanji-to-romaji (Singable or Macron style) on both Windows & Android, and **Korean Hangul** Revised Romanization.
- **Vocal Learning Studio & 100% Local Library**
  - Mic setup wizard with noise gate, gain, monitoring, and Beep Sync latency calibration.
  - 60 fps scrolling **Pitch Ribbon** with **3·2·1 pre-song / post-gap countdown**, **combo streak glow** on golden & in-tune notes, octave-fold scoring, cent deviation (`-18¢`), key shift (`−6` to `+6`), pitch-preserving speed, A-B looping, take recording, line-by-line accuracy heatmap, and vocal range finder.
  - **Playlists / Setlists**, sorting (`Recent`, `Best Score`, `A–Z`, `Most Sung`), **Up Next queue** auto-advance, **per-song stats & score trend sparkline**, **`.cadence` backup & restore** (non-destructive merge), **Android AudioFocus auto-pause**, and **Windows keyboard shortcuts** (`Space`, `←/→`, `J/K`, `L`, `M`, `R`, `?`).
  - Your audio library, lyrics, playlists, takes, and settings stay strictly on your device.

### What's New in `v0.1.2`

- **Built-in Kuromoji IPADIC** kanji romanization on Android + **Korean Hangul** Revised Romanization across Windows & Android (including mixed JP+KO lines).
- **Android YouTube Engine**: `youtubedl-android` (`yt-dlp` with QuickJS EJS) as the sole engine with multi-client fallback, **Stable / Nightly** channel updater, real binary size & version display, and optional **`cookies.txt`** import/clear.
- **Lyric Translations**: NetEase `tlyric` nearest-timestamp matching, `TRANS` candidate badges, preview lines, and Stage `Trans` toggle.
- **Playlists, Queue, Stats & Backups**: setlist chips, song sorting, Up Next auto-advance, **Song Stats** modal with SVG score sparkline & take sharing/deletion, and **`.cadence` backup/restore**.
- **Stage Polish & Shortcuts**: **3·2·1 countdown** pill, **combo / golden-note glow** effects, **Android AudioFocus** auto-pause, compact landscape phone Stage layout, and **Windows keyboard shortcuts** (`?` overlay).

---

## Optional Models & Tools (Slim Install)

To keep installers and auto-updates lightweight, Cadence bundles **SwiftF0** (132 KB) and lets you download larger desktop components on demand from **Settings → Optional Models & Tools** (or inline prompts). Downloaded files live in `%APPDATA%\Cadence\cadence-data\assets\` so they persist intact across app updates.

| Component | Size | Platform | Purpose | Verification |
|---|---|---|---|---|
| **SwiftF0 Pitch Model** | ~132 KB | Windows & Android | Fast offline pitch extraction | Bundled |
| **FCPE Pitch Model** (`fcpe.onnx`) | ~41.6 MB | Windows (optional) | Studio singing-voice pitch tracking in dense mixes | SHA-256 verified |
| **Kim_Vocal_2** (`Kim_Vocal_2.onnx`) | ~63.7 MB | Windows (optional) | Neural vocal stem separation & hybrid cleanup | SHA-256 verified |
| **yt-dlp** (`yt-dlp.exe`) | ~22.6 MB | Windows (optional) | Auto Search & YouTube audio downloads | Official `yt-dlp/yt-dlp` release, updatable in-app |
| **`youtubedl-android` (`yt-dlp`)** | Built in | Android | YouTube search & audio downloads (QuickJS EJS + optional `cookies.txt`) | Bundled in APK, Stable/Nightly updatable in-app |

---

## Development

### Prerequisites
- Node.js 20+ (Node 24+ for Capacitor 9 CLI)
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

### Packaging Releases

- **Windows (Velopack):** `npm run dist:win` outputs installer, portable zip, `.nupkg` delta/full feeds to `release/velopack/`.
- **Android (Capacitor 9):** `npm run cap:sync` syncs the built web bundle into `android/`; signed release APKs are built in CI via `.github/workflows/android.yml`.
- Pushing a tag like `v0.2.0` triggers both `.github/workflows/release.yml` and `.github/workflows/android.yml` to build and publish to the GitHub Release.

---

## Credits

- **Electron**, **Capacitor**, **React**, **TypeScript**, **Vite**, **Framer Motion**, **Lucide**
- **Material Color Utilities** (`@material/material-color-utilities`)
- **Velopack** for Windows installation & delta auto-updates
- **ONNX Runtime** (`onnxruntime-node` & `onnxruntime-android`), **SwiftF0**, **FCPE**, and **UVR Kim_Vocal_2**
- **Kuromoji IPADIC** offline Japanese morphological tokenizer (Windows & Android)
- **`youtubedl-android`**, **`yt-dlp`** (with QuickJS EJS), & lyrics backends (**LyricsPlus**, **LRCLIB**, **lrc.red**, **Zarz-LRC**, **BetterLyrics**, **NetEase**, **Apple Music**)

---

## License

Released under the [MIT License](./LICENSE).
