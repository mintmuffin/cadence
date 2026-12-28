import path from 'path';
import fs from 'fs';

export interface ExtractedMetadata {
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  durationSec: number;
  coverDataUrl?: string;
}

const loadMusicMetadata = (): Promise<typeof import('music-metadata')> =>
  new Function('return import("music-metadata")')();

function parseFilenameFallback(filePath: string): { title: string; artist: string } {
  const base = path.basename(filePath, path.extname(filePath));
  const cleaned = base
    .replace(/\s*[\[(](instrumental|inst|karaoke|off vocal|no vocal|minus one|backing track|acapella|vocals?)[\])]\s*/gi, '')
    .trim();
  const parts = cleaned.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { artist: 'Unknown Artist', title: cleaned || base };
}

export async function extractAudioMetadata(filePath: string): Promise<ExtractedMetadata> {
  const fallback = parseFilenameFallback(filePath);
  if (!fs.existsSync(filePath)) {
    return { ...fallback, durationSec: 0 };
  }
  try {
    const mm = await loadMusicMetadata();
    const meta = await mm.parseFile(filePath, { duration: true });
    const common = meta.common;
    const isrc = Array.isArray(common.isrc) ? common.isrc[0] : undefined;
    let coverDataUrl: string | undefined;
    if (common.picture && common.picture.length > 0) {
      const pic = common.picture[0];
      const b64 = Buffer.from(pic.data).toString('base64');
      coverDataUrl = `data:${pic.format || 'image/jpeg'};base64,${b64}`;
    }
    return {
      title: common.title?.trim() || fallback.title,
      artist: common.artist?.trim() || fallback.artist,
      album: common.album?.trim() || undefined,
      isrc,
      durationSec: Math.round(meta.format.duration || 0),
      coverDataUrl,
    };
  } catch {
    return { ...fallback, durationSec: 0 };
  }
}
