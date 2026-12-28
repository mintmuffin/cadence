export type UiLanguage = 'en' | 'es' | 'ja' | 'ko' | 'ru';

export interface UiLanguageMeta {
  name: string;
  nativeName: string;
  ready: boolean;
}

export const UI_LANGUAGE_LABELS: Record<UiLanguage, UiLanguageMeta> = {
  en: { name: 'English', nativeName: 'English', ready: true },
  es: { name: 'Spanish', nativeName: 'Español', ready: false },
  ja: { name: 'Japanese', nativeName: '日本語', ready: false },
  ko: { name: 'Korean', nativeName: '한국어', ready: false },
  ru: { name: 'Russian', nativeName: 'Русский', ready: false },
};

const EN_CATALOG = {
  // Navigation
  'nav.stage': 'Stage',
  'nav.library': 'Library',
  'nav.settings': 'Settings',
  'nav.guides': 'Guides',

  // Stage
  'stage.play': 'Play',
  'stage.pause': 'Pause',
  'stage.mic': 'Mic',
  'stage.record': 'Record',
  'stage.stop': 'Stop',
  'stage.loopLine': 'Loop Line',
  'stage.translation': 'Trans',
  'stage.romaji': 'Romaji',
  'stage.stats': 'Stats',
  'stage.shortcuts': 'Shortcuts',
  'stage.queue': 'Up Next',
  'stage.noSong': 'Select a song from your library to start practicing',
  'stage.countdown': 'Get ready',
  'stage.streak': 'Streak',
  'stage.goldenHit': 'Golden!',

  // Library
  'library.title': 'Library',
  'library.allSongs': 'All Songs',
  'library.playlists': 'Playlists',
  'library.createPlaylist': 'New Playlist',
  'library.deletePlaylist': 'Delete Playlist',
  'library.sort.recent': 'Recent',
  'library.sort.bestScore': 'Best Score',
  'library.sort.title': 'A–Z',
  'library.sort.mostSung': 'Most Sung',
  'library.addToQueue': 'Queue',
  'library.stats': 'Stats',
  'library.search': 'Search songs…',
  'library.import': 'Import',
  'library.autoSearch': 'Auto Search',

  // Settings
  'settings.title': 'Settings',
  'settings.language': 'UI Language',
  'settings.languageNote': 'English is active; additional languages are ready to add.',
  'settings.practicePrefs': 'Stage & Practice Preferences',
  'settings.countdown': 'Pre-Song Countdown (3·2·1)',
  'settings.comboEffects': 'Pitch Ribbon Combo Effects',
  'settings.showTranslation': 'Show Lyrics Translations',
  'settings.autoRomanize': 'Auto-Romanize Japanese & Korean Lyrics',
  'settings.backup': 'Library Backup & Restore',
  'settings.exportBackup': 'Export Backup',
  'settings.importBackup': 'Import Backup',
  'settings.ytDlpChannel': 'yt-dlp Channel',
  'settings.cookiesImport': 'Import cookies.txt',
  'settings.cookiesClear': 'Clear cookies',
  'settings.update': 'Update',
  'settings.updating': 'Updating…',

  // Common actions
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.delete': 'Delete',
  'common.copyError': 'Copy Error',
  'common.copied': 'Copied!',
} as const;

export type I18nKey = keyof typeof EN_CATALOG;

const CATALOGS: Partial<Record<UiLanguage, Partial<Record<I18nKey, string>>>> = {
  en: EN_CATALOG,
};

export function t(key: I18nKey, lang: UiLanguage = 'en'): string {
  const catalog = CATALOGS[lang];
  if (catalog && catalog[key] !== undefined) {
    return catalog[key] as string;
  }
  return EN_CATALOG[key];
}
