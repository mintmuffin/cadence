# Contributing to Cadence

Thanks for helping make Cadence better! The project is currently at **v0.1.0** and actively evolving, so bug reports, UI polish, lyrics-provider fixes, and audio DSP improvements are especially welcome.

## Development Setup

```powershell
git clone https://github.com/mintmuffin/cadence.git
cd cadence
npm install
npm run build
npm start
```

Before opening a PR, please run:

```powershell
npm run typecheck
npm run build
```

## Optional Local Models & Tools

Cadence ships slim with `swift-f0.onnx` (132 KB) bundled. To test the studio neural engines or YouTube Auto Search locally, either download them directly inside **Settings → Optional Models & Tools** or place them at:

- `resources/models/fcpe.onnx` (SHA-256 `b7e4f3871b10641869b7ac5a2d56ed94deb37552c0336d77e17ad6e66760adf0`)
- `resources/models/Kim_Vocal_2.onnx` (SHA-256 `ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b`)
- `resources/bin/yt-dlp.exe` (official latest Windows build from `yt-dlp/yt-dlp`)

Please do **not** commit copyrighted audio files or large `.onnx` / `.exe` binaries to git.

## Building a Windows Release Package (Velopack)

Requires the .NET 8 SDK and the `vpk` global tool (`dotnet tool install -g vpk`):

```powershell
npm run dist:win
```

Outputs `Setup.exe`, `Portable.zip`, `*.nupkg`, and `releases.win.json` into `release/velopack/`.
