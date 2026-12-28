export const APP_ID = 'Cadence';
export const APP_NAME = 'Cadence';
export const APP_USER_MODEL_ID = 'app.cadence.studio';
export const GITHUB_OWNER = 'mintmuffin';
export const GITHUB_REPO = 'cadence';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const RELEASES_FEED_URL = `${GITHUB_REPO_URL}/releases/latest/download`;
export const MODELS_RELEASE_TAG = 'models-v1';

export type OptionalAssetId = 'fcpe' | 'mdx' | 'ytdlp';

export interface OptionalAssetSpec {
  id: OptionalAssetId;
  fileName: string;
  relPath: string;
  label: string;
  description: string;
  requiredFor: string;
  approxBytes: number;
  sha256?: string;
  url: string;
  allowUpdate?: boolean;
  isWindowsExecutable?: boolean;
}

export const OPTIONAL_ASSETS: OptionalAssetSpec[] = [
  {
    id: 'fcpe',
    fileName: 'fcpe.onnx',
    relPath: 'models/fcpe.onnx',
    label: 'FCPE Pitch Model',
    description: 'High-accuracy neural singing-voice pitch tracker (100 Hz) for dense mixes and harmonies.',
    requiredFor: 'Studio pitch extraction (falls back to bundled SwiftF0 if missing)',
    approxBytes: 43612026,
    sha256: 'b7e4f3871b10641869b7ac5a2d56ed94deb37552c0336d77e17ad6e66760adf0',
    url: `${GITHUB_REPO_URL}/releases/download/${MODELS_RELEASE_TAG}/fcpe.onnx`,
  },
  {
    id: 'mdx',
    fileName: 'Kim_Vocal_2.onnx',
    relPath: 'models/Kim_Vocal_2.onnx',
    label: 'Kim_Vocal_2 Vocal Separator',
    description: 'UVR neural stem separator for single-file vocal isolation and hybrid residual cleanup.',
    requiredFor: 'AI Vocals & Hybrid Acapella Maker modes',
    approxBytes: 66759214,
    sha256: 'ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b',
    url: `${GITHUB_REPO_URL}/releases/download/${MODELS_RELEASE_TAG}/Kim_Vocal_2.onnx`,
  },
  {
    id: 'ytdlp',
    fileName: 'yt-dlp.exe',
    relPath: 'bin/yt-dlp.exe',
    label: 'yt-dlp (YouTube Audio)',
    description: 'Official yt-dlp Windows binary for Auto Search and YouTube audio imports.',
    requiredFor: 'Auto Search & YouTube mode in Acapella Maker',
    approxBytes: 23676803,
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    allowUpdate: true,
    isWindowsExecutable: true,
  },
];

export function getOptionalAssetSpec(id: OptionalAssetId): OptionalAssetSpec {
  const spec = OPTIONAL_ASSETS.find((a) => a.id === id);
  if (!spec) {
    throw new Error(`Unknown asset id: ${id}`);
  }
  return spec;
}
