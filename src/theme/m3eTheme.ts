import {
  argbFromHex,
  hexFromArgb,
  SchemeTonalSpot,
  Hct,
  QuantizerCelebi,
  Score,
} from '@material/material-color-utilities';

export interface M3EPaletteVars {
  [key: string]: string;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates an authentic Material 3 Expressive tonal palette using Google's HCT color space.
 */
export function buildM3EPalette(seedHex: string, dark: boolean): M3EPaletteVars {
  let argb: number;
  try {
    argb = argbFromHex(seedHex.startsWith('#') ? seedHex : `#${seedHex}`);
  } catch {
    argb = argbFromHex('#a88bff');
  }

  const hct = Hct.fromInt(argb);
  const scheme = new SchemeTonalSpot(hct, dark, 0.25); // slightly higher contrast for expressive punch

  const primary = hexFromArgb(scheme.primary);
  const onPrimary = hexFromArgb(scheme.onPrimary);
  const primaryContainer = hexFromArgb(scheme.primaryContainer);
  const onPrimaryContainer = hexFromArgb(scheme.onPrimaryContainer);
  const secondary = hexFromArgb(scheme.secondary);
  const onSecondary = hexFromArgb(scheme.onSecondary);
  const secondaryContainer = hexFromArgb(scheme.secondaryContainer);
  const onSecondaryContainer = hexFromArgb(scheme.onSecondaryContainer);
  const tertiary = hexFromArgb(scheme.tertiary);
  const tertiaryContainer = hexFromArgb(scheme.tertiaryContainer);
  const onTertiaryContainer = hexFromArgb(scheme.onTertiaryContainer);
  const error = hexFromArgb(scheme.error);
  const surface = hexFromArgb(scheme.surface);
  const surfaceDim = hexFromArgb(scheme.surfaceDim);
  const surfaceBright = hexFromArgb(scheme.surfaceBright);
  const surfaceLowest = hexFromArgb(scheme.surfaceContainerLowest);
  const surfaceLow = hexFromArgb(scheme.surfaceContainerLow);
  const surfaceCont = hexFromArgb(scheme.surfaceContainer);
  const surfaceHigh = hexFromArgb(scheme.surfaceContainerHigh);
  const surfaceHighest = hexFromArgb(scheme.surfaceContainerHighest);
  const onSurface = hexFromArgb(scheme.onSurface);
  const onSurfaceVar = hexFromArgb(scheme.onSurfaceVariant);
  const outline = hexFromArgb(scheme.outline);
  const outlineVar = hexFromArgb(scheme.outlineVariant);

  return {
    '--md-seed': seedHex,
    '--md-primary': primary,
    '--md-on-primary': onPrimary,
    '--md-primary-container': primaryContainer,
    '--md-on-primary-container': onPrimaryContainer,
    '--md-secondary': secondary,
    '--md-on-secondary': onSecondary,
    '--md-secondary-container': secondaryContainer,
    '--md-on-secondary-container': onSecondaryContainer,
    '--md-tertiary': tertiary,
    '--md-tertiary-container': tertiaryContainer,
    '--md-on-tertiary-container': onTertiaryContainer,
    '--md-error': error,
    '--md-surface': surface,
    '--md-surface-dim': surfaceDim,
    '--md-surface-bright': surfaceBright,
    '--md-surface-lowest': surfaceLowest,
    '--md-surface-low': surfaceLow,
    '--md-surface-container': surfaceCont,
    '--md-surface-high': surfaceHigh,
    '--md-surface-highest': surfaceHighest,
    '--md-on-surface': onSurface,
    '--md-on-surface-variant': onSurfaceVar,
    '--md-outline': outline,
    '--md-outline-variant': outlineVar,
    // Android 17 frosted-glass dynamic color-tinted translucent layers
    '--md-glass-bg': dark ? hexToRgba(surfaceCont, 0.56) : hexToRgba(surfaceLowest, 0.64),
    '--md-glass-strong': dark ? hexToRgba(surfaceHigh, 0.72) : hexToRgba(surfaceLowest, 0.78),
    '--md-glass-pill': dark ? hexToRgba(surfaceHighest, 0.62) : hexToRgba(surfaceHigh, 0.72),
    '--md-glass-border': dark ? hexToRgba('#ffffff', 0.12) : hexToRgba('#181420', 0.09),
    '--md-glass-highlight': dark ? hexToRgba(primary, 0.16) : hexToRgba(primary, 0.12),
    '--md-primary-soft': hexToRgba(primary, dark ? 0.2 : 0.14),
    '--md-primary-glow': hexToRgba(primary, dark ? 0.42 : 0.28),
    '--md-tertiary-soft': hexToRgba(tertiary, dark ? 0.22 : 0.16),
    '--md-bg-aura-1': hexToRgba(primary, dark ? 0.24 : 0.2),
    '--md-bg-aura-2': hexToRgba(tertiary, dark ? 0.18 : 0.15),
    '--md-bg-aura-3': hexToRgba(secondaryContainer, dark ? 0.28 : 0.25),
    // Pitch accuracy semantic colors (tuned to harmonize with dark/light theme)
    '--pitch-hit': dark ? '#6ef2b4' : '#0f9b5e',
    '--pitch-close': dark ? '#ffd166' : '#c47b00',
    '--pitch-miss': dark ? '#ff7b94' : '#c92a4b',
  };
}

const seedColorCache = new Map<string, string>();

/**
 * Extracts a vibrant seed hex color from an album art URL or data URL using Celebi quantization.
 * Cached in-memory & downsampled to 32x32 so switching songs is instant.
 */
export async function extractSeedColorFromImage(src: string, fallback = '#a88bff'): Promise<string> {
  const cached = seedColorCache.get(src);
  if (cached) return cached;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const pixels: number[] = [];
        for (let i = 0; i < data.length; i += 16) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          pixels.push(((255 & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff));
        }
        if (pixels.length === 0) return resolve(fallback);
        const quantized = QuantizerCelebi.quantize(pixels, 32);
        const ranked = Score.score(quantized);
        const hex = hexFromArgb(ranked[0] ?? argbFromHex(fallback));
        seedColorCache.set(src, hex);
        resolve(hex);
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = src;
  });
}

export function applyPaletteToRoot(palette: M3EPaletteVars, dark: boolean): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  for (const [key, val] of Object.entries(palette)) {
    root.style.setProperty(key, val);
  }
}
