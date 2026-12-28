import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { Readable } from 'stream';
import { LocalStore } from './store';
import { extractAudioMetadata } from './metadata';
import { searchAllLyricsProviders, searchMetadataArtwork } from './lyrics/providers';
import { romanizeJapaneseLines } from './lyrics/romanize';
import { runSwiftF0Extraction, isSwiftF0Available } from './pitch/swiftF0';
import { runFcpeExtraction, isFcpeAvailable, resetFcpeSession } from './pitch/fcpe';
import { separateVocalsMdx, isMdxModelAvailable, resetMdxSession } from './audio/mdxSeparate';
import { searchOnlineKaraokeFiles, downloadOnlineKaraokeFile } from './karaokeSearch';
import { runAutoSearch, downloadYouTubeAudio, resolveYtDlpPath } from './autoSearch';
import { APP_USER_MODEL_ID, OptionalAssetId } from './appConfig';
import { resolveWindowIconPath } from './paths';
import { AssetsManager } from './assetsManager';
import { UpdaterService } from './updater';

// Handle Velopack install/update/uninstall lifecycle hooks before app startup
if (app.isPackaged) {
  try {
    const { VelopackApp } = require('velopack');
    VelopackApp.build().run();
  } catch (err) {
    console.error('[velopack] startup hook failed:', err);
  }
}

app.setAppUserModelId(APP_USER_MODEL_ID);

// Register custom streaming scheme for local audio/media before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cadence-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let store: LocalStore;
let assetsManager: AssetsManager;
let updaterService: UpdaterService;

const MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1020,
    minHeight: 680,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    icon: resolveWindowIconPath(),
    backgroundColor: '#0f0d13',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('win:maximize-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('win:maximize-changed', false);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerProtocol(): void {
  protocol.handle('cadence-media', async (request) => {
    try {
      const parsed = new URL(request.url);
      const encoded = parsed.searchParams.get('path') || '';
      const filePath = decodeURIComponent(encoded);
      if (!filePath) {
        return new Response('File not found', { status: 404 });
      }
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        return new Response('File not found', { status: 404 });
      }
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_MAP[ext] || 'application/octet-stream';
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (m) {
          const start = parseInt(m[1], 10);
          const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
          const len = Math.max(0, end - start + 1);
          const nodeStream = fs.createReadStream(filePath, { start, end });
          const webStream = Readable.toWeb(nodeStream) as ReadableStream;
          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(len),
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
            },
          });
        }
      }

      const nodeStream = fs.createReadStream(filePath);
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(stat.size),
          'Accept-Ranges': 'bytes',
        },
      });
    } catch (err: any) {
      return new Response(String(err?.message || err), { status: 500 });
    }
  });
}

function registerIpc(): void {
  // Window controls
  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('win:close', () => mainWindow?.close());
  ipcMain.handle('win:isMaximized', () => mainWindow?.isMaximized() ?? false);

  // Files
  ipcMain.handle('files:pickAudio', async (_e, title?: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: title || 'Select Audio File',
      properties: ['openFile'],
      filters: [
        { name: 'Audio Files', extensions: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus', 'aac', 'webm'] },
      ],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle(
    'files:pickText',
    async (_e, filters: { name: string; extensions: string[] }[], title?: string) => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: title || 'Select File',
        properties: ['openFile'],
        filters,
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      const fp = res.filePaths[0];
      return {
        path: fp,
        name: path.basename(fp),
        content: fs.readFileSync(fp, 'utf-8'),
      };
    }
  );

  ipcMain.handle(
    'files:pickBinary',
    async (_e, filters: { name: string; extensions: string[] }[], title?: string) => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: title || 'Select File',
        properties: ['openFile'],
        filters,
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      const fp = res.filePaths[0];
      return {
        path: fp,
        name: path.basename(fp),
        base64: fs.readFileSync(fp).toString('base64'),
      };
    }
  );

  ipcMain.handle('files:readAudioBase64', async (_e, filePath: string) => {
    return fs.readFileSync(filePath).toString('base64');
  });

  ipcMain.handle('files:importAudio', async (_e, songId: string, sourcePath: string, role: string) => {
    const ext = path.extname(sourcePath) || '.mp3';
    const dest = path.join(store.getSongDir(songId), `${role}${ext}`);
    fs.copyFileSync(sourcePath, dest);
    return dest;
  });

  ipcMain.handle('files:saveWavBuffer', async (_e, songId: string, filename: string, buffer: ArrayBuffer) => {
    const dest = path.join(store.getSongDir(songId), store.safeName(filename));
    fs.writeFileSync(dest, Buffer.from(buffer));
    return dest;
  });

  ipcMain.handle('files:saveRecording', async (_e, songId: string, filename: string, buffer: ArrayBuffer) => {
    const dest = path.join(store.getRecordingDir(songId), store.safeName(filename));
    fs.writeFileSync(dest, Buffer.from(buffer));
    return dest;
  });

  ipcMain.handle('files:extractMetadata', async (_e, filePath: string) => {
    return extractAudioMetadata(filePath);
  });

  ipcMain.handle('files:getMediaUrl', async (_e, filePath: string) => {
    return `cadence-media://local/audio?path=${encodeURIComponent(filePath)}`;
  });

  ipcMain.handle('files:storageInfo', async () => store.getStorageInfo());

  ipcMain.handle('files:openStorage', async () => {
    await shell.openPath(store.rootDir);
  });

  ipcMain.handle('files:showInFolder', async (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('files:saveFileAs', async (_e, sourcePath: string, defaultName: string) => {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error('Source audio file not found.');
    }
    const ext = path.extname(sourcePath).replace('.', '') || 'wav';
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Audio File',
      defaultPath: defaultName,
      filters: [{ name: `${ext.toUpperCase()} Audio`, extensions: [ext] }],
    });
    if (res.canceled || !res.filePath) return null;
    fs.copyFileSync(sourcePath, res.filePath);
    return res.filePath;
  });

  // Library
  ipcMain.handle('library:listSongs', () => store.listSongs());
  ipcMain.handle('library:saveSong', (_e, song) => store.saveSong(song));
  ipcMain.handle('library:deleteSong', (_e, songId) => store.deleteSong(songId));
  ipcMain.handle('library:listSessions', (_e, songId) => store.listSessions(songId));
  ipcMain.handle('library:saveSession', (_e, session) => store.saveSession(session));
  ipcMain.handle('library:deleteSession', (_e, id: string) => store.deleteSession(id));
  ipcMain.handle('library:listPlaylists', () => store.listPlaylists());
  ipcMain.handle('library:savePlaylist', (_e, playlist) => store.savePlaylist(playlist));
  ipcMain.handle('library:deletePlaylist', (_e, id: string) => store.deletePlaylist(id));
  ipcMain.handle('library:exportBackup', async () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Cadence Backup',
      defaultPath: `cadence-backup-${dateStamp}.cadence`,
      filters: [
        { name: 'Cadence Backup', extensions: ['cadence'] },
        { name: 'JSON', extensions: ['json'] },
      ],
    });
    if (res.canceled || !res.filePath) return null;
    const payload = store.buildBackupPayload();
    fs.writeFileSync(res.filePath, JSON.stringify(payload, null, 2), 'utf-8');
    return res.filePath;
  });
  ipcMain.handle('library:importBackup', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import Cadence Backup',
      properties: ['openFile'],
      filters: [
        { name: 'Cadence Backup', extensions: ['cadence', 'json'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const raw = fs.readFileSync(res.filePaths[0], 'utf-8');
    const parsed = JSON.parse(raw);
    return store.mergeBackupPayload(parsed);
  });
  ipcMain.handle('library:getSettings', () => store.getSettings());
  ipcMain.handle('library:saveSettings', (_e, settings) => store.saveSettings(settings));

  // Lyrics
  ipcMain.handle('lyrics:searchAll', async (_e, query) => {
    const settings = store.getSettings();
    return searchAllLyricsProviders(query, settings.lyricsProviders);
  });

  ipcMain.handle('lyrics:searchArtwork', async (_e, query: { title: string; artist: string }) => {
    return searchMetadataArtwork(query.title, query.artist);
  });

  ipcMain.handle('lyrics:romanize', async (_e, lines: any[], style?: 'singable' | 'macron') => {
    const settings = store.getSettings();
    return romanizeJapaneseLines(lines, style || settings.romanizeStyle || 'singable');
  });

  // High-accuracy local neural pitch tracking (FCPE 41.6 MB + SwiftF0 132 KB)
  ipcMain.handle(
    'pitch:extractSwiftF0',
    async (_e, mono16kBuffer: ArrayBuffer, fmin?: number, fmax?: number, inst16kBuffer?: ArrayBuffer | null) => {
      return runSwiftF0Extraction(mono16kBuffer, fmin ?? 85, fmax ?? 1100, 0.87, inst16kBuffer);
    }
  );

  ipcMain.handle(
    'pitch:extractFcpe',
    async (_e, mono16kBuffer: ArrayBuffer, inst16kBuffer?: ArrayBuffer | null, fmin?: number, fmax?: number) => {
      return runFcpeExtraction(mono16kBuffer, inst16kBuffer, fmin ?? 80, fmax ?? 1100);
    }
  );

  ipcMain.handle('pitch:modelsStatus', () => ({
    fcpe: isFcpeAvailable(),
    swiftf0: isSwiftF0Available(),
    mdx: isMdxModelAvailable(),
  }));

  // Optional slim assets (on-demand download of FCPE, Kim_Vocal_2, yt-dlp)
  ipcMain.handle('assets:list', () => assetsManager.listStatuses());
  ipcMain.handle('assets:download', async (_e, id: OptionalAssetId) => assetsManager.download(id));
  ipcMain.handle('assets:cancel', (_e, id: OptionalAssetId) => assetsManager.cancel(id));
  ipcMain.handle('assets:remove', (_e, id: OptionalAssetId) => assetsManager.remove(id));

  // Velopack auto-updater
  ipcMain.handle('updater:getStatus', () => updaterService.getStatus());
  ipcMain.handle('updater:check', async () => updaterService.checkForUpdates(false));
  ipcMain.handle('updater:download', async () => updaterService.downloadUpdate());
  ipcMain.handle('updater:applyAndRestart', () => updaterService.applyAndRestart());

  // Hybrid / Standalone neural vocal separation (UVR Kim_Vocal_2.onnx — 63.7 MB local)
  ipcMain.handle('audioAI:separateMdx', async (evt, leftBuf: ArrayBuffer, rightBuf: ArrayBuffer) => {
    return separateVocalsMdx(leftBuf, rightBuf, (pct, stage) => {
      evt.sender.send('audioAI:mdxProgress', { pct, stage });
    });
  });

  // Online ready-made karaoke file fallback (Internet Archive JSON API + optional USDB account)
  ipcMain.handle('karaoke:searchOnline', async (_e, title: string, artist: string) => {
    const settings = store.getSettings();
    return searchOnlineKaraokeFiles(title, artist, settings.usdbUsername || '', settings.usdbPassword || '');
  });

  ipcMain.handle('karaoke:downloadOnline', async (_e, hit: any) => {
    const settings = store.getSettings();
    return downloadOnlineKaraokeFile(hit, settings.usdbUsername || '', settings.usdbPassword || '');
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  // Auto Search (iTunes canonical metadata + yt-dlp YouTube Full/Inst + USDB/Archive karaoke files)
  ipcMain.handle('autoSearch:search', async (_e, query: string) => {
    const settings = store.getSettings();
    return runAutoSearch(query, settings.usdbUsername || '', settings.usdbPassword || '');
  });

  ipcMain.handle('autoSearch:hasYtDlp', () => Boolean(resolveYtDlpPath()));

  ipcMain.handle(
    'autoSearch:downloadYt',
    async (_e, songId: string, url: string, role: 'full' | 'inst') => {
      return downloadYouTubeAudio(url, store.getSongDir(songId), role);
    }
  );
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  store = new LocalStore();
  assetsManager = new AssetsManager({
    onProgress: (evt) => {
      mainWindow?.webContents.send('assets:progress', evt);
    },
    onRemoved: (id) => {
      if (id === 'fcpe') resetFcpeSession();
      if (id === 'mdx') resetMdxSession();
    },
  });
  updaterService = new UpdaterService((status) => {
    mainWindow?.webContents.send('updater:status', status);
  });

  registerProtocol();
  registerIpc();
  createWindow();

  // Check for app updates quietly shortly after startup (only in installed Velopack builds)
  setTimeout(() => {
    updaterService.checkForUpdates(true).catch(() => {});
  }, 3500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
