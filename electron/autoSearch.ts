import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import { searchOnlineKaraokeFiles, OnlineKaraokeHit } from './karaokeSearch';
import { resolveAssetPath } from './paths';

export interface YtCandidate {
  id: string;
  url: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail?: string;
  score: number;
  kind: 'full' | 'inst';
}

export interface AutoSearchResult {
  query: string;
  canonical: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    coverUrl?: string;
  };
  fullCandidates: YtCandidate[];
  instCandidates: YtCandidate[];
  usdbHits: OnlineKaraokeHit[];
  usdbConfigured: boolean;
  usdbError?: string;
}

export function resolveYtDlpPath(): string | null {
  const resolved = resolveAssetPath('bin/yt-dlp.exe');
  return resolved.source !== 'missing' ? resolved.path : null;
}

function runYtDlp(args: string[], timeoutMs = 45000, extraEnv?: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const exe = resolveYtDlpPath();
    if (!exe) {
      reject(new Error('yt-dlp.exe is not installed. Download it from Settings → Optional Models & Tools.'));
      return;
    }
    const child = spawn(exe, args, {
      windowsHide: true,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('yt-dlp timed out'));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf-8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf-8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

function normWords(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]+/g, ' ').trim();
}

function scoreCandidate(
  entry: { title: string; channel: string; durationSec: number; description?: string },
  kind: 'full' | 'inst',
  targetDurationSec?: number,
  targetTitle?: string,
  targetArtist?: string
): number {
  const t = entry.title.toLowerCase();
  const c = entry.channel.toLowerCase();
  const desc = (entry.description || '').toLowerCase();
  let score = 0;

  // Match canonical song title & artist strongly (prevents "Halfway There" / "Worldwide" beating the actual song!)
  const nt = normWords(targetTitle || '');
  const na = normWords(targetArtist || '');
  const et = normWords(entry.title);
  const ec = normWords(entry.channel);
  const isSelfTitled = Boolean(nt && na && nt === na);

  if (nt) {
    if (isSelfTitled) {
      // e.g. "Big Time Rush" by "Big Time Rush": exact title "big time rush" or theme/BTR wins huge!
      if (et === nt) score += 70;
      else if (/\btheme\b|\bb\.?t\.?r\b/.test(t) && et.includes(nt)) score += 35;
      else if (et.startsWith(`${nt} `) && !/(instrumental|karaoke|official video|music video)/.test(t)) {
        // Likely a DIFFERENT song like "Big Time Rush - Worldwide" or "Big Time Rush - Boyfriend"
        score -= 40;
      }
      if (/provided to youtube/.test(desc) && et === nt) score += 30;
    } else {
      if (et.includes(nt)) score += 28;
      else score -= 45;
    }
  }
  if (na && (ec.includes(na) || et.includes(na))) score += 16;

  if (targetDurationSec && entry.durationSec > 0) {
    const diff = Math.abs(entry.durationSec - targetDurationSec);
    if (diff <= 1) score += 40;
    else if (diff <= 3) score += 28;
    else if (diff <= 7) score += 16;
    else if (diff <= 15) score += 6;
    else if (diff > 40) score -= 28;
  }

  // Bad keywords for both
  if (/(live|concert|cover|remix|nightcore|slowed|sped up|8d|1 hour|loop|reaction|piano|guitar|drum|bass tab|tutorial|scene|audition|episode)/.test(t)) {
    score -= 38;
  }

  if (kind === 'full') {
    if (/official audio/.test(t)) score += 32;
    else if (/\baudio\b/.test(t)) score += 18;
    else if (/lyrics?/.test(t)) score += 14;
    if (/topic/.test(c)) score += 28;
    if (/provided to youtube/.test(desc)) score += 22;
    if (/official video|music video|\bmv\b/.test(t)) score -= 8;
    if (/(instrumental|karaoke|off vocal|no vocal|minus one)/.test(t)) score -= 65;
  } else {
    if (/official instrumental/.test(t)) score += 45;
    else if (/(instrumental|off vocal|no vocal|minus one)/.test(t)) score += 30;
    else if (/karaoke/.test(t)) score += 14;
    else score -= 40;
    if (/party tyme|sing king|karafun/.test(c)) score -= 8;
    if (/original|official/.test(t)) score += 12;
  }
  return score;
}

async function searchYouTube(
  query: string,
  kind: 'full' | 'inst',
  targetDurationSec?: number,
  targetTitle?: string,
  targetArtist?: string
): Promise<YtCandidate[]> {
  const { stdout } = await runYtDlp(
    ['--dump-json', '--flat-playlist', '--no-warnings', '--ignore-errors', `ytsearch12:${query}`],
    32000
  );
  const out: YtCandidate[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const j = JSON.parse(trimmed);
      if (!j.id || !j.title) continue;
      const dur = Math.round(Number(j.duration) || 0);
      if (dur > 0 && (dur < 45 || dur > 660)) continue;
      const thumb = Array.isArray(j.thumbnails) && j.thumbnails.length > 0
        ? j.thumbnails[j.thumbnails.length - 1].url
        : undefined;
      const cand: YtCandidate = {
        id: String(j.id),
        url: j.url || `https://www.youtube.com/watch?v=${j.id}`,
        title: String(j.title),
        channel: String(j.channel || j.uploader || ''),
        durationSec: dur,
        thumbnail: thumb,
        score: scoreCandidate(
          {
            title: String(j.title),
            channel: String(j.channel || j.uploader || ''),
            durationSec: dur,
            description: typeof j.description === 'string' ? j.description : '',
          },
          kind,
          targetDurationSec,
          targetTitle,
          targetArtist
        ),
        kind,
      };
      out.push(cand);
    } catch {
      // skip malformed line
    }
  }
  const seen = new Set<string>();
  return out
    .filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}

async function lookupCanonicalMeta(query: string): Promise<AutoSearchResult['canonical']> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=3`
    );
    if (res.ok) {
      const json: any = await res.json();
      const top = json?.results?.[0];
      if (top) {
        return {
          title: String(top.trackName || query),
          artist: String(top.artistName || 'Unknown Artist'),
          album: top.collectionName ? String(top.collectionName) : undefined,
          durationSec: top.trackTimeMillis ? Math.round(top.trackTimeMillis / 1000) : undefined,
          coverUrl: typeof top.artworkUrl100 === 'string' ? top.artworkUrl100.replace('100x100bb', '600x600bb') : undefined,
        };
      }
    }
  } catch {
    // fallback below
  }
  const parts = query.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { title: query.trim(), artist: '' };
}

export async function runAutoSearch(
  query: string,
  usdbUser = '',
  usdbPass = ''
): Promise<AutoSearchResult> {
  const canonical = await lookupCanonicalMeta(query);
  const nt = normWords(canonical.title);
  const na = normWords(canonical.artist);
  const isSelfTitled = Boolean(nt && na && nt === na);
  const fullTerm = isSelfTitled
    ? canonical.title
    : `${canonical.artist} ${canonical.title}`.trim() || query.trim();

  // For self-titled songs (e.g. "Big Time Rush" by "Big Time Rush"), query official YouTube Art Tracks
  // ("Provided to YouTube" matches every official label upload on YouTube!).
  const extraFullQuery = isSelfTitled
    ? `${canonical.title} "Provided to YouTube"`
    : null;

  const [fullA, fullB, instCandidates, karaokeRes] = await Promise.all([
    searchYouTube(
      isSelfTitled ? `"${canonical.title}" "${canonical.artist}"` : `${fullTerm} official audio`,
      'full',
      canonical.durationSec,
      canonical.title,
      canonical.artist
    ).catch(() => []),
    extraFullQuery
      ? searchYouTube(extraFullQuery, 'full', canonical.durationSec, canonical.title, canonical.artist).catch(() => [])
      : Promise.resolve([] as YtCandidate[]),
    searchYouTube(`${fullTerm} official instrumental`, 'inst', canonical.durationSec, canonical.title, canonical.artist).catch(() => []),
    searchOnlineKaraokeFiles(canonical.title, canonical.artist, usdbUser, usdbPass).catch(() => ({
      hits: [] as OnlineKaraokeHit[],
      usdbConfigured: Boolean(usdbUser.trim() && usdbPass),
      usdbError: undefined,
    })),
  ]);

  const seenFull = new Set<string>();
  const fullCandidates = [...fullA, ...fullB]
    .filter((c) => {
      if (seenFull.has(c.id)) return false;
      seenFull.add(c.id);
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  // Also support pasting a direct YouTube URL right into the search box!
  const trimmedQ = query.trim();
  if (/^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)\//i.test(trimmedQ)) {
    fullCandidates.unshift({
      id: 'direct-url',
      url: trimmedQ,
      title: `Direct YouTube Link`,
      channel: 'Pasted URL',
      durationSec: canonical.durationSec || 0,
      score: 999,
      kind: 'full',
    });
  }

  return {
    query,
    canonical,
    fullCandidates,
    instCandidates,
    usdbHits: karaokeRes.hits,
    usdbConfigured: karaokeRes.usdbConfigured,
    usdbError: karaokeRes.usdbError,
  };
}

function resolveJsRuntime(): { args: string[]; env?: NodeJS.ProcessEnv } {
  const candidates = [
    process.execPath.toLowerCase().endsWith('node.exe') ? process.execPath : '',
    'C:\\Program Files\\nodejs\\node.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return { args: ['--js-runtimes', `node:${p}`] };
    }
  }
  // No system Node.js installed: reuse Electron's built-in Node runtime via ELECTRON_RUN_AS_NODE=1
  if (process.execPath && fs.existsSync(process.execPath)) {
    return {
      args: ['--js-runtimes', `node:${process.execPath}`],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    };
  }
  return { args: ['--js-runtimes', 'node'] };
}

/**
 * Downloads audio directly as m4a/webm (no ffmpeg needed — Chromium Web Audio decodes both natively!)
 * Uses yt-dlp's documented `--js-runtimes node` option so signature solving works cleanly on official tracks.
 */
export async function downloadYouTubeAudio(
  url: string,
  destDir: string,
  baseName: 'full' | 'inst'
): Promise<string> {
  fs.mkdirSync(destDir, { recursive: true });
  // Remove any stale partial/previous file with same baseName before downloading
  for (const f of fs.readdirSync(destDir)) {
    if (f.startsWith(`${baseName}.`)) {
      try { fs.unlinkSync(path.join(destDir, f)); } catch {}
    }
  }
  const template = path.join(destDir, `${baseName}.%(ext)s`);
  const jsRuntime = resolveJsRuntime();
  const jsArgs = jsRuntime.args;

  const attempts: string[][] = [
    [...jsArgs, '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio', '--no-playlist', '--no-warnings', '-o', template, url],
    [...jsArgs, '-f', 'bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio', '--force-ipv4', '--no-playlist', '--no-warnings', '-o', template, url],
  ];

  let lastErr = '';
  for (const args of attempts) {
    const { code, stderr } = await runYtDlp(args, 90000, jsRuntime.env);
    const files = fs.readdirSync(destDir).filter((f) => f.startsWith(`${baseName}.`) && !f.endsWith('.part'));
    if (code === 0 && files.length > 0) {
      return path.join(destDir, files[0]);
    }
    lastErr = stderr.trim().slice(0, 260) || `exit ${code}`;
  }
  throw new Error(`yt-dlp download failed: ${lastErr}`);
}
