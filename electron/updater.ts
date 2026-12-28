import { app } from 'electron';
import { UpdateInfo, UpdateManager } from 'velopack';
import { RELEASES_FEED_URL } from './appConfig';

export interface UpdaterStatus {
  supported: boolean;
  currentVersion: string;
  status: 'idle' | 'dev' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'error';
  availableVersion?: string;
  releaseNotes?: string;
  progress: number;
  error?: string;
  lastCheckedAt?: number;
}

type StatusListener = (status: UpdaterStatus) => void;

export class UpdaterService {
  private mgr: UpdateManager | null = null;
  private pendingUpdate: UpdateInfo | null = null;
  private state: UpdaterStatus;
  private listener?: StatusListener;
  private busy = false;

  constructor(listener?: StatusListener) {
    this.listener = listener;
    const version = (() => {
      try {
        return app.getVersion();
      } catch {
        return '0.1.0';
      }
    })();

    let installed = false;
    try {
      if (app.isPackaged) {
        const mgr = new UpdateManager();
        if (mgr.isInstalled()) {
          mgr.setUrlOrPath(RELEASES_FEED_URL);
          this.mgr = mgr;
          installed = true;
        }
      }
    } catch {
      installed = false;
    }

    this.state = {
      supported: installed,
      currentVersion: installed ? this.safeCurrentVersion(version) : version,
      status: installed ? 'idle' : 'dev',
      progress: 0,
    };
  }

  private safeCurrentVersion(fallback: string): string {
    try {
      return this.mgr?.getCurrentVersion() || fallback;
    } catch {
      return fallback;
    }
  }

  private setState(patch: Partial<UpdaterStatus>): UpdaterStatus {
    this.state = { ...this.state, ...patch };
    this.listener?.(this.state);
    return this.state;
  }

  getStatus(): UpdaterStatus {
    return this.state;
  }

  async checkForUpdates(silent = false): Promise<UpdaterStatus> {
    if (!this.mgr) {
      return this.state;
    }
    if (this.busy) {
      return this.state;
    }
    this.busy = true;
    this.setState({ status: 'checking', error: undefined, progress: 0 });
    try {
      const info = await this.mgr.checkForUpdatesAsync();
      const now = Date.now();
      if (!info) {
        this.pendingUpdate = null;
        return this.setState({
          status: 'up-to-date',
          availableVersion: undefined,
          releaseNotes: undefined,
          lastCheckedAt: now,
        });
      }
      this.pendingUpdate = info;
      return this.setState({
        status: 'available',
        availableVersion: info.targetFullRelease.version,
        releaseNotes: info.targetFullRelease.notesMarkdown || undefined,
        lastCheckedAt: now,
      });
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (silent) {
        // Don't annoy users offline on startup; stay idle
        return this.setState({ status: 'idle', error: undefined, lastCheckedAt: Date.now() });
      }
      return this.setState({ status: 'error', error: msg, lastCheckedAt: Date.now() });
    } finally {
      this.busy = false;
    }
  }

  async downloadUpdate(): Promise<UpdaterStatus> {
    if (!this.mgr || !this.pendingUpdate) {
      return this.state;
    }
    if (this.busy) {
      return this.state;
    }
    this.busy = true;
    this.setState({ status: 'downloading', progress: 0, error: undefined });
    try {
      await this.mgr.downloadUpdatesAsync(this.pendingUpdate.targetFullRelease, (pct: number) => {
        this.setState({
          status: 'downloading',
          progress: Math.max(0, Math.min(100, Math.round(pct))),
        });
      });
      return this.setState({ status: 'ready', progress: 100 });
    } catch (err: any) {
      return this.setState({ status: 'error', error: String(err?.message || err) });
    } finally {
      this.busy = false;
    }
  }

  applyAndRestart(): void {
    if (!this.mgr || !this.pendingUpdate) return;
    this.mgr.waitExitThenApplyUpdates(this.pendingUpdate.targetFullRelease, false, true);
    app.quit();
  }
}
