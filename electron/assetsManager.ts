import fs from 'fs';
import path from 'path';
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import { app } from 'electron';
import { OPTIONAL_ASSETS, OptionalAssetId, getOptionalAssetSpec } from './appConfig';
import { getUserAssetTargetPath, resolveAssetPath } from './paths';

export interface AssetStatusItem {
  id: OptionalAssetId | 'swiftf0';
  label: string;
  description: string;
  requiredFor: string;
  installed: boolean;
  source: 'user' | 'bundled' | 'missing';
  sizeBytes: number;
  actualBytes?: number;
  allowUpdate?: boolean;
  removable: boolean;
  downloading: boolean;
  receivedBytes: number;
  totalBytes: number;
  pct: number;
  error?: string;
}

export interface AssetProgressEvent {
  id: OptionalAssetId;
  state: 'downloading' | 'verifying' | 'done' | 'error' | 'cancelled';
  receivedBytes: number;
  totalBytes: number;
  pct: number;
  error?: string;
}

type ProgressListener = (evt: AssetProgressEvent) => void;
type RemoveHook = (id: OptionalAssetId) => void;

const MAX_REDIRECTS = 6;

export class AssetsManager {
  private activeDownloads = new Map<OptionalAssetId, AbortController>();
  private progressState = new Map<
    OptionalAssetId,
    { downloading: boolean; receivedBytes: number; totalBytes: number; pct: number; error?: string }
  >();
  private onProgress?: ProgressListener;
  private onRemoved?: RemoveHook;

  constructor(opts: { onProgress?: ProgressListener; onRemoved?: RemoveHook } = {}) {
    this.onProgress = opts.onProgress;
    this.onRemoved = opts.onRemoved;
  }

  private emit(evt: AssetProgressEvent): void {
    this.progressState.set(evt.id, {
      downloading: evt.state === 'downloading' || evt.state === 'verifying',
      receivedBytes: evt.receivedBytes,
      totalBytes: evt.totalBytes,
      pct: evt.pct,
      error: evt.error,
    });
    this.onProgress?.(evt);
  }

  listStatuses(): AssetStatusItem[] {
    const swiftResolved = resolveAssetPath('models/swift-f0.onnx');
    const swiftBytes = (() => {
      try {
        return swiftResolved.source !== 'missing' ? fs.statSync(swiftResolved.path).size : 135090;
      } catch {
        return 135090;
      }
    })();

    const items: AssetStatusItem[] = [
      {
        id: 'swiftf0',
        label: 'SwiftF0 Pitch Model',
        description: 'Ultra-lightweight neural pitch detector built right into Cadence.',
        requiredFor: 'Instant offline pitch extraction (always available)',
        installed: swiftResolved.source !== 'missing',
        source: swiftResolved.source,
        sizeBytes: 135090,
        actualBytes: swiftResolved.source !== 'missing' ? swiftBytes : undefined,
        allowUpdate: false,
        removable: false,
        downloading: false,
        receivedBytes: 0,
        totalBytes: 0,
        pct: swiftResolved.source !== 'missing' ? 100 : 0,
      },
    ];

    for (const spec of OPTIONAL_ASSETS) {
      const resolved = resolveAssetPath(spec.relPath);
      const userPath = getUserAssetTargetPath(spec.relPath);
      const pState = this.progressState.get(spec.id);
      let actualBytes: number | undefined;
      if (resolved.source !== 'missing') {
        try {
          actualBytes = fs.statSync(resolved.path).size;
        } catch {
          actualBytes = undefined;
        }
      }
      items.push({
        id: spec.id,
        label: spec.label,
        description: spec.description,
        requiredFor: spec.requiredFor,
        installed: resolved.source !== 'missing',
        source: resolved.source,
        sizeBytes: spec.approxBytes,
        actualBytes,
        allowUpdate: spec.allowUpdate,
        removable: fs.existsSync(userPath),
        downloading: pState?.downloading ?? false,
        receivedBytes: pState?.receivedBytes ?? 0,
        totalBytes: pState?.totalBytes ?? spec.approxBytes,
        pct: pState?.pct ?? (resolved.source !== 'missing' ? 100 : 0),
        error: pState?.error,
      });
    }

    return items;
  }

  async download(id: OptionalAssetId): Promise<AssetStatusItem[]> {
    const spec = getOptionalAssetSpec(id);
    if (this.activeDownloads.has(id)) {
      throw new Error(`${spec.label} is already downloading.`);
    }

    const destPath = getUserAssetTargetPath(spec.relPath);
    const partPath = `${destPath}.part`;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore stale temp
    }

    const controller = new AbortController();
    this.activeDownloads.set(id, controller);
    this.emit({
      id,
      state: 'downloading',
      receivedBytes: 0,
      totalBytes: spec.approxBytes,
      pct: 0,
    });

    try {
      const { sha256Hex, totalBytes } = await this.fetchWithRedirects(
        spec.url,
        partPath,
        spec.approxBytes,
        controller.signal,
        (received, total) => {
          const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
          this.emit({
            id,
            state: 'downloading',
            receivedBytes: received,
            totalBytes: total,
            pct,
          });
        }
      );

      this.emit({
        id,
        state: 'verifying',
        receivedBytes: totalBytes,
        totalBytes,
        pct: 99,
      });

      if (spec.sha256 && sha256Hex.toLowerCase() !== spec.sha256.toLowerCase()) {
        throw new Error(`Integrity check failed for ${spec.fileName} (SHA-256 mismatch).`);
      }

      if (spec.isWindowsExecutable) {
        const stat = fs.statSync(partPath);
        if (stat.size < 5_000_000) {
          throw new Error(`Downloaded ${spec.fileName} looks incomplete (${stat.size} bytes).`);
        }
        const fd = fs.openSync(partPath, 'r');
        const magic = Buffer.alloc(2);
        fs.readSync(fd, magic, 0, 2, 0);
        fs.closeSync(fd);
        if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
          throw new Error(`Downloaded ${spec.fileName} is not a valid Windows executable.`);
        }
      }

      if (fs.existsSync(destPath)) {
        try {
          fs.unlinkSync(destPath);
        } catch {
          // On Windows rename may overwrite if unlocked; if locked let rename throw clear error
        }
      }
      fs.renameSync(partPath, destPath);
      this.onRemoved?.(id); // reset any cached session so fresh file is picked up on update

      this.emit({
        id,
        state: 'done',
        receivedBytes: totalBytes,
        totalBytes,
        pct: 100,
      });
      return this.listStatuses();
    } catch (err: any) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore cleanup error
      }
      if (controller.signal.aborted) {
        this.emit({
          id,
          state: 'cancelled',
          receivedBytes: 0,
          totalBytes: spec.approxBytes,
          pct: 0,
        });
        return this.listStatuses();
      }
      const msg = String(err?.message || err);
      this.emit({
        id,
        state: 'error',
        receivedBytes: 0,
        totalBytes: spec.approxBytes,
        pct: 0,
        error: msg,
      });
      throw new Error(msg);
    } finally {
      this.activeDownloads.delete(id);
    }
  }

  cancel(id: OptionalAssetId): void {
    const controller = this.activeDownloads.get(id);
    if (controller) {
      controller.abort();
    }
  }

  remove(id: OptionalAssetId): AssetStatusItem[] {
    if (this.activeDownloads.has(id)) {
      this.activeDownloads.get(id)?.abort();
    }
    const spec = getOptionalAssetSpec(id);
    const userPath = getUserAssetTargetPath(spec.relPath);
    if (fs.existsSync(userPath)) {
      fs.unlinkSync(userPath);
    }
    this.progressState.delete(id);
    this.onRemoved?.(id);
    return this.listStatuses();
  }

  private fetchWithRedirects(
    urlStr: string,
    destPartPath: string,
    fallbackTotal: number,
    signal: AbortSignal,
    onChunk: (received: number, total: number) => void,
    hops = 0
  ): Promise<{ sha256Hex: string; totalBytes: number }> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Download cancelled'));
        return;
      }
      if (hops > MAX_REDIRECTS) {
        reject(new Error('Too many redirects while downloading asset.'));
        return;
      }

      const parsed = new URL(urlStr);
      const client = parsed.protocol === 'http:' ? http : https;
      const version = (() => {
        try {
          return app.getVersion();
        } catch {
          return '0.1.0';
        }
      })();

      const req = client.get(
        parsed,
        {
          headers: {
            'User-Agent': `Cadence/${version} (Electron; Windows)`,
            Accept: 'application/octet-stream, */*',
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && res.headers.location) {
            res.resume();
            const nextUrl = new URL(res.headers.location, parsed).toString();
            this.fetchWithRedirects(nextUrl, destPartPath, fallbackTotal, signal, onChunk, hops + 1)
              .then(resolve)
              .catch(reject);
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            reject(new Error(`Download failed with HTTP ${status}.`));
            return;
          }

          const contentLen = parseInt(String(res.headers['content-length'] || '0'), 10);
          const total = contentLen > 0 ? contentLen : fallbackTotal;
          let received = 0;
          let lastEmit = 0;
          const hash = crypto.createHash('sha256');
          const out = fs.createWriteStream(destPartPath);

          const cleanupFail = (err: Error) => {
            res.destroy();
            out.destroy();
            reject(err);
          };

          const onAbort = () => {
            req.destroy();
            cleanupFail(new Error('Download cancelled'));
          };
          signal.addEventListener('abort', onAbort, { once: true });

          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            hash.update(chunk);
            const now = Date.now();
            if (now - lastEmit >= 120 || received >= total) {
              lastEmit = now;
              onChunk(received, total);
            }
          });

          res.on('error', (err) => {
            signal.removeEventListener('abort', onAbort);
            cleanupFail(err);
          });

          out.on('error', (err) => {
            signal.removeEventListener('abort', onAbort);
            cleanupFail(err);
          });

          out.on('finish', () => {
            signal.removeEventListener('abort', onAbort);
            resolve({ sha256Hex: hash.digest('hex'), totalBytes: received });
          });

          res.pipe(out);
        }
      );

      req.setTimeout(30000, () => {
        req.destroy(new Error('Connection timed out while downloading asset.'));
      });

      const onAbort = () => req.destroy(new Error('Download cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });

      req.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
    });
  }
}
