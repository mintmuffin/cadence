import fs from 'fs';
import path from 'path';
import { app } from 'electron';

/**
 * Writable per-user directory where slim optional assets (ONNX models, yt-dlp.exe)
 * are downloaded on demand so they survive app auto-updates intact.
 */
export function getUserAssetsDir(): string {
  return path.join(app.getPath('userData'), 'cadence-data', 'assets');
}

export function getUserAssetTargetPath(relPath: string): string {
  return path.join(getUserAssetsDir(), relPath);
}

/**
 * Resolves a resource file relative to `resources/` across:
 * 1) User-downloaded assets (`%APPDATA%/Cadence/cadence-data/assets/...`)
 * 2) Packaged app extra resources (`<install>/resources/...`)
 * 3) Development workspace (`<repo>/resources/...`)
 */
export function resolveAssetCandidates(relPath: string): string[] {
  const candidates: string[] = [];
  try {
    candidates.push(path.join(getUserAssetsDir(), relPath));
  } catch {
    // app.getPath('userData') may be unavailable before ready in edge cases
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, relPath));
  }
  candidates.push(
    path.resolve(__dirname, '../resources', relPath),
    path.resolve(__dirname, '../../resources', relPath),
    path.resolve(process.cwd(), 'resources', relPath)
  );
  return candidates;
}

export function resolveAssetPath(relPath: string): { path: string; source: 'user' | 'bundled' | 'missing' } {
  const candidates = resolveAssetCandidates(relPath);
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    if (p && fs.existsSync(p)) {
      return { path: p, source: i === 0 ? 'user' : 'bundled' };
    }
  }
  return { path: candidates[0] || path.resolve(process.cwd(), 'resources', relPath), source: 'missing' };
}

/**
 * Resolves a path inside the app root that must be unpacked outside `app.asar`
 * (e.g. `node_modules/kuromoji/dict`).
 */
export function resolveUnpackedAppPath(relFromAppRoot: string): string {
  const appPath = (() => {
    try {
      return app.getAppPath();
    } catch {
      return process.cwd();
    }
  })();

  const unpackedBase = appPath.replace(/app\.asar$/, 'app.asar.unpacked');
  const candidates = [
    path.join(unpackedBase, relFromAppRoot),
    process.resourcesPath ? path.join(process.resourcesPath, 'app.asar.unpacked', relFromAppRoot) : '',
    path.join(appPath, relFromAppRoot),
    path.resolve(__dirname, '../..', relFromAppRoot),
    path.resolve(__dirname, '..', relFromAppRoot),
    path.resolve(process.cwd(), relFromAppRoot),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

export function resolveWindowIconPath(): string | undefined {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'build', 'icon.ico') : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'build', 'icon.png') : '',
    path.resolve(__dirname, '../build/icon.ico'),
    path.resolve(__dirname, '../build/icon.png'),
    path.resolve(process.cwd(), 'build/icon.ico'),
    path.resolve(process.cwd(), 'build/icon.png'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}
