import { contextBridge, ipcRenderer } from 'electron';

const api = {
  windowControls: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    maximize: () => ipcRenderer.invoke('win:maximize'),
    close: () => ipcRenderer.invoke('win:close'),
    isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
    onMaximizeChange: (cb: (isMax: boolean) => void) => {
      const listener = (_evt: unknown, val: boolean) => cb(val);
      ipcRenderer.on('win:maximize-changed', listener);
      return () => ipcRenderer.removeListener('win:maximize-changed', listener);
    },
  },
  files: {
    pickAudioFile: (title?: string) => ipcRenderer.invoke('files:pickAudio', title),
    pickTextFile: (filters: { name: string; extensions: string[] }[], title?: string) =>
      ipcRenderer.invoke('files:pickText', filters, title),
    pickBinaryFile: (filters: { name: string; extensions: string[] }[], title?: string) =>
      ipcRenderer.invoke('files:pickBinary', filters, title),
    readAudioBase64: (filePath: string) => ipcRenderer.invoke('files:readAudioBase64', filePath),
    saveWavBuffer: (songId: string, filename: string, buffer: ArrayBuffer) =>
      ipcRenderer.invoke('files:saveWavBuffer', songId, filename, buffer),
    saveRecording: (songId: string, filename: string, buffer: ArrayBuffer) =>
      ipcRenderer.invoke('files:saveRecording', songId, filename, buffer),
    importAudioToLibrary: (songId: string, sourcePath: string, role: 'full' | 'inst' | 'guide') =>
      ipcRenderer.invoke('files:importAudio', songId, sourcePath, role),
    extractMetadata: (filePath: string) => ipcRenderer.invoke('files:extractMetadata', filePath),
    getMediaUrl: (filePath: string) => ipcRenderer.invoke('files:getMediaUrl', filePath),
    getStorageInfo: () => ipcRenderer.invoke('files:storageInfo'),
    openStorageFolder: () => ipcRenderer.invoke('files:openStorage'),
    showInFolder: (filePath: string) => ipcRenderer.invoke('files:showInFolder', filePath),
    saveFileAs: (sourcePath: string, defaultName: string) =>
      ipcRenderer.invoke('files:saveFileAs', sourcePath, defaultName),
  },
  library: {
    listSongs: () => ipcRenderer.invoke('library:listSongs'),
    saveSong: (song: any) => ipcRenderer.invoke('library:saveSong', song),
    deleteSong: (songId: string) => ipcRenderer.invoke('library:deleteSong', songId),
    listSessions: (songId?: string) => ipcRenderer.invoke('library:listSessions', songId),
    saveSession: (session: any) => ipcRenderer.invoke('library:saveSession', session),
    deleteSession: (id: string) => ipcRenderer.invoke('library:deleteSession', id),
    listPlaylists: () => ipcRenderer.invoke('library:listPlaylists'),
    savePlaylist: (playlist: any) => ipcRenderer.invoke('library:savePlaylist', playlist),
    deletePlaylist: (id: string) => ipcRenderer.invoke('library:deletePlaylist', id),
    exportBackup: () => ipcRenderer.invoke('library:exportBackup'),
    importBackup: () => ipcRenderer.invoke('library:importBackup'),
    getSettings: () => ipcRenderer.invoke('library:getSettings'),
    saveSettings: (settings: any) => ipcRenderer.invoke('library:saveSettings', settings),
  },
  lyrics: {
    searchAll: (query: any) => ipcRenderer.invoke('lyrics:searchAll', query),
    searchMetadataArtwork: (query: { title: string; artist: string }) =>
      ipcRenderer.invoke('lyrics:searchArtwork', query),
    romanizeLines: (lines: any[], style?: 'singable' | 'macron') =>
      ipcRenderer.invoke('lyrics:romanize', lines, style),
  },
  pitch: {
    extractSwiftF0: (
      mono16kBuffer: ArrayBuffer,
      fmin?: number,
      fmax?: number,
      inst16kBuffer?: ArrayBuffer | null
    ) => ipcRenderer.invoke('pitch:extractSwiftF0', mono16kBuffer, fmin, fmax, inst16kBuffer),
    extractFcpe: (
      mono16kBuffer: ArrayBuffer,
      inst16kBuffer?: ArrayBuffer | null,
      fmin?: number,
      fmax?: number
    ) => ipcRenderer.invoke('pitch:extractFcpe', mono16kBuffer, inst16kBuffer, fmin, fmax),
    getModelsStatus: () => ipcRenderer.invoke('pitch:modelsStatus'),
  },
  audioAI: {
    separateMdx: (leftBuf: ArrayBuffer, rightBuf: ArrayBuffer) =>
      ipcRenderer.invoke('audioAI:separateMdx', leftBuf, rightBuf),
    onMdxProgress: (cb: (data: { pct: number; stage: string }) => void) => {
      const listener = (_evt: unknown, data: { pct: number; stage: string }) => cb(data);
      ipcRenderer.on('audioAI:mdxProgress', listener);
      return () => ipcRenderer.removeListener('audioAI:mdxProgress', listener);
    },
  },
  karaoke: {
    searchOnline: (title: string, artist: string) =>
      ipcRenderer.invoke('karaoke:searchOnline', title, artist),
    downloadOnline: (hit: any) => ipcRenderer.invoke('karaoke:downloadOnline', hit),
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  },
  autoSearch: {
    search: (query: string) => ipcRenderer.invoke('autoSearch:search', query),
    hasYtDlp: () => ipcRenderer.invoke('autoSearch:hasYtDlp'),
    downloadYt: (songId: string, url: string, role: 'full' | 'inst') =>
      ipcRenderer.invoke('autoSearch:downloadYt', songId, url, role),
  },
  assets: {
    list: () => ipcRenderer.invoke('assets:list'),
    download: (id: 'fcpe' | 'mdx' | 'ytdlp') => ipcRenderer.invoke('assets:download', id),
    cancel: (id: 'fcpe' | 'mdx' | 'ytdlp') => ipcRenderer.invoke('assets:cancel', id),
    remove: (id: 'fcpe' | 'mdx' | 'ytdlp') => ipcRenderer.invoke('assets:remove', id),
    onProgress: (cb: (evt: any) => void) => {
      const listener = (_evt: unknown, data: any) => cb(data);
      ipcRenderer.on('assets:progress', listener);
      return () => ipcRenderer.removeListener('assets:progress', listener);
    },
  },
  updater: {
    getStatus: () => ipcRenderer.invoke('updater:getStatus'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    applyAndRestart: () => ipcRenderer.invoke('updater:applyAndRestart'),
    onStatus: (cb: (status: any) => void) => {
      const listener = (_evt: unknown, data: any) => cb(data);
      ipcRenderer.on('updater:status', listener);
      return () => ipcRenderer.removeListener('updater:status', listener);
    },
  },
};

contextBridge.exposeInMainWorld('cadence', api);
