import { nativeFetch, SimpleResponse } from './capacitorHttp';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

export interface OnlineKaraokeHit {
  id: string;
  source: 'archive' | 'usdb';
  format: 'ultrastar' | 'midi' | 'kar';
  title: string;
  artist: string;
  subtitle?: string;
  downloadUrl: string;
  usdbSongId?: string;
}

const USER_AGENT = 'CadenceKaraoke/0.1.0 (https://github.com/mintmuffin/cadence)';

async function fetchTimeout(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  timeoutMs = 9500,
  responseType: 'text' | 'arraybuffer' = 'text'
): Promise<SimpleResponse> {
  return nativeFetch(url, {
    method: init.method,
    body: init.body,
    timeoutMs,
    responseType,
    headers: {
      'User-Agent': USER_AGENT,
      ...(init.headers || {}),
    },
  });
}

/**
 * Searches Internet Archive's open JSON API (zero login, zero API key) for `.kar`, `.mid`, or UltraStar `.txt` files.
 */
async function searchInternetArchive(title: string, artist: string): Promise<OnlineKaraokeHit[]> {
  const term = `${title} ${artist}`.trim();
  if (!term) return [];
  const q = `(${term}) AND format:MIDI`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=creator&rows=10&output=json`;
  const res = await fetchTimeout(url);
  if (!res.ok) return [];
  const json: any = await res.json();
  const docs: any[] = json?.response?.docs;
  if (!Array.isArray(docs) || docs.length === 0) return [];

  const hits: OnlineKaraokeHit[] = [];
  for (const doc of docs.slice(0, 5)) {
    const id = doc.identifier;
    if (!id) continue;
    try {
      const metaRes = await fetchTimeout(`https://archive.org/metadata/${encodeURIComponent(id)}`, {}, 6500);
      if (!metaRes.ok) continue;
      const meta: any = await metaRes.json();
      const files: any[] = Array.isArray(meta?.files) ? meta.files : [];
      const matchingFiles = files
        .filter((f) => typeof f.name === 'string' && /\.(kar|mid|midi)$/i.test(f.name))
        .slice(0, 3);
      for (const f of matchingFiles) {
        const ext = f.name.toLowerCase().endsWith('.kar') ? 'kar' : 'midi';
        hits.push({
          id: `ia-${id}-${f.name}`,
          source: 'archive',
          format: ext,
          title: f.name.replace(/\.(kar|mid|midi)$/i, ''),
          artist: Array.isArray(doc.creator) ? doc.creator.join(', ') : String(doc.creator || doc.title || 'Archive.org'),
          subtitle: `Internet Archive · ${doc.title || id}`,
          downloadUrl: `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
        });
      }
    } catch {
      // skip item
    }
    if (hits.length >= 10) break;
  }
  return hits;
}

/**
 * Optional USDB (`usdb.animux.de`) search using user's free registered account credentials.
 * Returns UltraStar `.txt` files with community-verified exact pitches & syllables!
 */
async function loginUsdb(username: string, password: string): Promise<string | null> {
  const body = new URLSearchParams({ user: username, pass: password, login: 'Login' });
  const res = await fetchTimeout('https://usdb.animux.de/?link=home', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const setCookie = (res.headers as any).getSetCookie?.() as string[] | undefined;
  if (setCookie && setCookie.length > 0) {
    return setCookie.map((c) => c.split(';')[0]).join('; ');
  }
  const single = res.headers.get('set-cookie');
  return single ? single.split(';')[0] : null;
}

async function searchUsdb(
  title: string,
  artist: string,
  username: string,
  password: string
): Promise<{ hits: OnlineKaraokeHit[]; error?: string }> {
  if (!username.trim() || !password) return { hits: [] };
  try {
    const cookie = await loginUsdb(username.trim(), password);
    if (!cookie) return { hits: [], error: 'USDB login failed — check username/password in Settings.' };
    const body = new URLSearchParams({
      interpret: artist.trim(),
      title: title.trim(),
      limit: '12',
    });
    const res = await fetchTimeout('https://usdb.animux.de/?link=list', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
      },
      body: body.toString(),
    });
    if (!res.ok) return { hits: [], error: `USDB HTTP ${res.status}` };
    const html = await res.text();
    const hits: OnlineKaraokeHit[] = [];
    const rowRe = /link=detail&amp;id=(\d+)[^>]*>([^<]+)<\/a>[\s\S]{0,180}?<td[^>]*>([^<]*)<\/td>/gi;
    let m: RegExpExecArray | null;
    while ((m = rowRe.exec(html)) !== null && hits.length < 12) {
      hits.push({
        id: `usdb-${m[1]}`,
        source: 'usdb',
        format: 'ultrastar',
        title: m[3]?.trim() || m[2].trim(),
        artist: m[2].trim(),
        subtitle: `USDB UltraStar #${m[1]}`,
        downloadUrl: `https://usdb.animux.de/?link=gettxt&id=${m[1]}`,
        usdbSongId: m[1],
      });
    }
    return { hits };
  } catch (e: any) {
    return { hits: [], error: String(e?.message || e) };
  }
}

export async function searchOnlineKaraokeFiles(
  title: string,
  artist: string,
  usdbUser = '',
  usdbPass = ''
): Promise<{ hits: OnlineKaraokeHit[]; usdbConfigured: boolean; usdbError?: string }> {
  const usdbConfigured = Boolean(usdbUser.trim() && usdbPass);
  const [archiveHits, usdbRes] = await Promise.all([
    searchInternetArchive(title, artist).catch(() => []),
    usdbConfigured ? searchUsdb(title, artist, usdbUser, usdbPass) : Promise.resolve({ hits: [] as OnlineKaraokeHit[], error: undefined }),
  ]);
  return {
    hits: [...usdbRes.hits, ...archiveHits],
    usdbConfigured,
    usdbError: usdbRes.error,
  };
}

export async function downloadOnlineKaraokeFile(
  hit: OnlineKaraokeHit,
  usdbUser = '',
  usdbPass = ''
): Promise<{ format: 'ultrastar' | 'midi' | 'kar'; base64: string; text?: string }> {
  if (hit.source === 'usdb' && hit.usdbSongId) {
    const cookie = await loginUsdb(usdbUser.trim(), usdbPass);
    if (!cookie) throw new Error('USDB login failed — check credentials in Settings.');
    const body = new URLSearchParams({ wd: '1' });
    const res = await fetchTimeout(`https://usdb.animux.de/?link=gettxt&id=${encodeURIComponent(hit.usdbSongId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
      },
      body: body.toString(),
    });
    if (!res.ok) throw new Error(`USDB download HTTP ${res.status}`);
    const html = await res.text();
    const match = html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/i);
    if (!match) throw new Error('Could not extract UltraStar .txt from USDB response.');
    const txt = match[1]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'");
    return { format: 'ultrastar', base64: utf8ToBase64(txt), text: txt };
  }

  const res = await fetchTimeout(hit.downloadUrl, {}, 15000, 'arraybuffer');
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const arr = await res.arrayBuffer();
  return { format: hit.format, base64: bytesToBase64(new Uint8Array(arr)) };
}
